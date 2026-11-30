import test from "node:test";
import assert from "node:assert/strict";
import worker from "../dist/worker.js";

test("the station catalog exposes the complete public credit for an attributed HLS channel", async () => {
  const station = { id: "coast-tv", name: "Coast TV", kind: "hls", audio: true,
    origin: "Coast Studio", url: "https://example.org/tv/master.m3u8", home: "https://example.org/tv",
    credit: "Community channel", license: "CC BY-SA", licenseUrl: "https://example.org/tv/license" };
  const env = { TV_BROADCASTS: JSON.stringify([station]) };
  const response = await worker.fetch(new Request("https://cinema.example.org/moviehell/antenna/v1/broadcasts.js"), env);
  assert.equal(response.status, 200);
  const { BROADCASTS } = await import("data:text/javascript," + encodeURIComponent(await response.text()));
  assert.deepEqual(BROADCASTS, [station]);
});

test("the catalog exposes camera regions only for labeled, playable camera feeds", async () => {
  const source = { id:"coast", name:"Coast", kind:"hls", url:"https://example.org/live.m3u8", home:"https://example.org/camera" };
  const env = { TV_BROADCASTS: JSON.stringify([
    {...source, category:"livecam", region:" North "},
    {...source, id:"station", region:"South"},
    {...source, id:"link", kind:"external", category:"livecam", region:"North"},
  ]) };
  const response = await worker.fetch(new Request("https://cinema.example.org/moviehell/antenna/v1/broadcasts.js"), env);
  const { BROADCASTS } = await import("data:text/javascript," + encodeURIComponent(await response.text()));
  assert.deepEqual(BROADCASTS.map(s => [s.id, s.category, s.region]), [
    ["coast", "livecam", "North"], ["station", undefined, undefined], ["link", undefined, undefined],
  ]);
});

test("numbered catalog parts combine in numeric order and keep the first valid entry for an ID", async () => {
  const camera = { name:"Coast", kind:"hls", url:"https://example.org/live.m3u8", home:"https://example.org/camera",
    category:"livecam", region:"North" };
  const part = (...ids) => JSON.stringify(ids.map(id => ({...camera, id})));
  const env = {
    TV_BROADCASTS_10: part("lake"), TV_BROADCASTS_4: "invalid",
    TV_BROADCASTS: part("coast"), TV_BROADCASTS_2: part("pier", "coast"),
    GROUP_HLS_URL: "https://example.org/private",
  };
  const response = await worker.fetch(new Request("https://cinema.example.org/moviehell/antenna/v1/broadcasts.js"), env);
  const { BROADCASTS } = await import("data:text/javascript," + encodeURIComponent(await response.text()));
  assert.deepEqual(BROADCASTS.map(s => s.id), ["coast", "pier", "lake"]);
});
