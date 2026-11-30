const roomPath = /^\/rooms\/[a-z0-9-]{1,64}\/(status|tune)$/;
const id = /^[A-Za-z0-9_.:-]{1,128}$/;
const noStore = { "Content-Type": "application/json", "Cache-Control": "no-store" };

function error(status, message, extra = {}) {
  return Response.json({ ok: false, error: message }, { status, headers: { ...noStore, ...extra } });
}

function originOf(value) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password && url.pathname === "/" &&
        !url.search && !url.hash) return url.origin;
  } catch { /* Missing or incomplete receiver configuration. */ }
  return null;
}

async function commandBody(request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const bytes = new Uint8Array(2048);
  let length = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (length + chunk.value.length > bytes.length) { await reader.cancel(); return null; }
      bytes.set(chunk.value, length);
      length += chunk.value.length;
    }
    const data = JSON.parse(new TextDecoder().decode(bytes.subarray(0, length)));
    if (typeof data?.serviceId !== "string" || !id.test(data.serviceId) ||
        typeof data.requestId !== "string" || !id.test(data.requestId)) return null;
    return JSON.stringify({ serviceId: data.serviceId, requestId: data.requestId });
  } catch { return null; }
  finally { reader.releaseLock(); }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.origin !== "https://receiver.internal" || url.search) return error(404, "Unknown receiver endpoint.");
    const roomAction = roomPath.exec(url.pathname)?.[1];
    if (url.pathname !== "/services" && !roomAction) return error(404, "Unknown receiver endpoint.");
    const method = roomAction === "tune" ? "POST" : "GET";
    if (request.method !== method) return error(405, "Method not allowed.", { Allow: method });

    const origin = originOf(env.CONTROL_ORIGIN);
    if (!origin || typeof env.CONTROL_TOKEN !== "string" || !env.CONTROL_TOKEN.length ||
        /\s/.test(env.CONTROL_TOKEN)) return error(503, "Receiver unavailable.");
    const headers = { Accept: "application/json", Authorization: "Bearer " + env.CONTROL_TOKEN };
    let body;
    if (method === "POST") {
      const mediaType = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
      if (mediaType !== "application/json") return error(415, "Use application/json.");
      body = await commandBody(request);
      if (!body) return error(400, "Invalid tune request.");
      headers["Content-Type"] = "application/json";
    }
    try {
      const upstream = await fetch(origin + "/control" + url.pathname, {
        method, headers, body, redirect: "manual", signal: AbortSignal.timeout(4500),
      });
      if (upstream.status === 409 && method === "POST") {
        await upstream.body?.cancel();
        return error(409, "Receiver is in use.");
      }
      if (!upstream.ok || !/^application\/json(?:\s*;|$)/i.test(upstream.headers.get("Content-Type") || "")) {
        await upstream.body?.cancel();
        return error(503, "Receiver unavailable.");
      }
      // Only the trusted bridge's JSON passes through. Drop its cookies and transport headers.
      return new Response(upstream.body, { status: upstream.status, headers: noStore });
    } catch { return error(503, "Receiver unavailable."); }
  },
};
