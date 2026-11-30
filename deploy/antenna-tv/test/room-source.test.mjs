import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import worker from "../dist/worker.js";

const site = "https://cinema.example.org";
const source = "https://station.example.org/channel.m3u8?access=fixture";
const group = "/moviehell/api/tv/rooms/main/group";

function fixture(t) {
  const stored = new Map();
  const projections = new Map();
  let fetches = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    fetches++;
    const req = new Request(url, options);
    assert.equal(req.headers.get("Authorization"), null);
    if (req.url === source) {
      return new Response("#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nvideo.ts\n", {
        headers: { "Content-Type": "application/vnd.apple.mpegurl" },
      });
    }
    if (req.url === "https://station.example.org/video.ts") {
      return new Response(new Uint8Array(188).fill(0x47), { headers: { "Content-Type": "video/mp2t" } });
    }
    return new Response(null, { status: 404 });
  });
  const env = {
    GROUP_HLS_KEY: randomBytes(32).toString("base64"),
    GROUP_FEED_SETTINGS: {
      async get(key) { return stored.get(key) ?? null; },
      async put(key, value) { stored.set(key, value); },
    },
    ORIGIN: {
      async fetch(req) {
        const path = new URL(req.url).pathname;
        const admin = req.headers.get("Authorization") === "Bearer test-host";
        if (path.endsWith("/auth/me")) return Response.json({ok:true, user:{id:admin ? 1 : 2, isAdmin:admin}});
        if (path.endsWith("/rooms")) return Response.json({ok:true, rooms:[{id:"main"}, {id:"other"}]});
        const match = /\/rooms\/(main|other)\/stream$/.exec(path);
        assert.ok(match, path);
        if (req.method === "PUT") {
          assert.ok(admin);
          projections.set(match[1], (await req.json()).stream);
        }
        return Response.json({ok:true, stream:projections.get(match[1]) ?? null});
      },
    },
  };
  function request(path, method = "GET", role = "host", body) {
    return worker.fetch(new Request(site + path, {method, headers:{
      Origin:site, Authorization:"Bearer test-" + role, "Content-Type":"application/json",
    }, body:body === undefined ? undefined : JSON.stringify(body)}), {...env});
  }
  return {request, stored, projections, count:() => fetches};
}

test("only the room administrator can persist a verified source, and saving never projects it", async t => {
  const {request, stored, projections, count} = fixture(t);
  const endpoint = group + "/source";
  assert.equal((await request(group).then(r => r.json())).canConfigure, true);
  assert.equal((await request(group, "GET", "guest").then(r => r.json())).canConfigure, false);
  assert.equal((await request(endpoint, "PUT", "guest", {url:source})).status, 403);
  assert.equal(count(), 0);
  assert.equal(stored.size, 0);
  const saved = await request(endpoint, "PUT", "host", {url:source});
  assert.equal(saved.status, 200);
  const receipt = await saved.json();
  assert.doesNotMatch(JSON.stringify(receipt), /station\.example\.org|access=fixture/);
  assert.equal(typeof receipt.revision, "string");
  assert.equal(stored.size, 1);
  assert.doesNotMatch(JSON.stringify([...stored]), /station\.example\.org|access=fixture/);
  assert.equal(projections.size, 0);
  const oldValues = [...stored];
  assert.ok((await request(endpoint, "PUT", "host", {url:"https://station.example.org/offline.m3u8"})).status >= 400);
  assert.deepEqual([...stored], oldValues);
  assert.equal((await request(group.replace("/main/", "/other/")).then(r => r.json())).configured, false);
  assert.equal((await request(group, "POST", "host", {action:"start", expectedRevision:"outdated"})).status, 409);
  assert.equal(projections.size, 0);
  assert.equal((await request(group, "POST", "host", {action:"start", expectedRevision:receipt.revision})).status, 200);
  assert.equal((await request(group, "GET", "guest").then(r => r.json())).active, true);
  assert.ok((await request(endpoint, "PUT", "host", {url:source})).status >= 400);
  // A guest at a location with a stale KV miss still watches the verified source.
  stored.clear();
  const media = await request("/moviehell/antenna/group-media/main/index.m3u8", "GET", "guest");
  assert.equal(media.status, 200);
  assert.doesNotMatch(await media.text(), /station\.example\.org|access=fixture/);
  assert.equal((await request(group, "POST", "host", {action:"stop"})).status, 200);
  stored.set(...oldValues[0]);
  assert.equal((await request(group, "GET", "guest").then(r => r.json())).configured, true);
});
