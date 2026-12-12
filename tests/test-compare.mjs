#!/usr/bin/env node
// Comparing two versions of a model (js/compare.js): the same, moved, changed, added, removed;
// copies of one name paired by shape and place; a tolerance of float32 rounding.
//   node tests/test-compare.mjs   (exit 0 = all pass)

import assert from 'node:assert/strict';
import { compareModels } from '../js/compare.js';
import { test, done } from './harness.mjs';

const part = (name, lo, sz, tris = 12) => ({ name, idxCount: 3 * tris, bbox: { min: lo, max: lo.map((v, k) => v + sz[k]) } });
const statuses = (r) => r.rows.map((x) => `${x.status} ${x.name}${x.a >= 0 ? ` a${x.a}` : ''}${x.b >= 0 ? ` b${x.b}` : ''}`);

test('the same model: every part the same', () => {
  const m = [part('Base', [0, 0, 0], [100, 70, 16]), part('Lid', [0, 0, 16], [100, 70, 14])];
  const r = compareModels(m, m.map((x) => ({ ...x })));
  assert.deepEqual(r.counts, { same: 2, moved: 0, changed: 0, added: 0, removed: 0 });
});

test('moved, changed, added and removed, the differences first', () => {
  const a = [part('Base', [0, 0, 0], [100, 70, 16]), part('Lid', [0, 0, 16], [100, 70, 14]), part('Fan', [10, 10, 5], [30, 30, 10]), part('Label', [5, 5, 30], [20, 10, 0])];
  const b = [part('Base', [0, 0, 0], [100, 70, 18], 14), part('Lid', [0, 0, 18], [100, 70, 14]), part('Fan', [10, 10, 5], [30, 30, 10]), part('Heatsink', [40, 10, 5], [20, 20, 8])];
  const r = compareModels(a, b);
  assert.deepEqual(statuses(r), ['changed Base a0 b0', 'moved Lid a1 b1', 'added Heatsink b3', 'removed Label a3', 'same Fan a2 b2']);
  const lid = r.rows.find((x) => x.name === 'Lid');
  assert.ok(Math.abs(lid.moved - 2) < 1e-9, `moved ${lid.moved}`);
  const base = r.rows.find((x) => x.name === 'Base');
  assert.deepEqual([base.sizeA, base.sizeB, base.trisA, base.trisB], [[100, 70, 16], [100, 70, 18], 12, 14]);
});

test('copies of one name: each paired with its own, the nearest; one more is added', () => {
  const pins = (xs) => xs.map((x) => part('Pin', [x, 0, 0], [0.64, 0.64, 9], 12));
  const a = pins([0, 2.54, 5.08]);
  // (B lists them in another order, one moved 1 mm, and a fourth)
  const b = pins([5.08, 0, 3.54, 7.62]);
  const r = compareModels(a, b);
  assert.deepEqual(r.counts, { same: 2, moved: 1, changed: 0, added: 1, removed: 0 });
  assert.deepEqual(statuses(r).filter((s) => !s.startsWith('same')), ['moved Pin a1 b2', 'added Pin b3']);
});

test('the same shape turned (its size along other axes) is moved, not changed', () => {
  const r = compareModels([part('Bracket', [0, 0, 0], [40, 10, 5])], [part('Bracket', [0, 0, 0], [10, 40, 5])]);
  assert.equal(r.rows[0].status, 'moved');
});

test('within float32 rounding over the extent: the same; past it: moved', () => {
  const far = 1000;
  const a = [part('Plate', [far, far, 0], [50, 50, 2])];
  const r = compareModels(a, [part('Plate', [far + 1e-4, far, 0], [50, 50, 2])]);
  assert.equal(r.rows[0].status, 'same', `tol ${r.tol}`);
  assert.equal(compareModels(a, [part('Plate', [far + 0.05, far, 0], [50, 50, 2])]).rows[0].status, 'moved');
});

test('of a name with many parts, two of another shape pair only where their boxes overlap', () => {
  const a = [part('', [0, 0, 0], [1, 1, 1]), part('', [10, 0, 0], [2, 2, 2]), part('', [20, 0, 0], [1, 1, 1])];
  // (the first the same; the second reshaped in place; the third gone, and one of another shape far off)
  const b = [part('', [0, 0, 0], [1, 1, 1]), part('', [10, 0, 0], [3, 2, 2]), part('', [50, 0, 0], [4, 4, 4])];
  const r = compareModels(a, b);
  assert.deepEqual(statuses(r), ['changed  a1 b1', 'added  b2', 'removed  a2', 'same  a0 b0']);
});

test('one part of a name each side, another shape somewhere else: removed and added, not changed', () => {
  const r = compareModels([part('mesh 12', [0, 0, 0], [1, 1, 1])], [part('mesh 12', [30, 0, 0], [2, 5, 1])]);
  assert.deepEqual(statuses(r), ['added mesh 12 b0', 'removed mesh 12 a0']);
});

test('unnamed parts are compared as one name', () => {
  const r = compareModels([part('', [0, 0, 0], [1, 1, 1])], [part('', [0, 0, 0], [1, 1, 1]), part('', [5, 0, 0], [1, 1, 1])]);
  assert.deepEqual(r.counts, { same: 1, moved: 0, changed: 0, added: 1, removed: 0 });
});

done();
