# MovieHell Antenna TV

The television opens in the existing MovieHell stage at `/moviehell/antenna/`. The stage and Projection Booth both have an Antenna TV button. The host cinema supplies its room, authenticated role, program and HLS player. Returning to the screening restores the normal player.

The RCA cabinet uses the existing television exhibit's photograph, credits and deflection map. The viewer can choose a generated card, the room's supported HLS program, the archival RCA film or the receiver. RF status requires an optional receiver service. Keep the original museum credit and license with any redistribution of the cabinet art.

## Build and route

Run `node build.mjs` to write the four Worker modules in `dist/`. For local configuration copy `wrangler.example.toml` to `wrangler.local.toml`. Set the actual Worker name, the `ORIGIN` service binding for the incumbent cinema, and the operator-configured HTTPS `ARCHIVE_FILM_URL`. The film endpoint redirects to the archive. Only selected receiver services whose programming is cleared for every viewer of the intended room should be published. See [receiver setup](receiver/README.md) for the optional hardware path.

The release deliberately uses the exact cinema revision identified by its immutable public asset and SHA-256 digest in `worker.js`. `integrate.mjs` matches each edited expression exactly once. A different origin build keeps serving its original cinema shell until a tested integration is ready. All other requests, including chat connections, go to the incumbent service with the original Request.

To qualify an update, publish it on the narrow `/moviehell/antenna*` route first. Check the existing cinema, the new route, chat, source switching, archive playback, receiver disconnect state, full cabinet on a small screen and returning to the screening. Then switch the existing path route `/moviehell*` to the qualified Worker. After cutover remove the temporary narrower route. Keep the separate existing API alias pointed at its incumbent service.

## Rollback

Reassign the same `/moviehell*` route to its original cinema Worker. If a preview route is still in use, remove it or restore its original mapping too. Alternatively deploy the saved pass-through version of the antenna Worker at 100 percent. The release introduces no database migrations. The active account's exact route and version identifiers are in the development Space release record.
