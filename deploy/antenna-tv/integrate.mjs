// The deployed MovieHell cinema is newer than the public React checkout.
// Transform only this known stage, leaving the upstream media and room clients intact.
const stagePrelude = String.raw`import { mountAntennaTV } from "/moviehell/antenna/v1/tv-panel.js";
import { BROADCASTS as movieHellStations } from "/moviehell/antenna/v1/broadcasts.js";
const movieHellHasCameras = movieHellStations.some(s => s.category === "livecam" && s.region);

function movieHellGroupStream(stream) {
  return stream?.id === "moviehell:group-broadcast";
}

function movieHellTunerRoomHint() {
  const url = new URL(location.href);
  if (!movieHellAntennaPath() || !url.searchParams.has("service")) return "";
  const id = url.searchParams.get("room") || "";
  return /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) ? id : "";
}

function movieHellFirstRoom(rooms) {
  const hint = movieHellTunerRoomHint();
  const matched = hint && rooms.find(room => room.id === hint);
  const selected = String(matched?.id || rooms[0]?.id || "general");
  if (hint && hint !== selected) {
    const url = new URL(location.href);
    url.searchParams.set("room", selected);
    history.replaceState(history.state, "", url);
  }
  return selected;
}

function MovieHellScreeningLayout({className, children: [stage, chat]}) {
  return O.jsx("div", {className: className + " mh-under-screen",
    children: _.cloneElement(stage, {screeningChat: chat})});
}

function MovieHellChatView({view, onChange}) {
  const modes = [["shared", "Shared"], ["split", "Split view"], ["stream", "Stream.place"], ["narration", "HYPHA·KODAMA"]];
  return O.jsx("select", {
    className: "mh-chat-mode-select", "aria-label": "Chat view", value: view,
    onChange: event => onChange(event.target.value),
    children: modes.map(([id, label]) => O.jsx("option", {value: id, children: label}, id))
  });
}

function MovieHellRoomStage(props) {
  if (!props.roomId) return O.jsx("p", {role:"status", children:"Opening screening room…"});
  return O.jsx(Lp, props);
}

function MovieHellModerationAccess({token, onSignIn, onAdminLogin}) {
  const [identity, setIdentity] = _.useState(null);
  _.useEffect(() => {
    if (!token) return;
    const abort = new AbortController();
    Jp("/api/auth/me", {signal: abort.signal}, token).then(result => {
      if (!abort.signal.aborted && result?.user?.id != null) {
        setIdentity({token, id: result.user.id, handle: result.user.nickname || result.user.username});
      }
    }).catch(() => {});
    return () => abort.abort();
  }, [token]);
  const current = identity?.token === token ? identity : null;
  return O.jsx("div", {className: "mh-subpage-scroll", children:
    O.jsxs("section", {className: "panel narrow auth-stage", children: [
      O.jsx("h1", {children: "Moderator Desk"}),
      current && O.jsxs("p", {children: [
        current.handle ? "Signed in as " + current.handle + ". " : "",
        "Your MovieHell account ID is ", O.jsx("strong", {children: String(current.id)}), "."
      ]}),
      O.jsx("p", {children: current ? "This account does not currently have Moderator Desk access." : "Sign in with a MovieHell moderator or administrator account to open this desk."}),
      O.jsx("button", {type: "button", className: "mh-ctrl-btn is-active", onClick: onSignIn, children: "MovieHell sign-in"}),
      O.jsx("button", {type: "button", className: "mh-ctrl-btn", onClick: onAdminLogin, children: "Administrator sign-in"})
    ]})
  });
}

function useMovieHellRoomProgram(room, connection, setStream, defaultStream) {
  const session = _.useMemo(() => ({room, revision:0, stamp:0, group:false}), [room]);
  const current = _.useRef(session);
  _.useLayoutEffect(() => {
    const old = current.current;
    current.current = session;
    if (old !== session && old.group) {
      setStream(stream => movieHellGroupStream(stream) ? defaultStream : stream);
    }
  }, [session, setStream, defaultStream]);

  const receive = _.useCallback((stream, stamp = 0) => {
    if (current.current !== session || (stamp && Number(stamp) < session.stamp)) return;
    if (movieHellGroupStream(stream)) {
      const media = new URL("/moviehell/antenna/group-media/" + encodeURIComponent(room) + "/index.m3u8", location.origin);
      if (stream.hlsUrl !== media.href && stream.hlsUrl !== media.pathname) return;
    }
    session.revision++;
    session.stamp = Number(stamp) || session.stamp;
    session.group = movieHellGroupStream(stream);
    setStream(stream || defaultStream);
  }, [session, room, setStream, defaultStream]);

  _.useEffect(() => {
    if (!room) return;
    const abort = new AbortController();
    let busy = false;
    const sync = async () => {
      if (document.hidden || busy || abort.signal.aborted) return;
      const revision = session.revision;
      busy = true;
      try {
        const result = await Jp("/api/rooms/" + encodeURIComponent(room) + "/stream", {signal:abort.signal, cache:"no-store"});
        if (abort.signal.aborted || session.revision !== revision) return;
        if (!session.group && !movieHellGroupStream(result.stream)) return;
        if (session.group && movieHellGroupStream(result.stream) && result.updatedAt && Number(result.updatedAt) === session.stamp) return;
        receive(result.stream, result.updatedAt);
      } catch { /* The current room program remains selected during a reconnect. */ }
      finally { busy = false; }
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    const interval = window.setInterval(sync, connection === "connected" ? 30000 : 5000);
    return () => {
      abort.abort();
      document.removeEventListener("visibilitychange", sync);
      window.clearInterval(interval);
    };
  }, [session, room, connection, receive]);
  return receive;
}

function movieHellAntennaPath() {
  return /^\/moviehell\/antenna\/?$/i.test(window.location.pathname);
}

function useMovieHellAntenna() {
  const [enabled, setEnabled] = _.useState(movieHellAntennaPath);
  _.useEffect(() => {
    const restore = () => setEnabled(movieHellAntennaPath());
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const select = _.useCallback((next, preset, room) => {
    const url = new URL(window.location.href);
    if (movieHellAntennaPath() !== next) {
      url.pathname = next ? "/moviehell/antenna/" : "/moviehell/";
      if (!next) url.searchParams.delete("service");
      if (next && preset) {
        url.searchParams.set("service", preset);
        url.searchParams.set("room", room);
      }
      window.history.pushState(window.history.state, "", url);
    }
    setEnabled(next);
  }, []);
  const exit = _.useCallback(() => select(false), [select]);
  return [enabled, select, exit];
}

function MovieHellAntennaScreen({ room, host, token, programUrl, programName, group, onGroupChange, onExit, settingsRef }) {
  const element = _.useRef(null);
  const mounted = _.useRef(null);
  const preferences = _.useRef(null);
  const options = _.useMemo(() => ({
    room, host, token, Hls: pp, onExit, onGroupChange,
    program: programUrl ? {url: programUrl, name: programName, group} : null
  }), [room, host, token, programUrl, programName, group, onGroupChange, onExit]);
  const latest = _.useRef(options);
  _.useLayoutEffect(() => { latest.current = options; }, [options]);
  _.useEffect(() => {
    const cleanup = mountAntennaTV(element.current, {...latest.current, preferences: preferences.current, settingsContainer: settingsRef?.current});
    mounted.current = cleanup;
    return () => {
      preferences.current = cleanup.getPreferences?.() ?? null;
      mounted.current = null;
      cleanup();
    };
  }, [room, settingsRef]);
  _.useEffect(() => { mounted.current?.updateOptions?.(options); }, [options]);
  return O.jsx("div", {ref: element, className: "mh-antenna-screen", "aria-label": "Antenna TV"});
}
`;

function replaceOnce(text, original, replacement, label) {
  const at = text.indexOf(original);
  if (at === -1 || text.indexOf(original, at + original.length) !== -1) {
    throw new Error("Unexpected MovieHell bundle at " + label);
  }
  return text.slice(0, at) + replacement + text.slice(at + original.length);
}

/** Throws before publication if any pinned integration boundary changes. */
export function patchMovieHellBundle(text) {
  if (typeof text !== "string" || text.includes("useMovieHellAntenna")) {
    throw new Error("Expected the original MovieHell cinema module");
  }
  function patch(original, replacement, label) {
    text = replaceOnce(text, original, replacement, label);
  }

  // The native Desk's requests are relative to its own deployment mount.
  const modDashboard = "function M({user:e,token:t,onNavigateHome:n,onNavigateAdmin:r}){";
  patch(modDashboard, modDashboard + "const fetch=(path,init)=>window.fetch(Gp(path),init);", "moderation API scope");
  const modRoute = 'e===`mod`&&(o?.isModerator||o?.isAdmin)?';
  patch(modRoute, 'e===`mod`&&!(o?.isModerator||o?.isAdmin)?(0,O.jsx)(MovieHellModerationAccess,{token:n,onSignIn:()=>fe("codes"),onAdminLogin:W}):' + modRoute, "moderator sign-in entry");

  const socketSetup = 'let pe=e=>{H(t=>[...t.filter';
  patch(socketSetup, 'const receiveRoomProgram=useMovieHellRoomProgram(u,ne,h,Vp);' + socketSetup, "room projection subscription");
  patch('t.type===`room_stream_update`&&t.stream&&h(t.stream)', 't.type===`room_stream_update`&&t.stream&&receiveRoomProgram(t.stream,t.updatedAt)', "shared room program events");
  patch('[u,d]=(0,_.useState)(`general`),[f,p]', '[u,d]=(0,_.useState)(()=>movieHellTunerRoomHint()?"":"general"),[f,p]', "initial tuner room hint");
  const loadRooms = 'Jp(`/api/rooms`,{},n).then(e=>{Array.isArray(e.rooms)&&e.rooms.length>0&&(l(e.rooms),d(String(e.rooms[0].id)))}).catch(()=>{})';
  patch(loadRooms, 'Jp(`/api/rooms`,movieHellTunerRoomHint()?{signal:AbortSignal.timeout(8000)}:{},n).then(e=>{const rooms=Array.isArray(e.rooms)?e.rooms:[];if(rooms.length)l(rooms);d(movieHellFirstRoom(rooms))}).catch(()=>d(movieHellFirstRoom([])))', "validate shared room link");
  for (const entry of ['isChatDocked:!1', 'isChatDocked:y']) {
    const suffix = 'onSelectStream:h,onCloseTheater:()=>{},' + entry;
    patch('(0,O.jsx)(Lp,{activeStream:m,allStreams:f,' + suffix, '(0,O.jsx)(MovieHellRoomStage,{activeStream:m,allStreams:f,onGroupChange:receiveRoomProgram,' + suffix, "room program dispatch " + entry);
  }
  patch('function Lp({activeStream:e,allStreams:t,onSelectStream:n,', 'function Lp({activeStream:e,allStreams:t,onSelectStream:n,onGroupChange,screeningChat,', "stage program dispatch");

  const stageStart = 'narrationController:v}){let[y,b]';
  patch(stageStart, 'narrationController:v}){const [antennaActive,selectAntenna,exitAntenna]=useMovieHellAntenna();const settingsRef=_.useRef(null);let[y,b]', "stage state");

  const hlsStart = 'ie=Ip(R),B=!C&&!E?R.hlsUrl||';
  patch(hlsStart, 'ie=Ip(R),groupProgram=movieHellGroupStream(R),B=!antennaActive&&(!C||groupProgram)&&!E?R.hlsUrl||', "HLS ownership");

  // Desktop keyboard shortcuts for the old stream must not mute it in the
  // background while the receiver has its own volume control.
  patch('e.key.toLowerCase()===`m`&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&(e.preventDefault(),ae())',
    '!antennaActive&&e.key.toLowerCase()===`m`&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&(e.preventDefault(),ae())', "mute shortcut");
  patch('window.removeEventListener(`keydown`,t)}},[o,j,N]);',
    'window.removeEventListener(`keydown`,t)}},[o,j,N,antennaActive]);', "shortcut dependencies");

  // The React viewport branch removes the old iframe/video. Stop native HLS
  // explicitly as well, including on iOS where detaching a node can leave audio alive.
  const nativeHls = 'else e.canPlayType(`application/vnd.apple.mpegurl`)?(e.src=B,e.addEventListener(`error`,()=>D(!0),{once:!0}),e.play().catch(()=>{})):D(!0);return()=>{ne.current&&=(ne.current.destroy(),null)}},[B,x])';
  const nativeCleanup = 'else if(e.canPlayType(`application/vnd.apple.mpegurl`)){const onError=()=>D(!0);e.addEventListener(`error`,onError,{once:!0});e.src=B;e.play().catch(()=>{});return()=>{e.removeEventListener(`error`,onError);e.pause();e.removeAttribute(`src`);e.load()}}else D(!0);return()=>{e.pause();ne.current&&=(ne.current.destroy(),null)}},[B,x])';
  patch(nativeHls, nativeCleanup, "native and managed video teardown");

  const viewport = '"aria-label":`Live Screening Stage`,children:[(0,O.jsx)(`div`,{className:`mh-video-viewport`,children:B?';
  const screen = 'antennaActive?(0,O.jsx)(MovieHellAntennaScreen,{room:c,host:!!u,token:m,programUrl:R.platform===`mock`||R.id===`mock:test-pattern`?null:(R.hlsUrl||(R.platform===`streamplace`?w(R.channel||R.watchUrl||R.id)?.hlsUrl:null)),programName:R.name,group:groupProgram,onGroupChange,onExit:exitAntenna,settingsRef}):';
  patch(viewport, '"aria-label":`Live Screening Stage`,children:[' + screen + '(0,O.jsx)(`div`,{className:`mh-video-viewport`,children:B?', "stage viewport");
  const fallback = '},`hls-${R.id}-${x}`):(0,O.jsx)(`iframe`,{ref:te,src:ie';
  patch(fallback, '},`hls-${R.id}-${x}`):groupProgram?(0,O.jsxs)("div",{role:"status",children:["Group broadcast unavailable. ",(0,O.jsx)("button",{type:"button",className:"mh-ctrl-btn",onClick:()=>{D(false);S(e=>e+1)},children:"Retry playback"})]}):(0,O.jsx)(`iframe`,{ref:te,src:ie', "group playback recovery");
  // Keep a single chat in the stage between the picture and its settings.
  // The existing root owns its messages, room connection and composer.
  const shell = '(0,O.jsxs)(`div`,{className:`mh-livestream-shell ${y?`chat-docked`:`chat-collapsed`}`';
  patch(shell, shell.replace('(`div`,', '(MovieHellScreeningLayout,'), "under-screen room layout");
  patch('}),y&&(0,O.jsxs)(`aside`,{className:`mh-chat-sidebar`',
    '}),(0,O.jsxs)(`aside`,{className:`mh-chat-sidebar`', "keep room chat mounted");
  const narration = '(0,O.jsx)(Mp,{controller:z}),(0,O.jsxs)(`div`,{className:`mh-stream-controlbar`';
  patch(narration, 'screeningChat,antennaActive&&screeningChat&&(0,O.jsx)("div",{className:"mh-tuner-settings",ref:settingsRef}),' + narration, "chat before settings");
  const headerToggle = 'onClick:()=>b(!1),title:`Collapse chat sidebar`,"aria-label":`Collapse chat sidebar`,children:`⇥`';
  const headerTail = '}),(0,O.jsx)(`span`,{children:`CHAT`})]}),(0,O.jsxs)(`div`,{className:`mh-chat-header-actions`,';
  patch(headerToggle + headerTail + 'children:[',
    'onClick:()=>b(open=>!open),"aria-expanded":y,"aria-controls":"mh-room-chat-body","aria-label":y?"Hide chat":"Show chat",children:y?"Hide":"Show"' +
    headerTail.replace('children:`CHAT`','role:"heading","aria-level":2,children:"Room chat"') +
    'hidden:!y,children:[(0,O.jsx)(MovieHellChatView,{view:xe,onChange:Se}),', "room chat disclosure");
  for (const mode of ["shared", "split", "stream", "narration"]) {
    const selectMode = 'onClick:()=>Se(`' + mode + '`),title:';
    patch(selectMode, '"aria-pressed":xe==="' + mode + '",' + selectMode, "selected room chat mode");
  }
  const dockButton = 'i&&(0,O.jsx)(`button`,{type:`button`,className:`mh-ctrl-btn ${r?`is-subtle-active`:``}`,onClick:i,';
  patch(dockButton, '!screeningChat&&' + dockButton, "room chat toggle location");
  patch('className:`mh-chat-body mode-${xe}`,children:x?', 'className:`mh-chat-body mode-${xe}`,id:"mh-room-chat-body",hidden:!y,children:x?', "accessible chat panel");
  patch('children:`Hide Sidebar`', 'children:"Hide chat"', "popout status action");
  const streamLink = '(0,O.jsx)(`a`,{href:R.watchUrl,target:`_blank`,rel:`noopener noreferrer`,className:`mh-stream-node-link`';
  patch(streamLink, '!groupProgram&&' + streamLink, "group source label");
  const embedToggle = '(0,O.jsx)(`button`,{type:`button`,className:`mh-ctrl-btn`,onClick:()=>T(e=>!e),title:`Switch between Stream.place Embed Player and direct HLS stream`';
  patch(embedToggle, '!groupProgram&&' + embedToggle, "single group media player");
  patch('className:`mh-stream-controlbar`,children:[(0,O.jsxs)(`div`,{className:`mh-controlbar-left`',
    'className:`mh-stream-controlbar`,children:[!antennaActive&&(0,O.jsxs)(`div`,{className:`mh-controlbar-left`', "source-specific controls");

  const openButton = '(0,O.jsx)(`button`,{type:`button`,className:`mh-ctrl-btn`,onClick:()=>selectAntenna(!antennaActive),"aria-pressed":antennaActive,children:antennaActive?`Return to screening`:`Antenna TV`})';
  const rightControls = 'className:`mh-controlbar-right`,children:[';
  const cameraButton = '!antennaActive&&movieHellHasCameras&&(0,O.jsx)("button",{type:"button",className:"mh-ctrl-btn",onClick:()=>selectAntenna(true,"livecams",c),children:"Live cameras"})';
  patch(rightControls, rightControls + openButton + ',' + cameraButton + ',', "in-flow entry");
  patch('onClick:()=>{Pp(`${typeof window<`u`&&', 'onClick:()=>{if(antennaActive){const popup=new URL(window.location.href);popup.searchParams.set("page","popout-stage");Pp(popup.href,"Antenna TV");return}Pp(`${typeof window<`u`&&', "receiver pop-out");

  patch('function Cp({isOpen:e,onClose:t,onSelectStream:n,currentStream:r,', 'function Cp({isOpen:e,onClose:t,onOpenAntenna,onSelectStream:n,currentStream:r,', "projection booth props");
  const tabs = 'className:`booth-tabs`,children:[';
  const chooser = 'onOpenAntenna&&(0,O.jsx)(`button`,{type:`button`,className:`booth-tab`,onClick:()=>{t();onOpenAntenna()},children:`Antenna TV`})';
  patch(tabs, 'className:`booth-tabs`,style:{flexShrink:0},children:[' + chooser + ',', "source chooser entry");
  patch('(0,O.jsx)(Cp,{isOpen:k,onClose:()=>A(!1),onSelectStream:', '(0,O.jsx)(Cp,{isOpen:k,onClose:()=>A(!1),onOpenAntenna:()=>selectAntenna(true),onSelectStream:', "source chooser callback");

  const liveBadge = 'className:`mh-live-badge status-${R.status}`,children:R.status===`offline`?`◇ OFFLINE`:`◆ LIVE`';
  patch(liveBadge, 'className:`mh-live-badge status-${R.id===`mock:test-pattern`?`generated`:R.status}`,children:groupProgram?`Room broadcast`:R.id===`mock:test-pattern`?`Generated test pattern`:R.status===`offline`?`◇ OFFLINE`:`◆ LIVE`', "room source provenance");

  // Following a message must only scroll its log. scrollIntoView also moved
  // the page and could hide the picture before anyone touched the phone.
  for (const marker of ["de", "y"]) {
    patch(marker + '.current?.scrollIntoView({behavior:`smooth`,block:`end`})',
      'const log=' + marker + '.current?.closest(".mh-narration-chat-messages");if(log)log.scrollTop=log.scrollHeight',
      "follow new messages within the log");
  }
  return stagePrelude + "\n" + text;
}
