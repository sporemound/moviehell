import { createGlass } from './glass.js';
import { BROADCASTS } from './broadcasts.js';

const mounted = new WeakMap();
let fallbackCount = 0;
const filmURL = '/moviehell/antenna/media/rca-film';
function installStyles() {
  const href = new URL('./tv-panel.css', import.meta.url).href;
  if ([...document.querySelectorAll('link[rel="stylesheet"]')].some(link => link.href === href)) return;
  const style = document.createElement('link');
  style.rel = 'stylesheet'; style.href = href;
  document.head.append(style);
}

// CSS displacement works with a native video when its pixels cannot be sampled by WebGL.
function installNativeGlass(aperture, signal) {
  if (!window.SVGFEDisplacementMapElement) return () => {};
  const name = 'mh-native-glass-' + (++fallbackCount);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = '<defs><filter x="0" y="0" filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feImage x="0" y="0" preserveAspectRatio="none" result="field" href="/television/deflection-map.png"/><feDisplacementMap in="SourceGraphic" in2="field" xChannelSelector="R" yChannelSelector="G"/></filter></defs>';
  const filter = svg.querySelector('filter'), field = svg.querySelector('feImage'), warp = svg.querySelector('feDisplacementMap');
  filter.id = name;
  aperture.append(svg);
  let loaded = false, width = 0, height = 0;
  function refresh() {
    if (!loaded || signal.aborted) return;
    const w = aperture.clientWidth, h = aperture.clientHeight;
    if (!w || !h || (w === width && h === height)) return;
    width = w; height = h;
    for (const part of [filter, field]) { part.setAttribute('width', w); part.setAttribute('height', h); }
    warp.setAttribute('scale', String(Math.min(w,h) * .18));
    aperture.style.setProperty('--atv-native-glass', 'url(#' + name + ')');
  }
  const probe = new Image();
  probe.onload = () => { loaded = true; refresh(); };
  probe.src = '/television/deflection-map.png';
  return refresh;
}

function calibrationCard(kind) {
  const card = document.createElement('canvas');
  card.width = 768;
  card.height = 576;
  const ctx = card.getContext('2d');
  if (!ctx) return card;
  const w = card.width, h = card.height;
  ctx.fillStyle = '#2b3031';
  ctx.fillRect(0, 0, w, h);
  if (kind === 'bars') {
    const bars = ['#d1d1ce','#d5cc26','#38c4cb','#47b04a','#bf49af','#b7493e','#394db5'];
    bars.forEach((color, i) => {
      ctx.fillStyle = color;
      ctx.fillRect(i * w / 7, 0, w / 7 + 1, h * 0.74);
    });
  } else {
    const step = 48;
    ctx.beginPath();
    for (let x = 0; x <= w; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
    for (let y = 0; y <= h; y += step) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
    ctx.strokeStyle = '#a4adb0';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.5, h * 0.425, 0, Math.PI * 2);
    ctx.strokeStyle = '#eef0e9';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.save();
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.5, h * 0.418, 0, Math.PI * 2);
    ctx.clip();
    const bands = ['#c5c4be','#c6b748','#75b2b6','#81a66b','#ae79a5','#b07867','#667ca2'];
    bands.forEach((color, i) => {
      ctx.fillStyle = color;
      ctx.fillRect(138 + i * 70.5, 161, 71, 82);
    });
    ctx.fillStyle = '#202323';
    ctx.fillRect(131, 244, 506, 88);
    ctx.fillStyle = '#f0eee4';
    ctx.font = 'bold 34px monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText('MOVIEHELL', w / 2, h / 2);
    for (let i = 0; i < 64; i++) {
      ctx.fillStyle = i % 2 ? '#262a29' : '#d9ded9';
      ctx.fillRect(224 + i * 5, 344, 5, 43);
    }
    ctx.restore();
  }
  const y = kind === 'bars' ? h * .74 : h * .856;
  const left = kind === 'bars' ? 0 : w * .27;
  const width = w - left * 2;
  for (let i = 0; i < 9; i++) {
    const level = Math.round(16 + i * 27);
    ctx.fillStyle = 'rgb(' + [level,level,level].join(',') + ')';
    ctx.fillRect(left + i * width / 9, y, width / 9 + 1, kind === 'bars' ? h - y : 28);
  }
  return card;
}

const panelMarkup = `
  <div class="atv-wrap">
    <div class="atv-visual">
      <div class="atv-view" data-el="view">
        <div class="atv-aperture" data-el="aperture">
          <div class="atv-source-image" data-el="cardHost"></div>
          <video class="atv-video" data-el="video" playsinline muted crossorigin="anonymous" hidden></video>
          <canvas class="atv-glass" data-el="glass" aria-hidden="true"></canvas>
          <div class="atv-source-action" data-el="notice" hidden></div>
          <section class="atv-source-action atv-station-guide" data-el="guide" aria-label="Receiver station guide" hidden>
            <h2 data-el="guideTitle"></h2>
            <ul data-el="guideStations" aria-label="Channels on the receiver"></ul>
            <p data-el="guideNote"></p>
            <div class="atv-guide-actions">
              <a data-el="guideWatch" target="_blank" rel="noopener noreferrer"></a>
              <button type="button" data-el="guideGroup" hidden>Group screening</button>
            </div>
          </section>
        </div>
        <div class="atv-caption" data-el="caption" hidden></div>
      </div>
    </div>
    <section class="atv-controls" aria-label="Antenna TV controls">
      <div class="atv-readout"><strong data-el="title">Broadcast services</strong><span data-el="status" role="status"></span></div>
      <nav class="atv-camera-directory" data-el="cameraDirectory" aria-label="Live cameras" hidden>
        <h2>Live cameras <span data-el="cameraCount"></span></h2>
        <div class="atv-camera-list" data-el="cameraList"></div>
      </nav>
      <div class="atv-public-credit" data-el="publicCredit" hidden>
        <span data-el="publicCreator"></span>
        <div><a data-el="publicSource" target="_blank" rel="noopener noreferrer">Original broadcast</a> · <a data-el="publicLicense" target="_blank" rel="noopener noreferrer"></a></div>
        <span data-el="publicEffects" hidden>CRT display effects by MovieHell</span>
      </div>
      <label class="atv-field">Picture source<select data-el="source"><option value="antenna">Broadcast services</option><option value="group">Group screening</option><option value="pattern">Generated test pattern</option><option value="film">Archive · The Story of Television</option></select></label>
      <button type="button" data-el="connectFeed" hidden>Connect group feed</button>
      <form class="atv-feed-form" data-el="feedForm" autocomplete="off" hidden>
        <label class="atv-field">Distribution playlist URL<input data-el="feedInput" type="password" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="6000" required></label>
        <p>Use the HTTPS HLS distribution URL from your provider. Personal player and sign-in links cannot supply the room.</p>
        <div><button type="submit" data-el="saveFeed">Save feed</button><button type="button" data-el="cancelFeed">Cancel</button></div>
      </form>
      <button type="button" data-el="groupControl" hidden>Start group screening</button>
      <span class="atv-group-error" data-el="feedSaved" aria-live="polite" hidden>Group feed saved.</span>
      <span class="atv-group-error" data-el="groupError" role="alert" hidden></span>
      <label class="atv-field" data-el="serviceField">Broadcast service<select data-el="services" aria-label="Broadcast service"></select></label>
      <button type="button" data-el="browseCameras" hidden>Browse live cameras</button>
      <a class="atv-source-link" data-el="operator" target="_blank" rel="noopener noreferrer" hidden></a>
      <label class="atv-field" data-el="patternField" hidden>Test picture<select data-el="pattern"><option value="grid">Crosshatch and gray scale</option><option value="bars">Color bars</option></select></label>
      <div class="atv-tuner">
        <div class="atv-dial-tray">
          <button type="button" class="atv-step" data-el="prev" aria-label="Previous broadcast service" disabled>−</button>
          <button type="button" class="atv-dial" data-el="dial" role="slider" aria-label="Channel selector" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0" disabled><span aria-hidden="true"></span></button>
          <button type="button" class="atv-step" data-el="next" aria-label="Next broadcast service" disabled>+</button>
        </div>
        <div class="atv-tuning-text"><span>Channel selector</span><strong data-el="dialValue">—</strong><small data-el="fine">Fine tuning · unavailable</small></div>
      </div>
      <div class="atv-buttons">
        <button type="button" data-el="power" aria-pressed="true">Power on</button>
        <button type="button" data-el="optics" aria-pressed="true">CRT glass on</button>
        <button type="button" data-el="noise" aria-pressed="false">Interference off</button>
        <button type="button" data-el="play" hidden>Play broadcast</button>
        <button type="button" data-el="cc" aria-pressed="false" hidden>Captions off</button>
      </div>
      <label class="atv-field atv-volume"><span><span data-el="volumeLabel">Volume</span> <output data-el="level">0%</output></span><input type="range" data-el="volume" min="0" max="100" step="1" value="0"></label>
    </section>
  </div>`;

function mediaUrl(raw) {
  if (!raw) return null;
  try {
    const url = new URL(raw, location.href);
    return (url.protocol === 'https:' || (url.origin === location.origin && url.protocol === 'http:')) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function creditedMedia(feed) {
  if (!feed) return null;
  const textFields = ['name', 'credit', 'provider', 'license'];
  if (!textFields.every(field => typeof feed[field] === 'string' && feed[field].trim())) return null;
  const safe = {...feed};
  for (const field of ['url', 'home', 'licenseUrl']) {
    if (typeof feed[field] !== 'string' || !/^https:\/\//i.test(feed[field])) return null;
    safe[field] = mediaUrl(feed[field]);
    if (!safe[field]) return null;
  }
  return safe;
}

export function mountAntennaTV(container, options = {}) {
  mounted.get(container)?.();
  installStyles();
  const host = document.createElement('section');
  host.className = 'moviehell-antenna';
  host.setAttribute('aria-label', 'MovieHell Antenna TV');
  host.innerHTML = panelMarkup;
  container.append(host);
  const el = Object.fromEntries([...host.querySelectorAll('[data-el]')].map(node => [node.dataset.el, node]));
  // The screening page has a second mount point below chat. Standalone
  // tuners keep the original one-piece panel.
  const settings = options.settingsContainer && document.createElement('div');
  if (settings) {
    settings.className = 'mh-tuner-controls';
    settings.append(host.querySelector('.atv-controls'));
    options.settingsContainer.append(settings);
  }
  let roomProgram = mediaUrl(options.program?.url);
  function programChoice(keep = false) {
    let choice = el.source.querySelector('option[value="program"]');
    if (!roomProgram && !keep) {choice?.remove(); return;}
    if (!choice) {choice = new Option('', 'program'); el.source.add(choice, 1);}
    choice.textContent = roomProgram ? 'MovieHell room program' : 'Room program unavailable';
  }
  programChoice(options.preferences?.source === 'program');
  const abort = new AbortController();
  const refreshNativeGlass = installNativeGlass(el.aperture, abort.signal);
  const listen = (node, name, fn) => node.addEventListener(name, fn, {signal:abort.signal});
  const room = encodeURIComponent(String(options.room || 'general'));
  const base = new URL(options.apiBase || '/moviehell/api/tv', location.href);
  if (base.origin !== location.origin) throw new Error('The receiver control API must be on the MovieHell origin.');
  const rootPath = base.pathname.replace(/\/$/, '');
  const roomPath = '/rooms/' + room;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let glass;
  try { glass = createGlass(el.glass); } catch { glass = null; }
  const stations = BROADCASTS.filter(item => item && item.id && mediaUrl(item.url) && mediaUrl(item.home)
    && ['hls','external'].includes(item.kind)).map(item => ({
      ...item, attribution: item.kind === 'hls' && item.credit ? creditedMedia({...item, provider:item.origin}) : null
    }));
  const stationValue = item => 'station:' + item.id;
  const cameras = stations.filter(item => item.category === 'livecam' && item.region);
  const broadcasts = stations.filter(item => !cameras.includes(item));
  const cameraLinks = new Map();
  if (cameras.length) {
    el.source.add(new Option('Live cameras', 'livecams'), 1);
    el.browseCameras.textContent = 'Browse live cameras (' + cameras.length + ')';
    el.cameraCount.textContent = String(cameras.length);
    const regions = new Map();
    for (const camera of cameras) {
      let list = regions.get(camera.region);
      if (!list) {
        const heading = document.createElement('h3');
        heading.textContent = camera.region;
        list = document.createElement('ul');
        regions.set(camera.region, list);
        el.cameraList.append(heading, list);
      }
      const row = document.createElement('li'), link = document.createElement('a');
      const href = new URL('/moviehell/antenna/', location.origin);
      href.searchParams.set('service', camera.id);
      href.searchParams.set('room', options.room || 'general');
      link.href = href.href;
      link.dataset.cameraId = camera.id;
      link.textContent = camera.name;
      cameraLinks.set(camera.id, link);
      row.append(link);
      list.append(row);
    }
  }
  const tunerURL = new URL(location.href);
  const requestedId = /^\/moviehell\/antenna\/?$/.test(tunerURL.pathname) && tunerURL.searchParams.get('service');
  const requestedStation = requestedId === 'livecams' ? cameras[0] : stations.find(item => item.id === requestedId);
  const requestedGroup = requestedId === 'group-screening';
  let trackPreset = Boolean(requestedStation) || requestedGroup;
  if (requestedGroup || (!requestedStation && options.program?.group)) el.source.value = 'group';
  const requestedCamera = requestedStation?.category === 'livecam';
  if (requestedCamera) el.source.value = 'livecams';
  const preferredStation = broadcasts.find(item => item.kind !== 'external') || broadcasts[0];
  const initialStation = requestedCamera ? preferredStation : requestedStation || preferredStation;
  let serviceValue = initialStation ? stationValue(initialStation) : 'rf';
  let cameraValue = requestedCamera ? stationValue(requestedStation) : cameras.length ? stationValue(cameras[0]) : '';
  let currentCameraLink;
  let lastView;
  let card, services = [], listKey = '', status = {}, known = false, online = false;
  let receiverLabel = '', sourceTouched = Boolean(requestedStation) || requestedGroup, defaultResolved = false, waiting = false, playBlocked = false;
  let power = true, curved = true, interference = false, cc = false;
  let selectedId = '', pendingId = '', pendingGeneration = '', previousGeneration = '', tuneStarted = 0, tuningSerial = 0, posting = false;
  let sourceKey = '', generation = '', fresh = false, playbackError = '', hls, armed = false;
  let directFallback = false, playAttempt = 0;
  let frameHandle, frameKind = '', pollHandle, checkInFlight = false, cueTrack;
  let closed = false, drag;
  let groupState = null, groupUrl = null, publicFeed = null, groupRevision = 0, groupTimer;
  let groupPending = false, groupUnavailable = false, groupMessage = '';
  let editingFeed = false, feedSaved = false, savedFeedRevision = '';

  async function api(path, payload, method = payload ? 'POST' : 'GET') {
    const token = typeof options.getToken === 'function' ? await options.getToken() : options.token || '';
    const headers = {Accept:'application/json'};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (payload) headers['Content-Type'] = 'application/json';
    const timeout = payload && path.startsWith(roomPath + '/group') ? 30000 : 9000;
    const response = await fetch(rootPath + path, {
      method, headers, credentials:'same-origin', cache:'no-store',
      signal:typeof AbortSignal.any === 'function' && typeof AbortSignal.timeout === 'function' ? AbortSignal.any([abort.signal, AbortSignal.timeout(timeout)]) : abort.signal, body:payload ? JSON.stringify(payload) : undefined
    });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
      const err = new Error('Receiver request failed');
      err.status = response.status;
      throw err;
    }
    return response.json();
  }

  function newCard() {
    card = calibrationCard(el.pattern.value);
    card.setAttribute('aria-label', 'Generated ' + el.pattern.selectedOptions[0].textContent);
    el.cardHost.replaceChildren(card);
  }

  function cancelFrame() {
    if (frameKind === 'video') el.video.cancelVideoFrameCallback?.(frameHandle);
    if (frameKind === 'raf') cancelAnimationFrame(frameHandle);
    frameHandle = undefined;
    frameKind = '';
  }
  function isCameras() { return el.source.value === 'livecams'; }
  function isBroadcast() { return el.source.value === 'antenna' || isCameras(); }
  function isGroup() { return el.source.value === 'group'; }
  function station() { return isBroadcast() ? stations.find(item => stationValue(item) === (isCameras() ? cameraValue : serviceValue)) : null; }
  function updatePresetURL() {
    if (isGroup() || isCameras()) trackPreset = true;
    if (!trackPreset) return;
    const url = new URL(location.href);
    const id = isGroup() ? 'group-screening' : station()?.id;
    const previous = url.searchParams.get('service');
    const cameraTransition = isCameras() || previous === 'livecams' || cameraLinks.has(previous);
    if (isGroup() || isCameras()) url.searchParams.set('room', options.room || 'general');
    if (id) url.searchParams.set('service', id);
    else url.searchParams.delete('service');
    if (url.href !== location.href) {
      if (cameraTransition) {
        history.replaceState({...history.state, movieHellView:lastView}, '', location.href);
        history.pushState({...history.state, movieHellView:{source:el.source.value, service:serviceValue}}, '', url);
      } else history.replaceState(history.state, '', url);
    }
  }
  function isRF() { return el.source.value === 'antenna' && serviceValue === 'rf'; }
  function isMedia() { return el.source.value !== 'pattern'; }
  function mayTune() { return online && power && !posting && status.canTune === true; }
  function activeService() {
    if (isCameras()) return cameraValue;
    const id = pendingId || selectedId;
    return serviceValue === 'rf' && online && services.some(item => item.id === id) ? 'rf:' + id : serviceValue;
  }
  function refreshCatalog() {
    const active = activeService();
    const key = JSON.stringify([online, known, services, mayTune(), selectedId, active, isBroadcast()]);
    if (key === listKey) return;
    listKey = key;
    const group = label => Object.assign(document.createElement('optgroup'), {label});
    const web = group('Internet broadcasts'), cams = group('Live cameras'), rf = group('Room antenna'), remote = group('External receivers');
    for (const item of stations) {
      (item.kind === 'external' ? remote : item.category === 'livecam' ? cams : web).append(new Option(item.name, stationValue(item)));
    }
    const current = new Option(online ? 'Follow the room receiver' : known ? 'Room receiver · offline' : 'Room receiver · checking', 'rf');
    rf.append(current);
    if (online) for (const item of services) {
      const option = new Option([item.number, item.name].filter(Boolean).join(' · '), 'rf:' + item.id);
      option.disabled = !mayTune() && item.id !== selectedId;
      rf.append(option);
    }
    el.services.replaceChildren(...[web, cams, rf, remote].filter(group => group.childElementCount));
    if (!isBroadcast()) {
      const placeholder = new Option('Select a broadcast service', '');
      placeholder.disabled = true;
      el.services.prepend(placeholder);
    }
    el.services.value = isBroadcast() ? active : '';
  }
  function dialServices() {
    // Following the room receiver is local. Only an explicit selection in its group changes shared hardware.
    if (isRF()) return services.map(item => ({value:'rf:' + item.id, name:[item.number,item.name].filter(Boolean).join(' · ')}));
    const external = station()?.kind === 'external';
    const choices = isCameras() ? cameras : broadcasts.filter(item => (item.kind === 'external') === external);
    return choices.map(item => ({value:stationValue(item),name:item.name}));
  }
  function draw() {
    cancelFrame();
    const media = isMedia(), picture = media ? el.video : card;
    const show = power && (!media || (fresh && !!sourceKey && !playbackError));
    el.aperture.dataset.blank = String(!show && el.notice.hidden && el.guide.hidden);
    // Keep media accessible to the native player even while its texture is displayed.
    el.cardHost.hidden = media || !show;
    el.video.hidden = !media || !show;
    el.glass.hidden = true;
    if (show && curved && glass && !(media && directFallback)) {
      el.glass.hidden = false;
      try {
        const result = glass.draw(picture, {curvature:.82,detail:.82,power:1,interference:interference && !motion.matches ? .18 : 0,reducedMotion:motion.matches,sourceKey:media ? sourceKey : el.pattern.value});
        el.glass.hidden = result === false;
      } catch { el.glass.hidden = true; }
    }
    el.aperture.dataset.fallback = String(show && curved && el.glass.hidden);
    if (show && curved && el.glass.hidden) refreshNativeGlass();
    if (closed || document.hidden || !show || (!media && !(interference && curved && !motion.matches))) return;
    if (media && !el.video.paused && typeof el.video.requestVideoFrameCallback === 'function') {
      frameKind = 'video';
      frameHandle = el.video.requestVideoFrameCallback(draw);
    } else if ((media && !el.video.paused) || (!media && !motion.matches)) {
      frameKind = 'raf';
      frameHandle = requestAnimationFrame(draw);
    }
  }

  function clearCaptions() {
    if (cueTrack) {
      cueTrack.oncuechange = null;
      cueTrack.mode = 'disabled';
    }
    cueTrack = null;
    el.caption.textContent = '';
    el.caption.hidden = true;
  }
  function syncCaptions() {
    const track = Array.from(el.video.textTracks || []).find(t => t.kind === 'captions' || t.kind === 'subtitles');
    el.cc.hidden = !(track && sourceKey && isMedia() && power);
    if (cueTrack !== track || !cc) clearCaptions();
    el.cc.setAttribute('aria-pressed', String(cc));
    el.cc.textContent = cc ? 'Captions on' : 'Captions off';
    if (!track || !cc || !power || !isMedia()) return;
    cueTrack = track;
    track.mode = 'hidden';
    const update = () => {
      el.caption.textContent = Array.from(track.activeCues || [], cue => cue.text || '').join('\n');
      el.caption.hidden = !el.caption.textContent;
    };
    track.oncuechange = update;
    update();
  }
  function stopVideo() {
    ++playAttempt;
    waiting = false;
    playBlocked = false;
    sourceKey = '';
    fresh = false;
    armed = false;
    directFallback = false;
    playbackError = '';
    el.play.hidden = true;
    cancelFrame();
    clearCaptions();
    el.cc.hidden = true;
    if (hls) { hls.destroy(); hls = null; }
    if (el.video.hasAttribute('src') || el.video.currentSrc) {
      el.video.pause();
      el.video.removeAttribute('src');
      el.video.load();
    }
    el.video.crossOrigin = 'anonymous';
    el.video.hidden = true;
  }

  function currentName() {
    const service = services.find(s => s.id === selectedId);
    return service ? [service.number, service.name].filter(Boolean).join(' · ') : 'Antenna receiver';
  }
  function receiverState() {
    if (!known) return 'Checking receiver…';
    if (!online || status.state === 'offline') return 'Receiver offline';
    if (pendingId && performance.now() - tuneStarted > 20000) return 'Tune unconfirmed';
    if (posting || pendingId || status.state === 'tuning') return 'Tuning';
    if (status.state === 'idle') return 'Receiver ready';
    if (status.state === 'busy') return 'Receiver busy';
    if (['no_lock','no-lock'].includes(status.state) || status.locked === false) return 'No RF lock';
    if (playbackError) return playbackError;
    if (status.locked === true && sourceKey) {
      if (playBlocked || (fresh && el.video.paused)) return 'RF locked · press Play';
      if (!fresh || waiting) return 'RF locked · buffering';
      return 'Live antenna';
    }
    if (status.locked === true) return 'RF locked · awaiting video';
    return 'Receiver ready';
  }
  let shownGuide;
  function displayGuide(item) {
    el.guide.hidden = !item;
    if (!item || item === shownGuide) return;
    shownGuide = item;
    el.guideTitle.textContent = item.origin || item.name;
    const channels = (Array.isArray(item.guide) ? item.guide : []).filter(label => typeof label === 'string');
    el.guideStations.replaceChildren(...channels.map(label => {
      const line = document.createElement('li');
      line.textContent = label;
      return line;
    }));
    el.guideStations.hidden = !channels.length;
    el.guideNote.textContent = item.note || '';
    el.guideNote.hidden = !item.note;
    el.guideWatch.href = mediaUrl(item.url);
    el.guideWatch.textContent = item.action + ' ↗';
    el.guideWatch.setAttribute('aria-label', item.action + ' (opens in a new tab)');
    el.guideGroup.hidden = item.groupScreening !== true;
  }
  function display() {
    const rf = isRF(), media = isMedia(), film = el.source.value === 'film', item = station();
    lastView = {source:el.source.value, service:serviceValue};
    el.cameraDirectory.hidden = !isCameras();
    el.browseCameras.hidden = !cameras.length || isCameras();
    el.serviceField.hidden = isCameras();
    const linkForCamera = isCameras() && item ? cameraLinks.get(item.id) : null;
    if (linkForCamera !== currentCameraLink) {
      currentCameraLink?.removeAttribute('aria-current');
      linkForCamera?.setAttribute('aria-current', 'true');
      currentCameraLink = linkForCamera;
    }
    const external = item?.kind === 'external';
    const guided = external && !!item.action;
    displayGuide(power && guided ? item : null);
    const group = isGroup();
    const camera = group ? publicFeed : null;
    const credit = camera || item?.attribution;
    el.publicCredit.hidden = !credit || !power;
    if (credit) {
      el.publicCreator.textContent = credit.credit === credit.provider ? credit.credit : credit.credit + ' · ' + credit.provider;
      el.publicSource.href = credit.home;
      el.publicLicense.href = credit.licenseUrl;
      el.publicLicense.textContent = credit.license;
      el.publicEffects.hidden = !power || !curved || !fresh || !!playbackError;
    }
    const canConnect = group && groupState?.canConfigure && !groupState.active;
    if (editingFeed && !canConnect) closeFeedForm();
    el.connectFeed.hidden = !canConnect || editingFeed;
    el.connectFeed.textContent = groupState?.configured ? 'Change group feed' : 'Connect group feed';
    el.connectFeed.disabled = groupPending;
    el.feedForm.hidden = !editingFeed;
    el.feedInput.disabled = el.cancelFeed.disabled = el.saveFeed.disabled = groupPending;
    el.saveFeed.textContent = groupPending && editingFeed ? 'Checking feed…' : 'Save feed';
    el.feedSaved.hidden = !group || !feedSaved || !groupState?.configured || groupState.active;
    el.groupControl.hidden = !group || !groupState?.canProject;
    el.groupControl.disabled = editingFeed || groupPending || !groupState?.configured && !groupState?.active;
    el.groupControl.textContent = groupState?.active ? 'End group screening' : 'Start group screening';
    el.groupError.hidden = !group || !groupMessage;
    el.groupError.textContent = groupMessage;
    host.dataset.power = String(power);
    refreshCatalog();
    const choices = dialServices(), picked = drag?.value || activeService();
    const index = Math.max(0, choices.findIndex(choice => choice.value === picked));
    el.dial.disabled = el.prev.disabled = el.next.disabled = !power || choices.length < 2 || (rf && !mayTune());
    el.patternField.hidden = media;
    el.dial.setAttribute('aria-valuemax', String(Math.max(0, choices.length - 1)));
    el.dial.setAttribute('aria-valuenow', String(index));
    const channel = isBroadcast() ? choices.find(choice => choice.value === picked)?.name
      || (rf ? currentName() : item?.name) : null;
    el.dialValue.textContent = channel || '—';
    el.dial.setAttribute('aria-valuetext', channel || 'Select a broadcast service');
    el.dial.style.setProperty('--atv-turn', (-135 + (choices.length > 1 ? index / (choices.length - 1) * 270 : 0)) + 'deg');
    el.fine.textContent = rf ? (online ? mayTune() ? 'Room tuning · automatic fine tune' : 'Room tuning · view only' : 'Room receiver offline')
      : external ? 'Tuning at the receiver site' : 'Local selection';
    el.title.textContent = power ? (camera?.name || item?.name || (group ? 'Group screening' : rf ? currentName() : film ? 'The Story of Television'
      : media ? String(options.program?.name || 'Room program') : 'Generated test pattern')) : 'Power off';
    const state = playbackError || (playBlocked ? 'Press Play' : !fresh ? 'Connecting…'
      : el.video.ended ? 'Ended' : el.video.paused ? 'Paused' : waiting ? 'Buffering…' : 'Playing');
    const receiver = receiverState();
    const groupLabel = groupUnavailable ? 'Screening status unavailable' : !groupState ? 'Checking room screening…'
      : groupState.active && groupUrl ? 'Room broadcast · ' + state : camera ? 'Internet live camera · ' + state
      : !groupState.configured ? 'No group feed connected'
      : groupState.active ? 'Group feed unavailable' : groupState.canProject ? 'Ready to start a room screening' : 'Waiting for the projectionist';
    const origin = item && (item.origin || new URL(mediaUrl(item.home)).hostname);
    const line = !power ? 'Power off' : group ? groupLabel : guided ? 'External receiver · Personal viewing on the operator’s site'
      : external ? 'External receiver · ' + origin + ' · opens at the receiving station'
      : item ? (isCameras() ? 'Internet live camera · ' : 'Internet broadcast · ') + origin + ' · ' + state
      : rf ? receiver + (receiverLabel && online ? ' · ' + receiverLabel : '') + (online && !mayTune() && !posting ? ' · view only' : '')
      : film ? 'Recorded film · Prelinger Archives · ' + state
      : media ? (roomProgram ? 'MovieHell room stream · ' + state : 'Room program unavailable')
      : 'Generated locally · simulated television picture';
    if (el.status.textContent !== line) el.status.textContent = line;
    el.status.dataset.live = String(rf && receiver === 'Live antenna' && power);
    const notice = !power || guided ? '' : external ? 'Tune this receiver on its operator’s site.'
      : playbackError ? playbackError : playBlocked ? 'Press Play to start the picture.'
      : group && !fresh ? groupLabel : (item?.kind === 'hls' && !fresh) ? 'Connecting to ' + item.name + '…'
      : rf && !fresh ? receiver : '';
    el.notice.textContent = notice;
    el.notice.hidden = !notice;
    const link = item ? mediaUrl(external ? item.url : item.home) : film ? 'https://archive.org/details/story_of_television' : '';
    el.operator.hidden = !link || guided || !!credit;
    if (!el.operator.hidden) {
      el.operator.href = link;
      el.operator.textContent = external ? 'Open ' + item.name + ' ↗' : film ? 'View archive source ↗' : 'Watch at ' + origin + ' ↗';
    } else el.operator.removeAttribute('href');
    const browserVideo = media && !external;
    const videoOnly = item?.audio === false || camera?.audio === false;
    el.volume.disabled = !power || !browserVideo || videoOnly;
    el.volumeLabel.textContent = videoOnly ? 'Video only' : 'Volume';
    el.level.hidden = videoOnly;
    el.optics.disabled = !power || external;
    el.optics.setAttribute('aria-pressed', String(curved));
    el.optics.textContent = external ? 'Operator picture' : curved ? 'CRT glass on' : 'Original picture';
    el.power.setAttribute('aria-pressed', String(power));
    el.power.textContent = power ? 'Power on' : 'Power off';
    el.noise.disabled = !power || !curved || motion.matches || media;
    el.noise.setAttribute('aria-pressed', String(!el.noise.disabled && interference));
    el.noise.textContent = (!el.noise.disabled && interference) ? 'Interference on' : 'Interference off';
    el.noise.title = 'Simulated interference on the generated test pattern';
    if (media) interference = false;
    el.play.hidden = !power || !sourceKey || external;
    el.play.textContent = playbackError || waiting ? 'Retry playback' : el.video.ended ? 'Replay'
      : !fresh && !playBlocked ? 'Retry connection' : el.video.paused || playBlocked ? 'Play' : 'Pause';
    draw();
  }

  function retryFilmWithoutCORS() {
    if (el.source.value !== 'film' || directFallback) return false;
    directFallback = true;
    fresh = false;
    waiting = false;
    playbackError = '';
    el.video.removeAttribute('crossorigin');
    el.video.src = filmURL;
    el.video.load();
    requestPlay();
    display();
    return true;
  }
  function requestPlay() {
    const attempt = ++playAttempt;
    armed = true;
    playBlocked = false;
    el.video.play().catch(error => {
      if (attempt !== playAttempt || !sourceKey || error.name === 'AbortError') return;
      if (error.name === 'NotAllowedError') playBlocked = true;
      else if (retryFilmWithoutCORS()) return;
      else if (!playbackError) playbackError = 'Playback unavailable in this browser';
      display();
    });
  }

  function streamForStatus() {
    const film = el.source.value === 'film', program = el.source.value === 'program';
    const item = station();
    const local = item && item.kind !== 'external';
    const url = isGroup() ? groupUrl : local ? mediaUrl(item.url) : film ? filmURL : program ? roomProgram : mediaUrl(status.playbackUrl);
    const validRF = online && isRF() && !posting && !pendingId && status.sourceKind === 'ota'
      && status.locked === true && status.serviceId && status.generation != null
      && !['offline','tuning','busy','no_lock','no-lock'].includes(status.state);
    const valid = power && url && (validRF || film || program || local || isGroup());
    const key = valid ? JSON.stringify([el.source.value, item?.id || '', validRF ? status.generation : '', validRF ? status.serviceId : '', url]) : '';
    if (key === sourceKey) return;
    stopVideo();
    if (!key) return;
    sourceKey = key;
    const video = el.video;
    const attempt = () => { if (key === sourceKey) requestPlay(); };
    if (film) {
      video.src = url;
      attempt();
      return;
    }
    const Hls = options.Hls || window.Hls;
    const groupPlayback = isGroup() || (program && options.program?.group === true);
    const managed = Hls?.isSupported?.();
    if (video.canPlayType('application/vnd.apple.mpegurl') && !(groupPlayback && managed)) {
      video.src = url;
      attempt();
    } else if (managed) {
      hls = new Hls(groupPlayback ? {enableWorker:true, lowLatencyMode:true} : undefined);
      hls.on(Hls.Events.MANIFEST_PARSED, attempt);
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (!data.fatal || key !== sourceKey) return;
        fresh = false;
        playbackError = /codec|incompatible/i.test(data.details || '') ? 'Unsupported broadcast codec'
          : data.type === 'networkError' ? 'Broadcast connection failed' : 'Playback stalled';
        el.play.hidden = false;
        display();
      });
      hls.loadSource(url);
      hls.attachMedia(video);
    } else {
      playbackError = 'HLS playback unavailable in this browser';
      display();
    }
  }
  function applyStatus(data) {
    status = data && typeof data === 'object' ? {...data, locked: data.locked ?? data.lock} : {};
    if (status.state === 'offline' || status.online === false || status.receiverConnected === false) online = false;
    if (status.receiverLabel) receiverLabel = String(status.receiverLabel);
    const receivedGeneration = String(status.generation ?? '');
    if (pendingId) {
      const sameTune = String(status.serviceId ?? '') === pendingId && receivedGeneration
        && (pendingGeneration ? receivedGeneration === pendingGeneration : receivedGeneration !== previousGeneration);
      if (!online || status.state === 'busy' || (sameTune && status.state !== 'tuning')) {
        pendingId = ''; pendingGeneration = '';
      } else {
        // Polls can still report the previous hardware state after a successful POST.
        if (isRF()) stopVideo();
        display(); return;
      }
    }
    generation = receivedGeneration;
    selectedId = status.serviceId ? String(status.serviceId) : '';
    if (!defaultResolved) {
      if (!sourceTouched && online && status.sourceKind === 'ota' && status.locked === true && selectedId) serviceValue = 'rf';
      defaultResolved = true;
    }
    streamForStatus();
    display();
  }
  function applyList(data) {
    online = (data.online ?? data.receiverConnected) === true;
    receiverLabel = String(data.receiverLabel || '');
    services = Array.isArray(data.services) ? data.services.filter(s => s && typeof s.id === 'string' && s.id).map(s => ({
      id:s.id, number:String(s.number || ''), name:String(s.name || s.id)
    })) : [];
  }
  async function poll() {
    if (closed || checkInFlight || document.hidden) return;
    checkInFlight = true;
    clearTimeout(pollHandle);
    const atStart = tuningSerial;
    try {
      const [data, state] = await Promise.all([api('/services?room=' + room), api(roomPath + '/status')]);
      if (closed || atStart !== tuningSerial) return;
      known = true;
      applyList(data);
      applyStatus(state);
    } catch {
      if (closed || atStart !== tuningSerial) return;
      known = true;
      applyList({online:false});
      applyStatus({state:'offline'});
    } finally {
      checkInFlight = false;
      if (!closed && !document.hidden) pollHandle = setTimeout(poll, online ? 2800 : 18000);
    }
  }

  function applyGroupState(value) {
    groupState = value;
    groupUnavailable = !value;
    publicFeed = !options.program?.group && value?.configured === false && value.active === false ? creditedMedia(value.publicFeed) : null;
    groupUrl = publicFeed?.url || null;
    const stream = value?.stream;
    if (value?.active && value.configured && stream?.id === 'moviehell:group-broadcast') {
      const url = mediaUrl(stream.hlsUrl);
      const expected = new URL('/moviehell/antenna/group-media/' + room + '/index.m3u8', location.origin);
      if (url === expected.href) groupUrl = url;
    }
    streamForStatus();
    display();
  }

  function scheduleGroupCheck() {
    clearTimeout(groupTimer);
    if (!closed && isGroup() && !document.hidden) groupTimer = setTimeout(checkGroup, groupState?.configured || publicFeed ? 6000 : 18000);
  }
  async function checkGroup() {
    clearTimeout(groupTimer);
    if (closed || !isGroup() || groupPending || editingFeed || document.hidden) return;
    const revision = ++groupRevision;
    try {
      const value = await api(roomPath + '/group');
      if (!closed && revision === groupRevision) applyGroupState(value?.ok ? value : null);
    } catch {
      if (!closed && revision === groupRevision) applyGroupState(null);
    } finally {
      if (!closed && revision === groupRevision) scheduleGroupCheck();
    }
  }
  function closeFeedForm() {
    el.feedInput.value = '';
    el.feedInput.setCustomValidity('');
    editingFeed = false;
  }
  async function saveFeed(event) {
    event.preventDefault();
    if (!editingFeed || !isGroup() || !groupState?.canConfigure || groupPending) return;
    let url;
    try {
      url = new URL(el.feedInput.value.trim());
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error();
    } catch {
      el.feedInput.setCustomValidity('Enter an HTTPS distribution playlist URL.');
      el.feedInput.reportValidity();
      return;
    }
    const revision = ++groupRevision;
    groupPending = true;
    groupMessage = '';
    el.feedInput.value = '';
    display();
    try {
      const result = await api(roomPath + '/group/source', {url:url.href}, 'PUT');
      if (closed || revision !== groupRevision) return;
      if (!result?.ok || !result.configured) throw new Error();
      savedFeedRevision = typeof result.revision === 'string' ? result.revision : '';
      closeFeedForm();
      feedSaved = true;
      applyGroupState({...groupState, configured:true});
    } catch (error) {
      if (closed || revision !== groupRevision) return;
      closeFeedForm();
      if ([401,403].includes(error.status)) {
        groupState = {...groupState, canConfigure:false, canProject:false};
        groupMessage = 'Administrator sign-in required.';
      } else {
        groupMessage = error.status === 409 ? 'The room changed. Check its screening status.'
          : 'Could not connect the feed. Check the distribution playlist and try again.';
      }
    } finally {
      if (!closed && revision === groupRevision) {
        groupPending = false;
        display();
        if (isGroup()) {
          if (groupState?.configured && !el.groupControl.hidden) el.groupControl.focus();
          else if (!el.connectFeed.hidden) el.connectFeed.focus();
          checkGroup();
        }
      }
    }
  }
  async function changeGroupScreening() {
    if (!isGroup() || !groupState?.canProject || groupPending || (!groupState.active && !groupState.configured)) return;
    const action = groupState.active ? 'stop' : 'start';
    const revision = ++groupRevision;
    groupPending = true;
    feedSaved = false;
    groupMessage = '';
    clearTimeout(groupTimer);
    display();
    try {
      const command = {action};
      if (action === 'start' && savedFeedRevision) command.expectedRevision = savedFeedRevision;
      const value = await api(roomPath + '/group', command);
      if (closed || revision !== groupRevision) return;
      if (!value?.ok) throw new Error('Group update failed');
      if (action === 'start') savedFeedRevision = '';
      applyGroupState(value);
      options.onGroupChange?.(value.stream || null);
    } catch (error) {
      if (closed || revision !== groupRevision) return;
      groupMessage = error.status === 403 || error.status === 401 ? 'Administrator sign-in required.'
        : action === 'start' && error.status === 409 && savedFeedRevision ? 'The room feed is updating. Try Start again in a moment.'
        : action === 'start' && error.status === 503 ? 'The group feed is unavailable. Check the feed and try again.'
        : 'The screening change could not be confirmed. Check the room status and try again.';
      if (error.status === 403 || error.status === 401) groupState = {...groupState, canProject:false};
    } finally {
      if (!closed && revision === groupRevision) {
        groupPending = false;
        display();
        checkGroup();
      }
    }
  }

  function selectService(value, writeHistory = true) {
    const id = value.startsWith('rf:') ? value.slice(3) : '';
    if (id && id !== selectedId && !mayTune()) {display(); return;}
    sourceTouched = true;
    clearTimeout(groupTimer);
    if (value.startsWith('station:') && cameraLinks.has(value.slice(8))) {
      cameraValue = value;
      el.source.value = 'livecams';
    } else {
      serviceValue = value === 'rf' || id ? 'rf' : value;
      el.source.value = 'antenna';
    }
    if (writeHistory) updatePresetURL();
    if (id && mayTune() && (id !== selectedId || status.locked !== true)) {tune(id); return;}
    streamForStatus();
    display();
  }
  async function tune(id) {
    if (!isRF() || !mayTune() || !services.some(item => item.id === id)) return;
    if (!pendingId && id === selectedId && status.locked) return;
    const serial = ++tuningSerial;
    posting = true;
    pendingId = id; pendingGeneration = ''; previousGeneration = generation; tuneStarted = performance.now();
    stopVideo();
    display();
    try {
      const result = await api(roomPath + '/tune', {serviceId:id, requestId:crypto.randomUUID()});
      if (closed || serial !== tuningSerial) return;
      posting = false;
      pendingGeneration = String(result?.generation ?? '');
      display();
      clearTimeout(pollHandle);
      poll();
    } catch (error) {
      if (closed || serial !== tuningSerial) return;
      posting = false;
      pendingId = ''; pendingGeneration = '';
      if (error.status === 403 || error.status === 401) status = {...status,canTune:false};
      applyStatus({...status,locked:false,state:error.status === 409 ? 'busy' : 'no_lock'});
      if (isRF()) el.status.textContent = error.status === 403 || error.status === 401 ? 'Host permission required'
        : error.status === 409 ? 'Receiver busy' : 'Tune request failed';
    }
  }
  function step(delta) {
    const choices = dialServices();
    if (!power || choices.length < 2) return;
    const current = isBroadcast() ? choices.findIndex(item => item.value === activeService()) : -1;
    const next = current < 0 ? delta < 0 ? choices.length - 1 : 0 : (current + delta + choices.length) % choices.length;
    selectService(choices[next].value);
  }
  listen(el.prev, 'click', () => step(-1));
  listen(el.next, 'click', () => step(1));
  listen(el.services, 'change', () => selectService(el.services.value));
  listen(el.browseCameras, 'click', () => {
    selectService(cameraValue);
    currentCameraLink?.focus({preventScroll:true});
  });
  listen(el.cameraList, 'click', event => {
    const link = event.target.closest('a[data-camera-id]');
    if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    selectService('station:' + link.dataset.cameraId);
  });
  listen(el.dial, 'keydown', event => {
    const moves = {ArrowRight:1,ArrowUp:1,ArrowLeft:-1,ArrowDown:-1};
    if (event.key in moves) {event.preventDefault(); step(moves[event.key]);}
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const choices = dialServices();
      if (choices.length) selectService(choices[event.key === 'Home' ? 0 : choices.length - 1].value);
    }
  });
  listen(el.dial, 'pointerdown', event => {
    if (el.dial.disabled || event.button !== 0) return;
    const choices = dialServices(), index = choices.findIndex(item => item.value === activeService());
    drag = {id:event.pointerId,x:event.clientX,y:event.clientY,index:Math.max(0,index),choices,value:activeService()};
    el.dial.setPointerCapture(event.pointerId);
  });
  listen(el.dial, 'pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX-drag.x, dy = drag.y-event.clientY;
    const at = drag.index + Math.round((Math.abs(dx) > Math.abs(dy) ? dx : dy) / 18);
    drag.value = drag.choices[Math.max(0, Math.min(drag.choices.length - 1, at))].value;
    display();
  });
  listen(el.dial, 'pointerup', event => {
    if (drag?.id !== event.pointerId) return;
    const pick = drag.value, click = Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<5;
    drag = null;
    if (click) step(1); else selectService(pick);
  });
  listen(el.dial, 'pointercancel', () => {drag=null; display();});
  listen(el.dial, 'click', event => { if (!event.detail && !drag) step(1); });
  function selectPicture(writeHistory = true) {
    sourceTouched = true;
    groupMessage = '';
    feedSaved = false;
    clearTimeout(groupTimer);
    if (isGroup()) { groupUrl = null; publicFeed = null; groupState = null; groupUnavailable = false; }
    if (writeHistory) updatePresetURL();
    streamForStatus();
    display();
    if (isGroup()) checkGroup();
  }
  listen(el.source, 'change', () => selectPicture());
  listen(window, 'popstate', () => {
    const url = new URL(location.href);
    if (!/^\/moviehell\/antenna\/?$/.test(url.pathname)) return;
    const id = url.searchParams.get('service');
    const target = id === 'livecams' ? cameras[0] : stations.find(candidate => candidate.id === id);
    if (target) { selectService(stationValue(target), false); return; }
    const view = history.state?.movieHellView;
    if (id === 'group-screening') el.source.value = 'group';
    else if (!id && view && [...el.source.options].some(option => option.value === view.source)) {
      el.source.value = view.source;
      if (view.service === 'rf' || broadcasts.some(candidate => stationValue(candidate) === view.service)) serviceValue = view.service;
    } else return;
    selectPicture(false);
  });
  listen(el.guideGroup, 'click', () => {
    el.source.value = 'group';
    selectPicture();
    el.source.focus();
  });
  listen(el.groupControl, 'click', changeGroupScreening);
  listen(el.connectFeed, 'click', () => {
    if (!isGroup() || !groupState?.canConfigure || groupPending) return;
    clearTimeout(groupTimer);
    ++groupRevision;
    editingFeed = true;
    feedSaved = false;
    groupMessage = '';
    display();
    el.feedInput.focus();
  });
  listen(el.feedInput, 'input', () => el.feedInput.setCustomValidity(''));
  listen(el.feedForm, 'submit', saveFeed);
  listen(el.cancelFeed, 'click', () => {
    closeFeedForm();
    display();
    el.connectFeed.focus();
    checkGroup();
  });
  listen(el.pattern, 'change', () => { newCard(); draw(); });
  listen(el.power, 'click', () => {power = !power; streamForStatus(); display();});
  listen(el.optics, 'click', () => {curved = !curved; display();});
  listen(el.noise, 'click', () => {interference = !interference; display();});
  listen(el.volume, 'input', () => {
    const level = Number(el.volume.value);
    el.video.volume = level / 100;
    el.video.muted = level === 0;
    el.level.textContent = level + '%';
  });
  listen(el.cc, 'click', () => {cc = !cc; syncCaptions();});
  listen(el.play, 'click', () => {
    if (!sourceKey) return;
    if (playbackError || waiting || (!fresh && !playBlocked)) {stopVideo(); streamForStatus(); display(); return;}
    if (!el.video.paused && !el.video.ended) {el.video.pause(); display(); return;}
    requestPlay();
  });
  listen(el.video, 'loadeddata', () => {
    if (!armed || !sourceKey || !isMedia() || !power || el.video.readyState < 2) return;
    fresh = true;
    playbackError = '';
    display();
    syncCaptions();
  });
  listen(el.video, 'playing', () => {
    if (!sourceKey || !armed || el.video.readyState < 2) return;
    fresh = true; playBlocked = false; waiting = false; playbackError = ''; display();
    syncCaptions();
  });
  listen(el.video, 'waiting', () => {if (sourceKey && fresh) {waiting=true; display();}});
  listen(el.video, 'pause', display);
  listen(el.video, 'ended', display);
  listen(el.video, 'error', () => {
    if (!sourceKey || !armed || !el.video.error) return;
    if (retryFilmWithoutCORS()) return;
    fresh=false; playbackError=el.video.error.code === 4 ? 'Unsupported media format or unavailable source' : 'Playback unavailable'; el.play.hidden=false; display();
  });
  if (el.video.textTracks?.addEventListener) listen(el.video.textTracks, 'addtrack', syncCaptions);
  listen(motion, 'change', () => {if (motion.matches) interference=false; display();});
  const observe = window.ResizeObserver ? new ResizeObserver(draw) : null;
  observe?.observe(el.aperture);
  listen(document,'visibilitychange',() => {
    clearTimeout(pollHandle);
    clearTimeout(groupTimer);
    if (!document.hidden) {poll();checkGroup();draw();}
    else cancelFrame();
  });
  const saved = options.preferences;
  if (saved && typeof saved === 'object') {
    const preferred = [...el.source.options].find(item => item.value === saved.source);
    const restoreSelection = saved.sourceTouched === true && !requestedStation && !requestedGroup;
    if (restoreSelection) {
      sourceTouched = true;
      if (preferred) el.source.value = preferred.value;
    }
    if (saved.pattern === 'bars') el.pattern.value = 'bars';
    curved = saved.curved !== false; power = saved.power !== false;
    interference = saved.interference === true && !motion.matches && !isMedia();
    cc = saved.cc === true;
    if (restoreSelection) {
      if (saved.service === 'rf' || (saved.source === 'antenna' && !saved.service)) serviceValue = 'rf';
      else if (cameras.some(item => stationValue(item) === saved.service)) {
        cameraValue = saved.service;
        if (isBroadcast()) el.source.value = 'livecams';
      } else if (broadcasts.some(item => stationValue(item) === saved.service)) serviceValue = saved.service;
    }
    const level = Math.max(0, Math.min(100, Number(saved.volume) || 0));
    el.volume.value = String(level); el.level.textContent = level + '%';
    el.video.volume = level / 100; el.video.muted = level === 0;
  }
  newCard();
  streamForStatus();
  display();
  poll();
  if (isGroup()) checkGroup();
  function teardown() {
    closed = true; abort.abort(); clearTimeout(pollHandle); clearTimeout(groupTimer);
    savedFeedRevision = '';
    closeFeedForm();
    stopVideo(); observe?.disconnect(); glass?.destroy?.();
    settings?.remove();
    host.remove();
    if (mounted.get(container) === teardown) mounted.delete(container);
  }
  // Roles and stream metadata arrive after the stage mounts. Preserve local controls.
  teardown.updateOptions = next => {
    if (closed || !next) return;
    const was = roomProgram;
    const wasGroup = options.program?.group === true;
    const changedAuth = options.host !== next.host || options.token !== next.token;
    options = {...options, ...next};
    const nativeGroupChanged = wasGroup !== (options.program?.group === true);
    if (nativeGroupChanged && options.program?.group && publicFeed) {
      publicFeed = null;
      groupUrl = null;
      groupState = null;
    }
    if (nativeGroupChanged && options.program?.group && !sourceTouched) el.source.value = 'group';
    roomProgram = mediaUrl(options.program?.url);
    programChoice(el.source.value === 'program');
    if (wasGroup && !options.program?.group && !sourceTouched && isGroup()) el.source.value = roomProgram ? 'program' : 'antenna';
    if (nativeGroupChanged && !sourceTouched) streamForStatus();
    if (was !== roomProgram && el.source.value === 'program') streamForStatus();
    if (changedAuth || nativeGroupChanged) {
      if (changedAuth) {
        ++groupRevision;
        groupPending = false;
        closeFeedForm();
        feedSaved = false;
        savedFeedRevision = '';
        groupMessage = '';
        if (groupState) groupState = {...groupState, canConfigure:false, canProject:false};
      }
      if (nativeGroupChanged && options.program?.group && editingFeed) {
        closeFeedForm();
        if (groupState) groupState = {...groupState, active:true, canConfigure:false};
      }
      if (nativeGroupChanged && !options.program?.group) {
        groupUrl = null;
        if (groupState) groupState = {...groupState, active:false};
      }
      if (isGroup()) {streamForStatus();checkGroup();}
    }
    display();
    if (changedAuth) {clearTimeout(pollHandle);poll();}
  };
  teardown.getPreferences = () => ({
    source:el.source.value,sourceTouched,pattern:el.pattern.value,volume:el.volume.value,
    service:isCameras() ? cameraValue : serviceValue,power,curved,interference,cc
  });
  mounted.set(container,teardown);
  return teardown;
}
