#!/usr/bin/env node
// The 3D-print checks (js/print-check.js): a block on the plate has no overhang; a block held above
// it overhangs by its underside; a 0.5 mm plate is thin and a 2 mm one is not; a sheet's walls are
// not checked; the colours mark the flagged triangles' vertices.
//   node tests/test-print-check.mjs   (exit 0 = all pass)

import assert from 'node:assert/strict';
import { printCheck, printColours, printJob, OVERHANG, THIN, PRINT_COLOURS } from '../js/print-check.js';
import { makeCaster } from '../js/raycast.js';
import { test, done } from './harness.mjs';

function boxTris(lo, size) {
  const [x0, y0, z0] = lo, [x1, y1, z1] = lo.map((v, k) => v + size[k]);
  const q = (a, b, c, d) => [[a, b, c], [a, c, d]];
  const p = (x, y, z) => [x, y, z];
  return [
    ...q(p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), p(x1, y0, z0)), // bottom, facing -z (0, 1)
    ...q(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1)), // top (2, 3)
    ...q(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1)),
    ...q(p(x0, y1, z0), p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0)),
    ...q(p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0)),
    ...q(p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), p(x1, y0, z1)),
  ];
}
// bodies (each a triangle list) as one model, with a caster and closed flags
function model(defs) {
  const P = [], I = [], meshes = [];
  for (const d of defs) {
    const v0 = P.length / 3, i0 = I.length;
    for (const tri of d.tris) for (const p of tri) { I.push(P.length / 3); P.push(...p); }
    meshes.push({ vtxStart: v0, vtxCount: P.length / 3 - v0, idxStart: i0, idxCount: I.length - i0 });
  }
  const m = { position: Float32Array.from(P), index: Uint32Array.from(I), header: { meshes } };
  const caster = makeCaster(m);
  return { ...m, meshes, run: (opts = {}) => printCheck(m.position, m.index, null, meshes, meshes.map((_, i) => i), [0, 0, 1],
    { closed: (mi) => defs[mi].closed !== false, cast: (mi, o, d, t) => caster.body(mi, o, d, t), ...opts }) };
}

test('a block on the plate: no overhang, no thin wall', () => {
  const r = model([{ tris: boxTris([0, 0, 0], [10, 10, 10]) }]).run();
  assert.equal(r.overhangArea, 0);
  assert.equal(r.thinArea, 0);
  assert.equal(r.wallsChecked, true);
});

test('a block held above the plate by a post: its underside overhangs, but the post\'s does not', () => {
  const r = model([{ tris: boxTris([4, 4, 0], [2, 2, 10]) }, { tris: boxTris([0, 0, 10], [10, 10, 2]) }]).run();
  // (the slab's underside: 100 mm², overlapping the post's top is still a downward face)
  assert.equal(r.overhangArea, 100);
  assert.deepEqual(r.overhangParts, [1]);
  assert.equal(r.flags[12] & OVERHANG, OVERHANG);
  assert.equal(r.flags[0] & OVERHANG, 0);
});

test('a slope: past 45° from vertical overhangs, under it does not (a wedge\'s underside)', () => {
  // a sheet under a wedge at 30° and at 60° from horizontal, held up off the plate by its corner
  const under = (deg) => {
    const s = Math.tan((deg * Math.PI) / 180) * 10;
    // a triangle facing down and out, tilted deg from horizontal
    return [[[0, 0, 5], [0, 10, 5], [10, 0, 5 + s]], [[0, 10, 5], [10, 10, 5 + s], [10, 0, 5 + s]]];
  };
  const plate = { tris: [[[0, 0, 0], [1, 0, 0], [0, 1, 0]]], closed: false };
  assert.ok(model([plate, { tris: under(30), closed: false }]).run().overhangArea > 0, '30° from horizontal overhangs');
  assert.equal(model([plate, { tris: under(60), closed: false }]).run().overhangArea, 0, '60° from horizontal does not');
  assert.ok(model([plate, { tris: under(60), closed: false }]).run({ angle: 25 }).overhangArea > 0, 'at a 25° rule it does');
});

test('a 0.5 mm plate is thin, to its thickness; a 2 mm one is not', () => {
  const thin = model([{ tris: boxTris([0, 0, 0], [20, 20, 0.5]) }]).run();
  assert.ok(thin.thinArea >= 800, `thin area ${thin.thinArea}`); // (top and bottom, 400 mm² each)
  assert.ok(Math.abs(thin.thinnest - 0.5) < 1e-4, `thinnest ${thin.thinnest}`);
  assert.deepEqual(thin.thinParts, [0]);
  const thick = model([{ tris: boxTris([0, 0, 0], [20, 20, 2]) }]).run();
  assert.equal(thick.thinArea, 0);
  assert.equal(thick.thinnest, null);
});

test('a sheet\'s walls are not checked; past the budget no walls are, and it says so', () => {
  const sheet = model([{ tris: boxTris([0, 0, 0], [20, 20, 0.5]), closed: false }]).run();
  assert.equal(sheet.thinArea, 0);
  const over = model([{ tris: boxTris([0, 0, 0], [20, 20, 0.5]) }]).run({ thinBudget: 4 });
  assert.equal(over.wallsChecked, false);
  assert.equal(over.thinArea, 0);
});

// (lever 47) what the worker runs, from a message's copies
test('printJob, from a structured clone of the arrays, is printCheck and printColours', () => {
  const m = model([{ tris: boxTris([0, 0, 5], [20, 20, 0.5]) }, { tris: boxTris([30, 0, 0], [5, 5, 5]) }, { tris: boxTris([40, 0, 2], [5, 5, 0.3]), closed: false }]);
  const color = new Uint8Array(4 * (m.position.length / 3)).fill(90), r = m.run();
  const msg = structuredClone({ position: m.position, index: m.index, normal: null, color, meshes: m.meshes, bodies: [0, 1, 2], up: [0, 0, 1], closed: [true, true, false] });
  const got = printJob(msg);
  assert.deepEqual(got.r, r);
  assert.deepEqual([r.thinParts, r.overhangParts], [[0], [0, 2]]);
  assert.deepEqual(got.color, printColours(color, m.index, m.meshes, [0, 1, 2], r.flags));
});

test('the colours: flagged triangles\' corners red or orange, the rest of the checked bodies grey', () => {
  const m = model([{ tris: boxTris([0, 0, 0], [20, 20, 0.5]) }]);
  const r = m.run();
  const base = new Uint8Array(m.position.length / 3 * 4).fill(9);
  const c = printColours(base, m.index, m.meshes, [0], r.flags);
  const at = (v) => [...c.subarray(4 * v, 4 * v + 3)];
  assert.deepEqual(at(m.index[3 * 2]), PRINT_COLOURS.thin, 'the top: thin');
  assert.equal(r.flags[2] & THIN, THIN);
  // (a side wall: 20 mm through, fine)
  assert.deepEqual(at(m.index[3 * 4]), PRINT_COLOURS.fine);
});

done();
