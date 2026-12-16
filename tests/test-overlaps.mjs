#!/usr/bin/env node
// The overlap check (js/overlaps.js): boxes apart, touching face to face, overlapping by 1 mm
// (crossing, and flush on their other faces with no triangle crossing another), one inside
// another, a pin through a plate, an open sheet through a box; and the triangle test alone.
//   node tests/test-overlaps.mjs   (exit 0 = all pass)

import assert from 'node:assert/strict';
import { findOverlaps, triCross } from '../js/overlaps.js';
import { solidIndex, windingAt, insideAt } from '../js/solid.js';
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

// (lever 46) the shortcuts change no answer: insideAt is windingAt's inside, and a pair's depth is the
// deepest of the points asked, each asked in full
test('insideAt agrees with windingAt on 9,261 points in, on and out of a box with a cavity and a box crossing it, with and without the triangles\' own boxes', () => {
  const cavity = boxTris([3, 3, 3], [3, 3, 3]).map(([a, b, c]) => [a, c, b]);
  const m = model([{ tris: [...boxTris([0, 0, 0], [10, 10, 10]), ...cavity, ...boxTris([8, 2, 2], [6, 6, 6])] }]);
  const all = Uint32Array.from({ length: m.index.length / 3 }, (_, k) => k);
  const plain = solidIndex(m.pos, m.index, all), boxed = solidIndex(m.pos, m.index, all, true);
  let inside = 0, touch = 0, n = 0;
  for (let x = 0; x <= 20; x++) for (let y = 0; y <= 20; y++) for (let z = 0; z <= 20; z++) {
    const p = [x * 0.8 - 1, y * 0.6 - 1, z * 0.6 - 1], w = windingAt(plain, p);
    n++;
    inside += w.inside; touch += w.touch;
    assert.equal(insideAt(plain, p), w.inside, `plain at ${p}`);
    assert.equal(insideAt(boxed, p), w.inside, `boxed at ${p}`);
    assert.deepEqual(windingAt(boxed, p), w, `windingAt boxed at ${p}`);
  }
  assert.ok(n === 9261 && inside > 1000 && touch > 100 && inside + touch < n - 1000, `${inside} inside, ${touch} on, of ${n}`);
});

test('insideAt agrees with windingAt where the rays disagree (a box with no lid)', () => {
  const m = model([{ tris: boxTris([0, 0, 0], [10, 10, 10]).slice(0, -2) }, { tris: boxTris([0, 0, 0], [10, 10, 10]).slice(2) }]);
  let split = 0;
  for (const t0 of [0, 10]) {
    const s = solidIndex(m.pos, m.index, Uint32Array.from({ length: 10 }, (_, k) => t0 + k), true);
    for (let x = 1; x < 10; x++) for (let y = 1; y < 10; y++) for (let z = 1; z < 10; z++) {
      const p = [x + 0.13, y + 0.17, z + 0.19], w = windingAt(s, p);
      split += !w.inside;
      assert.equal(insideAt(s, p), w.inside, `${t0} at ${p}`);
    }
  }
  assert.ok(split < 2 * 729, 'no point inside');
});

// (the second part's points all lie nearer the surface than the depth the first gave: asked all the
// same, as "inside" is named by the last part found held)
test('flush on every other face, no triangle crossing, the second part\'s points shallower: still named by it', () => {
  // (the second box's near face cut from a point by its corner: its centres 3.2 deep, the first's 3.33)
  const b = boxTris([4, 0, 0], [10, 10, 10]), q = [4, 0.3, 0.3], c = [[4, 0, 0], [4, 0, 10], [4, 10, 10], [4, 10, 0]];
  const rest = b.filter((t) => !t.every((p) => p[0] === 4));
  assert.equal(rest.length, 10);
  const r = run([{ lo: [0, 0, 0], size: [10, 10, 10] }, { tris: [...rest, ...c.map((p, k) => [p, c[(k + 1) % 4], q])] }]);
  assert.equal(r.pairs.length, 1);
  assert.deepEqual([r.pairs[0].kind, r.pairs[0].inner], ['inside', 2]);
  near(r.pairs[0].depth, 10 / 3, 1e-4, 'depth');
});

test('a finely cut ball 2 mm into a box: 2 mm deep, with the points nearer the surface passed over', () => {
  const ball = [], N = 24, R = 4, c = [5, 5, 12];
  const at = (i, j) => { const u = (Math.PI * i) / N, v = (2 * Math.PI * j) / N; return [c[0] + R * Math.sin(u) * Math.cos(v), c[1] + R * Math.sin(u) * Math.sin(v), c[2] + R * Math.cos(u)]; };
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const a = at(i, j), b = at(i + 1, j), d = at(i + 1, j + 1), e = at(i, j + 1);
    if (i < N - 1) ball.push([a, b, d]);
    if (i > 0) ball.push([a, d, e]);
  }
  const r = run([{ lo: [0, 0, 0], size: [10, 10, 10] }, { tris: ball }]);
  assert.equal(r.pairs.length, 1);
  // (the ball's foot is 2 under the box's top; the box's top corners and samples reach no deeper in it)
  near(r.pairs[0].depth, 2, 1e-5, 'depth');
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
