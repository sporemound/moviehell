// The operator supplies a distribution feed. Browser requests can only follow
// media references issued by its playlists, inside the selected screening room.
const base = "/moviehell/antenna/group-media/";
const roomName = /^[a-z0-9-]{1,64}$/;
const encode = new TextEncoder();
const decode = new TextDecoder();
const commonHeaders = {
  "Cache-Control": "private, no-store",
  "Content-Security-Policy": "default-src 'none'; sandbox",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

function fail() { throw new Error("Screening source unavailable"); }

function unbase64(text) {
  if (typeof text !== "string" || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(text)) fail();
  return Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
}
function base64(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/, "");
}
function secretBytes(env) {
  if (!/^[-\w+/]{43}=?$/.test(env.GROUP_HLS_KEY || "")) fail();
  const raw = unbase64(env.GROUP_HLS_KEY);
  if (raw.length !== 32) fail();
  return raw;
}
function httpsTarget(value, from) {
  if (typeof value !== "string" || value.length > 6000 || /[\x00-\x1f\x7f]/.test(value)) fail();
  const url = new URL(value, from);
  const host = url.hostname;
  if (url.href.length > 6000 || url.protocol !== "https:" || url.username || url.password || !host.includes(".") ||
      /^[\d.]+$/.test(host) || host.includes(":") || /\.(localhost|local|internal|home\.arpa)\.?$/i.test(host)) fail();
  url.hash = "";
  return url;
}
function config(env) {
  const root = httpsTarget(env.GROUP_HLS_URL);
  const origins = new Set([root.origin]);
  const extra = env.GROUP_HLS_ORIGINS ? JSON.parse(env.GROUP_HLS_ORIGINS) : [];
  if (!Array.isArray(extra)) fail();
  for (const name of extra) {
    const url = httpsTarget(name);
    if (url.pathname !== "/" || url.search) fail();
    origins.add(url.origin);
  }
  return { root, origins };
}
export function groupFeedConfigured(env) {
  try { config(env); secretBytes(env); return true; } catch { return false; }
}

const keyCache = new WeakMap();
function keysFor(env) {
  const saved = keyCache.get(env);
  if (saved && saved.source === env.GROUP_HLS_KEY) return saved.keys;
  const keys = (async () => {
    const material = await crypto.subtle.importKey("raw", secretBytes(env), "HKDF", false, ["deriveKey"]);
    const derive = (purpose, algorithm, usages) => crypto.subtle.deriveKey({
      name:"HKDF", hash:"SHA-256", salt:encode.encode("MovieHell group media v1"), info:encode.encode(purpose)
    }, material, algorithm, false, usages);
    const [aes, mac] = await Promise.all([
      derive("locators and room resume", {name:"AES-GCM",length:256}, ["encrypt","decrypt"]),
      derive("stable HLS resource identifiers", {name:"HMAC",hash:"SHA-256",length:256}, ["sign"])
    ]);
    return {aes, mac};
  })();
  keyCache.set(env,{source:env.GROUP_HLS_KEY, keys});
  return keys;
}
function scope(purpose, room, feed = "") {
  if (!roomName.test(room)) fail();
  return JSON.stringify([purpose,room,feed]);
}
async function seal(env, context, value, stable = false) {
  const keys = await keysFor(env);
  const bytes = encode.encode(JSON.stringify(value));
  if (bytes.length > 32000) fail();
  // Equal URLs must keep equal identifiers as a live byte-range playlist rolls.
  // Derive the nonce from the complete scoped plaintext using a separate key.
  const iv = stable
    ? new Uint8Array(await crypto.subtle.sign("HMAC", keys.mac, encode.encode(JSON.stringify([context,value])))).slice(0,12)
    : crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:encode.encode(context)}, keys.aes, bytes);
  const packed = new Uint8Array(iv.length + cipher.byteLength);
  packed.set(iv); packed.set(new Uint8Array(cipher),iv.length);
  return base64(packed);
}
async function open(env, context, ticket) {
  if (typeof ticket !== "string" || ticket.length > 43000) fail();
  const packed = unbase64(ticket);
  if (packed.length < 30 || base64(packed) !== ticket) fail();
  const {aes} = await keysFor(env);
  const bytes = await crypto.subtle.decrypt({
    name:"AES-GCM", iv:packed.subarray(0,12), additionalData:encode.encode(context)
  }, aes, packed.subarray(12));
  return JSON.parse(decode.decode(bytes));
}
export function sealResume(env, room, priorStream) {
  return seal(env, scope("resume",room), priorStream);
}
export function openResume(env, room, ticket) {
  return open(env, scope("resume",room), ticket);
}

function allowed(cfg, value, from) {
  const url = httpsTarget(value, from);
  if (!cfg.origins.has(url.origin)) fail();
  return url;
}
async function getUpstream(request, env, cfg, initial, playlist, deadline) {
  let url = initial;
  const signal = deadline || (playlist ? AbortSignal.timeout(12000) : undefined);
  for (let redirects = 0; redirects <= 4; ++redirects) {
    const headers = new Headers({"Accept-Encoding":"identity"});
    const byteRange = request.headers.get("Range");
    if (!playlist && byteRange) {
      if (!/^bytes=(?:\d+-\d*|-\d+)$/.test(byteRange)) fail();
      headers.set("Range", byteRange);
    }
    if (url.origin === cfg.root.origin && env.GROUP_HLS_BEARER) {
      headers.set("Authorization", "Bearer " + env.GROUP_HLS_BEARER);
    }
    const response = await fetch(url.href, {
      method: playlist ? "GET" : request.method, headers, redirect:"manual",
      signal,
      cache:"no-store",
    });
    if (![301,302,303,307,308].includes(response.status)) return {url,response};
    const destination = response.headers.get("Location");
    await response.body?.cancel();
    if (!destination) fail();
    url = allowed(cfg,destination,url);
  }
  fail();
}

async function boundedText(response) {
  const reader = response.body?.getReader();
  if (!reader) fail();
  const decoder = new TextDecoder();
  let size = 0, text = "";
  for (;;) {
    const {done,value} = await reader.read();
    if (done) return text + decoder.decode();
    size += value.length;
    if (size > 1024 * 1024) { await reader.cancel(); fail(); }
    text += decoder.decode(value,{stream:true});
  }
}

// These HLS tags carry only sequence, timing or layout information. Tags
// carrying provider-specific metadata, including session data, stay private.
const plainTags = new Set([
  "#EXT-X-VERSION", "#EXT-X-TARGETDURATION", "#EXT-X-MEDIA-SEQUENCE",
  "#EXT-X-DISCONTINUITY-SEQUENCE", "#EXT-X-ENDLIST", "#EXT-X-PLAYLIST-TYPE",
  "#EXT-X-I-FRAMES-ONLY", "#EXT-X-INDEPENDENT-SEGMENTS", "#EXT-X-DISCONTINUITY",
  "#EXT-X-PROGRAM-DATE-TIME", "#EXT-X-BYTERANGE", "#EXT-X-GAP", "#EXT-X-BITRATE",
  "#EXT-X-START", "#EXT-X-ALLOW-CACHE",
]);
const uriTags = new Set(["#EXT-X-MEDIA","#EXT-X-I-FRAME-STREAM-INF","#EXT-X-KEY","#EXT-X-MAP","#EXT-X-SESSION-KEY"]);
const subPlaylistTags = new Set(["#EXT-X-MEDIA","#EXT-X-I-FRAME-STREAM-INF"]);

async function rewritten(env, cfg, room, upstream, response) {
  const lines = (await boundedText(response)).replace(/^\uFEFF/,"").split(/\r?\n/);
  if (lines.length > 16000 || lines.shift()?.trim() !== "#EXTM3U") fail();
  const context = scope("media",room,cfg.root.href);
  const memo = new Map(), output = ["#EXTM3U"];
  function reference(raw, playlist) {
    if (raw.includes("{$")) fail(); // Substitution is deliberately unsupported.
    const url = allowed(cfg,raw,upstream);
    const value = [playlist ? "playlist" : "asset",url.href];
    const id = JSON.stringify(value);
    if (!memo.has(id)) memo.set(id, seal(env,context,value,true).then(t => base + room + "/a/" + t));
    return memo.get(id);
  }
  let variant = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (!line.startsWith("#")) {
      output.push(await reference(line,variant));
      variant = false;
      continue;
    }
    const tag = line.split(":",1)[0];
    if (tag === "#EXT-X-DEFINE") fail();
    if (tag === "#EXTINF") { output.push(line.split(",",1)[0] + ","); continue; }
    if (tag === "#EXT-X-STREAM-INF") {
      if (/https?:\/\//i.test(line)) fail();
      variant = true; output.push(line); continue;
    }
    if (plainTags.has(tag)) {
      if (/https?:\/\//i.test(line)) fail();
      output.push(line); continue;
    }
    if (!uriTags.has(tag)) continue;
    if (tag.endsWith("KEY") && (!/(?:[:,])METHOD=(?:NONE|AES-128)(?:,|$)/.test(line) ||
        /(?:[:,])KEYFORMAT=/.test(line) && !/(?:[:,])KEYFORMAT="identity"(?:,|$)/.test(line))) fail();
    const uri = /([,:])URI="([^"]+)"/.exec(line);
    if (!uri && /[,:]URI=/.test(line)) fail();
    let result = line;
    if (uri) {
      const target = await reference(uri[2],subPlaylistTags.has(tag));
      result = line.slice(0,uri.index) + uri[1] + 'URI="' + target + '"' + line.slice(uri.index+uri[0].length);
    }
    if (/https?:\/\//i.test(result)) fail();
    output.push(result);
  }
  return output.join("\n") + "\n";
}

function reply(request, status, message, extra = {}) {
  return new Response(request.method === "HEAD" ? null : message, {
    status, headers:{...commonHeaders,"Content-Type":"text/plain; charset=utf-8",...extra},
  });
}
export async function handleGroupMedia(request, env, deadline) {
  if (!["GET","HEAD"].includes(request.method)) return reply(request,405,"Method not allowed",{Allow:"GET, HEAD"});
  const path = new URL(request.url).pathname;
  const match = /^\/moviehell\/antenna\/group-media\/([a-z0-9-]{1,64})\/(index\.m3u8|a\/([A-Za-z0-9_-]{12,12000}))$/.exec(path);
  if (!match) return reply(request,404,"Unknown screening media");
  if (request.headers.get("Sec-Fetch-Site") === "cross-site") return reply(request,403,"Open the screening room to watch");
  if (!groupFeedConfigured(env)) return reply(request,503,"Group broadcast source is not connected");
  const cfg = config(env), room = match[1];
  let url = cfg.root, playlist = true;
  if (match[3]) {
    try {
      const [type, target] = await open(env,scope("media",room,cfg.root.href),match[3]);
      if (!["playlist","asset"].includes(type)) fail();
      playlist = type === "playlist"; url = allowed(cfg,target,cfg.root);
    } catch { return reply(request,404,"Unknown screening media"); }
  }
  try {
    const {url: final, response} = await getUpstream(request,env,cfg,url,playlist,deadline);
    if (!response.ok) {
      await response.body?.cancel();
      const status = [404,410,416,429,503].includes(response.status) ? response.status : 502;
      return reply(request,status,"Screening media unavailable");
    }
    const headers = new Headers(commonHeaders);
    if (playlist) {
      const body = await rewritten(env,cfg,room,final,response);
      headers.set("Content-Type","application/vnd.apple.mpegurl");
      return new Response(request.method === "HEAD" ? null : body,{headers});
    }
    const type = response.headers.get("Content-Type")?.split(";")[0].toLowerCase() || "";
    if (type.includes("html") || type.includes("javascript") || type.includes("xml") || type.includes("mpegurl") ||
        type.startsWith("text/") && type !== "text/vtt") {
      await response.body?.cancel(); fail();
    }
    headers.set("Content-Type", /^(?:video|audio)\/[\w.+-]+$/.test(type) || type === "text/vtt" ? type : "application/octet-stream");
    for (const field of ["Accept-Ranges","Content-Range","Content-Length"]) {
      if (field === "Content-Length" && response.headers.has("Content-Encoding")) continue;
      if (response.headers.has(field)) headers.set(field,response.headers.get(field));
    }
    return new Response(request.method === "HEAD" ? null : response.body,{status:response.status,headers});
  } catch { return reply(request,502,"Screening media unavailable"); }
}

function probeEntries(text) {
  const variants = [], segments = [];
  let next = "", hasVideo = false, gap = false, range = null, previousRange = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("#EXT-X-STREAM-INF:")) {
      next = "variant";
      hasVideo = /(?:[:,])(?:RESOLUTION|VIDEO)=|avc1\.|hev1\.|hvc1\.|av01\.|vp09\./i.test(line);
    } else if (line.startsWith("#EXTINF:")) {
      next = "segment";
    } else if (line === "#EXT-X-GAP") {
      gap = true;
    } else if (line.startsWith("#EXT-X-BYTERANGE:")) {
      range = /^#EXT-X-BYTERANGE:(\d+)(?:@(\d+))?$/.exec(line);
    } else if (line.startsWith(base)) {
      if (next === "variant") variants.push({path:line,hasVideo});
      if (next === "segment") {
        const start = range ? (range[2] ? Number(range[2]) : previousRange?.path === line ? previousRange.end : 0) : 0;
        const length = range ? Number(range[1]) : 16;
        if (!gap && Number.isSafeInteger(start) && length > 0) {
          segments.push({path:line, range:"bytes=" + start + "-" + (start + Math.min(16,length) - 1)});
        }
        previousRange = range ? {path:line,end:start+length} : null;
      }
      next = ""; gap = false; range = null;
    }
  }
  variants.sort((a,b) => Number(b.hasVideo)-Number(a.hasVideo));
  return {variants,segments};
}

// Called on an explicit host start. Check a complete segment before replacing
// the existing projection; a master can still load while its video path is down.
export async function groupFeedReady(request, env) {
  const entry = new URL(request.url);
  if (!/^\/moviehell\/antenna\/group-media\/[a-z0-9-]{1,64}\/index\.m3u8$/.test(entry.pathname)) return false;
  const deadline = AbortSignal.timeout(7000), queue = [entry.pathname];
  const visited = new Set();
  try {
    while (queue.length && visited.size < 5 && !deadline.aborted) {
      const path = queue.shift();
      if (visited.has(path)) continue;
      visited.add(path);
      const manifest = await handleGroupMedia(new Request(new URL(path,entry)),env,deadline);
      if (!manifest.ok) continue;
      const {variants,segments} = probeEntries(await manifest.text());
      for (const segment of segments.slice(-2).reverse()) {
        if (deadline.aborted) return false;
        const probe = await handleGroupMedia(new Request(new URL(segment.path,entry),{headers:{Range:segment.range}}),env,deadline);
        if (!probe.ok || !probe.body) continue;
        const reader = probe.body.getReader();
        try {
          const chunk = await reader.read();
          if (chunk.value?.byteLength && !deadline.aborted) return true;
        } finally { await reader.cancel(); }
      }
      queue.push(...variants.slice(0,2).map(v=>v.path));
    }
  } catch { /* The existing room program remains active. */ }
  return false;
}
