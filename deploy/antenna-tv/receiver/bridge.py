"""Private HDHomeRun ATSC 1.0 bridge for MovieHell. Requires Python 3.10+."""
import argparse
import hashlib
import hmac
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import subprocess
import tempfile
import threading
import time
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, ProxyHandler, Request


CHANNEL = re.compile(r"[1-9][0-9]{0,2}\.[0-9]{1,3}")
ROOM = re.compile(r"[a-z0-9-]{1,64}")
REQUEST_ID = re.compile(r"[a-zA-Z0-9_.:-]{1,128}")
MEDIA = re.compile(r"/tv-media/([0-9a-f]{32})/([a-f0-9]{32})/(stream\.m3u8|s[0-9]{6,9}\.ts)")
LEASE_SECONDS = 60
RETRY_SECONDS = 180


class Problem(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def public_origin(value):
    u = urlsplit(value)
    if u.scheme != "https" or not u.hostname or u.username or u.password or u.path not in ("", "/") or u.query or u.fragment:
        raise ValueError("Expected a fixed HTTPS origin")
    return value.rstrip("/")


class Hardware:
    def __init__(self, config):
        self.host = str(ipaddress.IPv4Address(config["tuner_ip"]))
        self.device_id = config["device_id"].upper()
        if not re.fullmatch(r"[0-9A-F]{8}", self.device_id):
            raise ValueError("Invalid device_id")
        self.slots = config["tuner_slots"]
        if not self.slots or len(set(self.slots)) != len(self.slots) or not all(type(n) is int and 0 <= n <= 3 for n in self.slots):
            raise ValueError("Invalid tuner_slots")
        self.http = build_opener(ProxyHandler({}), NoRedirect())

    def read_json(self, path):
        with self.http.open("http://" + self.host + path, timeout=1.4) as response:
            return json.loads(response.read(2_000_000))

    def identify(self):
        info = self.read_json("/discover.json")
        if not isinstance(info, dict) or str(info.get("DeviceID", "")).upper() != self.device_id:
            raise ValueError("Configured device identity does not match")
        if info.get("ModelNumber", "").upper() not in ("HDFX-2US", "HDFX-4US"):
            raise ValueError("Expected North American ATSC 1.0 FLEX DUO or QUATRO")
        if max(self.slots) >= int(info.get("TunerCount", 0)):
            raise ValueError("Configured tuner slot unavailable")

    def scan(self):
        # Deliberate on-device channel scan. This never runs from a website request.
        self.identify()
        scan = self.read_json("/lineup_status.json")
        if scan.get("Source") != "Antenna":
            raise ValueError("Set the tuner source to Antenna before scanning")
        if not scan.get("ScanInProgress"):
            request = Request("http://" + self.host + "/lineup.post?scan=start", data=b"", method="POST")
            with self.http.open(request, timeout=3) as response:
                response.read(256)
        deadline = time.monotonic() + 600
        while time.monotonic() < deadline:
            time.sleep(3)
            if self.read_json("/lineup_status.json").get("ScanInProgress") == 0:
                return self.lineup()
        raise ValueError("Scan still active. Inspect the tuner's channel lineup.")

    def lineup(self):
        self.identify()
        result = {}
        lineup = self.read_json("/lineup.json")
        if not isinstance(lineup, list):
            raise ValueError("Invalid lineup response")
        for row in lineup:
            if not isinstance(row, dict):
                continue
            number = row.get("GuideNumber", "")
            name = row.get("GuideName", "")
            tags = str(row.get("Tags", "")).lower().split(",")
            if not isinstance(number, str) or not CHANNEL.fullmatch(number) or not isinstance(name, str) or not name.strip():
                continue
            if row.get("DRM") not in (None, False, 0, "0") or "drm" in [t.strip() for t in tags]:
                continue
            result[number] = name.strip()[:100]
        return result

    def sample(self, slot):
        value = subprocess.check_output(
            ["hdhomerun_config", self.host, "get", f"/tuner{slot}/status"],
            timeout=1.5, text=True, stderr=subprocess.DEVNULL
        ).strip()
        fields = dict(part.split("=", 1) for part in value.split() if "=" in part)
        if "lock" not in fields or "ch" not in fields:
            raise ValueError("Missing tuner status fields")
        return fields

    def encode(self, slot, service, folder):
        # The physical device supplies a single cleared virtual service. FFmpeg's HTTP
        # connection owns the explicit slot and releases it on process termination.
        command = [
            "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error",
            "-rw_timeout", "12000000", "-i", f"http://{self.host}:5004/tuner{slot}/v{service}",
            "-map", "0:v:0", "-map", "0:a:0?", "-vf",
            "yadif=mode=send_frame:parity=auto:deint=interlaced,scale=w=-2:h='min(720,ih)'",
            "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p",
            "-force_key_frames", "expr:gte(t,n_forced*2)", "-sc_threshold", "0",
            "-c:a", "aac", "-b:a", "128k", "-f", "hls", "-hls_time", "2",
            "-hls_list_size", "4", "-hls_delete_threshold", "2",
            "-hls_flags", "delete_segments+independent_segments+temp_file",
            "-hls_segment_filename", "s%06d.ts", "stream.m3u8",
        ]
        return subprocess.Popen(command, cwd=folder, stdin=subprocess.DEVNULL,
                                stdout=subprocess.DEVNULL, stderr=None)


@dataclass
class Lease:
    service: str
    generation: str
    media_key: str
    slot: int
    process: object
    folder: Path
    touched: float
    started: float


class Bridge:
    def __init__(self, cfg, hardware, temporary_path):
        self.hardware = hardware
        self.directory = Path(temporary_path)
        self.origin = public_origin(cfg["media_origin"])
        self.cors = public_origin(cfg["viewer_origin"])
        self.label = str(cfg["receiver_label"])[:100]
        self.rights = cfg["authorized_services"]
        # Bind approval to both current channel number and broadcast name. A
        # repack or a changed lineup must never silently publish a new station.
        for number, grant in self.rights.items():
            if not CHANNEL.fullmatch(number) or not isinstance(grant.get("guide_name"), str):
                raise ValueError("Invalid service grant")
            if not isinstance(grant.get("rooms"), list) or not all(
                isinstance(room, str) and (room == "*" or ROOM.fullmatch(room)) for room in grant["rooms"]
            ):
                raise ValueError("Invalid room grant")
        self.catalog_time = float("-inf")
        self.connected = False
        self.stations = {}
        self.leases = {}
        self.seen = {}
        self.samples = {}
        self.mutex = threading.RLock()

    def refresh(self):
        now = time.monotonic()
        if now - self.catalog_time > 5:
            try:
                names = self.hardware.lineup()
                self.stations = {n: name for n, name in names.items()
                                 if name == self.rights.get(n, {}).get("guide_name") and self.rights[n]["rooms"]}
                self.connected = True
            except (OSError, ValueError, TypeError, KeyError):
                self.connected, self.stations = False, {}
            self.catalog_time = now
        return self.connected

    def catalog(self):
        with self.mutex:
            self.refresh()
            return {"receiverConnected": self.connected, "receiverLabel": self.label, "services": [
                {"id": n, "name": name, "number": n, "platform": "antenna-hls", "mediaOrigin": self.origin,
                 "published": True, "authorizedRooms": self.rights[n]["rooms"]}
                for n, name in self.stations.items()
            ]}

    def permitted(self, service, room):
        return service in self.stations and ("*" in self.rights[service]["rooms"] or room in self.rights[service]["rooms"])

    def sample(self, slot, force=False):
        current = time.monotonic()
        if not force and slot in self.samples and current - self.samples[slot][0] < 1:
            return self.samples[slot][1]
        data = self.hardware.sample(slot)
        self.samples[slot] = current, data
        return data

    def stop(self, room):
        lease = self.leases.pop(room, None)
        if not lease:
            return
        if lease.process.poll() is None:
            lease.process.terminate()
            try:
                lease.process.wait(timeout=0.8)
            except subprocess.TimeoutExpired:
                lease.process.kill()
                lease.process.wait(timeout=1)
        self.samples.pop(lease.slot, None)
        shutil.rmtree(lease.folder, ignore_errors=True)

    def cleanup(self):
        with self.mutex:
            now = time.monotonic()
            for room, lease in list(self.leases.items()):
                if now - lease.touched > LEASE_SECONDS or lease.process.poll() is not None:
                    self.stop(room)
            self.seen = {key: val for key, val in self.seen.items() if now - val[0] < RETRY_SECONDS}

    def shutdown(self):
        with self.mutex:
            for room in list(self.leases):
                self.stop(room)

    def tune(self, room, data):
        with self.mutex:
            if not isinstance(data, dict):
                raise Problem(400, "Invalid command")
            service, request_id = data.get("serviceId"), data.get("requestId")
            if not isinstance(service, str) or not isinstance(request_id, str) or not REQUEST_ID.fullmatch(request_id):
                raise Problem(400, "Invalid command")
            self.cleanup()
            if not self.refresh():
                raise Problem(503, "Receiver offline")
            if not self.permitted(service, room):
                raise Problem(403, "Service unavailable for this room")
            key = (room, request_id)
            if key in self.seen:
                _, old_service, result = self.seen[key]
                if old_service != service:
                    raise Problem(400, "Request ID already used")
                return result
            old = self.leases.get(room)
            if old and old.service == service:
                result = {"state": "tuning", "generation": old.generation}
            else:
                occupied = {item.slot for item in self.leases.values()}
                slot = old.slot if old else next((s for s in self.hardware.slots if s not in occupied
                                                  and self.sample(s, force=True)["ch"] == "none"), None)
                if slot is None:
                    raise Problem(409, "Receiver in use")
                self.stop(room)
                generation = secrets.token_hex(16)
                folder = self.directory / generation
                folder.mkdir(mode=0o700)
                try:
                    process = self.hardware.encode(slot, service, folder)
                except Exception:
                    shutil.rmtree(folder, ignore_errors=True)
                    raise
                self.leases[room] = Lease(service, generation, secrets.token_hex(16), slot, process, folder, time.monotonic(), time.monotonic())
                result = {"state": "tuning", "generation": generation}
            self.seen[key] = time.monotonic(), service, result
            return result

    def status(self, room):
        with self.mutex:
            self.refresh()
            lease = self.leases.get(room)
            base = {"room": room, "receiverConnected": self.connected, "state": "idle" if self.connected else "offline",
                    "lock": False, "observedAt": int(time.time() * 1000)}
            if not self.connected or not lease or not self.permitted(lease.service, room):
                return base
            if lease.process.poll() is not None:
                self.stop(room)
                return {**base, "state": "idle"}
            fields = self.sample(lease.slot)
            locked = fields["lock"].lower() == "8vsb"
            manifest = lease.folder / "stream.m3u8"
            ready = manifest.exists() and time.time() - manifest.stat().st_mtime < 12
            state = "locked" if locked else ("tuning" if time.monotonic() - lease.started < 8 else "no-lock")
            result = {**base, "sourceKind": "ota", "serviceId": lease.service, "generation": lease.generation,
                      "state": state, "lock": locked, "channel": fields["ch"]}
            for metric in ("ss", "snq", "seq"):
                if fields.get(metric, "").isdigit():
                    result[metric] = int(fields[metric])
            if locked and ready:
                result["playbackUrl"] = f"{self.origin}/tv-media/{lease.generation}/{lease.media_key}/stream.m3u8"
            return result

    def media(self, generation, media_key, name):
        with self.mutex:
            for room, lease in self.leases.items():
                if lease.generation != generation or not hmac.compare_digest(media_key, lease.media_key):
                    continue
                if not self.status(room).get("playbackUrl"):
                    break
                try:
                    data = (lease.folder / name).read_bytes()
                except FileNotFoundError:
                    break
                lease.touched = time.monotonic()
                return data
        raise Problem(404, "Media unavailable")


def handler_for(bridge, token):
    expected = hashlib.sha256(("Bearer " + token).encode()).digest()

    class Handler(BaseHTTPRequestHandler):
        def log_request(self, *args):
            # The media path is a short-lived capability. Keep it out of access logs.
            pass

        def send_bytes(self, status, data, mime, media=False):
            self.send_response(status)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "private, no-store")
            if media:
                self.send_header("Access-Control-Allow-Origin", bridge.cors)
                self.send_header("Vary", "Origin")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(data)

        def dispatch(self):
            path = urlsplit(self.path).path
            if match := MEDIA.fullmatch(path):
                if self.command not in ("GET", "HEAD"):
                    raise Problem(405, "Method not allowed")
                generation, key, name = match.groups()
                data = bridge.media(generation, key, name)
                mime = "application/vnd.apple.mpegurl" if name.endswith(".m3u8") else "video/mp2t"
                self.send_bytes(200, data, mime, media=True)
                return
            if not path.startswith("/control/"):
                raise Problem(404, "Unknown endpoint")
            provided = hashlib.sha256(self.headers.get("Authorization", "").encode()).digest()
            if not hmac.compare_digest(expected, provided):
                raise Problem(401, "Unauthorized")
            match = re.fullmatch(r"/control/rooms/([a-z0-9-]{1,64})/(status|tune)", path)
            if self.command == "GET" and path == "/control/services":
                result = bridge.catalog()
            elif match and match[2] == "status" and self.command == "GET":
                result = bridge.status(match[1])
            elif match and match[2] == "tune" and self.command == "POST":
                if not self.headers.get("Content-Type", "").lower().startswith("application/json"):
                    raise Problem(415, "Expected JSON")
                if not self.headers.get("Content-Length", "").isdigit() or self.headers.get("Transfer-Encoding"):
                    raise Problem(411, "Expected Content-Length")
                size = int(self.headers["Content-Length"])
                if size > 2048:
                    raise Problem(413, "Request too large")
                try:
                    command = json.loads(self.rfile.read(size))
                except (ValueError, UnicodeError):
                    raise Problem(400, "Invalid JSON") from None
                result = bridge.tune(match[1], command)
            else:
                raise Problem(404, "Unknown endpoint")
            self.send_bytes(200, json.dumps(result).encode(), "application/json")

        def respond(self):
            try:
                self.connection.settimeout(5)
                self.dispatch()
            except Problem as error:
                self.send_bytes(error.status, json.dumps({"error": str(error)}).encode(), "application/json")
            except (OSError, ValueError, subprocess.SubprocessError):
                self.send_bytes(503, b'{"receiverConnected":false,"error":"Receiver unavailable"}', "application/json")

        do_GET = respond
        do_HEAD = respond
        do_POST = respond

    return Handler


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("config", type=Path)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--scan", action="store_true", help="Start an antenna lineup scan on the configured device, print results, then exit")
    modes.add_argument("--list", action="store_true", help="Print the physical receiver's saved lineup, then exit")
    args = parser.parse_args()
    config = json.loads(args.config.read_text())
    hardware = Hardware(config)
    if args.list or args.scan:
        print(json.dumps(hardware.scan() if args.scan else hardware.lineup(), indent=2))
        return
    token = os.environ.get("CONTROL_TOKEN", "")
    if len(token) < 32:
        raise SystemExit("Set CONTROL_TOKEN to a random secret of at least 32 characters")
    if not all(shutil.which(name) for name in ("ffmpeg", "hdhomerun_config")):
        raise SystemExit("Install ffmpeg and hdhomerun_config first")
    with tempfile.TemporaryDirectory(prefix="moviehell-hls-") as folder:
        bridge = Bridge(config, hardware, folder)
        server = ThreadingHTTPServer(("127.0.0.1", int(config.get("port", 8789))), handler_for(bridge, token))
        closing = threading.Event()

        def sweep():
            while not closing.wait(4):
                bridge.cleanup()

        threading.Thread(target=sweep, daemon=True).start()
        def request_stop(*_):
            threading.Thread(target=server.shutdown, daemon=True).start()
        signal.signal(signal.SIGTERM, request_stop)
        signal.signal(signal.SIGINT, request_stop)
        try:
            server.serve_forever()
        finally:
            closing.set()
            server.server_close()
            bridge.shutdown()


if __name__ == "__main__":
    main()
