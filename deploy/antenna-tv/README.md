# MovieHell Antenna TV

The television opens in the existing MovieHell stage at `/moviehell/antenna/`. The stage and Projection Booth both have an Antenna TV button. The host cinema supplies its room, authenticated role, program and HLS player. Returning to the screening restores the normal player.

The television opens directly onto curved 4:3 glass. Broadcast services include operator-published Internet television and cameras, the room antenna, and links to external receiver sites. The dropdown and dial let guests switch Internet services privately. Only an authorized room host can retune the shared antenna. The room program, archive film and generated test card are also available as picture sources. The glass uses the cinema's deflection map when WebGL is unavailable.

## Build and route

Run `node build.mjs` to write the Worker modules in `dist/`. For local configuration copy `wrangler.example.toml` to `wrangler.local.toml`. Set the actual Worker name, the `ORIGIN` service binding for the incumbent cinema, and the operator-configured HTTPS `ARCHIVE_FILM_URL`. The film endpoint redirects to the archive. Only selected receiver services whose programming is cleared for every viewer of the intended room should be published. See [receiver setup](receiver/README.md) for the optional hardware path.

Set `TV_BROADCASTS` to a JSON array of public station descriptors. Each entry has a unique `id`, display `name`, `kind` (`hls` for an in-page stream or `external` for the operator's site), HTTPS `url` and `home`, and optional provider label `origin` or `audio: false` for silent cameras. Put the preferred channel first. This binding is public and must contain only URLs intended for viewers. In-page streams need browser-compatible codecs, CORS for playlists and segments, and permission from the provider to embed the program. The first-party room receiver API reports hardware status independently.

For a large catalog, store additional public JSON arrays in `TV_BROADCASTS_2`, `TV_BROADCASTS_3`, and so on. Each array must fit in one Worker text binding. The Worker reads the parts in numerical order. The first entry with a given ID takes precedence.

For each camera, set `kind` to `hls`, `category` to `livecam`, and `region` to a short geographic name. The tuner lists cameras by region in catalog order. The cinema's **Live cameras** button and the `service=livecams` link open the directory on the first camera. A link with the individual camera ID selects that camera and retains the room specified by `room`. Choosing a camera updates only the viewer's player.

For a licensed HLS station, set `origin` to the provider name, `credit` to the creator's attribution, `license` to the published license name, `licenseUrl` to its public HTTPS link, and `home` to the original broadcast page. The tuner displays these credits beside the picture and identifies MovieHell's CRT effects when applied. Audio is enabled unless `audio` is false. The room link `/moviehell/antenna/?service=<id>&room=general` selects the station alongside the room chat.

For a viewing service with its own first-party player, an `external` entry may include a `guide` array of station names, an `action` label and an access `note`. The guide opens its configured `url` in a new tab when the viewer activates the watch link. A link to `/moviehell/antenna/?service=channel_slug` selects the matching service on entry. Signing in and choosing a channel take place at the provider.

## Group screening

`/moviehell/antenna/?service=group-screening` opens the room's group controls. Sharing the URL with `&room=<room-id>` brings viewers into that room. Set `groupScreening: true` on an external guide entry to add a group screening button beside its personal viewing link. The group player takes a standard HTTPS HLS distribution feed. For a new installation, set these values on the **antenna Worker** in Cloudflare Settings → Variables and Secrets. Keep private values out of the broadcast catalog and version control.

| Setting | Purpose |
| --- | --- |
| `PUBLIC_ROOM_FEED` | Optional public JSON descriptor for one room. Supply `room`, `name`, `provider`, `credit`, `home`, `license`, `licenseUrl`, `url` and optional `audio`. Its three URLs must use HTTPS. |
| `GROUP_HLS_URL` | Secret containing the operator's HLS master or media playlist URL. |
| `GROUP_HLS_KEY` | Secret containing 32 random bytes in base64 or base64url. Provision once and retain it across releases. |
| `GROUP_HLS_BEARER` | Optional secret for a feed that requires a bearer token. Sent only to the origin of the configured playlist. |
| `GROUP_HLS_ORIGINS` | Optional JSON array of additional exact HTTPS CDN origins used by the feed or its redirects. Use a secret for confidential hostnames. |

An administrator selects a room and starts the screening. The Worker checks that the feed serves a playlist and media before replacing the room program. Room updates reach connected viewers through the cinema's existing room events. Late arrivals load the active program. Each player follows the live HLS feed with its own playback buffer. Guests can watch in an active public room. Each viewer controls their own volume.

A room with a public feed plays it directly from the broadcaster when guests open the shared tuner link. Guests join the existing cinema chat and follow the same live broadcast. Joining does not write to the room program. Only use a public URL intended for viewers and supply attribution for the licensed feed. A configured private input takes precedence, including while it is waiting for an administrator to start playback.

The room state and playlists sent to viewers contain MovieHell playback paths. The Worker holds the upstream URL and credentials and rewrites media references to opaque, room-specific URLs. Full-segment HLS is supported, including MPEG-TS, fMP4, and ordinary AES-128 HLS. Personal viewing accounts, provider web players and DRM sessions are separate delivery mechanisms.

Ending the screening restores the prior room program. An empty prior selection or an unavailable restore key returns the cinema to its generated standby card. End active screenings before rolling back the Worker so room selections are restored. A missing source leaves the controls available and the existing cinema program in place.

Administrators can also select **Connect group feed** in an idle room. The form accepts a provider-issued HTTPS HLS distribution URL and checks its playlist and media before saving. This room-specific input uses a single HTTPS origin and can include a provider-issued signed URL. It retains the site's existing global configuration as a fallback for other rooms. The per-room input never inherits the global feed's bearer token or CDN permissions.

Bind the Worker's `GROUP_FEED_SETTINGS` to a KV namespace to enable the form. Keep `GROUP_HLS_KEY` across deployments. The Worker encrypts each room's settings and verifies administrator access before saving. Selecting **Start group screening** pins the chosen source to the room; guests and later arrivals continue watching after the administrator closes their browser. If a provider changes its URL, use **Change group feed** while the room is idle. Ending a screening stops playback and retains the saved room settings. Before rolling back this feature, end screenings using per-room sources.

After building, use `node --test test/*.test.mjs` to exercise room authorization, configuration persistence, media delivery and program restoration with synthetic inputs.

The release deliberately uses the exact cinema revision identified by its immutable public asset and SHA-256 digest in `worker.js`. `integrate.mjs` matches each edited expression exactly once. A different origin build keeps serving its original cinema shell until a tested integration is ready. All other requests, including chat connections, go to the incumbent service with the original Request.

For updates, record the active version ID, test the candidate against the pinned cinema bundle and publish a new Worker version on the existing route. Check the public cinema and antenna entrances, a guest's ability to change channels and decode frames, receiver disconnect status, archive playback, mobile controls, chat and return to screening.

## Rollback

To undo an update, redeploy the previous antenna Worker version at 100 percent on the same route. To restore the pre-television cinema, reassign `/moviehell*` to the original cinema Worker or deploy the saved pass-through version. The active route and version identifiers are in the development Space release record.
