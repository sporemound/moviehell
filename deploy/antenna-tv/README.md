# MovieHell Antenna TV

The television opens in the existing MovieHell stage at `/moviehell/antenna/`. The stage and Projection Booth both have an Antenna TV button. The host cinema supplies its room, authenticated role, program and HLS player. Returning to the screening restores the normal player.

The television opens directly onto curved 4:3 glass. Broadcast services include operator-published Internet television and cameras, the room antenna, and links to external receiver sites. The dropdown and dial let guests switch Internet services privately. Only an authorized room host can retune the shared antenna. The room program, archive film and generated test card are also available as picture sources. The glass uses the cinema's deflection map when WebGL is unavailable.

## Build and route

Run `node build.mjs` to write the four Worker modules in `dist/`. For local configuration copy `wrangler.example.toml` to `wrangler.local.toml`. Set the actual Worker name, the `ORIGIN` service binding for the incumbent cinema, and the operator-configured HTTPS `ARCHIVE_FILM_URL`. The film endpoint redirects to the archive. Only selected receiver services whose programming is cleared for every viewer of the intended room should be published. See [receiver setup](receiver/README.md) for the optional hardware path.

Set `TV_BROADCASTS` to a JSON array of public station descriptors. Each entry has a unique `id`, display `name`, `kind` (`hls` for an in-page stream or `external` for the operator's site), HTTPS `url` and `home`, and optional provider label `origin` or `audio: false` for silent cameras. Put the preferred channel first. This binding is public and must contain only URLs intended for viewers. In-page streams need browser-compatible codecs, CORS for playlists and segments, and permission from the provider to embed the program. The first-party room receiver API reports hardware status independently.

For a viewing service with its own first-party player, an `external` entry may include a `guide` array of station names, an `action` label and an access `note`. The guide opens its configured `url` in a new tab when the viewer activates the watch link. A link to `/moviehell/antenna/?service=channel_slug` selects the matching service on entry. Signing in and choosing a channel take place at the provider.

The release deliberately uses the exact cinema revision identified by its immutable public asset and SHA-256 digest in `worker.js`. `integrate.mjs` matches each edited expression exactly once. A different origin build keeps serving its original cinema shell until a tested integration is ready. All other requests, including chat connections, go to the incumbent service with the original Request.

For updates, record the active version ID, test the candidate against the pinned cinema bundle and publish a new Worker version on the existing route. Check the public cinema and antenna entrances, a guest's ability to change channels and decode frames, receiver disconnect status, archive playback, mobile controls, chat and return to screening.

## Rollback

To undo an update, redeploy the previous antenna Worker version at 100 percent on the same route. To restore the pre-television cinema, reassign `/moviehell*` to the original cinema Worker or deploy the saved pass-through version. The active route and version identifiers are in the development Space release record.
