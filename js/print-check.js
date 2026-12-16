// 3D-print checks (README "Print check"): which triangles of a model overhang past the printable
// angle, and which walls are thinner than a nozzle can lay, for printing with `up` as the build
// direction. The Colours scheme "Print check" draws them (js/main.js).
//
//   overhang: a downward triangle leaning more than `angle` from vertical (its normal within
//             90° - angle of straight down: 45° by default, the common rule for FDM), not lying
//             on the build plate (the model's lowest level along up)
//   thin:     on a closed body, a triangle whose wall -- a ray from it straight in, to where it
//             leaves the material -- is under minWall (0.8 mm: two 0.4 mm lines by default)
//
// Each triangle is turned to face as its vertex normals do (js/raycast.js windsAgainstNormals), as
// the view shades it. Pure ES module, no DOM.

import { makeCaster, windsAgainstNormals } from './raycast.js';

// The whole check and its colours from one message, as js/print-check-worker.js is sent it (and the
// page runs where no worker starts): { position, index, normal, color, meshes, bodies, up, closed
// (a flag a body) } -> { r: printCheck's, color: printColours' }
export function printJob({ position, index, normal, color, meshes, bodies, up, closed }) {
  const caster = makeCaster({ position, index, header: { meshes } });
  const r = printCheck(position, index, normal, meshes, bodies, up, { closed: (mi) => closed[mi], cast: (mi, o, d, t) => caster.body(mi, o, d, t) });
  return { r, color: printColours(color, index, meshes, bodies, r.flags) };
}

export const OVERHANG = 1, THIN = 2;
// The triangles a thickness check takes, all bodies together; past it, walls are not checked and
// the result says so (about 2 s of rays on a laptop)
export const THIN_BUDGET = 400_000;

// P: positions (xyz), I: indices, N: snorm16 x4 vertex normals or null; meshes: the header's meshes;
// bodies: the mesh indices to check; up: the build direction (unit). opts: angle (degrees), minWall
// (mm), closed(mi) -> whether body mi is a closed solid, cast(mi, o, d, tmax) -> { t, tri } | null
// (js/raycast.js makeCaster's body), thinBudget.
// -> { flags: Uint8Array(triangles of the model), overhangArea, thinArea, thinnest (mm, or null),
//      overhangParts: [mi], thinParts: [mi], wallsChecked, plate (the plate's level along up) }
export function printCheck(P, I, N, meshes, bodies, up, opts = {}) {
  const angle = opts.angle ?? 45, minWall = opts.minWall ?? 0.8, budget = opts.thinBudget ?? THIN_BUDGET;
  const closed = opts.closed || (() => false), cast = opts.cast || null;
  const flags = new Uint8Array(I.length / 3);
  // (past `angle` from vertical: its normal within 90° - angle of straight down)
  const cosA = Math.sin((angle * Math.PI) / 180);
  // the build plate: the lowest level along up of the bodies checked
  let plate = Infinity, top = -Infinity;
  for (const mi of bodies) {
    const m = meshes[mi];
    for (let v = m.vtxStart; v < m.vtxStart + m.vtxCount; v++) {
      const h = P[3 * v] * up[0] + P[3 * v + 1] * up[1] + P[3 * v + 2] * up[2];
      if (h < plate) plate = h;
      if (h > top) top = h;
    }
  }
  const tol = Math.max(1e-4, 1e-6 * Math.max(Math.abs(plate), Math.abs(top)));
  const tri = (t) => {
    let a = I[3 * t], b = I[3 * t + 1], c = I[3 * t + 2];
    if (N && windsAgainstNormals(P, N, a, b, c)) { const s = b; b = c; c = s; }
    const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
    const vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
    return { a, b, c, n: l ? [nx / l, ny / l, nz / l] : null, area: l / 2 };
  };
  const h = (v) => P[3 * v] * up[0] + P[3 * v + 1] * up[1] + P[3 * v + 2] * up[2];
  let overhangArea = 0, thinArea = 0, thinnest = null;
  const overhangParts = [], thinParts = [];
  let thinTris = 0;
  for (const mi of bodies) if (closed(mi)) thinTris += meshes[mi].idxCount / 3;
  const wallsChecked = !!cast && thinTris <= budget;
  for (const mi of bodies) {
    const m = meshes[mi], t0 = m.idxStart / 3, nt = m.idxCount / 3;
    let over = false, thin = false;
    const solid = wallsChecked && closed(mi);
    for (let t = t0; t < t0 + nt; t++) {
      const T = tri(t);
      if (!T.n) continue;
      const down = -(T.n[0] * up[0] + T.n[1] * up[1] + T.n[2] * up[2]);
      // (on the plate: every corner at its level)
      const onPlate = h(T.a) - plate <= tol && h(T.b) - plate <= tol && h(T.c) - plate <= tol;
      if (down > cosA && !onPlate) { flags[t] |= OVERHANG; overhangArea += T.area; over = true; }
      if (!solid) continue;
      // a ray in from the triangle's centre, to the first triangle of the body it leaves by
      const o = [0, 1, 2].map((k) => (P[3 * T.a + k] + P[3 * T.b + k] + P[3 * T.c + k]) / 3);
      const d = T.n.map((x) => -x);
      const eps = 1e-6 * Math.max(1, Math.abs(o[0]), Math.abs(o[1]), Math.abs(o[2]));
      const start = o.map((x, k) => x + d[k] * eps);
      const hit = cast(mi, start, d, minWall);
      if (!hit || hit.tri === t) continue;
      const H = tri(hit.tri);
      // (the far side faces along the ray: the wall's other face, not a fold within it)
      if (!H.n || H.n[0] * d[0] + H.n[1] * d[1] + H.n[2] * d[2] <= 0) continue;
      const w = hit.t + eps;
      if (w >= minWall) continue;
      flags[t] |= THIN; thinArea += T.area; thin = true;
      if (thinnest === null || w < thinnest) thinnest = w;
    }
    if (over) overhangParts.push(mi);
    if (thin) thinParts.push(mi);
  }
  return { flags, overhangArea, thinArea, thinnest, overhangParts, thinParts, wallsChecked, plate };
}

// The per-vertex colours (RGBA8) that draw a check: a vertex of an overhanging triangle red, of a
// thin one orange, the rest of the bodies checked grey, every other body as `base` has it
export const PRINT_COLOURS = { overhang: [214, 69, 65], thin: [240, 160, 40], fine: [200, 202, 206] };
export function printColours(base, I, meshes, bodies, flags) {
  const out = base.slice();
  const put = (v, [r, g, b]) => { out[4 * v] = r; out[4 * v + 1] = g; out[4 * v + 2] = b; out[4 * v + 3] = 255; };
  for (const mi of bodies) {
    const m = meshes[mi];
    for (let v = m.vtxStart; v < m.vtxStart + m.vtxCount; v++) put(v, PRINT_COLOURS.fine);
  }
  // thin first, overhang over it: a vertex of both reads as the overhang
  for (const want of [THIN, OVERHANG]) {
    const c = want === THIN ? PRINT_COLOURS.thin : PRINT_COLOURS.overhang;
    for (const mi of bodies) {
      const m = meshes[mi];
      for (let t = m.idxStart / 3; t < (m.idxStart + m.idxCount) / 3; t++) {
        if (!(flags[t] & want)) continue;
        put(I[3 * t], c); put(I[3 * t + 1], c); put(I[3 * t + 2], c);
      }
    }
  }
  return out;
}
