import { assets } from "./assets.generated.js";
import { patchMovieHellBundle } from "./integrate.mjs";
import { handleTVApi } from "./tv-api.js";

const originModule = "/moviehell/assets/index-COfAWiBw.js";
const originDigest = "fc7c24852aa91d3f62d57f7eab5ae4a5c99ab8f3dd431c65eb6f01d7ed7d5620";
const featureBase = "/moviehell/antenna/v1/";
const stageModule = featureBase + "stage.js";
const releaseTag = "antenna-tv-20261129";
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
  return new Response(html.replace(original, 'src="' + stageModule + '"'), { status: response.status, headers });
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
    if (path.startsWith("/moviehell/api/tv/")) return handleTVApi(request, env);
    if (path.startsWith("/moviehell/antenna/api/")) {
      url.pathname = path.replace("/moviehell/antenna/api/", "/moviehell/api/tv/");
      return handleTVApi(new Request(url, request), env);
    }
    if (path.startsWith(featureBase)) {
      if (!read) return plainStatus("Method not allowed", 405);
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
    if (read && (dedicated || path === "/moviehell" || path === "/moviehell/" || path === "/moviehell/popout-stage")) {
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
