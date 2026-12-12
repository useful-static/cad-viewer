// Compare two versions of a model (README "Compare"): which parts were added, removed, moved or
// changed from rev A to rev B. Each model's parts are taken in its own file's coordinates (the
// header's meshes: name, triangle count, box), so where the scene places rev B does not matter.
//
// Parts are matched by name. Where a name has several parts (copies), each copy of A is paired with
// one of B, the same shape first, then the nearest. A pair is
//   same:    the same shape (triangle count and size), in the same place
//   moved:   the same shape, its box moved (how far: its centre's distance)
//   changed: another shape (triangle count or size) in the same place (their boxes overlap), said
//            with the size before and after; two of another shape apart are one removed and one
//            added (a file's numbered names say nothing of which part is which)
// and a part of one with no partner is removed (A) or added (B). "The same" is within a tolerance
// of float32 positions over the models' extent (as copiesOf): a re-export that rounds alike reads
// as the same; one meshed at another tolerance reads as changed (its triangle count differs).
//
// Pure ES module, no DOM.

const size = (b) => [0, 1, 2].map((k) => b.max[k] - b.min[k]);
const centre = (b) => [0, 1, 2].map((k) => (b.min[k] + b.max[k]) / 2);
const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
const sorted = (v) => [...v].sort((a, b) => a - b);
// boxes that share a volume (or, flat ones, an area) past tol on every axis but those they are flat on
const boxesOverlap = (p, q, tol) => [0, 1, 2].every((k) => {
  const lo = Math.max(p.min[k], q.min[k]), hi = Math.min(p.max[k], q.max[k]);
  return hi - lo > tol || (hi - lo >= -tol && (p.max[k] - p.min[k] <= tol || q.max[k] - q.min[k] <= tol));
});

// meshesA, meshesB: the two models' header meshes ({ name, idxCount, bbox }), in their own files'
// coordinates. -> { rows: [{ status, a (0-based index in A, or -1), b (in B, or -1), name, moved
// (distance) | sizeA, sizeB }], counts: { same, moved, changed, added, removed }, tol }
export function compareModels(meshesA, meshesB) {
  let far = 0, ext = 0;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const m of [...meshesA, ...meshesB]) {
    if (!m.bbox) continue;
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], m.bbox.min[k]); hi[k] = Math.max(hi[k], m.bbox.max[k]);
      far = Math.max(far, Math.abs(m.bbox.min[k]), Math.abs(m.bbox.max[k]));
    }
  }
  for (let k = 0; k < 3; k++) if (hi[k] > lo[k]) ext = Math.max(ext, hi[k] - lo[k]);
  const tol = Math.max(1e-3, 2e-6 * Math.max(ext, far));
  const sameShape = (p, q) => p.idxCount === q.idxCount && !!p.bbox === !!q.bbox
    && (!p.bbox || sorted(size(p.bbox)).every((v, k) => Math.abs(v - sorted(size(q.bbox))[k]) <= tol));
  const byName = (meshes) => {
    const m = new Map();
    meshes.forEach((x, i) => { const n = x.name || ''; if (!m.has(n)) m.set(n, []); m.get(n).push(i); });
    return m;
  };
  const A = byName(meshesA), B = byName(meshesB);
  const rows = [];
  const counts = { same: 0, moved: 0, changed: 0, added: 0, removed: 0 };
  const add = (r) => { rows.push(r); counts[r.status]++; };
  for (const [name, as] of A) {
    const bs = B.get(name) || [];
    // every pair of this name, the same shape first, then the nearest: taken greedily
    // (two of another shape are one part changed only where their boxes overlap -- the same place,
    // reshaped: two exports of a board, whose bodies' names a file numbers as it likes, paired any
    // name with any read 929 "changed" of 1,515)
    const cand = [];
    for (const a of as) for (const b of bs) {
      const pa = meshesA[a], pb = meshesB[b];
      const d = pa.bbox && pb.bbox ? dist(centre(pa.bbox), centre(pb.bbox)) : 0;
      const shape = sameShape(pa, pb);
      if (!shape && !(pa.bbox && pb.bbox && boxesOverlap(pa.bbox, pb.bbox, tol))) continue;
      cand.push({ a, b, shape, d });
    }
    cand.sort((p, q) => (q.shape - p.shape) || (p.d - q.d) || (p.a - q.a) || (p.b - q.b));
    const usedA = new Set(), usedB = new Set();
    for (const c of cand) {
      if (usedA.has(c.a) || usedB.has(c.b)) continue;
      usedA.add(c.a); usedB.add(c.b);
      const pa = meshesA[c.a], pb = meshesB[c.b];
      if (c.shape) {
        // (the same shape: moved when its box is, past the tolerance on any side)
        const moved = pa.bbox && [0, 1, 2].some((k) => Math.abs(pa.bbox.min[k] - pb.bbox.min[k]) > tol || Math.abs(pa.bbox.max[k] - pb.bbox.max[k]) > tol);
        add(moved ? { status: 'moved', a: c.a, b: c.b, name, moved: c.d } : { status: 'same', a: c.a, b: c.b, name });
      } else {
        add({ status: 'changed', a: c.a, b: c.b, name, sizeA: pa.bbox ? size(pa.bbox) : null, sizeB: pb.bbox ? size(pb.bbox) : null, trisA: pa.idxCount / 3, trisB: pb.idxCount / 3 });
      }
    }
    for (const a of as) if (!usedA.has(a)) add({ status: 'removed', a, b: -1, name });
    for (const b of bs) if (!usedB.has(b)) add({ status: 'added', a: -1, b, name });
  }
  for (const [name, bs] of B) if (!A.has(name)) for (const b of bs) add({ status: 'added', a: -1, b, name });
  // the differences first, in an order a reviewer reads: changed, moved, added, removed; then the same
  const order = { changed: 0, moved: 1, added: 2, removed: 3, same: 4 };
  rows.sort((p, q) => order[p.status] - order[q.status] || p.name.localeCompare(q.name) || Math.max(p.a, p.b) - Math.max(q.a, q.b));
  return { rows, counts, tol };
}
