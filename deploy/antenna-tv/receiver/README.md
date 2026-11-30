# Optional North American antenna receiver

The MovieHell release runs without this bridge and reports **Receiver offline**. This directory supplies a single-process Linux gateway for an operator with a North American HDHomeRun FLEX DUO (HDFX-2US) or FLEX QUATRO (HDFX-4US), an antenna and a persistent network connection. The gateway checks the configured device ID, scanned service number and exact guide name. Playback requires the tuner to report an 8-VSB lock and FFmpeg to produce a fresh HLS playlist for the requested generation.

## Configure the receiving site

1. Connect the antenna to the FLEX and put its Ethernet port and the Linux host on the same LAN. Reserve a stable IPv4 address for the FLEX. Select the Antenna source in the receiver’s settings. Choose which tuner slots this bridge can use.
2. Install Python 3.10 or newer, `hdhomerun_config` and FFmpeg with the MPEG-2, AC-3, libx264, AAC, yadif and HLS components. On Debian-family systems the package names are normally `python3`, `hdhomerun-config` and `ffmpeg`.
3. From this directory, copy `receiver.example.json` to `receiver.local.json`. Replace the example values for the tuner IP, device ID, reserved slots, media origin and receiver location label. Use a city or region for that label.
4. Run the following during receiver maintenance. The scan updates the FLEX’s own lineup and can temporarily occupy tuners. To read an existing scan instead, use `--list`. A receiver whose firmware does not offer the scan request can run **Detect Channels** in its own web interface before using `--list`.

```sh
python3 bridge.py receiver.local.json --scan
```

5. Populate `authorized_services` only for programming cleared for the intended viewing audience. For example, an operator controlling a test program published on virtual 8.1 with guide name OWNED could use the record below. The bridge checks the number and exact name after each lineup refresh. An empty object publishes zero stations. A change in guide name requires renewed operator review.

```json
{
  "8.1": {"guide_name": "OWNED", "rooms": ["general"]}
}
```

6. Set `CONTROL_TOKEN` in the service environment to a random secret of at least 32 characters. Use a service supervisor with a dedicated unprivileged user and process-group shutdown so FFmpeg exits with the gateway. Start the bridge and read its authorized catalog locally.

```sh
python3 bridge.py receiver.local.json
```

```sh
curl --fail -H "Authorization: Bearer ${CONTROL_TOKEN}" http://127.0.0.1:8789/control/services
```

## Connect the private relay and media host

The Python service listens only on loopback. Configure TLS at a reverse proxy in front of it. Give the control origin only `/control/*` and the media origin only `/tv-media/*`. A private outbound tunnel can carry control to the relay. Use a video-capable delivery service or your own HTTPS media host for HLS. Turn off shared caching and access logging of media capability URLs on this path. Each active generation uses a random viewing capability that expires when the lease is released or retuned. Someone who receives that URL can play it for the life of that lease. Use this version for programming cleared for that arrangement. Restricted subscriber or identity-bound playback would need per-viewer media authorization.

Copy `relay/wrangler.toml.example` to `relay/wrangler.toml` and set `CONTROL_ORIGIN`. In that directory, deploy the private relay Worker and set its `CONTROL_TOKEN` secret to the same value used on Linux. Keep the relay's public routes, workers.dev and preview URLs disabled. Add the following service binding to the Antenna TV Worker's existing configuration. Preserve the other bindings and routes.

```toml
[[services]]
binding = "TV_RECEIVER"
service = "moviehell-receiver-relay"
```

In MovieHell’s media policy, enable the **antenna-hls** delivery platform and authorize the exact hostname from `media_origin`. The web Worker enforces that policy and the existing room host permission. Set `viewer_origin` to the exact HTTPS origin that will display the picture. Browser HLS requests need CORS on both playlists and segments. The relay forwards only its own control credential.

## Verify and release

Run the hardware-independent tests from the receiver directory.

```sh
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest -v test_bridge.py
```

The tests cover changing or protected stations, two-room contention, duplicate request IDs, stale generations, lease expiry, measured lock, control authentication and scoped HLS access. For physical acceptance, tune two cleared services on different RF channels from a phone on cellular. Verify the result against the receiver, then exercise a lost antenna, a stopped bridge and a second room requesting an occupied tuner. The phone should show **Live antenna** only after a fresh decoded frame. Test the exact installation before announcing a live broadcast.

Unplugging a cable may leave RF lock intact if the antenna still couples enough signal into the receiver. For a reliable no-lock test use a scanned station that is known to be absent at test time and compare the receiver’s own reading. The bridge polls hardware on demand, keeps a small rolling HLS buffer, and releases an unwatched room after 60 seconds without a media request. On digital reception loss it withholds the HLS path. Native HLS and hls.js may buffer briefly on their own. Hardware decoding, captions, channel-change latency and interlaced programming need testing at the actual site.

To disconnect the bridge, remove only the optional TV_RECEIVER binding and publish that configuration, then stop the Linux service. No database migration is involved.

[SiliconDust HTTP tuner API](https://info.hdhomerun.com/info/http_api) · [libhdhomerun status and diagnostics](https://info.hdhomerun.com/info/hdhomerun_config) · [FFmpeg HLS documentation](https://ffmpeg.org/ffmpeg-formats.html#hls-2)
