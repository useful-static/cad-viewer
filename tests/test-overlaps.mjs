#!/usr/bin/env node
// The overlap check (js/overlaps.js): boxes apart, touching face to face, overlapping by 1 mm
// (crossing, and flush on their other faces with no triangle crossing another), one inside
// another, a pin through a plate, an open sheet through a box; and the triangle test alone.
//   node tests/test-overlaps.mjs   (exit 0 = all pass)

import assert from 'node:assert/strict';
import { findOverlaps, triCross } from '../js/overlaps.js';
import { test, done } from './harness.mjs';

// boxes as bodies of one model, wound outward; a body { lo, size, closed }
function model(defs) {
  const P = [], I = [], bodies = [];
  defs.forEach((d, n) => {
    const t0 = I.length / 3;
    for (const tri of d.tris || boxTris(d.lo, d.size)) for (const p of tri) { I.push(P.length / 3); P.push(...p); }
    bodies.push({ id: n + 1, t0, nt: I.length / 3 - t0, closed: d.closed !== false });
  });
  return { pos: Float32Array.from(P), index: Uint32Array.from(I), bodies };
}
function boxTris(lo, size) {
  const [x0, y0, z0] = lo, [x1, y1, z1] = lo.map((v, k) => v + size[k]);
  const q = (a, b, c, d) => [[a, b, c], [a, c, d]];
  const p = (x, y, z) => [x, y, z];
  return [
    ...q(p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), p(x1, y0, z0)),
    ...q(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1)),
    ...q(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1)),
    ...q(p(x0, y1, z0), p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0)),
    ...q(p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0)),
    ...q(p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), p(x1, y0, z1)),
  ];
}
const run = (defs) => { const m = model(defs); return findOverlaps(m.pos, m.index, null, m.bodies); };
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} against ${b}`);

test('apart, and face to face: no overlap', () => {
  assert.deepEqual(run([{ lo: [0, 0, 0], size: [10, 10, 10] }, { lo: [12, 0, 0], size: [10, 10, 10] }]).pairs, []);
  const touch = run([{ lo: [0, 0, 0], size: [10, 10, 10] }, { lo: [10, 0, 0], size: [10, 10, 10] }]);
  assert.deepEqual(touch.pairs, []);
  // face to face, one face smaller and in the middle of the other
  assert.deepEqual(run([{ lo: [0, 0, 0], size: [10, 10, 10] }, { lo: [10, 2, 2], size: [5, 5, 5] }]).pairs, []);
});

test('1 mm into each other, crossing: one pair, 1 mm deep', () => {
  const r = run([{ lo: [0, 0, 0], size: [10, 10, 10] }, { lo: [9, 2, 2], size: [10, 5, 5] }]);
  assert.equal(r.pairs.length, 1);
  const [p] = r.pairs;
  assert.deepEqual([p.a, p.b, p.kind], [1, 2, 'cross']);
  near(p.depth, 1, 1e-4, 'depth');
});

test('1 mm into each other, flush on every other face (no triangle crosses another): found, 1 mm deep', () => {
  const r = run([{ lo: [0, 0, 0], size: [10, 10, 10] }, { lo: [9, 0, 0], size: [10, 10, 10] }]);
  assert.equal(r.pairs.length, 1, JSON.stringify(r));
  near(r.pairs[0].depth, 1, 1e-4, 'depth');
});

test('one wholly inside the other: "inside", named by the part held', () => {
  const r = run([{ lo: [0, 0, 0], size: [10, 10, 10] }, { lo: [3, 3, 3], size: [2, 2, 2] }]);
  assert.equal(r.pairs.length, 1);
  assert.deepEqual([r.pairs[0].kind, r.pairs[0].inner], ['inside', 2]);
  near(r.pairs[0].depth, 5, 1e-4, 'its deepest corner from the surface');
});

test('a pin through a plate, every corner of each outside the other: crossing, at least some depth, never past 0.8', () => {
  const r = run([{ lo: [0, 0, 0], size: [20, 20, 1.6] }, { lo: [9.7, 9.7, -3], size: [0.6, 0.6, 9] }]);
  assert.equal(r.pairs.length, 1);
  assert.equal(r.pairs[0].kind, 'cross');
  // (the deepest point of the pin in the plate is 0.8 from its faces, mid-plate; the sample grid
  // may land off it: at least this deep, never deeper)
  const d = r.pairs[0].depth;
  assert.ok(d > 0 && d <= 0.8 + 1e-6, `depth ${d}`);
});

test('an open sheet through a box: crossing, no depth (a sheet has no inside)', () => {
  const sheet = [[[5, -5, 5], [5, 15, 5], [15, 15, 5]], [[5, -5, 5], [15, 15, 5], [15, -5, 5]]];
  const r = run([{ lo: [0, 0, 0], size: [10, 10, 10] }, { tris: sheet, closed: false }]);
  assert.equal(r.pairs.length, 1);
  assert.equal(r.pairs[0].kind, 'cross');
  // the sheet's corners inside the box: depth from the box, which is closed
  assert.ok(r.pairs[0].depth === null || r.pairs[0].depth >= 0);
});

test('deepest first, and a budget that stops the check says so', () => {
  const r = run([
    { lo: [0, 0, 0], size: [10, 10, 10] }, { lo: [9.5, 2, 2], size: [5, 5, 5] },
    { lo: [30, 0, 0], size: [10, 10, 10] }, { lo: [37, 2, 2], size: [5, 5, 5] },
  ]);
  assert.deepEqual(r.pairs.map((p) => [p.a, p.b]), [[3, 4], [1, 2]]);
  const m = model([{ lo: [0, 0, 0], size: [10, 10, 10] }, { lo: [9, 2, 2], size: [10, 5, 5] }]);
  const s = findOverlaps(m.pos, m.index, null, m.bodies, { work: 1 });
  assert.equal(s.stopped, true);
});

test('triCross: crossing, coplanar, edge on a face', () => {
  const eps = 1e-9;
  const flat = [[0, 0, 0], [4, 0, 0], [0, 4, 0]];
  assert.ok(triCross(flat, [[1, 1, -1], [1, 1, 1], [2, 1, 1]], eps), 'through it');
  assert.equal(triCross(flat, [[1, 1, 0], [3, 1, 0], [1, 2, 0]], eps), null, 'coplanar');
  assert.equal(triCross(flat, [[1, 1, 0], [2, 1, 0], [1, 1, 2]], eps), null, 'an edge lying on it');
  assert.equal(triCross(flat, [[10, 10, -1], [10, 10, 1], [11, 10, 1]], eps), null, 'through its plane, beside it');
});

done();
