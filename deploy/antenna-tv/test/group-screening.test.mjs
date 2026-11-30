import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import worker from "../dist/worker.js";

const site = "https://cinema.example.org";
const feed = "https://feed.example.org/private/index.m3u8?key=fixture";
const previous = { id: "fixture:program", name: "Prior program", platform: "mock", status: "offline" };
const api = "/moviehell/api/tv/rooms/main/group";
const media = "/moviehell/antenna/group-media/main/index.m3u8";

function fixture(t) {
  const projections = new Map([["main", previous], ["annex", previous]]);
  const writes = [];
  const provider = new Map([
    [feed, ["#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nvideo.ts?key=fixture\n", "application/vnd.apple.mpegurl"]],
    ["https://feed.example.org/private/video.ts?key=fixture", [new Uint8Array(188).fill(0x47), "video/mp2t"]],
  ]);
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const request = new Request(input, init);
    assert.equal(new URL(request.url).origin, "https://feed.example.org");
    assert.equal(request.headers.get("Authorization"), null);
    const asset = provider.get(request.url);
    return asset ? new Response(asset[0], { headers: { "Content-Type": asset[1] } })
      : new Response(null, { status: 404 });
  });
  const env = {
    GROUP_HLS_KEY: randomBytes(32).toString("base64"),
    GROUP_HLS_URL: feed,
    ORIGIN: {
      async fetch(request) {
        const resource = new URL(request.url).pathname;
        const admin = request.headers.get("Authorization") === "Bearer fixture-host";
        if (resource.endsWith("/auth/me")) return Response.json({ ok: true, user: { id: admin ? 1 : 2, isAdmin: admin } });
        if (resource.endsWith("/rooms")) return Response.json({ ok: true, rooms: [...projections.keys()].map(id => ({ id })) });
        const room = /^\/moviehell\/api\/rooms\/(main|annex)\/stream$/.exec(resource)?.[1];
        assert.ok(room, "Unexpected incumbent request: " + resource);
        if (request.method === "PUT") {
          assert.equal(admin, true);
          const { stream } = await request.json();
          projections.set(room, stream);
          writes.push(room);
        }
        return Response.json({ ok: true, stream: projections.get(room), updatedAt: writes.length });
      },
    },
  };
  const get = path => worker.fetch(new Request(site + path), env);
  const action = (name, role = "host") => worker.fetch(new Request(site + api, {
    method: "POST",
    headers: { Authorization: "Bearer fixture-" + role, "Content-Type": "application/json", Origin: site },
    body: JSON.stringify({ action: name }),
  }), env);
  return { action, get, env, provider, writes, projections };
}

test("a host can start and end a room broadcast without disclosing the feed to guests", async t => {
  const { action, get, writes, projections } = fixture(t);
  assert.equal((await get(media)).status, 404);
  assert.equal((await action("start", "guest")).status, 403);
  assert.deepEqual(writes, []);
  const started = await action("start");
  assert.equal(started.status, 200);
  assert.equal((await started.json()).active, true);
  assert.equal((await action("start")).status, 200);
  assert.deepEqual(writes, ["main"]);

  const manifest = await (await get(media)).text();
  assert.doesNotMatch(manifest, /feed\.example\.org|private\/|key=fixture/);
  const asset = manifest.split("\n").find(line => line.startsWith("/moviehell/antenna/group-media/main/a/"));
  assert.ok(asset);
  const segment = await get(asset);
  assert.equal(segment.status, 200);
  assert.equal((await segment.arrayBuffer()).byteLength, 188);
  assert.equal((await get(asset.replace("/main/", "/annex/"))).status, 404);
  assert.deepEqual(projections.get("annex"), previous);
  assert.equal((await action("stop", "guest")).status, 403);

  assert.equal((await action("stop")).status, 200);
  assert.deepEqual(projections.get("main"), previous);
  assert.deepEqual(writes, ["main", "main"]);
  assert.equal((await get(media)).status, 404);
  assert.equal((await get(asset)).status, 404);
});

test("a missing configuration or unavailable media leaves the current program in place", async t => {
  const { action, get, env, provider, writes, projections } = fixture(t);
  provider.delete("https://feed.example.org/private/video.ts?key=fixture");
  assert.equal((await action("start")).status, 503);
  delete env.GROUP_HLS_URL;
  const state = await (await get(api)).json();
  assert.equal(state.configured, false);
  assert.equal(state.active, false);
  assert.equal((await action("start")).status, 503);
  assert.equal((await get(media)).status, 503);
  assert.deepEqual(writes, []);
  assert.deepEqual(projections.get("main"), previous);
});

test("the public feed is read-only, attributed and scoped to a room without a private screening", async t => {
  const { get, action, env, writes } = fixture(t);
  const publicFeed = {
    name: "Coast camera", provider: "Example TV", credit: "Coast Observatory", audio: false,
    license: "CC BY 4.0", licenseUrl: "https://example.org/license",
    url: "https://example.org/live/master.m3u8", home: "https://example.org/camera",
  };
  env.PUBLIC_ROOM_FEED = JSON.stringify({ ...publicFeed, room: "main", privateField: "omit" });
  const state = async (path = api) => (await get(path)).json();
  assert.equal((await state()).publicFeed, undefined);
  await action("start");
  delete env.GROUP_HLS_URL;
  assert.equal((await state()).publicFeed, undefined);
  await action("stop");
  const idle = await state();
  assert.deepEqual(idle.publicFeed, publicFeed);
  assert.equal(idle.configured, false);
  assert.equal(idle.active, false);
  assert.equal((await state(api.replace("/main/", "/annex/"))).publicFeed, undefined);
  for (const invalid of ["bad json", JSON.stringify({ ...publicFeed, room: "main", url: "https://user:pass@example.org/" })]) {
    env.PUBLIC_ROOM_FEED = invalid;
    assert.equal((await state()).publicFeed, undefined);
  }
  assert.deepEqual(writes, ["main", "main"]);
});
