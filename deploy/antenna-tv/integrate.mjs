// The deployed MovieHell cinema is newer than the public React checkout.
// Transform only this known stage, leaving the upstream media and room clients intact.
const stagePrelude = String.raw`import { mountAntennaTV } from "/moviehell/antenna/v1/tv-panel.js";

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
  const select = _.useCallback((next) => {
    const url = new URL(window.location.href);
    if (movieHellAntennaPath() !== next) {
      url.pathname = next ? "/moviehell/antenna/" : "/moviehell/";
      if (!next) url.searchParams.delete("service");
      window.history.pushState(window.history.state, "", url);
    }
    setEnabled(next);
  }, []);
  const exit = _.useCallback(() => select(false), [select]);
  return [enabled, select, exit];
}

function MovieHellAntennaScreen({ room, host, token, programUrl, programName, onExit }) {
  const element = _.useRef(null);
  const mounted = _.useRef(null);
  const preferences = _.useRef(null);
  const options = _.useMemo(() => ({
    room, host, token, Hls: pp, onExit,
    program: programUrl ? {url: programUrl, name: programName} : null
  }), [room, host, token, programUrl, programName, onExit]);
  const latest = _.useRef(options);
  _.useLayoutEffect(() => { latest.current = options; }, [options]);
  _.useEffect(() => {
    const cleanup = mountAntennaTV(element.current, {...latest.current, preferences: preferences.current});
    mounted.current = cleanup;
    return () => {
      preferences.current = cleanup.getPreferences?.() ?? null;
      mounted.current = null;
      cleanup();
    };
  }, [room]);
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

  const stageStart = 'narrationController:v}){let[y,b]';
  patch(stageStart, 'narrationController:v}){const [antennaActive,selectAntenna,exitAntenna]=useMovieHellAntenna();let[y,b]', "stage state");

  const hlsStart = 'ie=Ip(R),B=!C&&!E?R.hlsUrl||';
  patch(hlsStart, 'ie=Ip(R),B=!antennaActive&&!C&&!E?R.hlsUrl||', "HLS ownership");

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
  const screen = 'antennaActive?(0,O.jsx)(MovieHellAntennaScreen,{room:c,host:!!u,token:m,programUrl:R.platform===`mock`||R.id===`mock:test-pattern`?null:(R.hlsUrl||(R.platform===`streamplace`?w(R.channel||R.watchUrl||R.id)?.hlsUrl:null)),programName:R.name,onExit:exitAntenna}):';
  patch(viewport, '"aria-label":`Live Screening Stage`,children:[' + screen + '(0,O.jsx)(`div`,{className:`mh-video-viewport`,children:B?', "stage viewport");
  patch('className:`mh-stream-controlbar`,children:[(0,O.jsxs)(`div`,{className:`mh-controlbar-left`',
    'className:`mh-stream-controlbar`,children:[!antennaActive&&(0,O.jsxs)(`div`,{className:`mh-controlbar-left`', "source-specific controls");

  const openButton = '(0,O.jsx)(`button`,{type:`button`,className:`mh-ctrl-btn`,onClick:()=>selectAntenna(!antennaActive),"aria-pressed":antennaActive,children:antennaActive?`Return to screening`:`Antenna TV`})';
  const rightControls = 'className:`mh-controlbar-right`,children:[';
  patch(rightControls, rightControls + openButton + ',', "in-flow entry");
  patch('onClick:()=>{Pp(`${typeof window<`u`&&', 'onClick:()=>{if(antennaActive){const popup=new URL(window.location.href);popup.searchParams.set("page","popout-stage");Pp(popup.href,"Antenna TV");return}Pp(`${typeof window<`u`&&', "receiver pop-out");

  patch('function Cp({isOpen:e,onClose:t,onSelectStream:n,currentStream:r,', 'function Cp({isOpen:e,onClose:t,onOpenAntenna,onSelectStream:n,currentStream:r,', "projection booth props");
  const tabs = 'className:`booth-tabs`,children:[';
  const chooser = 'onOpenAntenna&&(0,O.jsx)(`button`,{type:`button`,className:`booth-tab`,onClick:()=>{t();onOpenAntenna()},children:`Antenna TV`})';
  patch(tabs, 'className:`booth-tabs`,style:{flexShrink:0},children:[' + chooser + ',', "source chooser entry");
  patch('(0,O.jsx)(Cp,{isOpen:k,onClose:()=>A(!1),onSelectStream:', '(0,O.jsx)(Cp,{isOpen:k,onClose:()=>A(!1),onOpenAntenna:()=>selectAntenna(true),onSelectStream:', "source chooser callback");

  const liveBadge = 'className:`mh-live-badge status-${R.status}`,children:R.status===`offline`?`◇ OFFLINE`:`◆ LIVE`';
  patch(liveBadge, 'className:`mh-live-badge status-${R.id===`mock:test-pattern`?`generated`:R.status}`,children:R.id===`mock:test-pattern`?`Generated test pattern`:R.status===`offline`?`◇ OFFLINE`:`◆ LIVE`', "test-pattern provenance");

  return stagePrelude + "\n" + text;
}
