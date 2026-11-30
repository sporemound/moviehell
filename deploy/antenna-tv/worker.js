import { assets } from "./assets.generated.js";
import { patchMovieHellBundle } from "./integrate.mjs";
import { handleTVApi } from "./tv-api.js";
import { groupRoomAPI, groupRoomMedia, groupRoomSource } from "./group-room.mjs";

const originModule = "/moviehell/assets/index-COfAWiBw.js";
const originDigest = "fc7c24852aa91d3f62d57f7eab5ae4a5c99ab8f3dd431c65eb6f01d7ed7d5620";
const featureBase = "/moviehell/antenna/v1/";
const stageModule = featureBase + "stage.js";
const releaseTag = "moviehell-live-camera-directory-20261129";
let stageSource;

function publicAsset(request, body, type) {
  return new Response(request.method === "HEAD" ? null : body, {
    headers: {
      "Content-Type": type + "; charset=utf-8",
      "Cache-Control": "public, max-age=0, must-revalidate",
      "X-Content-Type-Options": "nosniff",
      "X-MovieHell-Release": releaseTag
    }
  });
}

async function loadStage(env, siteUrl) {
  const response = await env.ORIGIN.fetch(new URL(originModule, siteUrl).href);
  if (!response.ok) throw new Error("Cinema module unavailable");
  const bytes = await response.arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hex = Array.from(hash, b => b.toString(16).padStart(2, "0")).join("");
  if (hex !== originDigest) throw new Error("Cinema revision changed");
  return patchMovieHellBundle(new TextDecoder().decode(bytes));
}

async function testedStage(env, siteUrl) {
  if (stageSource) return stageSource;
  // Only share a finished string. Worker I/O belongs to the current request.
  const built = await loadStage(env, siteUrl);
  stageSource = built;
  return built;
}

function plainStatus(message, status) {
  return new Response(message, { status, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" } });
}

function publicHttps(value) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function broadcastModule(env) {
  // A single Workers text binding holds at most 5 KB. Numbered parts are
  // independent JSON arrays so that removing or replacing one is reversible.
  const extra = Object.keys(env).filter(key => /^TV_BROADCASTS_(?:[2-9]|[1-9][0-9]+)$/.test(key))
    .sort((a, b) => a.localeCompare(b, "en", {numeric: true}));
  const entries = ["TV_BROADCASTS", ...extra].flatMap(key => {
    try {
      const part = JSON.parse(env[key]);
      return Array.isArray(part) ? part : [];
    } catch { return []; }
  });
  const stations = [];
  const ids = new Set();
  for (const entry of entries) {
    if (!entry || typeof entry.id !== "string" || !/^[a-z0-9-]+$/.test(entry.id) || ids.has(entry.id)) continue;
    if (typeof entry.name !== "string" || !entry.name.trim() || !["hls", "external"].includes(entry.kind)) continue;
    if (!publicHttps(entry.url) || !publicHttps(entry.home)) continue;
    ids.add(entry.id);
    const { id, name, kind, url, home } = entry;
    const station = { id, name, kind, url, home,
      origin: typeof entry.origin === "string" ? entry.origin : new URL(home).hostname,
      audio: entry.audio !== false };
    if (kind === "hls" && entry.category === "livecam" && typeof entry.region === "string" && entry.region.trim()) {
      station.category = "livecam";
      station.region = entry.region.trim();
    }
    if (kind === "hls" && [entry.origin, entry.credit, entry.license].every(value => typeof value === "string" && value.trim())
      && publicHttps(entry.licenseUrl)) {
      station.credit = entry.credit;
      station.license = entry.license;
      station.licenseUrl = entry.licenseUrl;
    }
    if (kind === "external" && entry.groupScreening === true) station.groupScreening = true;
    if (kind === "external" && Array.isArray(entry.guide)) {
      const guide = entry.guide.filter(s => typeof s === "string" && s.trim()).slice(0, 32);
      if (guide.length) {
        station.guide = guide;
        if (typeof entry.action === "string") station.action = entry.action;
        if (typeof entry.note === "string") station.note = entry.note;
      }
    }
    stations.push(station);
  }
  return "export const BROADCASTS = " + JSON.stringify(stations) + ";\n";
}

async function cinemaShell(request, env, dedicated) {
  const url = new URL(request.url);
  if (dedicated) url.pathname = "/moviehell/";
  // Cached origin HTML may carry an ETag for the unmodified shell.
  const upstream = new Request(url, request);
  upstream.headers.delete("If-None-Match");
  upstream.headers.delete("If-Modified-Since");
  const response = await env.ORIGIN.fetch(upstream);
  if (!response.ok || !response.headers.get("Content-Type")?.startsWith("text/html")) return response;
  const html = await response.text();
  const original = 'src="' + originModule + '"';
  const headers = new Headers(response.headers);
  for (const name of ["Content-Length", "Content-Encoding", "ETag", "Last-Modified"]) headers.delete(name);
  headers.set("Cache-Control", "no-store");
  if (!html.includes(original)) {
    // A new upstream cinema build always takes precedence.
    return new Response(html, { status: response.status, headers });
  }
  try {
    await testedStage(env, request.url);
  } catch {
    return dedicated ? plainStatus("Antenna TV is unavailable while the cinema is updating.", 503) : new Response(html, { status: response.status, headers });
  }
  headers.set("X-MovieHell-Release", releaseTag);
  const shell = html.replace(original, 'src="' + stageModule + '"')
    .replace('</head>', '<link rel="stylesheet" href="' + featureBase + 'tv-panel.css"></head>');
  return new Response(shell, { status: response.status, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const read = request.method === "GET" || request.method === "HEAD";
    if (path === "/moviehell/antenna/media/rca-film") {
      if (!read) return plainStatus("Method not allowed", 405);
      let target;
      try { target = new URL(env.ARCHIVE_FILM_URL); } catch { return plainStatus("Archive source unavailable", 503); }
      if (target.protocol !== "https:" || target.username || target.password) return plainStatus("Archive source unavailable", 503);
      return new Response(null, {status: 302, headers: {Location: target.href, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}});
    }
    const group = /^\/moviehell\/api\/tv\/rooms\/([a-z0-9-]{1,64})\/group(\/source)?\/?$/.exec(path);
    if (group) return group[2] ? groupRoomSource(request, env, group[1]) : groupRoomAPI(request, env, group[1]);
    if (path.startsWith("/moviehell/antenna/group-media/")) {
      const media = /^\/moviehell\/antenna\/group-media\/([a-z0-9-]{1,64})\/(?:index\.m3u8|a\/[A-Za-z0-9_-]+)$/.exec(path);
      return media ? groupRoomMedia(request, env, media[1]) : plainStatus("Media not found", 404);
    }
    if (path.startsWith("/moviehell/api/tv/")) return handleTVApi(request, env);
    if (path.startsWith("/moviehell/antenna/api/")) {
      url.pathname = path.replace("/moviehell/antenna/api/", "/moviehell/api/tv/");
      return handleTVApi(new Request(url, request), env);
    }
    if (path.startsWith(featureBase)) {
      if (!read) return plainStatus("Method not allowed", 405);
      if (path === featureBase + "broadcasts.js") {
        return publicAsset(request, broadcastModule(env), "text/javascript");
      }
      if (path === stageModule) {
        try {
          return publicAsset(request, await testedStage(env, request.url), "text/javascript");
        } catch {
          return plainStatus("Cinema module unavailable", 503);
        }
      }
      const name = path.slice(featureBase.length);
      if (!Object.hasOwn(assets, name)) return plainStatus("Asset not found", 404);
      return publicAsset(request, assets[name], name.endsWith(".css") ? "text/css" : "text/javascript");
    }
    const dedicated = path === "/moviehell/antenna" || path === "/moviehell/antenna/";
    const cinemaPage = /^\/moviehell(?:\/(?:mod|admin|faq|popout-stage))?\/?$/.test(path);
    if (read && (dedicated || cinemaPage)) {
      if (request.method === "HEAD") {
        const head = new Request(request, { method: "GET" });
        const response = await cinemaShell(head, env, dedicated);
        return new Response(null, { status: response.status, headers: response.headers });
      }
      return cinemaShell(request, env, dedicated);
    }
    return env.ORIGIN.fetch(request);
  }
};
