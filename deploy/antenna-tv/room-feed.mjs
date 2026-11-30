import { groupFeedConfigured, groupFeedReady } from "./group-media.mjs";
import { readCommand, reply } from "./tv-api.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", {fatal:true});
const roomPattern = /^[a-z0-9-]{1,64}$/;
const keys = new WeakMap();
const activeTicket = Symbol("room-feed-ticket");

function storageKey(room) {
  if (!roomPattern.test(room)) throw new Error("Invalid room");
  return "room-feed:v1:" + room;
}

function distributionUrl(value, site) {
  if (typeof value !== "string" || !value || value.length > 6000 || /[\s\\\x00-\x1f\x7f]/.test(value)) return null;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    if (url.href.length > 6000 || url.protocol !== "https:" || url.port || url.username || url.password || url.hash) return null;
    if (site && host === new URL(site).hostname.toLowerCase().replace(/\.$/, "")) return null;
    if (!host.includes(".") || /^[\d.]+$/.test(host) ||
        !host.split(".").every(label => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/.test(label))) return null;
    if (/(^|\.)(localhost|local|lan|home|corp|internal|home\.arpa|invalid|test|onion)$/.test(host)) return null;
    if (host === "puffer.stanford.edu" || host.endsWith(".puffer.stanford.edu")) return null;
    for (const name of url.searchParams.keys()) {
      if (/^(?:cookie|cookies|sessionid|csrftoken)$/i.test(name)) return null;
    }
    return url.href;
  } catch { return null; }
}

export function roomFeedSetupAvailable(env) {
  return !!env.GROUP_FEED_SETTINGS && typeof env.GROUP_FEED_SETTINGS.put === "function"
    && /^[-\w+/]{43}=?$/.test(env.GROUP_HLS_KEY || "");
}

function settingsKey(env) {
  const secret = env.GROUP_HLS_KEY;
  if (typeof secret !== "string" || !/^[-\w+/]{43}=?$/.test(secret)) throw new Error("Settings key unavailable");
  const current = keys.get(env);
  if (current?.source === secret) return current.key;
  const key = (async () => {
    const raw = Uint8Array.from(atob(secret.replace(/-/g,"+").replace(/_/g,"/")), ch => ch.charCodeAt(0));
    const material = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({
      name:"HKDF", hash:"SHA-256", salt:encoder.encode("MovieHell private settings v1"),
      info:encoder.encode("stored room distribution feed")
    }, material, {name:"AES-GCM",length:256}, false, ["encrypt","decrypt"]);
  })();
  keys.set(env, {source:secret, key});
  return key;
}

async function seal(env, id, url) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({
    name:"AES-GCM", iv, additionalData:encoder.encode(id)
  }, await settingsKey(env), encoder.encode(url)));
  const packed = new Uint8Array(iv.length + cipher.length);
  packed.set(iv); packed.set(cipher, iv.length);
  return btoa(String.fromCharCode(...packed));
}

async function unseal(env, id, stored) {
  if (typeof stored !== "string" || stored.length > 8300) throw new Error("Invalid room setting");
  const bytes = Uint8Array.from(atob(stored), ch => ch.charCodeAt(0));
  return decoder.decode(await crypto.subtle.decrypt({
    name:"AES-GCM", iv:bytes.subarray(0,12), additionalData:encoder.encode(id)
  }, await settingsKey(env), bytes.subarray(12)));
}

function privateSourceEnv(env, url, ticket = null) {
  // An administrator-supplied origin never inherits another operator's token or CDN access.
  return Object.create(env, {
    GROUP_HLS_URL:{value:url}, GROUP_HLS_BEARER:{value:""}, GROUP_HLS_ORIGINS:{value:""},
    [activeTicket]:{value:ticket}
  });
}

export function roomFeedTicket(scopedEnv) {
  return scopedEnv[activeTicket] ?? null;
}

async function revision(stored) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(stored));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function roomFeedRevision(scopedEnv) {
  const ticket = roomFeedTicket(scopedEnv);
  return ticket ? revision(ticket) : null;
}

export async function withRoomFeed(env, room) {
  if (!env.GROUP_FEED_SETTINGS) return env;
  const id = storageKey(room);
  const stored = await env.GROUP_FEED_SETTINGS.get(id);
  if (stored === null) return env;
  return pinnedRoomFeed(env, room, stored);
}

// Freeze the chosen source for every viewer, including edges with an older KV cache.
export async function pinnedRoomFeed(env, room, stored) {
  try {
    const url = distributionUrl(await unseal(env, storageKey(room), stored));
    if (!url) throw new Error("Invalid room setting");
    return privateSourceEnv(env, url, stored);
  } catch {
    // A corrupt or rotated setting must not silently switch a room to the global program.
    throw new Error("Room feed settings unavailable");
  }
}

// Caller verifies the origin, room, inactivity and administrator before dispatch.
export async function saveRoomFeed(request, env, room, canSave) {
  if (request.method !== "PUT") return reply({ok:false,error:"Method not allowed."}, 405, {Allow:"PUT"});
  if (!roomPattern.test(room)) return reply({ok:false,error:"Invalid room."}, 400);
  if (!roomFeedSetupAvailable(env)) return reply({ok:false,error:"Room settings are unavailable."}, 503);
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return reply({ok:false,error:"Use application/json."}, 415);
  }
  const body = await readCommand(request, 8192);
  const site = new URL(request.url).origin;
  const url = body && Object.keys(body).length === 1 ? distributionUrl(body.url, site) : null;
  if (!url) return reply({ok:false,error:"Enter the provider’s HTTPS distribution playlist URL."}, 400);
  const scoped = privateSourceEnv(env, url);
  if (!groupFeedConfigured(scoped)) return reply({ok:false,error:"Room settings are unavailable."}, 503);
  try {
    const entry = new URL("/moviehell/antenna/group-media/" + room + "/index.m3u8", site);
    if (!await groupFeedReady(new Request(entry), scoped)) {
      return reply({ok:false,error:"Could not read the playlist and its media. The current source was kept."}, 422);
    }
    const id = storageKey(room);
    const sealed = await seal(env, id, url);
    const savedRevision = await revision(sealed);
    if (canSave && !await canSave()) return reply({ok:false,error:"End the active screening before changing its feed."}, 409);
    await env.GROUP_FEED_SETTINGS.put(id, sealed);
    return reply({ok:true,configured:true,revision:savedRevision});
  } catch {
    return reply({ok:false,error:"Could not save the room feed."}, 503);
  }
}
