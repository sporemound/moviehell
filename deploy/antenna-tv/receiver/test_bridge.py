from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

from bridge import Bridge, Hardware, LEASE_SECONDS, Problem, handler_for


class Job:
    def __init__(self):
        self.dead = False

    def poll(self):
        return 0 if self.dead else None

    def terminate(self):
        self.dead = True

    def wait(self, timeout):
        return 0


class Receiver:
    slots = [0]

    def __init__(self):
        self.names = {"8.1": "OWNED", "9.2": "SECOND", "5.1": "OTHER"}
        self.lock = "8vsb"
        self.started = []

    def lineup(self):
        return self.names

    def sample(self, slot):
        return {"ch": "none", "lock": self.lock}

    def encode(self, slot, service, folder):
        self.started.append((slot, service))
        (folder / "stream.m3u8").write_text("#EXTM3U\n")
        (folder / "s000000.ts").write_bytes(b"test")
        return Job()


class Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.hardware = Receiver()
        self.cfg = {
            "tuner_ip": "192.0.2.20", "device_id": "12345678", "tuner_slots": [0],
            "viewer_origin": "https://cinema.example.org", "media_origin": "https://media.example.org",
            "receiver_label": "Test bench", "authorized_services": {
                "8.1": {"guide_name": "OWNED", "rooms": ["general", "second"]},
                "9.2": {"guide_name": "SECOND", "rooms": ["general"]},
            },
        }
        self.b = Bridge(self.cfg, self.hardware, Path(self.tmp.name))
        self.addCleanup(self.b.shutdown)

    def tune(self, room="general", station="8.1", request="one"):
        return self.b.tune(room, {"serviceId": station, "requestId": request})

    def test_catalog_matching_drm_filter(self):
        hw = Hardware(self.cfg)
        def read(path):
            if path == "/discover.json":
                return {"DeviceID": "12345678", "ModelNumber": "HDFX-2US", "TunerCount": 2}
            return [{"GuideNumber": "8.1", "GuideName": "OWNED"},
                    {"GuideNumber": "9.1", "GuideName": "Protected", "Tags": "favorite,drm"},
                    {"GuideNumber": "5.1", "GuideName": "Protected", "DRM": 1}]
        with patch.object(hw, "read_json", side_effect=read):
            self.assertEqual(hw.lineup(), {"8.1": "OWNED"})
        self.hardware.names["8.1"] = "CHANGED"
        self.assertEqual([r["id"] for r in self.b.catalog()["services"]], ["9.2"])

    def test_lease_generation_and_dedup(self):
        self.assertEqual(self.tune(), self.tune())
        self.assertEqual(self.hardware.started, [(0, "8.1")])
        with self.assertRaises(Problem) as error:
            self.tune("second")
        self.assertEqual(error.exception.status, 409)
        first = self.b.leases["general"]
        self.assertEqual(self.b.media(first.generation, first.media_key, "s000000.ts"), b"test")
        with self.assertRaises(Problem):
            self.b.media(first.generation, "wrong", "s000000.ts")
        self.tune(station="9.2", request="two")
        self.assertNotEqual(self.b.leases["general"].generation, first.generation)
        self.assertTrue(first.process.dead)
        with self.assertRaises(Problem):
            self.b.media(first.generation, first.media_key, "s000000.ts")
        self.assertEqual(self.tune()["generation"], first.generation)
        self.assertEqual(self.b.leases["general"].service, "9.2")
        self.b.leases["general"].touched -= LEASE_SECONDS + 1
        self.b.cleanup()
        self.assertFalse(self.b.leases)
        self.assertFalse(any(Path(self.tmp.name).iterdir()))

    def test_no_lock_no_playback_and_rights(self):
        self.assertEqual(self.b.status("general")["state"], "idle")
        with self.assertRaises(Problem):
            self.tune("other")
        self.hardware.lock = "qam256"
        self.tune()
        status = self.b.status("general")
        self.assertFalse(status["lock"])
        self.assertNotIn("playbackUrl", status)
        lease = self.b.leases["general"]
        with self.assertRaises(Problem):
            self.b.media(lease.generation, lease.media_key, "s000000.ts")
        self.hardware.lock = "8vsb"
        self.b.samples.clear()
        self.assertTrue(self.b.status("general")["lock"])
        with patch.object(self.hardware, "lineup", side_effect=OSError()):
            self.b.catalog_time = float("-inf")
            self.assertFalse(self.b.catalog()["receiverConnected"])
            self.assertFalse(self.b.status("general")["lock"])

    def test_private_http_interface(self):
        secret = "x" * 32
        with ThreadingHTTPServer(("127.0.0.1", 0), handler_for(self.b, secret)) as server:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                def call(method, path, body=None, auth=True):
                    connection = HTTPConnection("127.0.0.1", server.server_port, timeout=2)
                    headers = {"Content-Type": "application/json"}
                    if auth:
                        headers["Authorization"] = "Bearer " + secret
                    connection.request(method, path, body, headers)
                    response = connection.getresponse()
                    data = response.read()
                    connection.close()
                    return response, data
                self.assertEqual(call("GET", "/control/services", auth=False)[0].status, 401)
                self.assertEqual(call("GET", "/control/services")[0].status, 200)
                self.assertEqual(call("POST", "/control/rooms/general/tune", "{")[0].status, 400)
                command = json.dumps({"serviceId": "8.1", "requestId": "abc"})
                self.assertEqual(call("POST", "/control/rooms/general/tune", command)[0].status, 200)
                status = json.loads(call("GET", "/control/rooms/general/status")[1])
                path = status["playbackUrl"].removeprefix(self.cfg["media_origin"])
                media, body = call("GET", path, auth=False)
                self.assertEqual(body, b"#EXTM3U\n")
                self.assertEqual(media.getheader("Access-Control-Allow-Origin"), self.cfg["viewer_origin"])
                self.assertEqual(call("GET", path.replace("stream.m3u8", "../bridge.py"), auth=False)[0].status, 404)
            finally:
                server.shutdown()
                thread.join(2)


if __name__ == "__main__":
    unittest.main()
