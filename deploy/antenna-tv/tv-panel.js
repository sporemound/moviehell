import { createGlass } from './glass.js';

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
        <div class="atv-rig">
          <div class="atv-aperture" data-el="aperture">
            <div class="atv-source-image" data-el="cardHost"></div>
            <video class="atv-video" data-el="video" playsinline muted crossorigin="anonymous" hidden></video>
            <canvas class="atv-glass" data-el="glass" aria-hidden="true"></canvas>
          </div>
          <img class="atv-cabinet" src="/television/cabinet.webp" width="700" height="1000" alt="The mahogany RCA Victor CT-100 television cabinet.">
        </div>
        <div class="atv-caption" data-el="caption" hidden></div>
      </div>
      <div class="atv-model"><span>RCA Victor CT-100 <small>1954</small></span><button type="button" class="atv-linkbtn" data-el="framing" aria-pressed="false">Show full cabinet</button></div>
    </div>
    <section class="atv-controls" aria-label="Antenna TV controls">
      <div class="atv-readout"><strong data-el="title">Generated test pattern</strong><span data-el="status" role="status">Checking receiver…</span></div>
      <label class="atv-field">Picture source<select data-el="source"><option value="pattern">Generated test pattern</option><option value="antenna">Antenna receiver</option><option value="film">Archive · The Story of Television</option></select></label>
      <label class="atv-field" data-el="patternField">Test picture<select data-el="pattern"><option value="grid">Crosshatch and gray scale</option><option value="bars">Color bars</option></select></label>
      <label class="atv-field" data-el="serviceField" hidden>Broadcast service<select data-el="services" disabled></select></label>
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
      <label class="atv-field atv-volume"><span>Volume <output data-el="level">0%</output></span><input type="range" data-el="volume" min="0" max="100" step="1" value="0"></label>
    </section>
  </div>
  <details class="atv-more"><summary>External receivers and cabinet credits</summary>
    <div><p><a href="https://oe6vag.net/qo100/receiver.html" target="_blank" rel="noopener noreferrer">Tune OE6VAG’s QO-100 satellite receiver</a> or <a href="https://puffer.stanford.edu/" target="_blank" rel="noopener noreferrer">watch Stanford Puffer’s Bay Area antenna</a>. Both open at the receiving station’s own site.</p>
    <p><cite>Color TV by RCA Victor</cite>, The Children’s Museum of Indianapolis. Cropped, perspective-corrected and masked. <a href="https://www.digitalindy.org/digital/collection/tcm/id/722/" target="_blank" rel="noopener noreferrer">Museum photograph</a> · <a href="https://creativecommons.org/licenses/by-sa/3.0/" target="_blank" rel="noopener noreferrer">CC BY-SA 3.0</a> · <a href="/television/?model=rca">Television collection</a></p><p><cite>The Story of Television</cite> (1956), RCA, Prelinger Archives. <a href="https://archive.org/details/story_of_television" target="_blank" rel="noopener noreferrer">Public-domain film and source</a></p></div>
  </details>`;

function mediaUrl(raw) {
  if (!raw) return null;
  try {
    const url = new URL(raw, location.href);
    return (url.protocol === 'https:' || (url.origin === location.origin && url.protocol === 'http:')) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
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
  let card, services = [], listKey = '', status = {}, known = false, online = false;
  let receiverLabel = '', displayIndex = 0, sourceTouched = false;
  let power = true, curved = true, interference = false, expanded = false, cc = false;
  let selectedId = '', pendingId = '', pendingGeneration = '', previousGeneration = '', tuneStarted = 0, tuningSerial = 0, posting = false;
  let sourceKey = '', generation = '', fresh = false, playbackError = '', hls, armed = false;
  let directFallback = false;
  let frameHandle, frameKind = '', pollHandle, checkInFlight = false, cueTrack;
  let closed = false, drag;

  async function api(path, payload) {
    const token = typeof options.getToken === 'function' ? await options.getToken() : options.token || '';
    const headers = {Accept:'application/json'};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (payload) headers['Content-Type'] = 'application/json';
    const response = await fetch(rootPath + path, {
      method:payload ? 'POST' : 'GET', headers, credentials:'same-origin', cache:'no-store',
      signal:typeof AbortSignal.any === 'function' && typeof AbortSignal.timeout === 'function' ? AbortSignal.any([abort.signal, AbortSignal.timeout(9000)]) : abort.signal, body:payload ? JSON.stringify(payload) : undefined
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
  function isRF() { return el.source.value === 'antenna'; }
  function isMedia() { return el.source.value !== 'pattern'; }
  function mayTune() {
    return online && power && !posting && isRF() && services.length > 0
      && (status.canTune === true || (status.canTune !== false && (options.canTune === true || options.host === true)));
  }
  function draw() {
    cancelFrame();
    const media = isMedia(), picture = media ? el.video : card;
    const show = power && (!media || (fresh && !!sourceKey && !playbackError));
    el.aperture.dataset.blank = String(!show);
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
    if (status.locked === true && sourceKey) return fresh && !el.video.paused ? 'Live antenna' : fresh ? 'RF locked · press Play' : 'RF locked · buffering';
    if (status.locked === true) return 'RF locked · awaiting video';
    return 'Receiver ready';
  }
  function display() {
    const rf = isRF(), media = isMedia(), film = el.source.value === 'film', s = receiverState();
    host.dataset.power = String(power);
    el.services.disabled = !mayTune();
    el.dial.disabled = el.prev.disabled = el.next.disabled = !mayTune();
    el.patternField.hidden = media;
    el.serviceField.hidden = !rf;
    el.dial.setAttribute('aria-valuemax', String(Math.max(0, services.length - 1)));
    el.dial.setAttribute('aria-valuenow', String(services.length ? displayIndex : 0));
    const channel = services[displayIndex];
    const channelLabel = rf && channel ? channel.number || channel.name : '—';
    el.dialValue.textContent = channelLabel;
    el.dial.setAttribute('aria-valuetext', channelLabel === '—' ? 'No broadcast service selected' : channelLabel);
    el.dial.style.setProperty('--atv-turn', (-135 + (services.length > 1 ? displayIndex / (services.length - 1) * 270 : 0)) + 'deg');
    el.fine.textContent = online ? 'Fine tuning · automatic' : 'Fine tuning · unavailable';
    const pictureTitle = rf ? (online && selectedId ? currentName() : 'Antenna receiver')
      : film ? 'The Story of Television' : media ? String(options.program?.name || 'Room program') : 'Generated test pattern';
    el.title.textContent = power ? pictureTitle : 'Power off';
    const line = rf ? s + (receiverLabel && online ? ' · ' + receiverLabel : '')
      : media ? ((film ? 'Recorded film · Prelinger Archives' : roomProgram ? 'MovieHell internet stream' : 'Room program unavailable') + (playbackError ? ' · ' + playbackError : ''))
      : online ? 'Receiver available' : known ? 'Receiver offline' : 'Checking receiver…';
    if (el.status.textContent !== line) el.status.textContent = line;
    el.status.dataset.live = String(rf && s === 'Live antenna' && power);
    el.optics.setAttribute('aria-pressed', String(curved));
    el.optics.textContent = curved ? 'CRT glass on' : 'Original picture';
    el.power.setAttribute('aria-pressed', String(power));
    el.power.textContent = power ? 'Power on' : 'Power off';
    el.noise.disabled = !power || !curved || motion.matches || media;
    el.noise.setAttribute('aria-pressed', String(!el.noise.disabled && interference));
    el.noise.textContent = (!el.noise.disabled && interference) ? 'Interference on' : 'Interference off';
    el.noise.title = 'Simulated interference on the generated test pattern';
    if (media) interference = false;
    if ((film || el.source.value === 'program') && sourceKey) {
      el.play.hidden = !power;
      el.play.textContent = playbackError ? 'Retry playback' : el.video.ended ? 'Replay film' : el.video.paused ? 'Play' : 'Pause';
    } else if (!rf) el.play.hidden = true;
    else el.play.textContent = 'Play broadcast';
    draw();
  }

  function streamForStatus() {
    const film = el.source.value === 'film', program = el.source.value === 'program';
    const url = film ? filmURL : program ? roomProgram : mediaUrl(status.playbackUrl);
    const validRF = online && isRF() && !posting && !pendingId && status.sourceKind === 'ota'
      && status.locked === true && status.serviceId && status.generation != null
      && !['offline','tuning','busy','no_lock','no-lock'].includes(status.state);
    const valid = power && url && (validRF || film || program);
    const key = valid ? JSON.stringify([el.source.value, validRF ? status.generation : '', validRF ? status.serviceId : '', url]) : '';
    if (key === sourceKey) return;
    stopVideo();
    if (!key) return;
    sourceKey = key;
    const video = el.video;
    const attempt = () => {
      if (key !== sourceKey) return;
      armed = true;
      video.play().catch(() => {if (key === sourceKey) {el.play.hidden = false; display();}});
    };
    if (film) {
      video.src = url;
      attempt();
      return;
    }
    const Hls = options.Hls || window.Hls;
    if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = url;
      attempt();
    } else if (Hls?.isSupported?.()) {
      hls = new Hls();
      hls.on(Hls.Events.MANIFEST_PARSED, attempt);
      hls.on(Hls.Events.ERROR, (_, data) => {
        if (!data.fatal || key !== sourceKey) return;
        fresh = false;
        playbackError = 'Playback stalled';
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
        stopVideo(); display(); return;
      }
    }
    generation = receivedGeneration;
    selectedId = status.serviceId ? String(status.serviceId) : '';
    if (!posting && !drag && !pendingId) {
      const index = services.findIndex(s => s.id === selectedId);
      if (index >= 0) { displayIndex = index; el.services.value = selectedId; }
    }
    if (!sourceTouched && online && status.sourceKind === 'ota' && selectedId) el.source.value = 'antenna';
    streamForStatus();
    display();
  }
  function applyList(data) {
    online = (data.online ?? data.receiverConnected) === true;
    receiverLabel = String(data.receiverLabel || '');
    services = Array.isArray(data.services) ? data.services.filter(s => s && typeof s.id === 'string' && s.id).map(s => ({
      id:s.id, number:String(s.number || ''), name:String(s.name || s.id)
    })) : [];
    displayIndex = Math.min(displayIndex, Math.max(0, services.length - 1));
    const key = JSON.stringify(services);
    if (key !== listKey) {
      listKey = key;
      const items = services.map(s => new Option([s.number, s.name].filter(Boolean).join(' · '), s.id));
      el.services.replaceChildren(...(items.length ? items : [new Option('No scanned services', '')]));
    }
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

  function pick(index) {
    if (!mayTune()) return;
    displayIndex = Math.max(0, Math.min(services.length - 1, index));
    el.services.value = services[displayIndex].id;
    display();
  }
  async function tune() {
    if (!mayTune() || !services[displayIndex]) return;
    const id = services[displayIndex].id;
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
      el.status.textContent = error.status === 403 || error.status === 401 ? 'Host permission required' : error.status === 409 ? 'Receiver busy' : 'Tune request failed';
    }
  }
  function step(delta) { pick(displayIndex + delta); tune(); }
  listen(el.prev, 'click', () => step(-1));
  listen(el.next, 'click', () => step(1));
  listen(el.services, 'change', () => { pick(el.services.selectedIndex); tune(); });
  listen(el.dial, 'keydown', event => {
    const moves = {ArrowRight:1,ArrowUp:1,ArrowLeft:-1,ArrowDown:-1};
    if (event.key in moves) {event.preventDefault(); step(moves[event.key]);}
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault(); pick(event.key === 'Home' ? 0 : services.length - 1); tune();
    }
  });
  listen(el.dial, 'pointerdown', event => {
    if (!mayTune() || event.button !== 0) return;
    drag = {id:event.pointerId,x:event.clientX,y:event.clientY,index:displayIndex};
    el.dial.setPointerCapture(event.pointerId);
  });
  listen(el.dial, 'pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX-drag.x, dy = drag.y-event.clientY;
    pick(drag.index + Math.round((Math.abs(dx) > Math.abs(dy) ? dx : dy) / 18));
  });
  listen(el.dial, 'pointerup', event => {
    if (drag?.id !== event.pointerId) return;
    if (Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<5) pick(Math.min(services.length-1,displayIndex+1));
    drag = null;
    tune();
  });
  listen(el.dial, 'pointercancel', () => {if (drag) pick(drag.index);drag=null;});
  listen(el.dial, 'click', event => { if (!event.detail && !drag) step(1); });
  listen(el.source, 'change', () => {
    sourceTouched = true;
    streamForStatus();
    display();
  });
  listen(el.pattern, 'change', () => { newCard(); draw(); });
  listen(el.framing, 'click', () => {
    expanded = !expanded;
    el.view.classList.toggle('atv-full-cabinet', expanded);
    el.framing.setAttribute('aria-pressed', String(expanded));
    el.framing.textContent = expanded ? 'Enlarge picture' : 'Show full cabinet';
    draw();
  });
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
    if (playbackError) {stopVideo(); streamForStatus(); return;}
    if (!sourceKey) return;
    if (!isRF() && !el.video.paused && !el.video.ended && !playbackError) {el.video.pause(); display();}
    else el.video.play().catch(() => {el.play.hidden = false;});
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
    fresh = true; playbackError = ''; el.play.hidden = true; display();
    syncCaptions();
  });
  listen(el.video, 'waiting', () => {if (sourceKey && fresh) {playbackError='Playback stalled'; display();}});
  listen(el.video, 'pause', display);
  listen(el.video, 'ended', display);
  listen(el.video, 'error', () => {
    if (!sourceKey || !armed || !el.video.error) return;
    if (el.source.value === 'film' && !directFallback) {
      directFallback = true;
      el.video.removeAttribute('crossorigin');
      el.video.src = filmURL;
      el.video.play().catch(() => {el.play.hidden=false;});
      return;
    }
    fresh=false; playbackError='Playback unavailable'; el.play.hidden=false; display();
  });
  if (el.video.textTracks?.addEventListener) listen(el.video.textTracks, 'addtrack', syncCaptions);
  listen(motion, 'change', () => {if (motion.matches) interference=false; display();});
  const observe = window.ResizeObserver ? new ResizeObserver(draw) : null;
  observe?.observe(el.aperture);
  listen(document,'visibilitychange',() => {
    clearTimeout(pollHandle);
    if (!document.hidden) {poll();draw();}
    else cancelFrame();
  });
  const saved = options.preferences;
  if (saved && typeof saved === 'object') {
    const preferred = [...el.source.options].find(item => item.value === saved.source);
    sourceTouched = saved.sourceTouched === true;
    if (preferred && sourceTouched) el.source.value = preferred.value;
    if (saved.pattern === 'bars') el.pattern.value = 'bars';
    curved = saved.curved !== false; power = saved.power !== false;
    interference = saved.interference === true && !motion.matches && !isMedia();
    cc = saved.cc === true;
    expanded = saved.expanded === true;
    el.view.classList.toggle('atv-full-cabinet', expanded);
    el.framing.setAttribute('aria-pressed', String(expanded));
    el.framing.textContent = expanded ? 'Enlarge picture' : 'Show full cabinet';
    const level = Math.max(0, Math.min(100, Number(saved.volume) || 0));
    el.volume.value = String(level); el.level.textContent = level + '%';
    el.video.volume = level / 100; el.video.muted = level === 0;
  }
  newCard();
  streamForStatus();
  display();
  poll();
  function teardown() {
    closed = true; abort.abort(); clearTimeout(pollHandle);
    stopVideo(); observe?.disconnect(); glass?.destroy?.();
    host.remove();
    if (mounted.get(container) === teardown) mounted.delete(container);
  }
  // Roles and stream metadata arrive after the stage mounts. Preserve local controls.
  teardown.updateOptions = next => {
    if (closed || !next) return;
    const was = roomProgram;
    const changedAuth = options.host !== next.host || options.token !== next.token;
    options = {...options, ...next};
    roomProgram = mediaUrl(options.program?.url);
    programChoice(el.source.value === 'program');
    if (was !== roomProgram && el.source.value === 'program') streamForStatus();
    display();
    if (changedAuth) {clearTimeout(pollHandle);poll();}
  };
  teardown.getPreferences = () => ({
    source:el.source.value,sourceTouched,pattern:el.pattern.value,volume:el.volume.value,
    power,curved,expanded,interference,cc
  });
  mounted.set(container,teardown);
  return teardown;
}
