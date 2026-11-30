import { movieHell, readCommand, reply } from "./tv-api.js";
import { groupFeedConfigured, groupFeedReady, handleGroupMedia, openResume, sealResume } from "./group-media.mjs";
import { pinnedRoomFeed, roomFeedRevision, roomFeedSetupAvailable, roomFeedTicket, saveRoomFeed, withRoomFeed } from "./room-feed.mjs";

const groupId = "moviehell:group-broadcast";
const testCard = { id: "mock:test-pattern", platform: "mock", name: "Test pattern", status: "offline" };

function descriptor(request, room) {
  const url = new URL("/moviehell/antenna/group-media/" + room + "/index.m3u8", request.url);
  return { id: groupId, platform: "mediamtx", name: "Group broadcast", status: "online",
    watchUrl: url.href, hlsUrl: url.href, originDomain: url.hostname };
}

function isGroup(state, source) {
  return state?.stream?.id === groupId && state.stream.platform === source.platform
    && state.stream.hlsUrl === source.hlsUrl && typeof state.stream.groupResume === "string";
}

function roomState(request, env, room) {
  return movieHell(request, env, "rooms/" + room + "/stream");
}

async function canProject(request, env) {
  if (!/^Bearer [^\s]+$/i.test(request.headers.get("Authorization") || "")) return false;
  try {
    const result = await movieHell(request, env, "auth/me", true);
    return result?.user?.isAdmin === true;
  } catch { return false; }
}

function stateView(current, source, configured, admin) {
  const active = isGroup(current, source);
  return { ok: true, configured, active, canProject: admin, stream: active ? source : null };
}

function publicRoomFeed(setting, room) {
  if (!setting) return null;
  try {
    const feed = JSON.parse(setting);
    if (feed?.room !== room) return null;
    const descriptor = {};
    for (const key of ["name", "provider", "credit", "license"]) {
      if (typeof feed[key] !== "string" || !feed[key].trim()) return null;
      descriptor[key] = feed[key].trim();
    }
    for (const key of ["url", "home", "licenseUrl"]) {
      const link = new URL(feed[key]);
      if (link.protocol !== "https:" || link.username || link.password) return null;
      descriptor[key] = link.href;
    }
    return {...descriptor, audio: feed.audio !== false};
  } catch { return null; }
}

function wrongOrigin(request) {
  return request.headers.has("Origin") && request.headers.get("Origin") !== new URL(request.url).origin;
}

export async function groupRoomSource(request, env, room) {
  if (request.method !== "PUT") return reply({ok:false,error:"Method not allowed."}, 405, {Allow:"PUT"});
  if (wrongOrigin(request)) return reply({ok:false,error:"Origin not permitted."}, 403);
  if (!await canProject(request, env)) return reply({ok:false,error:"Administrator sign-in required."}, 403);
  if (!roomFeedSetupAvailable(env)) return reply({ok:false,error:"Room feed setup is unavailable."}, 503);
  try {
    const source = descriptor(request, room);
    const inactive = async () => !isGroup(await roomState(request, env, room), source);
    const rooms = await movieHell(request, env, "rooms");
    if (!rooms?.rooms?.some(r => r.id === room)) return reply({ok:false,error:"Unknown room."}, 404);
    if (!await inactive()) return reply({ok:false,error:"End the screening before changing its feed."}, 409);
    return await saveRoomFeed(request, env, room, inactive);
  } catch {
    return reply({ok:false,error:"Room feed setup is temporarily unavailable."}, 503);
  }
}

export async function groupRoomAPI(request, env, room) {
  const method = request.method;
  if (method !== "GET" && method !== "POST") return reply({ok:false,error:"Method not allowed."}, 405, {Allow:"GET, POST"});
  const source = descriptor(request, room);
  try {
    if (method === "GET") {
      const [current, admin] = await Promise.all([roomState(request, env, room), canProject(request, env)]);
      const feed = isGroup(current, source) && current.stream.groupFeedTicket
        ? await pinnedRoomFeed(env, room, current.stream.groupFeedTicket) : await withRoomFeed(env, room);
      const view = stateView(current, source, groupFeedConfigured(feed), admin);
      const fallback = !view.configured && !view.active && publicRoomFeed(env.PUBLIC_ROOM_FEED, room);
      return reply({...view, ...(fallback && {publicFeed: fallback}),
        canConfigure:admin && !view.active && roomFeedSetupAvailable(env)});
    }
    const origin = new URL(request.url).origin;
    if (wrongOrigin(request)) return reply({ok:false,error:"Origin not permitted."}, 403);
    if (!await canProject(request, env)) return reply({ok:false,error:"Only a MovieHell administrator can change the group screening."}, 403);
    if (!request.headers.get("Content-Type")?.startsWith("application/json")) return reply({ok:false,error:"Use application/json."}, 415);
    const command = await readCommand(request);
    if (command?.action !== "start" && command?.action !== "stop") return reply({ok:false,error:"Unknown screening action."}, 400);
    const [rooms, current] = await Promise.all([movieHell(request, env, "rooms"), roomState(request, env, room)]);
    if (!rooms?.rooms?.some(r => r.id === room)) return reply({ok:false,error:"Unknown room."}, 404);
    // Ending a screening remains possible during a settings-storage outage.
    const feed = command.action === "stop" && isGroup(current, source) ? env : await withRoomFeed(env, room);
    const configured = groupFeedConfigured(feed) || command.action === "stop" && Boolean(current.stream?.groupFeedTicket);
    const view = stateView(current, source, configured, true);
    let program;
    if (command.action === "start") {
      if (command.expectedRevision !== undefined && command.expectedRevision !== await roomFeedRevision(feed)) {
        return reply({...view,ok:false,error:"The saved feed is updating. Try again in a moment."}, 409);
      }
      if (!configured) return reply({...view,ok:false,error:"No group feed is connected."}, 503);
      if (view.active) return reply(view);
      if (!await groupFeedReady(new Request(source.hlsUrl), feed)) return reply({...view,ok:false,error:"The group feed is unavailable."}, 503);
      program = {...source, groupResume: await sealResume(env, room, current.stream ?? null)};
      const ticket = roomFeedTicket(feed);
      if (ticket) program.groupFeedTicket = ticket;
    } else {
      if (!view.active) return reply(view);
      // A missing previous projection uses the cinema's generated standby card.
      try { program = (await openResume(env, room, current.stream.groupResume)) ?? testCard; }
      catch { program = testCard; } // A rotated key can still end a screening.
    }
    const latest = await roomState(request, env, room);
    if (latest.updatedAt !== current.updatedAt || latest.stream?.id !== current.stream?.id) {
      return reply({ok:false,error:"The room program changed. Refresh the screening controls."}, 409);
    }
    const destination = new URL("/moviehell/api/rooms/" + room + "/stream", origin);
    const saved = await env.ORIGIN.fetch(new Request(destination, {method:"PUT", redirect:"manual",
      headers: {"Content-Type":"application/json", Authorization:request.headers.get("Authorization")},
      body:JSON.stringify({stream:program}), signal:AbortSignal.timeout(8000)}));
    if (!saved.ok) return reply({ok:false,error:"MovieHell could not change this room’s program."}, saved.status === 403 ? 403 : 503);
    const result = await saved.json();
    if (!result?.ok) throw new Error("Projection not acknowledged");
    return reply({...stateView(result, source, configured, true), stream:command.action === "start" ? source : program});
  } catch {
    return reply({ok:false,error:"Room screening is temporarily unavailable."}, 503);
  }
}

export async function groupRoomMedia(request, env, room) {
  if (!["GET","HEAD"].includes(request.method)) return reply({ok:false,error:"Method not allowed."}, 405, {Allow:"GET, HEAD"});
  try {
    const current = await roomState(request, env, room);
    if (!isGroup(current, descriptor(request, room))) {
      if (!groupFeedConfigured(await withRoomFeed(env, room))) return reply({ok:false,error:"No group feed is connected."}, 503);
      return reply({ok:false,error:"This room has no active group screening."}, 404);
    }
    try { await openResume(env, room, current.stream.groupResume); }
    catch { return reply({ok:false,error:"This room has no active group screening."}, 404); }
    const feed = current.stream.groupFeedTicket ? await pinnedRoomFeed(env, room, current.stream.groupFeedTicket) : env;
    if (!groupFeedConfigured(feed)) return reply({ok:false,error:"No group feed is connected."}, 503);
    return await handleGroupMedia(request, feed);
  } catch {
    return reply({ok:false,error:"Group feed is temporarily unavailable."}, 503);
  }
}
