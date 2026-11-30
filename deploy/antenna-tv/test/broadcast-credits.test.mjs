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
