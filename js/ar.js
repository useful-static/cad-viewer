// View in AR (README "View in AR"): the parts shown, at their real size, in the
// room through a phone's camera. Two ways, as the device offers:
//   iPhone / iPad -- Apple's AR Quick Look, given a USDZ written here (js/usdz.js)
//     through a link with rel="ar";
//   Android (Chrome) -- WebXR's immersive-ar session with hit testing: a ring
//     on the floor where the phone points, the model over it, a tap sets it
//     down there (again to move it); drawn by a small renderer of its own
//     (lit, the drawn colours), not the viewer's.
// Loaded only where the browser has one of them (main.js), and offered -- from the
// Full screen button, as the other way to fill the screen -- only when the device
// says it can.

let ctx = null;
let mode = null;     // 'quicklook' | 'webxr' | null
let prepared = null; // Quick Look: { key, url } of the last USDZ made
let session = null;

// ctx: { app, $, tell, tellReady, parts() -> { model, ids, names, basis, mm } | null,
//        offer(start, sync): AR is offered from the Full screen button (main.js wireFullscreen) }
export async function init(c) {
  ctx = c;
  const a = document.createElement('a');
  if (a.relList?.supports?.('ar')) mode = 'quicklook';
  else if (navigator.xr?.isSessionSupported) {
    try { if (await navigator.xr.isSessionSupported('immersive-ar')) mode = 'webxr'; } catch { /* no AR */ }
  }
  if (mode) ctx.offer(start);
  return mode;
}

// (the AR choice's words: main.js shows them on the Full screen button where it is AR alone)
function label(text) {
  ctx.$('arbtn').textContent = text;
  ctx.sync?.();
}

function start() {
  const p = ctx.app.header && ctx.parts();
  if (!p || !p.ids.length) { ctx.tell('nothing to show in AR: no part with a triangle is shown', 3000); return; }
  if (!p.mm) { ctx.tellReady('AR needs the model\'s size: its file gives no unit it can be measured in'); return; }
  if (mode === 'quicklook') quickLook(p);
  else if (mode === 'webxr') webxr(p);
}

// ---------- AR Quick Look ----------

// (what the USDZ was made of: the same geometry, colours, parts and turn make the same file; the
// arrays told apart by identity, a recolour being a new colour array)
const serial = new WeakMap();
let serials = 0;
const sid = (o) => { if (!serial.has(o)) serial.set(o, ++serials); return serial.get(o); };
const keyOf = (p) => [sid(p.model.position), sid(p.model.color), p.ids.join(','), p.basis.flat().join(',')].join('|');

function openQuickLook(url) {
  const a = document.createElement('a');
  a.rel = 'ar';
  a.href = url;
  a.append(document.createElement('img')); // (Quick Look opens a link holding an image)
  document.body.append(a);
  a.click();
  a.remove();
}

async function quickLook(p) {
  const key = keyOf(p);
  // made already: opened in this tap, as Safari wants a tap's own link
  if (prepared && prepared.key === key) { openQuickLook(prepared.url); return; }
  label('View in AR');
  ctx.tell('making the AR model…', 4000);
  let bytes;
  try {
    const { toUSDZ } = await import('./usdz.js');
    bytes = await toUSDZ(p.model, p.ids, p.basis, p.names);
  } catch (e) {
    ctx.tellReady(`AR: ${e.message || e}`);
    return;
  }
  if (prepared) URL.revokeObjectURL(prepared.url);
  prepared = { key, url: URL.createObjectURL(new Blob([bytes], { type: 'model/vnd.usdz+zip' })) };
  openQuickLook(prepared.url);
  // (Safari may hold back a link opened after the wait: the button opens the made file at once)
  label('Open in AR');
  ctx.tell('AR model ready: if Quick Look did not open, tap Open in AR', 5000);
}

// ---------- WebXR (Android) ----------

// The parts as one mesh for AR: metres, Y up (basis), standing on y = 0 and centred over the origin;
// normals, the drawn colours, 32-bit indices. Pure.
export function arMesh(model, ids, basis) {
  let nv = 0, nt = 0;
  for (const id of ids) { const m = model.header.meshes[id - 1]; nv += m.vtxCount; nt += m.idxCount; }
  const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), col = new Uint8Array(nv * 4), idx = new Uint32Array(nt);
  const P = model.position, N = model.normal, C = model.color;
  let v = 0, t = 0;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const id of ids) {
    const m = model.header.meshes[id - 1];
    for (let i = 0; i < m.vtxCount; i++, v++) {
      const g = m.vtxStart + i;
      for (let k = 0; k < 3; k++) {
        const b = basis[k];
        const x = (P[3 * g] * b[0] + P[3 * g + 1] * b[1] + P[3 * g + 2] * b[2]) * 0.001;
        pos[3 * v + k] = x;
        if (x < lo[k]) lo[k] = x;
        if (x > hi[k]) hi[k] = x;
        nrm[3 * v + k] = (N[4 * g] * b[0] + N[4 * g + 1] * b[1] + N[4 * g + 2] * b[2]) / 32767;
      }
      col.set(C.subarray(4 * g, 4 * g + 3), 4 * v);
      col[4 * v + 3] = 255;
    }
    const base = v - m.vtxCount;
    for (let i = 0; i < m.idxCount; i++) idx[t++] = model.index[m.idxStart + i] - m.vtxStart + base;
  }
  const shift = [-(lo[0] + hi[0]) / 2, -lo[1], -(lo[2] + hi[2]) / 2];
  for (let i = 0; i < pos.length; i++) pos[i] += shift[i % 3];
  return { pos, nrm, col, idx, size: [0, 1, 2].map((k) => (nv ? hi[k] - lo[k] : 0)) };
}

// past this many triangles a phone's AR session is not tried
export const AR_MAX_TRIANGLES = 3000000;

const VS = `#version 300 es
in vec3 aP; in vec3 aN; in vec4 aC;
uniform mat4 uPV; uniform mat4 uM;
out vec3 vN; out vec4 vC;
void main() { vN = mat3(uM) * aN; vC = aC; gl_Position = uPV * uM * vec4(aP, 1.0); }`;
const FS = `#version 300 es
precision mediump float;
in vec3 vN; in vec4 vC;
uniform float uA; uniform float uLit;
out vec4 o;
void main() {
  vec3 n = normalize(vN);
  float d = abs(dot(n, normalize(vec3(0.3, 1.0, 0.5))));
  vec3 c = vC.rgb * mix(1.0, 0.5 + 0.6 * d, uLit);
  o = vec4(c * uA, uA);
}`;

const mul = (a, b) => {
  const o = new Float32Array(16);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k];
    o[i * 4 + j] = s;
  }
  return o;
};

function words(size) {
  const cm = (m) => (m < 1 ? `${(m * 100).toFixed(m < 0.1 ? 1 : 0)} cm` : `${m.toFixed(2)} m`);
  return `${cm(size[0])} × ${cm(size[2])}, ${cm(size[1])} high`;
}

async function webxr(p) {
  if (session) return;
  const { $ } = ctx;
  const overlay = $('aroverlay'), say = $('arsay');
  overlay.hidden = false;
  say.textContent = 'Starting AR…';
  let s;
  try {
    // (asked for first, in the tap itself: Chrome refuses a session asked for after a wait)
    s = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['hit-test'], optionalFeatures: ['dom-overlay'], domOverlay: { root: overlay } });
  } catch (e) {
    overlay.hidden = true;
    ctx.tellReady(`AR could not start: ${e.message || e.name || e}`);
    return;
  }
  session = s;
  const tris = p.ids.reduce((n, id) => n + p.model.header.meshes[id - 1].idxCount / 3, 0);
  if (tris > AR_MAX_TRIANGLES) {
    s.end();
    ctx.tellReady(`AR: ${tris.toLocaleString('en-US')} triangles, more than the ${AR_MAX_TRIANGLES.toLocaleString('en-US')} a phone is given here (hide parts first)`);
    return;
  }
  const mesh = arMesh(p.model, p.ids, p.basis);
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { xrCompatible: true, alpha: true, antialias: true });
  let ended = false;
  const cleanup = () => {
    if (ended) return;
    ended = true;
    session = null;
    overlay.hidden = true;
  };
  s.addEventListener('end', cleanup);
  try {
    if (!gl) throw new Error('no WebGL 2');
    await gl.makeXRCompatible?.();
    s.updateRenderState({ baseLayer: new XRWebGLLayer(s, gl) });
    const ref = await s.requestReferenceSpace('local');
    const viewer = await s.requestReferenceSpace('viewer');
    const hitSource = await s.requestHitTestSource({ space: viewer });
    const prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      gl.attachShader(prog, sh);
    }
    ['aP', 'aN', 'aC'].forEach((n, i) => gl.bindAttribLocation(prog, i, n));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    const u = Object.fromEntries(['uPV', 'uM', 'uA', 'uLit'].map((n) => [n, gl.getUniformLocation(prog, n)]));
    const vao = (pos, nrm, col, idx) => {
      const a = gl.createVertexArray();
      gl.bindVertexArray(a);
      [[pos, 3, gl.FLOAT, false], [nrm, 3, gl.FLOAT, false], [col, 4, gl.UNSIGNED_BYTE, true]].forEach(([d, n, t, norm], i) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, n, t, norm, 0, 0);
      });
      if (idx) { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW); }
      gl.bindVertexArray(null);
      return a;
    };
    const model = vao(mesh.pos, mesh.nrm, mesh.col, mesh.idx);
    // the ring on the floor: 48 segments, 10 cm across (or the model's footprint, if smaller)
    const R = Math.max(0.05, Math.min(0.1, Math.max(mesh.size[0], mesh.size[2]) / 2));
    const ring = new Float32Array(49 * 3), up = new Float32Array(49 * 3), white = new Uint8Array(49 * 4).fill(255);
    for (let i = 0; i <= 48; i++) { const a = (i / 48) * 2 * Math.PI; ring.set([R * Math.cos(a), 0.002, R * Math.sin(a)], 3 * i); up.set([0, 1, 0], 3 * i); }
    const ringVao = vao(ring, up, white, null);
    let reticle = null, placed = null;
    say.textContent = `Point at the floor, then tap to set the model down (real size: ${words(mesh.size)})`;
    s.addEventListener('select', () => {
      if (!reticle) return;
      placed = Float32Array.from(reticle);
      say.textContent = `Set down at real size, ${words(mesh.size)}. Tap elsewhere to move it.`;
    });
    // (a tap on Exit is the page's, not a select in the room)
    $('arexit').addEventListener('beforexrselect', (e) => e.preventDefault());
    $('arexit').onclick = () => s.end();
    const onFrame = (time, frame) => {
      if (ended) return;
      s.requestAnimationFrame(onFrame);
      const pose = frame.getViewerPose(ref);
      if (!pose) return;
      const hit = frame.getHitTestResults(hitSource)[0];
      reticle = hit ? hit.getPose(ref)?.transform.matrix || null : null;
      const layer = s.renderState.baseLayer;
      gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(prog);
      for (const view of pose.views) {
        const vp = layer.getViewport(view);
        gl.viewport(vp.x, vp.y, vp.width, vp.height);
        gl.uniformMatrix4fv(u.uPV, false, mul(view.projectionMatrix, view.transform.inverse.matrix));
        const at = placed || reticle;
        if (reticle) {
          gl.uniformMatrix4fv(u.uM, false, reticle);
          gl.uniform1f(u.uA, 0.9);
          gl.uniform1f(u.uLit, 0);
          gl.bindVertexArray(ringVao);
          gl.drawArrays(gl.LINE_STRIP, 0, 49);
        }
        if (at) {
          gl.uniformMatrix4fv(u.uM, false, at);
          gl.uniform1f(u.uA, placed ? 1 : 0.6);
          gl.uniform1f(u.uLit, 1);
          gl.bindVertexArray(model);
          gl.drawElements(gl.TRIANGLES, mesh.idx.length, gl.UNSIGNED_INT, 0);
        }
      }
      gl.bindVertexArray(null);
    };
    s.requestAnimationFrame(onFrame);
  } catch (e) {
    ctx.tellReady(`AR stopped: ${e.message || e}`);
    s.end().catch(() => {});
    cleanup();
  }
}
