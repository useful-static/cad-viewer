// CPU ray casting against a model's bodies (Measure, windsAgainstNormals); a body over BVH_MIN
// triangles through a median-split tree. Pure.

export const BVH_MIN = 10_000;
const LEAF = 8;
// the most triangles a ray tests one by one while that body's tree is still being built (R153-2)
const BRUTE_MAX = 200_000;

// Möller-Trumbore, both faces: t along o + t d of triangle t, or Infinity
function hitTri(P, I, t, o, d) {
  const a = I[3 * t] * 3, b = I[3 * t + 1] * 3, c = I[3 * t + 2] * 3;
  const e1x = P[b] - P[a], e1y = P[b + 1] - P[a + 1], e1z = P[b + 2] - P[a + 2];
  const e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
  const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-20) return Infinity;
  const inv = 1 / det;
  const sx = o[0] - P[a], sy = o[1] - P[a + 1], sz = o[2] - P[a + 2];
  const u = (sx * px + sy * py + sz * pz) * inv;
  if (u < 0 || u > 1) return Infinity;
  const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
  const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
  if (v < 0 || u + v > 1) return Infinity;
  const tt = (e2x * qx + e2y * qy + e2z * qz) * inv;
  return tt > 0 ? tt : Infinity;
}

// How near the ray o + t d meets triangle t to the triangle's border: the least of its three
// barycentric weights at the hit (0 on an edge or a corner), or -1 when it misses. A parity walk
// whose ray meets a triangle there cannot tell a crossing from a graze (js/measure-ui.js)
export function edgeNearness(P, I, t, o, d) {
  const a = I[3 * t] * 3, b = I[3 * t + 1] * 3, c = I[3 * t + 2] * 3;
  const e1 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
  const e2 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
  const p = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
  const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
  if (Math.abs(det) < 1e-20) return -1;
  const s = [o[0] - P[a], o[1] - P[a + 1], o[2] - P[a + 2]];
  const u = (s[0] * p[0] + s[1] * p[1] + s[2] * p[2]) / det;
  const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
  const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det;
  return Math.min(u, v, 1 - u - v);
}

// Whether the ray o + t d meets triangle t on its inside, the view's own cut test (the vertex normals
// interpolated at the hit, as FS_SHADE's); null when it misses the triangle's plane.
export function seesInside(P, N, I, t, o, d) {
  const a = I[3 * t] * 3, b = I[3 * t + 1] * 3, c = I[3 * t + 2] * 3;
  const e1x = P[b] - P[a], e1y = P[b + 1] - P[a + 1], e1z = P[b + 2] - P[a + 2];
  const e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
  const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-20) return null;
  const inv = 1 / det;
  const sx = o[0] - P[a], sy = o[1] - P[a + 1], sz = o[2] - P[a + 2];
  const u = (sx * px + sy * py + sz * pz) * inv;
  const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
  const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
  const w = 1 - u - v, na = I[3 * t] * 4, nb = I[3 * t + 1] * 4, nc = I[3 * t + 2] * 4;
  let s = 0;
  for (let k = 0; k < 3; k++) s += (w * N[na + k] + u * N[nb + k] + v * N[nc + k]) * d[k];
  return s > 0;
}

// Whether triangle a, b, c is wound against its vertex normals' sum (export-mesh.js bodyOf, clearance.js)
export function windsAgainstNormals(P, N, a, b, c) {
  const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
  const vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
  const sx = N[4 * a] + N[4 * b] + N[4 * c], sy = N[4 * a + 1] + N[4 * b + 1] + N[4 * c + 1], sz = N[4 * a + 2] + N[4 * b + 2] + N[4 * c + 2];
  return (uy * vz - uz * vy) * sx + (uz * vx - ux * vz) * sy + (ux * vy - uy * vx) * sz < 0;
}

// slab test: the entry t of box n of B (lowest then highest corner, 6 numbers each), or Infinity
function hitBox(B, n, o, inv, tmax) {
  let t0 = 0, t1 = tmax;
  for (let k = 0; k < 3; k++) {
    let a = (B[6 * n + k] - o[k]) * inv[k], b = (B[6 * n + 3 + k] - o[k]) * inv[k];
    if (a > b) { const s = a; a = b; b = s; }
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
    if (t0 > t1) return Infinity;
  }
  return t0;
}

function buildBvh(P, I, t0, nt) {
  const steps = bvhSteps(P, I, t0, nt);
  let r;
  while (!(r = steps.next()).done);
  return r.value;
}
// The same tree, in steps of about STEP_WORK triangles' work, so a caller with a time budget can
// stop between them (a body's tree built whole held the page at Measure's first aim: R153-2)
// -> { box, from, to, right, tris }: node n's box (6 numbers), its triangles tris[from[n]..to[n]),
// its right child (its left is n + 1), 0 for a leaf
// (typed, and the centroids moved with their triangles, so each pass reads memory in order: an object
// and two arrays a node, and the centroids looked up through the order, were half of it -- lever 49)
const STEP_WORK = 20000;
export function* bvhSteps(P, I, t0, nt) {
  const tris = new Uint32Array(nt);
  const cx = new Float32Array(nt), cy = new Float32Array(nt), cz = new Float32Array(nt);
  for (let i = 0; i < nt; i++) {
    const t = t0 + i, a = I[3 * t] * 3, b = I[3 * t + 1] * 3, c = I[3 * t + 2] * 3;
    tris[i] = t;
    cx[i] = (P[a] + P[b] + P[c]) / 3; cy[i] = (P[a + 1] + P[b + 1] + P[c + 1]) / 3; cz[i] = (P[a + 2] + P[b + 2] + P[c + 2]) / 3;
    if (!((i + 1) % STEP_WORK)) yield;
  }
  // the triangles s..e partitioned in place about the k-th centroid on an axis, its centroids c, the
  // other axes' d and g (quickselect): the median split a sort found, in linear time -- the sort at
  // every node built the rack's 846k-triangle frame in 2.3 s on the page's thread (R151-1)
  // (select makes the passes over lo..hi; a split of many triangles stops between them, and the loops
  // are functions of their own: the first split, one step, held the page 0.19 s -- lever 49)
  let lo = 0, hi = 0;
  const pass = (k, c, d, g) => {
    const pv = c[(lo + hi) >> 1];
    let i = lo, j = hi;
    while (i <= j) {
      while (c[i] < pv) i++;
      while (c[j] > pv) j--;
      if (i <= j) {
        const t = tris[i], u = c[i], v = d[i], w = g[i];
        tris[i] = tris[j]; c[i] = c[j]; d[i] = d[j]; g[i] = g[j];
        tris[j] = t; c[j] = u; d[j] = v; g[j] = w;
        i++; j--;
      }
    }
    if (k <= j) hi = j; else if (k >= i) lo = i; else lo = hi;
  };
  // the box so far (b) grown by the centroids s..e
  const b = new Float64Array(6);
  const grow = (s, e) => {
    let x0 = b[0], y0 = b[1], z0 = b[2], x1 = b[3], y1 = b[4], z1 = b[5];
    for (let i = s; i < e; i++) {
      const x = cx[i], y = cy[i], z = cz[i];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    b[0] = x0; b[1] = y0; b[2] = z0; b[3] = x1; b[4] = y1; b[5] = z1;
  };
  // the same by the corners of the triangles s..e
  const growCorners = (s, e) => {
    let x0 = b[0], y0 = b[1], z0 = b[2], x1 = b[3], y1 = b[4], z1 = b[5];
    for (let i = s; i < e; i++) for (let j = 0; j < 3; j++) {
      const v = I[3 * tris[i] + j] * 3, x = P[v], y = P[v + 1], z = P[v + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    b[0] = x0; b[1] = y0; b[2] = z0; b[3] = x1; b[4] = y1; b[5] = z1;
  };
  // (a leaf holds 4 triangles at least, but for a body of fewer: at most nt / 2 nodes)
  const cap = (nt >> 1) + 1;
  const box = new (P instanceof Float32Array ? Float32Array : Float64Array)(6 * cap);
  const from = new Uint32Array(cap), to = new Uint32Array(cap), right = new Uint32Array(cap);
  // tasks: s, e, and the node this is the right child of, or -1
  const tasks = [0, nt, -1];
  let work = 0, nn = 0;
  while (tasks.length) {
    const parent = tasks.pop(), e = tasks.pop(), s = tasks.pop(), n = nn++;
    from[n] = s; to[n] = e;
    if (parent >= 0) right[parent] = n;
    work += e - s;
    b[0] = b[1] = b[2] = Infinity; b[3] = b[4] = b[5] = -Infinity;
    if (e - s <= LEAF) {
      growCorners(s, e);
      box.set(b, 6 * n);
    } else {
      for (let i = s; i < e; i += STEP_WORK) { grow(i, Math.min(e, i + STEP_WORK)); if (e - i > STEP_WORK) yield; }
      const mid = (s + e) >> 1, x = b[3] - b[0], y = b[4] - b[1], z = b[5] - b[2];
      const ax = y > x ? (z > y ? 2 : 1) : (z > x ? 2 : 0);
      const c = ax === 2 ? cz : ax ? cy : cx, d = ax ? cx : cy, g = ax === 2 ? cy : cz;
      lo = s; hi = e - 1;
      while (hi > lo) { const big = hi - lo > STEP_WORK; pass(mid, c, d, g); if (big) yield; }
      tasks.push(mid, e, n, s, mid, -1);
    }
    if (work >= STEP_WORK) { work = 0; yield; }
  }
  // (a parent's box the union of its children's, which come after it: R151-1)
  for (let n = nn - 1; n >= 0; n--) {
    if (!right[n]) continue;
    const o = 6 * n, a = o + 6, b = 6 * right[n];
    for (let k = 0; k < 3; k++) { box[o + k] = Math.min(box[a + k], box[b + k]); box[o + 3 + k] = Math.max(box[a + 3 + k], box[b + 3 + k]); }
  }
  return { box, from, to, right, tris };
}

// Runs a step generator until it ends or the clock passes `deadline` -> { done, value }
export function stepUntil(steps, deadline) {
  for (;;) {
    const r = steps.next();
    if (r.done) return { done: true, value: r.value };
    if (performance.now() > deadline) return { done: false };
  }
}

// One caster per model: caches each big body's BVH.
// model: { position, index, header: { meshes } }
export function makeCaster(model) {
  const P = model.position, I = model.index, meshes = model.header.meshes;
  const bvh = new Map(), jobs = new Map();
  // nearest hit on body mi (mesh index) along o + t d, t in (0, tmax): { t, tri } | null
  function body(mi, o, d, tmax = Infinity, skip = null) {
    const m = meshes[mi];
    const t0 = m.idxStart / 3, nt = m.idxCount / 3;
    let best = tmax, bt = -1;
    // (skip(point) says whether a hit there is not there to hit -- the cut side of a section: judged
    // at the hit, as the view cuts each pixel, not by the triangle)
    const test = (t) => {
      const h = hitTri(P, I, t, o, d);
      if (!(h < best)) return;
      if (skip && skip([o[0] + h * d[0], o[1] + h * d[1], o[2] + h * d[2]])) return;
      best = h; bt = t;
    };
    // (a tree still being built in steps: this ray tests every triangle, a few ms, rather than finish
    // the tree now and hold the page -- up to BRUTE_MAX; past it, built here as before)
    if (nt < BVH_MIN || (!bvh.has(mi) && jobs.has(mi) && nt <= BRUTE_MAX)) {
      for (let t = t0; t < t0 + nt; t++) test(t);
    } else {
      if (!bvh.has(mi)) { jobs.delete(mi); bvh.set(mi, buildBvh(P, I, t0, nt)); }
      const { box, from, to, right, tris } = bvh.get(mi);
      const inv = d.map((v) => (v !== 0 ? 1 / v : 1e30));
      const stack = [0];
      while (stack.length) {
        const n = stack.pop();
        if (hitBox(box, n, o, inv, best) === Infinity) continue;
        if (!right[n]) for (let i = from[n]; i < to[n]; i++) test(tris[i]);
        else stack.push(n + 1, right[n]);
      }
    }
    return bt >= 0 ? { t: best, tri: bt } : null;
  }
  // nearest hit among bodies (mesh indices) -> { t, tri, mesh } | null
  function cast(bodies, o, d, tmax = Infinity, skip = null) {
    let best = null;
    for (const mi of bodies) {
      const h = body(mi, o, d, best ? best.t : tmax, skip);
      if (h) best = { ...h, mesh: mi };
    }
    return best;
  }
  // warm(mi, deadline): body mi's tree built ahead of its first ray (Measure's idle slices: R150-4),
  // in steps until the deadline (R153-2) -> whether it is built
  const warm = (mi, deadline = Infinity) => {
    const m = meshes[mi];
    if (m.idxCount / 3 < BVH_MIN || bvh.has(mi)) return true;
    if (!jobs.has(mi)) jobs.set(mi, bvhSteps(P, I, m.idxStart / 3, m.idxCount / 3));
    const r = stepUntil(jobs.get(mi), deadline);
    if (!r.done) return false;
    jobs.delete(mi);
    bvh.set(mi, r.value);
    return true;
  };
  return { cast, body, warm, built: () => bvh.size };
}

// The b-rep face a triangle belongs to (a global face number), by binary
// search of the faces section's (first, count) pairs within the body's range
export function faceOfTri(faces, m, tri) {
  if (!faces || !m.faceCount) return -1;
  let lo = m.faceStart, hi = m.faceStart + m.faceCount - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const f0 = faces[2 * mid], n = faces[2 * mid + 1];
    if (tri < f0) hi = mid - 1;
    else if (tri >= f0 + n) lo = mid + 1;
    else return mid;
  }
  return -1;
}
