// TV_RECEIVER is an optional, private service binding. Its /services response lists
// {id,name,number,platform,mediaOrigin,published,authorizedRooms}. Use ["*"] only
// for programming cleared for all rooms. The bridge owns leases, request-ID
// deduplication and generations, and expires idle room leases on disconnect.
const roomPattern = /^[a-z0-9-]{1,64}$/;
const idPattern = /^[A-Za-z0-9_.:-]{1,128}$/;

export function reply(value, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

function offline(room) {
  return {
    ok: true, state: "offline", receiverConnected: false, receiverLabel: null,
    room, serviceId: null, generation: null, lock: false, playbackUrl: null,
    canTune: false, services: [], observedAt: null, sourceKind: null,
  };
}

function label(value, limit = 100) {
  return typeof value === "string" ? value.replace(/[\x00-\x1f\x7f]/g, "").slice(0, limit) : "";
}

function mediaUrl(value, policy, platform) {
  if (!Array.isArray(policy.allowedPlatforms) || !policy.allowedPlatforms.includes(platform)) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  const domains = Array.isArray(policy.allowedOriginDomains) ? policy.allowedOriginDomains : [];
  const allowed = domains.some(pattern => {
    if (typeof pattern !== "string") return false;
    const domain = pattern.toLowerCase().trim();
    if (!domain.startsWith("*.")) return url.hostname === domain;
    return url.hostname === domain.slice(2) || url.hostname.endsWith(domain.slice(1));
  });
  return allowed ? url : null;
}

async function upstream(binding, url, options = {}) {
  if (!binding) throw new Error("Missing service");
  const response = await binding.fetch(new Request(url, {
    ...options, redirect: "manual", signal: AbortSignal.timeout(5000),
  }));
  if (options.method === "POST" && response.status === 409) return { state: "busy" };
  if (!response.ok) throw new Error("Service unavailable");
  return response.json();
}

export function movieHell(request, env, path, authenticated = false) {
  const headers = { Accept: "application/json" };
  if (authenticated) headers.Authorization = request.headers.get("Authorization");
  return upstream(env.ORIGIN, new URL("/moviehell/api/" + path, request.url), { headers });
}

// Fresh headers deliberately omit browser cookies, bearer tokens and room passwords.
function receiver(env, path, command) {
  const url = "https://receiver.internal" + path;
  if (command === undefined) return upstream(env.TV_RECEIVER, url);
  return upstream(env.TV_RECEIVER, url, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(command),
  });
}

// Incoming bodies can be sent without a Content-Length header.
export async function readCommand(request, limit = 2048) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.length;
      if (size > limit) { await reader.cancel(); return null; }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch { return null; }
}

async function canControl(request, env, room, policy) {
  if (!/^Bearer [^\s]+$/i.test(request.headers.get("Authorization") || "")) return false;
  let user;
  try { user = (await movieHell(request, env, "auth/me", true)).user; }
  catch { return false; }
  if (!user?.id) return false;
  if (user.isAdmin === true) return true;
  if (policy.strictAdminBroadcast !== false) return false;
  const roomStream = await movieHell(request, env, "rooms/" + room + "/stream");
  return roomStream.projectedBy != null && String(roomStream.projectedBy) === String(user.id);
}

function serviceList(catalog, room, policy) {
  const rows = Array.isArray(catalog.services) ? catalog.services : [];
  return rows.filter(s =>
    s && typeof s.id === "string" && idPattern.test(s.id) && s.published === true &&
    Array.isArray(s.authorizedRooms) && (s.authorizedRooms.includes("*") || (room && s.authorizedRooms.includes(room))) &&
    typeof s.name === "string" && s.name.trim() && mediaUrl(s.mediaOrigin, policy, s.platform)
  );
}

function station(s) {
  return {
    id: s.id, name: label(s.name), number: label(String(s.number ?? ""), 16),
  };
}

function freshTimestamp(value) {
  const ts = typeof value === "number" ? value : Date.parse(value);
  const age = Date.now() - ts;
  return Number.isFinite(ts) && age >= -5000 && age <= 20000 ? new Date(ts).toISOString() : null;
}

function statusView(data, room, catalog, services, policy, canTune) {
  // observedAt belongs to a recent hardware reading, independent of web playback.
  const observedAt = freshTimestamp(data?.observedAt);
  if (!observedAt || data.receiverConnected !== true) return offline(room);
  const service = services.find(s => s.id === data.serviceId);
  const generation = data.generation != null && idPattern.test(String(data.generation)) ? String(data.generation) : null;
  const base = {
    ...offline(room), receiverConnected: true, receiverLabel: label(catalog.receiverLabel) || "Antenna receiver",
    observedAt, canTune, state: "idle",
  };
  if (!service || !generation || data.sourceKind !== "ota" || (data.room && data.room !== room)) return base;
  const locked = data.lock === true;
  const allowedUrl = mediaUrl(data.playbackUrl, policy, service.platform);
  const play = allowedUrl && allowedUrl.origin === new URL(service.mediaOrigin).origin;
  const state = data.state === "busy" ? "busy"
    : data.state === "tuning" ? "tuning" : locked ? "locked" : "no-lock";
  // The client joins a fresh frame for this generation with measured lock before displaying Live.
  return {
    ...base, state, sourceKind: "ota", serviceId: service.id, generation, lock: locked,
    playbackUrl: state === "locked" && play ? allowedUrl.href : null,
  };
}

export async function handleTVApi(request, env) {
  const url = new URL(request.url);
  const match = /^\/moviehell\/api\/tv\/(?:services|rooms\/([a-z0-9-]{1,64})\/(status|tune))\/?$/.exec(url.pathname);
  if (!match) return reply({ ok: false, error: "Unknown TV endpoint." }, 404);
  const room = match[1] ?? url.searchParams.get("room");
  if (room != null && !roomPattern.test(room)) return reply({ ok: false, error: "Invalid room." }, 400);
  const tuning = match[2] === "tune";
  const method = tuning ? "POST" : "GET";
  if (request.method !== method) return reply({ ok: false, error: "Method not allowed." }, 405, { Allow: method });
  if (tuning && request.headers.has("Origin") && request.headers.get("Origin") !== url.origin) {
    return reply({ ok: false, error: "Origin not permitted." }, 403);
  }
  if (!env.TV_RECEIVER) {
    return tuning ? reply({ ...offline(room), ok: false, error: "Receiver offline." }, 503) : reply(offline(room));
  }

  try {
    const [catalog, policyResponse, roomList] = await Promise.all([
      receiver(env, "/services"), movieHell(request, env, "media-policy"),
      room ? movieHell(request, env, "rooms") : Promise.resolve(null),
    ]);
    if (!policyResponse?.ok || !policyResponse.policy) throw new Error("Policy unavailable");
    if (room && !roomList?.rooms?.some(item => item.id === room)) {
      return reply({ ok: false, error: "Unknown room." }, 404);
    }
    if (catalog?.receiverConnected !== true) {
      return tuning ? reply({ ...offline(room), ok: false, error: "Receiver offline." }, 503) : reply(offline(room));
    }
    const policy = policyResponse.policy;
    const services = serviceList(catalog, room, policy);
    if (!match[2]) {
      return reply({ ok: true, state: "connected", receiverConnected: true,
        receiverLabel: label(catalog.receiverLabel), services: services.map(station) });
    }
    const canTune = await canControl(request, env, room, policy);
    const path = "/rooms/" + room;
    if (!tuning) {
      const status = await receiver(env, path + "/status");
      return reply(statusView(status, room, catalog, services, policy, canTune));
    }
    if (!canTune) return reply({ ok: false, error: "The room host controls the tuner." }, 403);
    if (!request.headers.get("Content-Type")?.startsWith("application/json")) {
      return reply({ ok: false, error: "Use application/json." }, 415);
    }
    const body = await readCommand(request);
    if (typeof body?.requestId !== "string" || !idPattern.test(body.requestId) ||
        !services.some(s => s.id === body.serviceId)) {
      return reply({ ok: false, error: "Unknown service or invalid request ID." }, 400);
    }
    const command = { serviceId: body.serviceId, requestId: body.requestId };
    const result = await receiver(env, path + "/tune", command);
    if (result.state === "busy") return reply({ ok: false, state: "busy", error: "Receiver is in use." }, 409);
    // The bridge atomically claims the lease, coalesces requests and issues a generation.
    if (result.generation == null || !idPattern.test(String(result.generation))) throw new Error("Tune not acknowledged");
    return reply({ ok: true, state: "tuning", room, serviceId: body.serviceId,
      generation: String(result.generation), receiverConnected: true, lock: false, playbackUrl: null, canTune }, 202);
  } catch {
    return reply({ ...offline(room), ok: false, error: "Receiver service unavailable." }, 503);
  }
}
