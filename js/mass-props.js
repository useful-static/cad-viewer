// Centre of mass and moments of inertia (README "Assembly checks") of closed bodies at one
// density, from their triangles. Each triangle and the origin make a tetrahedron; their signed
// volumes, first moments and second moments sum to the body's (the divergence theorem, as
// Mirtich's integrals). A triangle is first turned to face as its vertex normals do
// (js/raycast.js windsAgainstNormals, Clearance's rule), so a body wound inside out reads as the
// view shades it, and a cavity's shell, wound inward, is taken off.
//
// Pure ES module, no DOM.

import { windsAgainstNormals } from './raycast.js';

// One body's integrals about origin o: { V, m: [x, y, z] (first moments), s: [xx, yy, zz, xy, xz,
// yz] (second moments) }, float64. pos: Float32Array xyz; index: the triangles' vertex ids; t0,
// nt: the body's first triangle and count; normal: snorm16 x4 vertex normals, or null (then the
// triangles as wound, and a body wound inward turned by its sign).
export function bodyIntegrals(pos, index, normal, t0, nt, o) {
  let V = 0, mx = 0, my = 0, mz = 0, sxx = 0, syy = 0, szz = 0, sxy = 0, sxz = 0, syz = 0;
  for (let t = t0; t < t0 + nt; t++) {
    let a = index[3 * t], b = index[3 * t + 1], c = index[3 * t + 2];
    if (normal && windsAgainstNormals(pos, normal, a, b, c)) { const x = b; b = c; c = x; }
    const ax = pos[3 * a] - o[0], ay = pos[3 * a + 1] - o[1], az = pos[3 * a + 2] - o[2];
    const bx = pos[3 * b] - o[0], by = pos[3 * b + 1] - o[1], bz = pos[3 * b + 2] - o[2];
    const cx = pos[3 * c] - o[0], cy = pos[3 * c + 1] - o[1], cz = pos[3 * c + 2] - o[2];
    const v = (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    if (!v) continue;
    V += v;
    const sx = ax + bx + cx, sy = ay + by + cy, sz = az + bz + cz;
    mx += (v * sx) / 4; my += (v * sy) / 4; mz += (v * sz) / 4;
    // the tetrahedron (0, a, b, c): integral of p p^T = v / 20 (a a^T + b b^T + c c^T + s s^T)
    const k = v / 20;
    sxx += k * (ax * ax + bx * bx + cx * cx + sx * sx);
    syy += k * (ay * ay + by * by + cy * cy + sy * sy);
    szz += k * (az * az + bz * bz + cz * cz + sz * sz);
    sxy += k * (ax * ay + bx * by + cx * cy + sx * sy);
    sxz += k * (ax * az + bx * bz + cx * cz + sx * sz);
    syz += k * (ay * az + by * bz + cy * cz + sy * sz);
  }
  // (no normals: a body wound inward has a negative volume, every integral turned with it)
  const f = !normal && V < 0 ? -1 : 1;
  return { V: f * V, m: [f * mx, f * my, f * mz], s: [f * sxx, f * syy, f * szz, f * sxy, f * sxz, f * syz] };
}

// Bodies' integrals (all about the same origin o) summed -> { volume, centre (in model
// coordinates), inertia: the tensor about the centre per unit density [[xx, xy, xz], ...],
// principal: its three principal moments, smallest first, and axes: their unit axes }, or null
// when the volume is not above 0
export function massProps(parts, o) {
  let V = 0;
  const m = [0, 0, 0], s = [0, 0, 0, 0, 0, 0];
  for (const p of parts) {
    V += p.V;
    for (let k = 0; k < 3; k++) m[k] += p.m[k];
    for (let k = 0; k < 6; k++) s[k] += p.s[k];
  }
  if (!(V > 0)) return null;
  const c = m.map((x) => x / V);
  // second moments about the centre (parallel axis), then the inertia tensor I = tr(S) E - S
  const S = [
    [s[0] - V * c[0] * c[0], s[3] - V * c[0] * c[1], s[4] - V * c[0] * c[2]],
    [s[3] - V * c[0] * c[1], s[1] - V * c[1] * c[1], s[5] - V * c[1] * c[2]],
    [s[4] - V * c[0] * c[2], s[5] - V * c[1] * c[2], s[2] - V * c[2] * c[2]],
  ];
  const tr = S[0][0] + S[1][1] + S[2][2];
  const I = S.map((row, i) => row.map((x, j) => (i === j ? tr : 0) - x));
  const { values, vectors } = jacobi(I);
  const order = [0, 1, 2].sort((p, q) => values[p] - values[q]);
  return {
    volume: V, centre: c.map((x, k) => x + o[k]), inertia: I,
    principal: order.map((k) => values[k]), axes: order.map((k) => [0, 1, 2].map((r) => vectors[r][k])),
  };
}

// The eigenvalues and eigenvectors (columns) of a symmetric 3 x 3 matrix, by Jacobi rotations
export function jacobi(A) {
  const a = A.map((r) => r.slice());
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    const off = Math.abs(a[0][1]) + Math.abs(a[0][2]) + Math.abs(a[1][2]);
    const scale = Math.abs(a[0][0]) + Math.abs(a[1][1]) + Math.abs(a[2][2]);
    if (off <= 1e-15 * scale || off === 0) break;
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (a[p][q] === 0) continue;
      const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const cs = 1 / Math.sqrt(t * t + 1), sn = t * cs;
      for (let k = 0; k < 3; k++) {
        const akp = a[k][p], akq = a[k][q];
        a[k][p] = cs * akp - sn * akq;
        a[k][q] = sn * akp + cs * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p][k], aqk = a[q][k];
        a[p][k] = cs * apk - sn * aqk;
        a[q][k] = sn * apk + cs * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k][p], vkq = v[k][q];
        v[k][p] = cs * vkp - sn * vkq;
        v[k][q] = sn * vkp + cs * vkq;
      }
    }
  }
  return { values: [a[0][0], a[1][1], a[2][2]], vectors: v };
}
