// Two aids to reading the view, loaded once a model is open (main.js
// withAids): the view cube in the stage's corner, whose faces and corners
// turn the view to that side, and the ground grid (Display > Grid), squares
// of a round size on the ground under the model. Neither is needed to show
// a model, so neither is in the page's first download.

import { camDir, camUp } from './camera.js';
import { lookAt } from './mat4.js';
import { orientBasis, orientUp } from './orient.js';
import { t as tr } from './lang.js';

// The cube's six faces in the viewer's frame (right +x, up +y, toward the
// viewer +z: js/orient.js VIEWS), each the named view that looks at it (its name the English key the
// cube shows translated: js/lang.js)
export const FACES = [
  { id: 'front', name: 'Front', k: 2, s: 1 }, // (i18n)
  { id: 'back', name: 'Back', k: 2, s: -1 }, // (i18n)
  { id: 'right', name: 'Right', k: 0, s: 1 }, // (i18n)
  { id: 'left', name: 'Left', k: 0, s: -1 }, // (i18n)
  { id: 'top', name: 'Top', k: 1, s: 1 }, // (i18n)
  { id: 'bottom', name: 'Bottom', k: 1, s: -1 }, // (i18n)
];

// The [yaw, pitch] that looks at the cube's corner s (each of right, up,
// front +1 or -1) along its diagonal, as js/orient.js's presets are given
export function cornerView(s) {
  return [Math.atan2(s[0], s[2]), Math.asin(s[1] / Math.sqrt(3))];
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// The cube as the camera sees it: the faces toward the eye (each its four
// corners on screen, x right and y down, for a cube of half-size 1, and how
// squarely it faces the eye, 0 to 1), and the corners toward the eye.
// right, up, toward: the screen's axes in the model's frame; basis: the
// orientation's (js/orient.js orientBasis).
export function cubeView(right, up, toward, basis) {
  const model = (v) => [0, 1, 2].map((j) => basis.right[j] * v[0] + basis.up[j] * v[1] + basis.front[j] * v[2]);
  const screen = (v) => { const m = model(v); return [dot(m, right), -dot(m, up)]; };
  const faces = [];
  for (const f of FACES) {
    const n = [0, 0, 0];
    n[f.k] = f.s;
    const facing = dot(model(n), toward);
    if (facing < 0.02) continue;
    const [i, j] = [0, 1, 2].filter((x) => x !== f.k);
    const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => { const v = n.slice(); v[i] = a; v[j] = b; return screen(v); });
    faces.push({ ...f, pts, facing, centre: screen(n) });
  }
  const corners = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const s = [sx, sy, sz];
    if (dot(model(s), toward) / Math.sqrt(3) < 0.25) continue;
    corners.push({ s, at: screen(s) });
  }
  return { faces, corners };
}

// ---------- the ground grid ----------

// The round step (1, 2 or 5 times a power of ten) at or above x
export function niceStep(x) {
  if (!(x > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(x));
  for (const m of [1, 2, 5, 10]) if (m * p >= x * (1 - 1e-9)) return m * p;
  return 10 * p;
}

// A major line every MAJOR squares; about SQUARES squares across the model's diagonal
export const MAJOR = 10;
const SQUARES = 20;

// The grid on the ground under box b (the drawn box, model units), for the
// up axis `up` (a model-frame unit axis): a quad centre c + x * ax + y * ay
// over x, y in [-1, 1] as the ground shadow is (main.js groundShadow), its
// centre on a major line so the lines fall on round coordinates, n squares
// from the centre to each side, `cell` a square's side, and the line's
// half width in squares for one pixel of `unitsPerPx` (the view's scale at
// its target). light: the light background (dark lines on it).
export function gridGround(b, up, unitsPerPx, light) {
  const k = up.findIndex((v) => v !== 0);
  const s = Math.sign(up[k]);
  const size = [0, 1, 2].map((j) => b.max[j] - b.min[j]);
  const diag = Math.hypot(...size) || 1;
  const cell = niceStep(diag / SQUARES);
  const [i, j] = [0, 1, 2].filter((x) => x !== k);
  const major = cell * MAJOR;
  const mid = [0, 1, 2].map((x) => (b.min[x] + b.max[x]) / 2);
  const c = mid.slice();
  c[i] = Math.round(mid[i] / major) * major;
  c[j] = Math.round(mid[j] / major) * major;
  c[k] = (s > 0 ? b.min[k] : b.max[k]) - s * 0.003 * diag; // just under the model, under its shadow
  // to each side: the model's half extent, off-centre by the snap, and a margin
  const half = Math.max(Math.abs(c[i] - mid[i]) + size[i] / 2, Math.abs(c[j] - mid[j]) + size[j] / 2) + 0.25 * diag;
  const n = Math.max(1, Math.ceil(half / cell));
  const ax = [0, 0, 0], ay = [0, 0, 0];
  ax[i] = n * cell;
  ay[j] = n * cell;
  const hw = Math.min(0.25, 0.5 * (unitsPerPx > 0 ? unitsPerPx : cell / 20) / cell);
  return { c, ax, ay, alpha: 0, grid: { n, hw, rgb: light ? [0.25, 0.27, 0.3] : [0.72, 0.75, 0.8], a: light ? 0.35 : 0.3 }, cell };
}

// ---------- wiring (main.js) ----------

let ctx = null;
const NS = 'http://www.w3.org/2000/svg';
const CUBE_R = 23; // the cube's half-size, px (index.html's #viewcube box: 96 px)

// ctx: { app, $, goView(id), goYP([yaw, pitch], name) }
export function init(c) {
  ctx = c;
  const svg = ctx.$('viewcube');
  svg.addEventListener('pointerdown', (e) => e.stopPropagation());
  svg.addEventListener('click', (e) => {
    const t = e.target.closest('[data-view], [data-corner]');
    if (!t) return;
    if (t.dataset.view) ctx.goView(t.dataset.view);
    else ctx.goYP(cornerView(t.dataset.corner.split(',').map(Number)), 'Corner');
  });
}

// The grid for the drawn model, or null (no model, or nothing drawn)
export function grid() {
  const { app, $ } = ctx;
  const b = app.header && ctx.drawnBox(null);
  if (!b) return null;
  const c = app.cam;
  const upp = 2 * c.dist * Math.tan(c.fov / 2) / Math.max(1, $('view').height);
  return gridGround(b, orientUp(c.orient), upp, !!app.lightBg);
}

export function drawCube() {
  const { app, $ } = ctx;
  const svg = $('viewcube');
  const off = !app.header || app.embed;
  svg.toggleAttribute('hidden', off);
  if (off) return;
  const c = app.cam;
  const toward = camDir(c);
  const view = lookAt([0, 0, 0], toward.map((v) => -v), camUp(c));
  const right = [view[0], view[4], view[8]], up = [view[1], view[5], view[9]];
  const { faces, corners } = cubeView(right, up, toward, orientBasis(c.orient));
  const px = (p) => `${(p[0] * CUBE_R).toFixed(1)},${(p[1] * CUBE_R).toFixed(1)}`;
  svg.replaceChildren();
  for (const f of faces) {
    const g = document.createElementNS(NS, 'g');
    g.dataset.view = f.id;
    const poly = document.createElementNS(NS, 'polygon');
    poly.setAttribute('points', f.pts.map(px).join(' '));
    const title = document.createElementNS(NS, 'title');
    title.textContent = tr('{name} view', { name: tr(f.name) });
    g.append(title, poly);
    if (f.facing > 0.4) {
      const t = document.createElementNS(NS, 'text');
      t.setAttribute('x', (f.centre[0] * CUBE_R).toFixed(1));
      t.setAttribute('y', (f.centre[1] * CUBE_R).toFixed(1));
      t.setAttribute('opacity', Math.min(1, (f.facing - 0.4) * 3).toFixed(2));
      t.textContent = tr(f.name);
      g.append(t);
    }
    svg.append(g);
  }
  for (const k of corners) {
    const dotEl = document.createElementNS(NS, 'circle');
    dotEl.dataset.corner = k.s.join(',');
    dotEl.setAttribute('cx', (k.at[0] * CUBE_R).toFixed(1));
    dotEl.setAttribute('cy', (k.at[1] * CUBE_R).toFixed(1));
    dotEl.setAttribute('r', '4.5');
    const title = document.createElementNS(NS, 'title');
    title.textContent = tr('View from this corner');
    dotEl.append(title);
    svg.append(dotEl);
  }
}
