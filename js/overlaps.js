// The overlap check (README "Assembly checks"): which pairs of parts in one model sit inside each
// other. Candidate pairs by their boxes, swept along x; then a pair overlaps
//   - where a triangle of one crosses a triangle of the other: each has corners on both sides of
//     the other's plane, past a hair, and their two crossing segments overlap. A face against a
//     face (coplanar), or an edge resting on a face, is touching, not crossing;
//   - or, crossing nowhere, where one part lies wholly inside a closed body of the other (by its
//     winding number, js/solid.js windingAt, the material the view shades, as Clearance asks).
// How deep: the farthest a corner of a crossing triangle lies inside the other part, when that
// part is closed, from its surface. A fit closer than the tessellation (a pin in its hole) crosses
// by about the meshes' chord error, and is listed as deep as that: no cut-off is assumed.
//
// Pure ES module, no DOM.

import { boxTree, itemsIn, nearestItem } from './box-tree.js';
import { solidIndex, insideAt } from './solid.js';
import { windsAgainstNormals } from './raycast.js';
import { closestOnTriangle } from './tri-distance.js';

// The triangle pairs looked at, over the whole check, before it stops and says how far it got
export const OVERLAP_WORK = 40_000_000;
// The points of one part asked whether they lie inside the other, a pair and a side
export const POINTS = 4000;
// A crossing triangle's sample grid: GRID steps a side ((GRID + 1)(GRID + 2) / 2 points). The
// depth is the deepest point found, so a band of the crossing narrower than a step may read less
// deep than it is: at least this deep, never deeper.
const GRID = 8;

// pos: Float32Array xyz; index: Uint32Array triangles; normal: snorm16 x4 vertex normals or null;
// bodies: [{ id, t0, nt, closed }] (t0, nt: the body's first triangle and count). opts.work: the
// budget (OVERLAP_WORK); opts.progress(done, of): called now and then.
// -> { pairs: [{ a, b, kind: 'cross' | 'inside', depth (mm, or null: not closed), at: [x, y, z] }]
//      deepest first, candidates, checked (pairs looked at), stopped (out of budget) }
export function findOverlaps(pos, index, normal, bodies, opts = {}) {
  const work = opts.work ?? OVERLAP_WORK, progress = opts.progress || (() => {});
  const n = bodies.length;
  // each body's box, from its triangles
  const lo = new Float64Array(3 * n).fill(Infinity), hi = new Float64Array(3 * n).fill(-Infinity);
  const glo = [Infinity, Infinity, Infinity], ghi = [-Infinity, -Infinity, -Infinity];
  bodies.forEach((b, i) => {
    for (let k = 3 * b.t0; k < 3 * (b.t0 + b.nt); k++) {
      const v = 3 * index[k];
      for (let a = 0; a < 3; a++) {
        const x = pos[v + a];
        if (x < lo[3 * i + a]) lo[3 * i + a] = x;
        if (x > hi[3 * i + a]) hi[3 * i + a] = x;
      }
    }
    for (let a = 0; a < 3; a++) { glo[a] = Math.min(glo[a], lo[3 * i + a]); ghi[a] = Math.max(ghi[a], hi[3 * i + a]); }
  });
  const ext = Math.max(1e-9, ...[0, 1, 2].map((a) => ghi[a] - glo[a]));
  // (a hair: float32's reach over the model and a margin, js/solid.js TOUCH's scale)
  const eps = 1e-6 * Math.max(ext, ...[0, 1, 2].map((a) => Math.max(Math.abs(glo[a]), Math.abs(ghi[a]))));
  // candidate pairs: boxes that overlap by more than the hair in every axis
  const order = [...bodies.keys()].filter((i) => bodies[i].nt > 0 && lo[3 * i] <= hi[3 * i]).sort((p, q) => lo[3 * p] - lo[3 * q]);
  const cands = [];
  for (let x = 0; x < order.length; x++) {
    const i = order[x];
    for (let y = x + 1; y < order.length; y++) {
      const j = order[y];
      if (lo[3 * j] >= hi[3 * i] - eps) break;
      if (lo[3 * j + 1] < hi[3 * i + 1] - eps && lo[3 * i + 1] < hi[3 * j + 1] - eps && lo[3 * j + 2] < hi[3 * i + 2] - eps && lo[3 * i + 2] < hi[3 * j + 2] - eps) cands.push([i, j]);
    }
  }
  // per body, built when first asked: its triangles' boxes and tree; its local copy turned to its
  // normals and its solid index (closed bodies)
  const trees = new Map(), solids = new Map();
  const treeOf = (i) => {
    let t = trees.get(i);
    if (t) return t;
    const { t0, nt } = bodies[i], B = new Float64Array(6 * nt);
    for (let k = 0; k < nt; k++) {
      const o = 6 * k;
      B[o] = B[o + 1] = B[o + 2] = Infinity; B[o + 3] = B[o + 4] = B[o + 5] = -Infinity;
      for (let c = 0; c < 3; c++) {
        const v = 3 * index[3 * (t0 + k) + c];
        for (let a = 0; a < 3; a++) { if (pos[v + a] < B[o + a]) B[o + a] = pos[v + a]; if (pos[v + a] > B[o + 3 + a]) B[o + 3 + a] = pos[v + a]; }
      }
    }
    t = { B, tree: boxTree(B, Uint32Array.from({ length: nt }, (_, k) => k), 3) };
    trees.set(i, t);
    return t;
  };
  const solidOf = (i) => {
    if (solids.has(i)) return solids.get(i);
    const { t0, nt } = bodies[i], I = new Uint32Array(3 * nt);
    for (let k = 0; k < nt; k++) {
      let a = index[3 * (t0 + k)], b = index[3 * (t0 + k) + 1], c = index[3 * (t0 + k) + 2];
      if (normal && windsAgainstNormals(pos, normal, a, b, c)) { const s = b; b = c; c = s; }
      I[3 * k] = a; I[3 * k + 1] = b; I[3 * k + 2] = c;
    }
    const s = solidIndex(pos, I, Uint32Array.from({ length: nt }, (_, k) => k), true);
    solids.set(i, s);
    return s;
  };
  const vtx = (v) => [pos[3 * v], pos[3 * v + 1], pos[3 * v + 2]];
  const tri = (i, k) => { const t = 3 * (bodies[i].t0 + k); return [vtx(index[t]), vtx(index[t + 1]), vtx(index[t + 2])]; };
  // how far a point inside closed body i lies from its surface
  const depthIn = (i, p) => {
    const { tree } = treeOf(i);
    const k = nearestItem([tree], p, ext, (q) => {
      const [a, b, c] = tri(i, q), r = closestOnTriangle(p, a, b, c);
      return (r[0] - p[0]) ** 2 + (r[1] - p[1]) ** 2 + (r[2] - p[2]) ** 2;
    });
    if (k < 0) return 0;
    const [a, b, c] = tri(i, k), r = closestOnTriangle(p, a, b, c);
    return Math.hypot(r[0] - p[0], r[1] - p[1], r[2] - p[2]);
  };
  // whether p lies nearer than d to body i's surface (by a margin past rounding): the triangle that
  // last said so asked first, then the tree to its first yes
  let near = -1, nearOf = -1;
  const within = (i, p, d) => {
    const r2 = d * d * (1 - 1e-9);
    const d2 = (q) => {
      const [a, b, c] = tri(i, q), r = closestOnTriangle(p, a, b, c);
      return (r[0] - p[0]) ** 2 + (r[1] - p[1]) ** 2 + (r[2] - p[2]) ** 2;
    };
    if (nearOf === i && d2(near) < r2) return true;
    let yes = false;
    nearestItem([treeOf(i).tree], p, d, (q) => {
      if (yes || d2(q) >= r2) return Infinity;
      yes = true; near = q; nearOf = i;
      return 0; // (nothing is nearer: the walk ends)
    });
    return yes;
  };
  const pairs = [];
  let spent = 0, checked = 0, stopped = false;
  for (const [i, j] of cands) {
    if (spent >= work) { stopped = true; break; }
    checked++;
    progress(checked, cands.length);
    // the smaller body's triangles asked of the larger's tree
    const [s, l] = bodies[i].nt <= bodies[j].nt ? [i, j] : [j, i];
    const TL = treeOf(l), lob = [0, 0, 0], hib = [0, 0, 0];
    const crossS = new Set(), crossL = new Set();
    let at = null, k = 0;
    for (; k < bodies[s].nt && spent < work; k++) {
      const A = tri(s, k);
      for (let a = 0; a < 3; a++) {
        lob[a] = Math.min(A[0][a], A[1][a], A[2][a]) - eps;
        hib[a] = Math.max(A[0][a], A[1][a], A[2][a]) + eps;
      }
      if (lob.some((v, a) => v > hi[3 * l + a]) || hib.some((v, a) => v < lo[3 * l + a])) continue;
      itemsIn(TL.tree, lob, hib, (q) => {
        const o = 6 * q;
        for (let a = 0; a < 3; a++) if (TL.B[o + a] > hib[a] || TL.B[o + 3 + a] < lob[a]) return;
        spent++;
        const c = triCross(A, tri(l, q), eps);
        if (c) { crossS.add(k); crossL.add(q); if (!at) at = c; }
      });
    }
    // (out of budget part way through this pair: what it found so far kept, the check stopped)
    const cut = k < bodies[s].nt;
    if (cut) stopped = true;
    if (cut && !crossS.size) break;
    // Points of each part inside the other, a closed one, past its surface: the crossing
    // triangles' corners first, then the corners and centres of its triangles within the other's
    // box (two boxes offset along x, flush on their other faces, overlap with no triangle crossing
    // another: a face's centre lies inside the other). How deep: the farthest such point from the
    // other's surface. Bounded: POINTS a side.
    let depth = null, inner = 0, deepAt = null;
    const deepest = (from, fromSet, into) => {
      if (!bodies[into].closed) return;
      const S = solidOf(into), seen = pointSet(POINTS);
      let asked = 0, any = false;
      const ask = (p) => {
        if (asked >= POINTS) return;
        for (let a = 0; a < 3; a++) if (p[a] < lo[3 * into + a] - eps || p[a] > hi[3 * into + a] + eps) return;
        if (!seen(p)) return;
        asked++;
        // (a point nearer the surface than the depth found cannot deepen it, inside or not: its rays
        // not cast -- lever 46. Asked all the same while "inside" is not settled)
        if (depth !== null && (any || crossS.size) && within(into, p, depth)) return;
        if (!insideAt(S, p)) return;
        any = true;
        const d = depthIn(into, p);
        if (depth === null || d > depth) { depth = d; deepAt = p; }
      };
      // (a crossing triangle sampled on a grid of GRID steps a side: a pin's side crosses a plate
      // with every corner outside it, the band inside between them)
      for (const k of fromSet) {
        if (asked >= POINTS) break;
        const [A, B, C] = tri(from, k);
        for (let u = 0; u <= GRID; u++) for (let v = 0; u + v <= GRID; v++) {
          const w = GRID - u - v;
          ask([0, 1, 2].map((a) => (u * A[a] + v * B[a] + w * C[a]) / GRID));
        }
      }
      for (let k = 0; k < bodies[from].nt && asked < POINTS; k++) {
        const T = tri(from, k);
        for (const p of T) ask(p);
        ask([0, 1, 2].map((a) => (T[0][a] + T[1][a] + T[2][a]) / 3));
      }
      if (any) inner = bodies[from].id;
    };
    deepest(s, crossS, l);
    deepest(l, crossL, s);
    if (!crossS.size && depth === null) continue;
    // crossing nowhere and inside: one part held in the other ("inside"), named by the part held
    const kind = crossS.size ? 'cross' : 'inside';
    const pair = { a: bodies[Math.min(i, j)].id, b: bodies[Math.max(i, j)].id, kind, depth, at: at || deepAt };
    if (kind === 'inside') pair.inner = inner;
    pairs.push(pair);
  }
  // deepest first; a crossing of parts not closed (no depth) after them
  pairs.sort((p, q) => (q.depth ?? -1) - (p.depth ?? -1));
  return { pairs, candidates: cands.length, checked, stopped };
}

// The points seen, at most `max` of them: called with p, whether p is new (by its three numbers: a
// string of them a point was a fifth of the check)
function pointSet(max) {
  let size = 64;
  while (size < 2 * max) size *= 2;
  const slot = new Int32Array(size), at = new Float64Array(3 * max), f = new Float64Array(3), u = new Uint32Array(f.buffer);
  let n = 0;
  return (p) => {
    f[0] = p[0] + 0; f[1] = p[1] + 0; f[2] = p[2] + 0; // (+ 0: -0 is 0)
    let h = 0;
    for (let k = 0; k < 6; k++) { h = Math.imul(h ^ u[k], 0x9e3779b1); h ^= h >>> 15; }
    for (let i = h & (size - 1); ; i = (i + 1) & (size - 1)) {
      const s = slot[i];
      if (!s) { slot[i] = n + 1; at.set(f, 3 * n++); return true; }
      if (at[3 * s - 3] === f[0] && at[3 * s - 2] === f[1] && at[3 * s - 1] === f[2]) return false;
    }
  };
}

// Whether triangles A and B ([[x, y, z] x 3]) cross through each other: each has corners past eps
// on both sides of the other's plane, and the two segments where they meet the line of the two
// planes overlap by more than eps. -> a point where they cross, or null
export function triCross(A, B, eps) {
  const sub = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
  const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const unit = (u) => { const l = Math.hypot(u[0], u[1], u[2]); return l ? [u[0] / l, u[1] / l, u[2] / l] : null; };
  const nA = unit(cross(sub(A[1], A[0]), sub(A[2], A[0]))), nB = unit(cross(sub(B[1], B[0]), sub(B[2], B[0])));
  if (!nA || !nB) return null;
  const dA = A.map((p) => dot(nB, sub(p, B[0]))), dB = B.map((p) => dot(nA, sub(p, A[0])));
  const straddles = (d) => d.some((x) => x > eps) && d.some((x) => x < -eps);
  if (!straddles(dA) || !straddles(dB)) return null;
  const D = unit(cross(nA, nB));
  if (!D) return null;
  // the segment where a triangle meets the other's plane: its corners on the plane, and the
  // points where its edges pass through it
  const meet = (T, d) => {
    const pts = [];
    for (let k = 0; k < 3; k++) {
      const p = T[k], q = T[(k + 1) % 3], dp = d[k], dq = d[(k + 1) % 3];
      if (Math.abs(dp) <= eps) pts.push(p);
      if ((dp > eps && dq < -eps) || (dp < -eps && dq > eps)) {
        const t = dp / (dp - dq);
        pts.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]), p[2] + t * (q[2] - p[2])]);
      }
    }
    if (pts.length < 2) return null;
    let lo = Infinity, hi = -Infinity, plo = null, phi = null;
    for (const p of pts) { const s = dot(D, p); if (s < lo) { lo = s; plo = p; } if (s > hi) { hi = s; phi = p; } }
    return { lo, hi, plo, phi };
  };
  const a = meet(A, dA), b = meet(B, dB);
  if (!a || !b) return null;
  const lo = Math.max(a.lo, b.lo), hi = Math.min(a.hi, b.hi);
  if (hi - lo <= eps) return null;
  const p = a.lo >= b.lo ? a.plo : b.plo, q = a.hi <= b.hi ? a.phi : b.phi;
  return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
}
