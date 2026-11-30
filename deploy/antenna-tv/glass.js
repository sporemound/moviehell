// Standalone WebGL 1 renderer. One canvas belongs to one instance.
const vertexSource = `
attribute vec2 position;
varying vec2 aperturePosition;
void main() {
  aperturePosition = position;
  gl_Position = vec4(position, 0.0, 1.0);
}`;

const fragmentSource = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 aperturePosition;
uniform sampler2D picture, previousPicture;
uniform vec2 size, sourceSize;
uniform float bend, detail, interference, phase, afterglow, original;

float luminance(vec3 rgb) { return dot(rgb, vec3(.2126, .7152, .0722)); }
float hash(vec2 p) {
  p = fract(p * vec2(.1031, .1137));
  p += dot(p, p.yx + 13.13);
  return fract((p.x + p.y) * p.x);
}
float dotSpot(vec2 cell, vec2 center) {
  vec2 delta = fract(cell - center + .5) - .5;
  return exp(-17. * dot(delta, delta));
}

void main() {
  float aspect = 4. / 3.;
  float outputAspect = size.x / size.y;
  vec2 p = aperturePosition * vec2(max(outputAspect/aspect, 1.), max(aspect/outputAspect, 1.));
  vec2 face = p * (1. + bend * vec2(.19, .21) * p.yx * p.yx);
  float radius = .115 * bend;
  vec2 corner = abs(face) - (1. - radius);
  float distanceToEdge = length(max(corner, 0.)) + min(max(corner.x, corner.y), 0.) - radius;
  float apertureHeight = min(size.y, size.x/aspect);
  float feather = 3. / max(1., apertureHeight);
  float visible = 1. - smoothstep(-feather, 0., distanceToEdge);
  if (visible <= 0.) { gl_FragColor = vec4(0., 0., 0., 1.); return; }

  vec2 tubeUV = face * .5 + .5;
  float rasterLine = tubeUV.y * 480.;
  float noiseLine = hash(vec2(floor(rasterLine), phase));
  vec2 samplePosition = face;
  samplePosition.x += (noiseLine - .5) * .022 * interference;
  float srcAspect = sourceSize.x / sourceSize.y;
  vec2 uv = .5 + .5 * samplePosition * vec2(max(aspect/srcAspect, 1.), max(srcAspect/aspect, 1.));
  bool insidePicture = all(greaterThanEqual(uv, vec2(0.))) && all(lessThanEqual(uv, vec2(1.)));
  vec3 color = vec3(0.);
  if (insidePicture) {
    color = texture2D(picture, uv).rgb;
    if (original < .5) {
      vec2 stepUV = 1.4 / sourceSize;
      vec3 neighbors = .25 * (texture2D(picture, uv + vec2(stepUV.x, 0.)).rgb
                    + texture2D(picture, uv - vec2(stepUV.x, 0.)).rgb
                    + texture2D(picture, uv + vec2(0., stepUV.y)).rgb
                    + texture2D(picture, uv - vec2(0., stepUV.y)).rgb);
      color += .23 * detail * max(neighbors - color, 0.) * smoothstep(.38, .95, luminance(neighbors));
      if (afterglow > .001)
        color += afterglow * max(texture2D(previousPicture, uv).rgb - color, 0.);
    }
  }
  if (original > .5) { gl_FragColor = vec4(color * visible, 1.); return; }

  // Fine masks roll off below the sampling limit at the most compressed screen edges.
  float localDensity = 1. + .65 * bend * max(p.x*p.x, p.y*p.y);
  float scanWeight = smoothstep(1.9, 3.4, apertureHeight / (480. * localDensity));
  color *= 1. - detail * scanWeight * .21 * (.5 + .5*cos(6.2831853*rasterLine));
  float maskWeight = smoothstep(2.8, 5.2, apertureHeight*aspect / (240.*localDensity));
  vec2 cell = tubeUV * vec2(240., 208.);
  cell.x += .5 * mod(floor(cell.y), 2.);
  vec3 dots = vec3(dotSpot(cell, vec2(.26,.31)), dotSpot(cell, vec2(.73,.31)), dotSpot(cell, vec2(.5,.73)));
  color *= 1. + detail * maskWeight * .31 * (dots - vec3(.18));

  float rim = smoothstep(-.11, -.006, distanceToEdge);
  float lip = 1. - smoothstep(.002, .017, abs(distanceToEdge + .018));
  color *= 1. - bend * (.08 * dot(p,p) + .32 * rim);
  color += bend * lip * vec3(.055);
  float grain = hash(floor(tubeUV * vec2(600., 440.)) + vec2(phase, 0.)) - .5;
  color += .15 * interference * grain;
  gl_FragColor = vec4(clamp(color, 0., 1.) * visible, 1.);
}`;

function makeShader(gl, kind, code) {
  const shader = gl.createShader(kind);
  gl.shaderSource(shader, code);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  gl.deleteShader(shader);
  throw Error('CRT shader unavailable');
}

function release(gl, gpu) {
  if (!gpu || gl.isContextLost()) return;
  gpu.textures.forEach(texture => gl.deleteTexture(texture));
  if (gpu.buffer) gl.deleteBuffer(gpu.buffer);
  if (gpu.program) gl.deleteProgram(gpu.program);
}

function initialize(gl) {
  const gpu = {program: null, buffer: null, textures: [], uniforms: {}, sizes: [[], []]};
  const shaders = [];
  try {
    shaders.push(makeShader(gl, gl.VERTEX_SHADER, vertexSource));
    shaders.push(makeShader(gl, gl.FRAGMENT_SHADER, fragmentSource));
    gpu.program = gl.createProgram();
    shaders.forEach(shader => gl.attachShader(gpu.program, shader));
    gl.linkProgram(gpu.program);
    if (!gl.getProgramParameter(gpu.program, gl.LINK_STATUS)) throw Error('CRT program unavailable');
    gl.useProgram(gpu.program);
    for (const name of ['picture','previousPicture','size','sourceSize','bend','detail','interference','phase','afterglow','original'])
      gpu.uniforms[name] = gl.getUniformLocation(gpu.program, name);
    gpu.buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, gpu.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 3,-1, -1,3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(gpu.program, 'position');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    for (let unit = 0; unit < 2; unit++) {
      const texture = gl.createTexture();
      gpu.textures.push(texture);
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      for (const pname of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, pname, gl.LINEAR);
      for (const pname of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, pname, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    }
    gl.uniform1i(gpu.uniforms.picture, 0);
    gl.uniform1i(gpu.uniforms.previousPicture, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    return gpu;
  } catch {
    release(gl, gpu);
    return null;
  } finally {
    shaders.forEach(shader => gl.deleteShader(shader));
  }
}

function unit(value, fallback) {
  return value != null && Number.isFinite(Number(value)) ? Math.max(0, Math.min(1, Number(value))) : fallback;
}

/**
 * Draw video/image/canvas sources on demand. Returns false when the caller should
 * reveal its plain video/image. The canvas needs a CSS-defined width and height.
 * Pass sourceKey on retune if the same video element and stream URL are reused.
 */
export function createGlass(canvas) {
  const options = {alpha: false, antialias: false, depth: false, stencil: false};
  let gl;
  try { gl = canvas.getContext('webgl', options); } catch { /* Show plain video. */ }
  if (!gl) return { draw: () => false, destroy() {} };
  let gpu = initialize(gl);
  let lastSource, lastKey, lastTime = 0, current = 0;
  let videoFrame, videoContext;
  const maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  function lost(event) { event.preventDefault(); gpu = null; lastSource = null; }
  function restore() { gpu = initialize(gl); }
  canvas.addEventListener('webglcontextlost', lost);
  canvas.addEventListener('webglcontextrestored', restore);
  function draw(source, settings = {}) {
    if (!gpu || gl.isContextLost()) return false;
    const cssWidth = canvas.clientWidth, cssHeight = canvas.clientHeight;
    if (!cssWidth || !cssHeight) return false;
    const scale = Math.min(globalThis.devicePixelRatio || 1, 2.5, 1920 / Math.max(cssWidth, cssHeight));
    const width = Math.max(1, Math.round(cssWidth * scale)), height = Math.max(1, Math.round(cssHeight * scale));
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    gl.viewport(0, 0, width, height);
    if (!source || settings.power === false) {
      lastSource = null;
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return settings.power === false;
    }
    const isVideo = source.videoWidth != null;
    const sourceWidth = source.videoWidth ?? source.naturalWidth ?? source.width;
    const sourceHeight = source.videoHeight ?? source.naturalHeight ?? source.height;
    if (!sourceWidth || !sourceHeight || (isVideo && source.readyState < 2)) {
      lastSource = null;
      return false;
    }
    // Some decoder surfaces upload black pixels directly to WebGL even when
    // the HTML video is playing. Upload its compositable 2D frame at the
    // display resolution and reuse the same canvas for subsequent frames.
    const frameScale = isVideo ? Math.min(1, width / sourceWidth, height / sourceHeight) : 1;
    const w = Math.max(1, Math.round(sourceWidth * frameScale));
    const h = Math.max(1, Math.round(sourceHeight * frameScale));
    if (w > maxTexture || h > maxTexture) return false;
    const original = !!settings.original;
    const still = !!reduced?.matches || !!settings.reducedMotion;
    const now = performance.now(), elapsed = now - lastTime;
    const key = settings.sourceKey ?? source.currentSrc ?? source.src ?? '';
    const history = !original && !still && source.videoWidth && lastSource === source && lastKey === key &&
      elapsed > 0 && elapsed < 90 && gpu.sizes[current][0] === w && gpu.sizes[current][1] === h;
    const next = source.videoWidth && !original && !still ? 1 - current : current;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, gpu.textures[next]);
    try {
      let frame = source;
      if (isVideo) {
        if (!videoFrame) {
          videoFrame = document.createElement('canvas');
          videoContext = videoFrame.getContext('2d', {alpha:false});
        }
        if (!videoContext) return false;
        if (videoFrame.width !== w) videoFrame.width = w;
        if (videoFrame.height !== h) videoFrame.height = h;
        videoContext.drawImage(source, 0, 0, w, h);
        frame = videoFrame;
      }
      if (gpu.sizes[next][0] !== w || gpu.sizes[next][1] !== h) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, frame);
      }
      if (gl.getError() !== gl.NO_ERROR) {
        gpu.sizes[next] = [];
        lastSource = null;
        return false;
      }
      gpu.sizes[next][0] = w;
      gpu.sizes[next][1] = h;
    } catch { lastSource = null; return false; }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, gpu.textures[1-next]);
    const u = gpu.uniforms;
    gl.uniform2f(u.size, width, height);
    gl.uniform2f(u.sourceSize, w, h);
    gl.uniform1f(u.bend, original ? 0 : unit(settings.curvature, 1));
    gl.uniform1f(u.detail, unit(settings.detail, 1));
    gl.uniform1f(u.interference, still ? 0 : unit(settings.interference, 0));
    gl.uniform1f(u.phase, Math.floor(now / 65) % 251);
    gl.uniform1f(u.afterglow, history ? .24 * Math.exp(-elapsed/24) * unit(settings.detail, 1) : 0);
    gl.uniform1f(u.original, original ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    current = next; lastSource = source; lastKey = key; lastTime = now;
    return true;
  }
  function destroy() {
    canvas.removeEventListener('webglcontextlost', lost);
    canvas.removeEventListener('webglcontextrestored', restore);
    release(gl, gpu); gpu = null; lastSource = null;
  }
  return {draw, destroy};
}
