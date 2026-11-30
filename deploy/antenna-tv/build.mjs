import { mkdir, readFile, writeFile, copyFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, "dist");
await mkdir(out, { recursive: true });
const client = {};
for (const name of ["tv-panel.js", "tv-panel.css", "glass.js"]) {
  client[name] = await readFile(path.join(here, name), "utf8");
}
await writeFile(path.join(out, "assets.generated.js"), "export const assets = " + JSON.stringify(client) + ";\n");
for (const name of ["worker.js", "integrate.mjs", "tv-api.js", "group-room.mjs", "group-media.mjs", "room-feed.mjs"]) {
  await copyFile(path.join(here, name), path.join(out, name));
}
