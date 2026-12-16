// The geometry Measure snaps to and the hole table lists, per body on first use. Pure. A face's
// boundary loops by vertex index; boundary points welded on exact bits give corners and edges; a
// planar loop of enough points within 1 % of one radius is a circle (circleOf; "untold" where the
// stored positions cannot tell). Model coordinates.

const EPS_PLANAR = 1e-3; // of the radius: a rim's points off its plane
// (a loop's points within this share of its radius from one circle: a circle -- circleOf's `dev`)
export const RADIUS_TOL = 0.01;
const PLANE_FLOOR_MM = 1e-3; // a face is flat to a micrometre at least (planeOf)
const FLAT_SHARE = 3e-5; // and to this share of its size (planeOf: measured, r67)
// what float32 positions can tell apart near a coordinate of size `far`: four steps, planeOf's
// floor (r68 A9, r69)
const storedFloor = (far) => 4 * storedUlp(far);
// a point's distance from a centre, as stored: one unit in the last place (2^-23 of `far`) -- the
// floor of circleOf and wallJoins. Eight let a loop 2.8% off a circle pass as a hole a few metres
// out (the RK3399 board 5 m out gained two; six of eight boards more at 20 m: r65 Q3)
// (the real step, the power of two a float32 of that size moves by: 2^-23 x far overstated it up to
// twice, and 32 m out the RK3399 lost 14 rims as untold that are stored as finely as at 20 m: r67 Q1)
const storedUlp = (far) => (far > 0 ? 2 ** (Math.floor(Math.log2(far)) - 23) : 0);
// A loop the stored positions cannot tell: a stored coordinate's rounding more than this many times
// the radius test. Such a loop is "untold": no circle, and counted (r66, r69 Q1).
const TELL_SHARE = 0.5;
export const untoldAt = (far, r) => storedUlp(far) / 2 > TELL_SHARE * RADIUS_TOL * r;
// (the rounding past which a rim is untold, as a share of its radius: the hole table's words say
// this, not a number of their own -- r67 A8, Q6)
export const UNTOLD_SHARE = TELL_SHARE * RADIUS_TOL;

export const circleMinPoints = (a) => (a > 0 && a < (2 * Math.PI) / 9 ? Math.ceil((2 * Math.PI) / a) - 1 : Infinity);
// how far a segment's middle may sag inside a circle circleOf takes under deflection a, as a share
// of its radius: the coarsest loop it takes, circleMinPoints(a) sides (r71 A4: Save drawing tested
// each middle without it, and drew a rim of 13 segments at a = 0.5, 2.9 % of r sagging, as its
// circle and as its polygon)
export const circleSagShare = (a) => { const n = circleMinPoints(a); return Number.isFinite(n) ? 1 - Math.cos(Math.PI / n) : 0; };

import { cross, dot, len, sub, unit } from './vec3.js';
import { bodyAngle } from './cadmesh.js';
import { mix32, pow2, weldBitsSteps } from './edges.js';

// Newell's normal and the centroid of a closed polygon
function newell(pts) {
  const n = [0, 0, 0];
  const c = [0, 0, 0];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    n[0] += (p[1] - q[1]) * (p[2] + q[2]);
    n[1] += (p[2] - q[2]) * (p[0] + q[0]);
    n[2] += (p[0] - q[0]) * (p[1] + q[1]);
    for (let k = 0; k < 3; k++) c[k] += p[k] / pts.length;
  }
  return { n, c };
}

// A loop's circle, or null: { centre, normal, radius }. The centre is a
// least-squares (Kåsa) fit in the loop's plane, so unevenly spaced points
// (OpenCascade spaces them by deflection, not angle) do not pull it.
export function circleOf(pts, angularDeflection) {
  if (pts.length < circleMinPoints(angularDeflection)) return null;
  const { n, c } = newell(pts);
  if (len(n) === 0) return null;
  const nz = unit(n);
  const ux = unit(Math.abs(nz[0]) < 0.9 ? cross(nz, [1, 0, 0]) : cross(nz, [0, 1, 0]));
  const uy = cross(nz, ux);
  // 2D points in the plane; fit x² + y² + D x + E y + F = 0
  let sxx = 0, sxy = 0, syy = 0, sx = 0, sy = 0, sz = 0, szx = 0, szy = 0;
  const m = pts.length;
  const xy = pts.map((p) => { const d = sub(p, c); return [dot(d, ux), dot(d, uy), dot(d, nz)]; });
  for (const [x, y] of xy) {
    const z = x * x + y * y;
    sxx += x * x; sxy += x * y; syy += y * y; sx += x; sy += y; sz += z; szx += z * x; szy += z * y;
  }
  // normal equations, 3x3: [sxx sxy sx; sxy syy sy; sx sy m] [D E F] = -[szx szy sz]
  const A = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, m]];
  const bv = [-szx, -szy, -sz];
  const det3 = (M) => M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0])
    + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
  const d0 = det3(A);
  if (Math.abs(d0) < 1e-30) return null;
  const solve = (k) => det3(A.map((row, i) => row.map((v, j) => (j === k ? bv[i] : v)))) / d0;
  const D = solve(0), E = solve(1), F = solve(2);
  const cx = -D / 2, cy = -E / 2;
  const r2 = cx * cx + cy * cy - F;
  if (!(r2 > 0)) return null;
  const r = Math.sqrt(r2);
  // (each no finer than the positions are stored, as planeOf's: a rim of radius 0.2 mm 5 m out was
  // "not a circle")
  let far = 0;
  for (const p of pts) far = Math.max(far, Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2]));
  const stored = storedUlp(far);
  let dev = 0;
  for (const [x, y, z] of xy) {
    if (Math.abs(z) > Math.max(EPS_PLANAR * r, stored)) return null;
    dev = Math.max(dev, Math.abs(Math.hypot(x - cx, y - cy) - r));
  }
  // (past the test by more than its rounding can move it -- a step: the RK3399's Ø7.283 loops,
  // 0.946% off a circle, read 0.897% to 1.015% 131 m out, under a fifth of a step either way -- no
  // circle; past it by less, it may be one as stored: untold. Their rows went without a word: r69,
  // the position test)
  if (dev > Math.max(RADIUS_TOL * r, stored) + stored) return null;
  // (and no side sweeping more of it than the coarsest loop taken does, 2 pi / circleMinPoints(a):
  // a D -- arc points and one chord across the flat, every point on the circle -- was a whole
  // circle, a hole table's "Ø5 through" and Save drawing's full circle across the flat: r108 M2)
  // (not asked of a loop the stored positions cannot tell: rounded, its points move along it, and it
  // is counted untold below, not lost)
  const most = ((2 * Math.PI) / circleMinPoints(angularDeflection)) * 1.01;
  // (and once round its centre: a sliver face's loop out along a short arc of a 108.7 mm circle and back
  // wound 0 turns, every point on it, and Save drawing drew the whole circle round a 123 mm board -- R141-1)
  let wind = 0;
  for (let i = 0; i < m; i++) {
    const [x0, y0] = xy[i], [x1, y1] = xy[(i + 1) % m];
    const ax = x0 - cx, ay = y0 - cy, bx = x1 - cx, by = y1 - cy;
    const t = Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
    if (Math.abs(t) > most && !untoldAt(far, r)) return null;
    wind += t;
  }
  if (Math.abs(wind) < Math.PI) return null;
  const centre = [0, 1, 2].map((k) => c[k] + ux[k] * cx + uy[k] * cy);
  // (inside the test, but as stored it cannot be told from a shape that is not a circle: untold)
  return untoldAt(far, r) || dev > RADIUS_TOL * r ? { centre, normal: nz, radius: r, dev, untold: true } : { centre, normal: nz, radius: r, dev };
}

// A face's plane, or null when its triangles do not all lie in one:
// { normal, d } with normal · p = d
// (a generator, as faceLoops: one face of the rack's panel, 5,720 wires, held the page 0.3 s as one
// step -- lever 42. It yields nothing, every FACE_STEP triangles)
const FACE_STEP = 8192;
function* planeOf(P, I, t0, nt) {
  // (the normal summed over the face's triangles, by area: one triangle's, tilted by float32
  // rounding, spread a flat 45-degree face 1.4 m out 1.38 um about it -- past the tolerance -- for
  // 0.094 um about the sum)
  // (in numbers, no array a corner: the arrays were most of this walk's time -- lever 49)
  let sx = 0, sy = 0, sz = 0, p0 = null;
  for (let t = t0; t < t0 + nt; t++) {
    if (t > t0 && !((t - t0) % FACE_STEP)) yield;
    const a = I[3 * t] * 3, b = I[3 * t + 1] * 3, c = I[3 * t + 2] * 3;
    const ax = P[a], ay = P[a + 1], az = P[a + 2];
    const ux = P[b] - ax, uy = P[b + 1] - ay, uz = P[b + 2] - az, vx = P[c] - ax, vy = P[c + 1] - ay, vz = P[c + 2] - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx === 0 && ny === 0 && nz === 0) continue;
    sx += nx; sy += ny; sz += nz;
    if (!p0) p0 = [ax, ay, az];
  }
  const sl = Math.hypot(sx, sy, sz);
  if (!p0 || !(sl > 0)) return null;
  const n = [sx / sl, sy / sl, sz / sl];
  // every vertex on that plane, to FLAT_SHARE of the face's size (at least a micrometre, and no
  // finer than the positions are stored)
  const [n0, n1, n2] = n, [ox, oy, oz] = p0;
  let lo = Infinity, hi = -Infinity, ext = 0, ext2 = 0, far = 0;
  for (let t = t0; t < t0 + nt; t++) {
    if (t > t0 && !((t - t0) % FACE_STEP)) yield;
    for (let j = 0; j < 3; j++) {
      const v = I[3 * t + j] * 3;
      const x = P[v], y = P[v + 1], z = P[v + 2], dx = x - ox, dy = y - oy, dz = z - oz;
      const h = dx * n0 + dy * n1 + dz * n2;
      if (h < lo) lo = h;
      if (h > hi) hi = h;
      // (the length itself, a slow call, only of a point about as far as the farthest yet)
      const q = dx * dx + dy * dy + dz * dz;
      if (q > ext2 * (1 - 1e-12)) { ext = Math.max(ext, Math.hypot(dx, dy, dz)); if (q > ext2) ext2 = q; }
      const fx = Math.abs(x), fy = Math.abs(y), fz = Math.abs(z);
      if (fx > far) far = fx;
      if (fy > far) far = fy;
      if (fz > far) far = fz;
    }
  }
  // (a tolerance the files meet: FLAT_SHARE of the face's size, at least a micrometre, and no finer
  // than the positions are stored, storedUlp; 3e-5 measured between flat and curved faces -- r67 Q2)
  if (hi - lo > Math.max(FLAT_SHARE * ext, PLANE_FLOOR_MM, storedFloor(far))) return null;
  return { normal: n, d: dot(n, p0) };
}

// The loops of one face: its edges used by one of its triangles, chained by
// vertex index. -> [[vertex index, ...], ...]
// (in typed tables, one set a body (loopTables), taken up again by each face: a Map of the edges with
// an object each, and a Map and a Set of its vertices, were most of the rack panel's 1.4 s -- lever
// 49. Edges, vertices and neighbours in the order met, which the loops' order and direction come of)
// the tables for a body's vertices v0 .. v0 + nv; the edges' grow to its largest face
const loopTables = (v0, nv) => ({ v0, tab: new Int32Array(0), ea: null, eb: null, used: null, to: null, nx: null, vs: null, head: new Int32Array(nv).fill(-1), tail: new Int32Array(nv), done: new Uint8Array(nv) });
function* faceLoops(I, t0, nt, T) {
  const size = pow2(6 * nt), { v0, head, tail, done } = T;
  if (T.tab.length < size) {
    T.tab = new Int32Array(size);
    T.ea = new Int32Array(size >> 1); T.eb = new Int32Array(size >> 1); T.used = new Uint8Array(size >> 1);
    T.to = new Int32Array(size); T.nx = new Int32Array(size); T.vs = new Int32Array(size);
  }
  const { tab, ea, eb, used, to, nx, vs } = T;
  tab.fill(-1, 0, size);
  // the edges, each once: its ends as first met, and whether it is met again
  let ne = 0;
  for (let t = t0; t < t0 + nt; t++) {
    if (t > t0 && !((t - t0) % FACE_STEP)) yield;
    for (let j = 0; j < 3; j++) {
      const a = I[3 * t + j] - v0, b = I[3 * t + (j + 1) % 3] - v0;
      let s = mix32(a < b ? Math.imul(a, 0x9e3779b1) ^ b : Math.imul(b, 0x9e3779b1) ^ a) & (size - 1);
      for (;;) {
        const e = tab[s];
        if (e < 0) { tab[s] = ne; ea[ne] = a; eb[ne] = b; used[ne++] = 1; break; }
        if ((ea[e] === a && eb[e] === b) || (ea[e] === b && eb[e] === a)) { used[e] = 2; break; }
        s = (s + 1) & (size - 1);
      }
    }
  }
  // each vertex of an edge used once, and its neighbours along such edges, a linked list
  let work = 0, nn = 0, nl = 0;
  const join = (a, b) => {
    to[nl] = b; nx[nl] = -1;
    if (head[a] < 0) { head[a] = nl; vs[nn++] = a; } else nx[tail[a]] = nl;
    tail[a] = nl++;
  };
  for (let e = 0; e < ne; e++) {
    if (!(++work % (4 * FACE_STEP))) yield;
    if (used[e] !== 1) continue;
    join(ea[e], eb[e]);
    join(eb[e], ea[e]);
  }
  const loops = [];
  for (let i = 0; i < nn; i++) {
    const s = vs[i];
    if (done[s]) continue;
    const loop = [s + v0];
    done[s] = 1;
    let cur = s;
    for (;;) {
      let l = head[cur];
      while (l >= 0 && done[to[l]]) l = nx[l];
      if (l < 0) break;
      cur = to[l];
      loop.push(cur + v0);
      done[cur] = 1;
    }
    if (loop.length >= 3) loops.push(loop);
    if ((work += loop.length) >= FACE_STEP) { work = 0; yield; }
  }
  for (let i = 0; i < nn; i++) { head[vs[i]] = -1; done[vs[i]] = 0; }
  return loops;
}

// One body's measurable geometry:
// { faces: [{ tri0, ntri, plane|null, circles: [{centre, normal, radius, face, inner, nodes}],
//             untold?: the inner loops it cannot tell, bnodes: its boundary's welded nodes }],
//   corners: [[x,y,z]], edges: [[[x,y,z], ...]] (b-rep edges as polylines),
//   edgeClosed: [bool] (an edge back at its start: its last point is its first),
//   circles: all the faces' circles }
// model: { position, index, faces (Uint32Array pairs | null), header }.
// Without a faces section a body is one face with no circles.
export function bodyGeometry(model, meshIndex) {
  const steps = bodyGeometrySteps(model, meshIndex);
  let r;
  while (!(r = steps.next()).done);
  return r.value;
}
// The same, in steps: it yields between faces and along its walks, so a caller with a time budget
// (Measure's hover and warm-up) can stop and go on later -- one body built whole held the page
// 0.5 s at the first aim (R153-2)
export function* bodyGeometrySteps(model, meshIndex) {
  const P = model.position, I = model.index, h = model.header;
  const m = h.meshes[meshIndex];
  // a face's outside is its vertex normals' (facingNormals), the one rule: a decoded model always
  // has them (its normal section is required), so a model without is a caller's error, said so
  if (!model.normal) throw new Error('bodyGeometry: the model has no vertex normals');
  // (the body's own model's angular deflection, where a scene merged models meshed differently:
  // the scene's smallest set every model's circle test, and a board beside a model meshed at 0.1
  // listed 0 of its 125 holes): the one rule, js/cadmesh.js bodyAngle
  const a = bodyAngle(h, m);
  const faces = [];
  const tri0 = m.idxStart / 3, ntri = m.idxCount / 3;
  if (model.faces && m.faceCount) {
    for (let f = m.faceStart; f < m.faceStart + m.faceCount; f++) {
      faces.push({ tri0: model.faces[2 * f], ntri: model.faces[2 * f + 1] });
    }
  } else faces.push({ tri0, ntri, whole: true });
  // welded boundary graph across the body's faces: a node per position (its bits, by the facts' own
  // weld, js/edges.js weldBits -- a second key, a string a corner, was kept here), numbered, with
  // its neighbours' numbers; a segment a number too. (Keyed by the positions' strings, every
  // segment built and compared strings: 1.2 s of a 6,400-hole plate's 3.9 s)
  // (its neighbours in the order met: the first two, all that most have, in typed tables with whether
  // each segment is walked yet, the rest in a Map -- a Set a node, and one of the segments, held the
  // collector busy: lever 49)
  const nodeP = [];
  const nv = Math.max(1, m.vtxCount);
  const nbA = new Int32Array(nv).fill(-1), nbB = new Int32Array(nv).fill(-1), more = new Map();
  const join = (x, y) => {
    if (nbA[x] === y || nbB[x] === y) return;
    if (nbA[x] < 0) nbA[x] = y; else if (nbB[x] < 0) nbB[x] = y; else { const s = more.get(x); if (s) s.add(y); else more.set(x, new Set([y])); }
  };
  // (a vertex's node, by the first vertex of the body with its bits: -1 until met)
  const v0 = m.vtxStart;
  const weld = yield* weldBitsSteps(new Uint32Array(P.buffer, P.byteOffset, P.length), v0, m.vtxCount);
  const idOfRep = new Int32Array(nv).fill(-1);
  const idOf = (v) => {
    const r = weld[v - v0];
    let id = idOfRep[r];
    if (id < 0) { id = idOfRep[r] = nodeP.length; nodeP.push([P[3 * v], P[3 * v + 1], P[3 * v + 2]]); }
    return id;
  };
  const circles = [];
  const tables = loopTables(v0, nv);
  for (const [fi, f] of faces.entries()) {
    f.plane = f.whole ? null : yield* planeOf(P, I, f.tri0, f.ntri);
    if (f.plane) facingNormals(f.plane, model.normal, I, f.tri0, f.ntri);
    f.circles = [];
    if (!f.ntri) continue;
    const loops = yield* faceLoops(I, f.tri0, f.ntri, tables);
    // the outer loop: the one with the largest extent (a face's holes lie
    // inside it); the others are inner, a hole's or a boss's foot
    const ext = loops.map((loop) => {
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      for (let i = 0; i < loop.length; i++) {
        const v = 3 * loop[i], x = P[v], y = P[v + 1], z = P[v + 2];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
      return Math.hypot(x1 - x0, y1 - y0, z1 - z0);
    });
    // (by a loop: spread, one argument a loop, a face of 140,000 holes threw -- r108 M4)
    let outer = 0;
    for (let i = 1; i < ext.length; i++) if (ext[i] > ext[outer]) outer = i;
    // (the face's boundary nodes: which faces adjoin which, for a hole's wall -- holeWall)
    f.bnodes = [];
    let work = 0;
    for (const [li, loop] of loops.entries()) {
      if ((work += loop.length) >= FACE_STEP) { work = 0; yield; }
      const ids = loop.map(idOf);
      for (const k of ids) f.bnodes.push(k);
      const pts = loop.map((v) => [P[3 * v], P[3 * v + 1], P[3 * v + 2]]);
      if (!f.whole) {
        const c = circleOf(pts, a);
        // (its face by index: faces.indexOf for each circle was 1.3 s of 11,444 faces)
        // (an untold one is no circle, and its face's count of what cannot be told: r66)
        // (and where: a lost rim found among them by place, not by a total -- r69 Q6)
        if (c && c.untold) { if (li !== outer) { f.untold = (f.untold || 0) + 1; (f.untoldAt ||= []).push(c.centre); } } else if (c) { c.face = fi; c.inner = li !== outer; c.nodes = ids; f.circles.push(c); circles.push(c); }
      }
      for (let i = 0; i < ids.length; i++) {
        const ka = ids[i], kb = ids[(i + 1) % ids.length];
        if (ka === kb) continue;
        join(ka, kb);
        join(kb, ka);
      }
    }
    yield 0.1 + 0.7 * (fi + 1) / faces.length;
  }
  // corners: welded points where other than two boundary segments meet
  const corners = [];
  const isCorner = (k) => nbB[k] < 0 || more.has(k);
  for (let k = 0; k < nodeP.length; k++) if (isCorner(k)) corners.push(nodeP[k]);
  // b-rep edges: walk from each corner along unvisited segments to the next
  // corner; what is left over are closed edges (a full circle's rim)
  // (a segment walked: a bit at each of its ends, of that end's neighbour; one past a node's first
  // two is taken out of its Set)
  const seen = new Uint8Array(nodeP.length);
  const mark = (x, y) => { if (nbA[x] === y) seen[x] |= 1; else if (nbB[x] === y) seen[x] |= 2; else more.get(x).delete(y); };
  const edges = [], edgeClosed = [];
  const walk = (start, first) => {
    const line = [nodeP[start]];
    let prev = start, cur = first;
    for (;;) {
      mark(prev, cur); mark(cur, prev);
      line.push(nodeP[cur]);
      // (past here it has two neighbours, and the segment to prev is walked)
      if (isCorner(cur) || cur === start || seen[cur] === 3) break;
      prev = cur;
      cur = seen[cur] & 1 ? nbB[cur] : nbA[cur];
    }
    edges.push(line);
    // (the walk knows when an edge closes: back at its start. Measure and the drawing each tested
    // the ends' coordinates, by rules that differed for a 3-point loop)
    edgeClosed.push(cur === start);
  };
  const walksFrom = (k) => {
    if (nbA[k] >= 0 && !(seen[k] & 1)) walk(k, nbA[k]);
    if (nbB[k] >= 0 && !(seen[k] & 2)) walk(k, nbB[k]);
    if (more.has(k)) for (const n of more.get(k)) walk(k, n); // (each walked goes out of it)
  };
  for (let k = 0; k < nodeP.length; k++) {
    if (!(k & 4095)) yield 0.8 + 0.1 * k / nodeP.length;
    if (isCorner(k)) walksFrom(k);
  }
  for (let k = 0; k < nodeP.length; k++) {
    if (!(k & 4095)) yield 0.9 + 0.1 * k / nodeP.length;
    walksFrom(k);
  }
  // (P / I: what holesOf reads a hole's wall from -- the curved faces' vertices; a: the angular
  // deflection its circles were tested at, for the drawing's; edgeClosed: per edge, whether it
  // closes on itself)
  return { faces, corners, edges, edgeClosed, circles, P, I, a };
}

// A face's plane turned to look the way its vertex normals do: the normals are what the view
// shades and cuts by (js/renderer-webgl.js), so Measure's outside is the view's. A mirrored
// placement winds its triangles inward and keeps its normals out; the winding's sign, turned by
// the body's signed volume, was a second rule (an open body's sign is about its first vertex, and
// a washer with no outer wall read as two blind holes). N: the decoded snorm16 x4 normals
function facingNormals(plane, N, I, t0, nt) {
  let s = 0;
  for (let t = t0; t < t0 + nt; t++) for (let j = 0; j < 3; j++) {
    const v = I[3 * t + j] * 4;
    s += plane.normal[0] * N[v] + plane.normal[1] * N[v + 1] + plane.normal[2] * N[v + 2];
  }
  if (s < 0) { plane.normal = plane.normal.map((x) => -x); plane.d = -plane.d; }
}

// The midpoint of a polyline, by length
export function polyMid(line) {
  let total = 0;
  for (let i = 1; i < line.length; i++) total += len(sub(line[i], line[i - 1]));
  let half = total / 2;
  for (let i = 1; i < line.length; i++) {
    const l = len(sub(line[i], line[i - 1]));
    if (half <= l && l > 0) {
      const t = half / l;
      return [0, 1, 2].map((k) => line[i - 1][k] + (line[i][k] - line[i - 1][k]) * t);
    }
    half -= l;
  }
  return line[0];
}

// A b-rep edge that is an arc (every point on the circle through three of its points, to 5e-4 of r,
// and no turn between its chords past the tessellation's angular deflection) -> { length, mid } on
// the arc, else null -- its chords read short (r124 M1). (A rectangle's corners lie on one circle: a
// pad's outline read as its circumcircle, and a 90° jog as a semicircle -- r125 F1, F2)
export function arcOf(line, defl = 0.5) {
  const n = line.length;
  if (n < 3) return null;
  for (let i = 2; i < n; i++) {
    const p = sub(line[i - 1], line[i - 2]), q = sub(line[i], line[i - 1]);
    if (len(p) && len(q) && Math.acos(Math.max(-1, Math.min(1, dot(p, q) / (len(p) * len(q))))) > defl * 1.05) return null;
  }
  // (a closed one -- its last point its first: through the points a third and two thirds along)
  const shut = len(sub(line[n - 1], line[0])) <= 1e-9 * len(sub(line[n >> 1], line[0]));
  const a = line[0], b = line[shut ? (n / 3) | 0 : n >> 1], c = line[shut ? ((2 * n) / 3) | 0 : n - 1];
  const ab = sub(b, a), ac = sub(c, a), w = cross(ab, ac), w2 = dot(w, w);
  if (!(w2 > 0)) return null;
  const o = [0, 1, 2].map((k) => a[k] + (cross(w, ab)[k] * dot(ac, ac) + cross(ac, w)[k] * dot(ab, ab)) / (2 * w2));
  const r = len(sub(a, o)), nz = unit(w);
  let sweep = 0;
  for (let i = 0; i < n; i++) {
    const d = sub(line[i], o);
    if (Math.abs(len(d) - r) > 5e-4 * r || Math.abs(dot(d, nz)) > 5e-4 * r) return null;
    if (i) { const p = sub(line[i - 1], o); sweep += Math.atan2(dot(cross(p, d), nz), dot(p, d)); }
  }
  const u = unit(sub(a, o)), v = cross(nz, u), t = sweep / 2;
  return { length: Math.abs(sweep) * r, mid: [0, 1, 2].map((k) => o[k] + r * (Math.cos(t) * u[k] + Math.sin(t) * v[k])) };
}

export const polyLength = (line) => {
  let total = 0;
  for (let i = 1; i < line.length; i++) total += len(sub(line[i], line[i - 1]));
  return total;
};

// ---- results ----

export function distance(p, q) {
  const d = sub(q, p);
  return { length: len(d), delta: d };
}

// the angle at b, degrees
export function angleAt(a, b, c) {
  const u = sub(a, b), v = sub(c, b);
  const lu = len(u), lv = len(v);
  if (!lu || !lv) return null;
  return (Math.acos(Math.max(-1, Math.min(1, dot(u, v) / (lu * lv)))) * 180) / Math.PI;
}

// Face to face: the first face planar; the gap along its normal to the second
// when that is a parallel plane (within 1°), else how far it is from parallel;
// a curved second face: the nearest of its points along the normal.
// a, b: { plane|null, points: [[x,y,z], ...] } -> { gap } | { notParallel: deg } | { notPlanar: true }
export function faceGap(a, b) {
  if (!a.plane) return { notPlanar: true };
  const n = a.plane.normal;
  if (b.plane) {
    const c = Math.abs(dot(n, b.plane.normal));
    const deg = (Math.acos(Math.min(1, c)) * 180) / Math.PI;
    if (deg > 1) return { notParallel: deg };
    // b's distance from a's plane, at b's points' mean (exact for parallel)
    const m = [0, 1, 2].map((k) => b.points.reduce((s, p) => s + p[k], 0) / b.points.length);
    return { gap: Math.abs(dot(n, m) - a.plane.d) };
  }
  let g = Infinity;
  for (const p of b.points) g = Math.min(g, Math.abs(dot(n, p) - a.plane.d));
  return { gap: g };
}

// ---- holes (the hole table) ----

// Whether the body's curved faces lying on rim a's cylinder (its axis, its radius) cover the axis
// from a to rim b: the hole's wall (bodyGeometry gives geom.P / geom.I)
// (the curved faces' boxes made once per body, and a face whose box misses the hole's -- rim to
// rim, its radius round -- passed over: each pair scanned every curved face's vertices)
function curvedBoxes(geom) {
  if (geom.curvedBoxes) return geom.curvedBoxes;
  const steps = curvedBoxesSteps(geom);
  while (!steps.next().done);
  return geom.curvedBoxes;
}
function* curvedBoxesSteps(geom) {
  if (geom.curvedBoxes) return;
  const { P, I } = geom;
  const all = [];
  let work = 0;
  for (const [fi, f] of geom.faces.entries()) {
    if (f.plane || !f.ntri) continue;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let t = f.tri0; t < f.tri0 + f.ntri; t++) for (let j = 0; j < 3; j++) {
      const v = I[3 * t + j] * 3;
      for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], P[v + k]); hi[k] = Math.max(hi[k], P[v + k]); }
    }
    all.push({ lo, hi, fi });
    if ((work += f.ntri) >= 4096) { work = 0; yield; }
  }
  // Sorted by their low x, with the widest's width: a hole's x range finds its faces by search. A
  // face far wider than most (a panel-long fillet) is kept apart and always looked at: its width
  // set the search's reach, and every rim scanned from the first box (6,400 holes: 290 -> 1,256 ms)
  const widths = all.map((x) => x.hi[0] - x.lo[0]).sort((p, q) => p - q);
  const cap = Math.max(16 * (widths[Math.floor(widths.length * 0.9)] || 0), 1e-9);
  geom.curvedBoxes = all.filter((x) => x.hi[0] - x.lo[0] <= cap).sort((p, q) => p.lo[0] - q.lo[0]);
  geom.curvedBoxes.long = all.filter((x) => x.hi[0] - x.lo[0] > cap);
  geom.curvedBoxes.wide = geom.curvedBoxes.reduce((w, x) => Math.max(w, x.hi[0] - x.lo[0]), 0);
  return geom.curvedBoxes;
}
// the curved faces (their indices) whose boxes meet [lo, hi]
function curvedNear(geom, lo, hi) {
  const bs = curvedBoxes(geom);
  let a = 0, b = bs.length;
  const from = lo[0] - bs.wide;
  while (a < b) { const mid = (a + b) >> 1; if (bs[mid].lo[0] < from) a = mid + 1; else b = mid; }
  const out = [];
  const meets = (x) => [0, 1, 2].every((k) => x.hi[k] >= lo[k] && x.lo[k] <= hi[k]);
  for (let i = a; i < bs.length && bs[i].lo[0] <= hi[0]; i++) if (meets(bs[i])) out.push(bs[i].fi);
  for (const x of bs.long) if (meets(x)) out.push(x.fi);
  return out;
}
function wallJoins(geom, a, b) {
  const { P, I } = geom;
  const n = a.normal, c = a.centre;
  const end = dot(sub(b.centre, c), n);
  const lo = Math.min(0, end), hi = Math.max(0, end);
  const spans = [];
  const m = a.radius * (1 + 2 * RADIUS_TOL) + PLANE_FLOOR_MM;
  const hlo = [0, 1, 2].map((k) => Math.min(a.centre[k], b.centre[k]) - m), hhi = [0, 1, 2].map((k) => Math.max(a.centre[k], b.centre[k]) + m);
  for (const fi of curvedNear(geom, hlo, hhi)) {
    const f = geom.faces[fi];
    let t0 = Infinity, t1 = -Infinity, on = true;
    for (let t = f.tri0; t < f.tri0 + f.ntri && on; t++) {
      for (let j = 0; j < 3; j++) {
        const v = I[3 * t + j] * 3;
        const dx = P[v] - c[0], dy = P[v + 1] - c[1], dz = P[v + 2] - c[2];
        const along = dx * n[0] + dy * n[1] + dz * n[2];
        const off = Math.abs(Math.hypot(dx - n[0] * along, dy - n[1] * along, dz - n[2] * along) - a.radius);
        // (the stored step asked only past the radius's own test: a logarithm a vertex, lever 49)
        if (off > RADIUS_TOL * a.radius && off > storedUlp(Math.max(Math.abs(P[v]), Math.abs(P[v + 1]), Math.abs(P[v + 2])))) { on = false; break; }
        t0 = Math.min(t0, along); t1 = Math.max(t1, along);
      }
    }
    if (on && t1 > lo && t0 < hi) spans.push([t0, t1]);
  }
  spans.sort((x, y) => x[0] - y[0]);
  const eps = 1e-3 * (hi - lo) + PLANE_FLOOR_MM;
  let at = lo;
  for (const [s0, s1] of spans) { if (s0 > at + eps) break; at = Math.max(at, s1); }
  return at >= hi - eps;
}

// The faces about each boundary node of a body, made once: [face index, ...] per node
function nodeFaces(geom) {
  if (geom.nodeFaces) return geom.nodeFaces;
  const m = new Map();
  geom.faces.forEach((f, fi) => {
    for (const k of f.bnodes || []) { let a = m.get(k); if (!a) m.set(k, (a = [])); if (!a.includes(fi)) a.push(fi); }
  });
  geom.nodeFaces = m;
  return m;
}

// A curved face as a surface of revolution about (c, n) whose radius runs one way along it, none
// wider than rMax (r69 Q2) -> { t0, r0, t1, r1, cyl } | null
function revolution(geom, f, c, n, rMax) {
  const { P, I } = geom;
  const at = [];
  for (let t = f.tri0; t < f.tri0 + f.ntri; t++) {
    for (let j = 0; j < 3; j++) {
      const v = I[3 * t + j] * 3;
      const d = [P[v] - c[0], P[v + 1] - c[1], P[v + 2] - c[2]];
      const along = dot(d, n), off = len(sub(d, n.map((x) => x * along)));
      const ulp = storedUlp(Math.max(Math.abs(P[v]), Math.abs(P[v + 1]), Math.abs(P[v + 2])));
      const tol = Math.max(RADIUS_TOL * off, ulp);
      if (off > rMax + tol) return null;
      at.push([along, off, tol, ulp]);
    }
  }
  if (!at.length) return null;
  at.sort((p, q) => p[0] - q[0]);
  const p0 = at[0], p1 = at[at.length - 1];
  const tolEnds = Math.max(p0[2], p1[2]);
  const cyl = at.every(([, o, tol]) => Math.abs(o - p0[1]) <= Math.max(tol, p0[2]));
  if (!cyl) {
    // (one way along it: a wider end first, every vertex no wider than the narrowest of those past
    // the test behind it -- behind by more than the stored step: near its rim a fillet runs almost
    // along the face, and 131 m out vertices nearly level, their places rounded, sorted the wrong way
    // round and read as widening -- r69, the position test -- or the other way round)
    const narrows = p1[1] < p0[1] - tolEnds, widens = p1[1] > p0[1] + tolEnds;
    if (!narrows && !widens) return null;
    let ext = null, j = 0;
    for (const [t, o, tol, ulp] of at) {
      while (at[j][0] < t - 2 * ulp) { ext = ext === null ? at[j][1] : narrows ? Math.min(ext, at[j][1]) : Math.max(ext, at[j][1]); j++; }
      if (ext !== null && (narrows ? o > ext + tol : o < ext - tol)) return null;
    }
  }
  return { t0: p0[0], r0: p0[1], t1: p1[0], r1: p1[1], cyl };
}

// A hole's wall from rim a: the faces of revolution about its axis joined to it, up to the planar
// faces it ends on. -> null (no such wall), else { bore, end: the planar face it comes out on, or
// null where it stops inside } (r67, r68)
const WALL_FACES = 64;
function holeWall(geom, a, faceN) {
  const nf = nodeFaces(geom);
  const out = faceN(a);
  // (into the material: against the rim's face's outside)
  const n = out.map((v) => -v), c = a.centre;
  const seen = new Set([a.face]), queue = [];
  const visit = (k) => { for (const fi of nf.get(k) || []) if (!seen.has(fi)) { seen.add(fi); queue.push(fi); } };
  for (const k of a.nodes) visit(k);
  const walls = [], ends = [], nodes = [];
  while (queue.length) {
    const fi = queue.pop(), f = geom.faces[fi];
    if (f.plane) { ends.push(fi); continue; }
    if (walls.length >= WALL_FACES) return null;
    // (up to four times the rim: a far chamfer is wider than a narrow rim, r69)
    const rv = revolution(geom, f, c, n, 4 * a.radius);
    if (!rv) return null;
    walls.push(rv);
    for (const k of f.bnodes) { nodes.push(k); visit(k); }
  }
  // (behind the rim's face, as a through-hole's two rims are paired: a wall on the side its face
  // looks to is no hole of this face's -- the RK3399's layer whose normals look into its 0.27 mm,
  // read through by this walk and not by the pairing: r68)
  if (walls.some((w) => w.t0 < -PLANE_FLOOR_MM)) return null;
  const cyl = walls.filter((w) => w.cyl);
  // (its end: the planar faces it comes out on, one plane -- a face split across the hole is two, and
  // the walk refused it, the hole's rims left as blind rows at a fillet's Ø: r69 Q2)
  const e0 = ends.length ? geom.faces[ends[0]].plane : null;
  const onePlane = ends.every((fi) => { const p = geom.faces[fi].plane; return dot(p.normal, e0.normal) > 0.999 && Math.abs(p.d - e0.d) <= PLANE_FLOOR_MM + storedFloor(Math.max(...a.centre.map(Math.abs)) + a.radius); });
  if (!cyl.length || !onePlane) return null;
  // (the bore: the cylinders' one radius -- two of different radii meet only across a step, a face
  // that ends the walk, or a cone, which the test below refuses between them)
  const bore = Math.min(...cyl.map((w) => (w.r0 + w.r1) / 2));
  // the cones (and fillets): each between a rim and the bore -- narrowing toward the bore's part of
  // the axis; past the bore, one narrowing on below it is its bottom, a drill point (a countersunk
  // blind hole with one lost its bore: r69 Q3)
  const lo = Math.min(...cyl.map((w) => w.t0)), hi = Math.max(...cyl.map((w) => w.t1));
  let point = false;
  for (const w of walls) {
    if (w.cyl) continue;
    // (each place along the axis a shared vertex's, the same bits on both faces: compared as found)
    const before = w.t1 <= lo + PLANE_FLOOR_MM, after = w.t0 >= hi - PLANE_FLOOR_MM;
    if (after && w.r1 < bore * (1 - 2 * RADIUS_TOL) && w.r0 >= w.r1) { point = true; continue; }
    if (before ? !(w.r0 >= w.r1) : after ? !(w.r1 >= w.r0) : true) return null;
    if (Math.min(w.r0, w.r1) < bore * (1 - 2 * RADIUS_TOL)) return null;
  }
  if (point) return ends.length ? null : { bore, end: null, nodes };
  if (!ends.length) return { bore, end: null, nodes };
  const d = dot(e0.normal, out);
  // (through: out on a face looking the other way -- its depth that plane's distance, a rim there
  // or none told)
  if (d < -0.999) return { bore, end: { faces: ends, depth: Math.abs(dot(e0.normal, a.centre) - e0.d) }, nodes };
  // (facing the way a's does: a blind hole's bottom -- a disc -- or a step, holding the next bore)
  if (d > 0.999 && ends.every((fi) => !geom.faces[fi].untold && !geom.faces[fi].circles.some((x) => x.inner))) return { bore, end: null, nodes };
  return null;
}

// The holes of a body: circles on its planar faces that bound an inner loop, the two rims of one
// through-hole merged, and rims of other radii joined by their wall (holeWall).
// -> [{ centre, normal, diameter, depth, rims, head? }] with .untold / .untoldAt, .unpaired / .unpairedAt
// The hole table's order, in place: by Ø, then position, each by rank within a tolerance, chained and
// bounded, a NaN last (r121 M2, r122 M1, r123 L2, L3)
const ranks = (v, tol) => {
  const r = [];
  const key = (i) => (Number.isFinite(v[i]) ? v[i] : Infinity);
  let k = -1, prev = -Infinity, first = -Infinity;
  for (const i of v.map((_, i) => i).sort((a, b) => key(a) - key(b) || a - b)) {
    const x = key(i);
    if (!(x - prev <= tol(x) && x - first <= 4 * tol(x)) || x === Infinity) { k++; first = x; }
    r[i] = k; prev = x;
  }
  return r;
};
export function orderHoles(list) {
  // (and Z: holes in a wall one above another kept their noise-set order -- r123 M1)
  const c = [0, 1, 2].map((j) => list.map((h) => h.centre[j]));
  // (by a loop, not Math.max(...): a spread of 100k-odd arguments throws -- r123 L1)
  let big = 0;
  for (const v of c) { let lo = Infinity, hi = -Infinity; for (const x of v) { if (x < lo) lo = x; if (x > hi) hi = x; } if (hi - lo > big) big = hi - lo; }
  for (const h of list) if (h.diameter > big) big = h.diameter;
  const s = 1e-6 * big, t = () => s;
  const r = [ranks(list.map((h) => h.diameter), (v) => 1e-4 * v), ...c.map((v) => ranks(v, t))];
  const k = new Map(list.map((h, i) => [h, r.map((x) => x[i])]));
  return list.sort((a, b) => { const p = k.get(a), q = k.get(b); return p[0] - q[0] || p[1] - q[1] || p[2] - q[2] || p[3] - q[3]; });
}
export function holesOf(geom) {
  const steps = holesOfSteps(geom);
  let r;
  while (!(r = steps.next()).done);
  return r.value;
}
// The same in steps, yielding the share done, 0..1 (R176-1; bodyGeometrySteps yields its own)
export function* holesOfSteps(geom) {
  yield* curvedBoxesSteps(geom);
  yield 0.1;
  // a planar face's circle is a hole rim when it is not the face's outer
  // loop: the face lies outside it. A boss's top (a disc, the circle its
  // outer loop) and a washer's rim are not holes.
  const rims = [];
  for (const f of geom.faces) {
    if (!f.plane) continue;
    for (const c of f.circles) if (c.inner) rims.push(c);
  }
  // A through-hole's two rims: the nearest rim on its axis, of its radius, behind its face, whose
  // face looks the other way (its top's and its bottom's). Every such rim along the axis was merged: a clevis's
  // two flanges, 1.6 thick and 10 apart, read as one hole 10 deep
  // (a rim's face's outward normal: its plane's, which looks as its vertex normals do)
  const faceN = (c) => (geom.faces[c.face] && geom.faces[c.face].plane ? geom.faces[c.face].plane.normal : c.normal);
  // The candidates, by key: the radius in steps of its test and the axis line's nearest point in
  // cells (each with its neighbours), measured from the rims' own centre; each key's rims sorted along
  // their axis, a rim walking behind its face to the first that pairs
  const rStep = Math.log(1 + RADIUS_TOL);
  const o = [0, 1, 2].map((k) => (rims.length ? rims.reduce((s2, c) => s2 + c.centre[k], 0) / rims.length : 0));
  const reach = rims.reduce((m2, c) => Math.max(m2, len(sub(c.centre, o))), 0);
  const CELL = Math.max(0.5, reach * 2e-4);
  // (the axis signed by a fixed direction no CAD axis lies across: by its first component not tiny,
  // one that should be 0 took either sign from float32 noise; by its largest, an axis with two
  // equal of opposite sign -- (0, 1, -1) -- took either; each time a bore's two rims sorted apart)
  const G = [0.5257311121, 0.6180339887, 0.5847102846];
  const canon = (n) => (dot(n, G) < 0 ? n.map((v) => -v) : n);
  // (and which way its face looks along the axis: a rim pairs only with one looking the other way,
  // so the two are kept apart -- 16,000 rims all looking one way each walked all the rest)
  const keyOf = (c) => {
    const n = c.normal, rc = sub(c.centre, o), al = dot(rc, n);
    const q = rc.map((x, k) => x - n[k] * al);
    return { r: Math.round(Math.log(c.radius) / rStep), q: q.map((x) => Math.floor(x / CELL)), t: dot(rc, canon(n)), f: dot(faceN(c), canon(n)) > 0 ? 1 : -1 };
  };
  // (a Map of the radius and way of Maps of the cell, both numbers: a rim asks 81 keys, and as strings
  // they were a fifth of a second of the rack panel's 11,438 rims -- lever 49. A cell's number is within
  // 5,002 of 0, CELL being 1/5,000 of the rims' reach at least)
  const index = new Map();
  const kindNo = (f, r) => 2 * r + (f > 0 ? 1 : 0), cellNo = (x, y, z) => ((x + 8192) * 16384 + y + 8192) * 16384 + z + 8192;
  const put = (map, k, v) => {
    let cells = map.get(kindNo(k.f, k.r));
    if (!cells) map.set(kindNo(k.f, k.r), (cells = new Map()));
    const c = cellNo(...k.q);
    let a = cells.get(c);
    if (!a) cells.set(c, (a = []));
    a.push(v);
  };
  const lists = (map) => [...map.values()].flatMap((cells) => [...cells.values()]);
  // the lists a rim of key k may pair in: facing the other way, its radius and cell or one beside
  const beside = (map, k) => {
    const found = [];
    for (let dr = -1; dr <= 1; dr++) {
      const cells = map.get(kindNo(-k.f, k.r + dr));
      if (!cells) continue;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        const a = cells.get(cellNo(k.q[0] + dx, k.q[1] + dy, k.q[2] + dz));
        if (a) found.push(a);
      }
    }
    return found;
  };
  const keys = rims.map(keyOf);
  keys.forEach((k, i) => put(index, k, i));
  // each key's rims sorted along the axis, with links past the used ones either way (a used rim
  // walked over each time: 16,000 rims on one axis, 1.8 s)
  const place = new Map(); // rim -> [its key's array, its place]
  const skips = new Map(); // array -> { up: Int32Array, down: Int32Array }
  for (const a of lists(index)) {
    a.sort((x, y) => keys[x].t - keys[y].t);
    a.forEach((j, p) => place.set(j, [a, p]));
    const up = new Int32Array(a.length + 1), down = new Int32Array(a.length + 1);
    for (let p = 0; p <= a.length; p++) { up[p] = p; down[p] = p; }
    skips.set(a, { up, down });
  }
  // the first unused place at or after p (up), at or before p (down; -1 for none), compressing
  const find = (arr, p) => { let r2 = p; while (arr[r2] !== r2) r2 = arr[r2]; while (arr[p] !== r2) { const nx = arr[p]; arr[p] = r2; p = nx; } return r2; };
  const nextUp = (a, p) => find(skips.get(a).up, p);
  const nextDown = (a, p) => (p < 0 ? -1 : find(skips.get(a).down, p + 1) - 1);
  const used = new Set();
  const markUsed = (j) => {
    used.add(j);
    const [a, p] = place.get(j), sk2 = skips.get(a);
    sk2.up[p] = p + 1; sk2.down[p + 1] = p;
  };
  const out = [], single = []; // (single: [rim, its row] of those no rim paired with)
  // whether rim j can be rim r's other end: its radius, its axis, facing the other way, on the
  // line, behind r's face (into the material: the nearest either way crossed an air gap thinner than
  // an arm -- a fork's arms 10 thick and 1 apart read as holes 1 and 21 deep) -> its distance, or -1
  const pairs = (r, s) => {
    if (Math.abs(s.radius - r.radius) > RADIUS_TOL * r.radius) return -1;
    if (Math.abs(Math.abs(dot(s.normal, r.normal)) - 1) > 1e-3) return -1;
    if (dot(faceN(s), faceN(r)) > -0.999) return -1;
    const d = sub(s.centre, r.centre);
    const along = dot(d, r.normal);
    if (len(sub(d, r.normal.map((v) => v * along))) > RADIUS_TOL * r.radius + 1e-6) return -1;
    if (dot(d, faceN(r)) >= 0) return -1;
    return Math.abs(along);
  };
  for (let i = 0; i < rims.length; i++) {
    if (!(i & 31)) yield 0.1 + 0.5 * i / rims.length;
    if (used.has(i)) continue;
    const r = rims[i], k = keys[i];
    // (behind r's face, along its own sorted axis: the direction t grows or falls; among the rims
    // looking the other way)
    const s = k.f > 0 ? -1 : 1;
    let best = -1, bestAlong = Infinity;
    for (const a of beside(index, k)) {
      let lo = 0, hi = a.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (keys[a[mid]].t < k.t) lo = mid + 1; else hi = mid; }
      // walk from there, behind (the equal t either side looked at too), over the unused only
      let p = s > 0 ? lo : lo - 1;
      while (p > 0 && s > 0 && keys[a[p - 1]].t >= k.t - 1e-9) p--;
      while (p + 1 < a.length && s < 0 && keys[a[p + 1]].t <= k.t + 1e-9) p++;
      for (p = s > 0 ? nextUp(a, Math.max(0, p)) : nextDown(a, Math.min(a.length - 1, p)); p >= 0 && p < a.length; p = s > 0 ? nextUp(a, p + 1) : nextDown(a, p - 1)) {
        const j = a[p];
        if ((keys[j].t - k.t) * s > bestAlong + 1e-6) break;
        if (j === i) continue;
        const al = pairs(r, rims[j]);
        if (al >= 0) { if (al < bestAlong) { bestAlong = al; best = j; } break; }
      }
    }
    // (and a wall joins them: a curved face on the hole's cylinder spanning rim to rim -- two blind
    // holes drilled from either side, material between, read as one through-hole)
    if (best >= 0 && !wallJoins(geom, r, rims[best])) best = -1;
    markUsed(i);
    if (best >= 0) markUsed(best);
    out.push({ centre: r.centre, normal: r.normal, diameter: 2 * r.radius, depth: best >= 0 ? bestAlong : 0, rims: best >= 0 ? 2 : 1 });
    if (best < 0) single.push([i, out.length - 1]);
  }
  // The rims left single, each read by its wall (holeWall): out to a rim facing the other way, one
  // through row with its head (r67); out to such a face with no rim told, untold (r68); stopping
  // inside from a wider rim, a countersunk blind hole (r68). A walk per rim (r68 Q3).
  const singleOf = new Map(single.map(([i, row]) => [i, row]));
  const rimAt = new Map(); // a single rim's every node -> the rim
  for (const [i] of single) for (const k of rims[i].nodes || []) rimAt.set(k, i);
  const drop = new Set();
  const unpaired = []; // (the told rims of through-holes whose other end cannot be told)
  let step = 0;
  for (const [i, row] of single) {
    if (!(++step & 3)) yield 0.6 + 0.3 * step / single.length; // (a wall's walk is long: R177-3)
    if (drop.has(row)) continue;
    const a = rims[i];
    const w = a.nodes && holeWall(geom, a, faceN);
    if (!w) continue;
    const wider = (r) => r > w.bore * (1 + 2 * RADIUS_TOL);
    if (!w.end) {
      if (wider(a.radius)) out[row] = { ...out[row], diameter: 2 * w.bore, head: 2 * a.radius };
      continue;
    }
    // (off the axis by the stored step of either rim, the farther: a plate across 2^18 mm, its top
    // stored twice as coarsely as its bottom, split its chamfered holes in two -- r69, the position test)
    const slack = (c) => RADIUS_TOL * c.radius + 2 * storedUlp(Math.max(...c.centre.map(Math.abs), ...a.centre.map(Math.abs))) + 1e-6;
    let best = -1, bestAlong = Infinity;
    // (the rims the wall's own nodes reach, on its end face)
    const near = new Set();
    for (const k of w.nodes) { const j = rimAt.get(k); if (j !== undefined) near.add(j); }
    for (const j of near) {
      const c = rims[j];
      if (j === i || !w.end.faces.includes(c.face) || !singleOf.has(j) || drop.has(singleOf.get(j))) continue;
      const d = sub(c.centre, a.centre), along = dot(d, a.normal);
      if (len(sub(d, a.normal.map((v) => v * along))) > slack(c) || c.radius < w.bore * (1 - 2 * RADIUS_TOL)) continue;
      if (Math.abs(along) < bestAlong) { bestAlong = Math.abs(along); best = j; }
    }
    if (best < 0) {
      if (w.end.faces.some((fi) => geom.faces[fi].untold)) { drop.add(row); unpaired.push(a.centre); continue; }
      // (no rim there that is a circle -- the face split across it, each half a half-circle: through
      // all the same, to that plane, its head this rim's when wider -- r69 Q2)
      out[row] = { centre: a.centre, normal: a.normal, diameter: 2 * w.bore, depth: w.end.depth, rims: 2, ...(wider(a.radius) ? { head: 2 * a.radius } : {}) };
      continue;
    }
    // (the row named at its wider rim, when wider past the radius test; else at the rim met first, as
    // the pairing names a through-hole: two rims alike, chamfered the same at both ends, were told
    // apart by float32 noise, and the row's end moved with where the model sat -- r69 A2)
    const b = rims[best], top = b.radius > a.radius * (1 + 2 * RADIUS_TOL) ? b : a;
    drop.add(singleOf.get(best));
    out[row] = { centre: top.centre, normal: top.normal, diameter: 2 * w.bore, depth: bestAlong, rims: 2, ...(wider(top.radius) ? { head: 2 * top.radius } : {}) };
  }
  // Two rims still single on one axis, of one radius, their faces looking opposite ways -- each
  // listed as a row, two alike (UI design round 27, R27-2):
  //   - each in front of the other's face, a wall rim to rim: one through-hole whose faces look
  //     into its material (the RK3399's 0.27 mm layer, r68): one row;
  //   - each behind the other's face, no wall between them, the bore's wall running on in front of
  //     both: a shaft through a collar (the Sweet Potato's M2 standoffs), no hole: neither row.
  const left = new Map();
  // (none at all unless rims left single look both ways: building the keys of 16,000 all looking one
  // way and searching them was 170 ms of the time test's 600 -- round 29)
  const ways = new Set(single.map(([i]) => keys[i].f));
  for (const [i, row] of ways.size > 1 ? single : []) {
    if (drop.has(row) || out[row].rims !== 1 || out[row].head) continue;
    // (keyed by which way its face looks along the axis too, as the pairing's: 16,000 rims all
    // looking one way each searched the rest, the time test's margin halved -- round 29)
    put(left, keys[i], [i, row]);
  }
  // (each key's sorted along the axis, a rim trying the nearest either side of it only: every one
  // against every other was 9.9 s of 4,000 fins' rims on one shaft)
  for (const a of lists(left)) a.sort((x, y) => keys[x[0]].t - keys[y[0]].t);
  // (a wall on the side the rim's face looks to, just out from it: four micrometres, past
  // wallJoins' slack of one -- a quarter of the radius missed the RK3399's parts, a 0.01 mm stub
  // then a dome)
  const shaft = (c) => wallJoins(geom, c, { centre: c.centre.map((v, k) => v + faceN(c)[k] * 4 * PLANE_FLOOR_MM) });
  step = 0;
  for (const [i, row] of ways.size > 1 ? single : []) {
    if (!(++step & 31)) yield 0.9 + 0.1 * step / single.length;
    if (drop.has(row) || out[row].rims !== 1 || out[row].head) continue;
    const r = rims[i], k = keys[i];
    let best = null;
    for (const a of beside(left, k)) {
      let lo = 0, hi = a.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (keys[a[mid][0]].t < k.t) lo = mid + 1; else hi = mid; }
      for (const p of [lo - 2, lo - 1, lo, lo + 1]) {
        if (p < 0 || p >= a.length) continue;
        const [j, rowJ] = a[p];
        if (j === i || drop.has(rowJ) || out[rowJ].rims !== 1) continue;
        const c = rims[j];
        if (Math.abs(c.radius - r.radius) > RADIUS_TOL * r.radius || dot(faceN(c), faceN(r)) > -0.999) continue;
        const d = sub(c.centre, r.centre), along = dot(d, r.normal);
        if (len(sub(d, r.normal.map((v) => v * along))) > RADIUS_TOL * r.radius + 1e-6) continue;
        if (!best || Math.abs(along) < best.along) best = { j, rowJ, along: Math.abs(along), front: dot(d, faceN(r)) > 0 };
      }
    }
    if (!best) continue;
    const c = rims[best.j];
    if (best.front && wallJoins(geom, r, c)) {
      out[row] = { centre: r.centre, normal: r.normal, diameter: 2 * r.radius, depth: best.along, rims: 2 };
      drop.add(best.rowJ);
    } else if (!best.front && !wallJoins(geom, r, c)) {
      // (each rim so walled, no hole: a shaft's two, or a pressed dome's bump -- its dimple across
      // the part kept, a recess -- the RK3399's and the A311D's parts)
      if (shaft(r)) drop.add(row);
      if (shaft(c)) drop.add(best.rowJ);
    }
  }
  if (drop.size) { const kept = out.filter((_, q) => !drop.has(q)); out.length = 0; out.push(...kept); }
  orderHoles(out);
  // (and how many rims of flat faces the stored positions cannot tell, so far from the origin, and
  // where: the table says so -- r66 --; apart from them the holes left out as their other end is one,
  // whose own rim is told -- counted among the untold, it was a rim too small to tell that was not:
  // r69 Q7)
  out.untoldAt = geom.faces.flatMap((f) => (f.plane && f.untoldAt ? f.untoldAt : []));
  out.untold = out.untoldAt.length;
  out.unpairedAt = unpaired;
  out.unpaired = unpaired.length;
  return out;
}
