#!/usr/bin/env node
// The parts list (js/bom.js): bodies grouped into kinds of part on copiesOf's rule, counted,
// each kind's volume one part's, and the rows a spreadsheet gets.
//   node tests/test-bom.mjs   (exit 0 = all pass)

import assert from 'node:assert/strict';
import { partsList, partsRows } from '../js/bom.js';
import { copiesOf } from '../js/scene.js';
import { test, done } from './harness.mjs';

const body = (name, idxCount, min, size) => ({ name, idxCount, bbox: { min, max: min.map((v, k) => v + size[k]) } });
// three screws (one turned on its side), two standoffs, a board, a sheet label, and a part named
// as the screw but longer
const meshes = [
  body('Board', 36, [0, 0, 0], [85, 56, 1.6]),
  body('Screw', 120, [3, 3, 1.6], [4.5, 4.5, 6]),
  body('Screw', 120, [80, 3, 1.6], [4.5, 4.5, 6]),
  body('Screw', 120, [40, 50, 1.6], [6, 4.5, 4.5]),
  body('Standoff', 96, [3, 3, -6], [5, 5, 6]),
  body('Standoff', 96, [80, 3, -6], [5, 5, 6]),
  body('Label', 6, [10, 10, 1.6], [20, 5, 0]),
  body('Screw', 120, [40, 3, 1.6], [4.5, 4.5, 10]),
];
const facts = {
  volume: [7616, 60, 60, 60, 98, 98, 0, 90],
  area: [10000, 140, 140, 140, 150, 150, 100, 200],
  closed: [1, 1, 1, 1, 1, 1, 0, 1],
};
const all = meshes.map((_, i) => i + 1);
const bbox = { min: [0, 0, -6], max: [85, 56, 11.6] };

test('kinds: copies counted once each, in the order their first body comes', () => {
  const kinds = partsList(meshes, all, { bbox, facts });
  assert.deepEqual(kinds.map((k) => [k.name, k.count, k.ids]), [
    ['Board', 1, [1]], ['Screw', 3, [2, 3, 4]], ['Standoff', 2, [5, 6]], ['Label', 1, [7]], ['Screw', 1, [8]],
  ]);
});

test('a kind is the set "all N" selects (js/scene.js copiesOf), for every body', () => {
  const kinds = partsList(meshes, all, { bbox, facts });
  for (const k of kinds) for (const id of k.ids) assert.deepEqual(copiesOf(meshes, id, bbox), k.ids, `body ${id}`);
});

test('volume and area are one part\'s; an open sheet has no volume; no facts, none', () => {
  const kinds = partsList(meshes, all, { bbox, facts });
  const screw = kinds[1], label = kinds[3];
  assert.equal(screw.volume, 60);
  assert.equal(screw.area, 140);
  assert.equal(label.volume, null);
  assert.equal(label.closed, false);
  assert.equal(partsList(meshes, all, { bbox }).every((k) => k.volume === null && k.area === null), true);
});

test('only the bodies asked for, a display name\'s " #N" dropped', () => {
  const kinds = partsList(meshes, [3, 5], { bbox, facts, label: (id) => `${meshes[id - 1].name} #${id}` });
  assert.deepEqual(kinds.map((k) => [k.name, k.count]), [['Screw', 1], ['Standoff', 1]]);
});

test('rows: a head, a row a kind; mass each when a density is given', () => {
  const kinds = partsList(meshes, all, { bbox, facts });
  const fmt = { unit: 'mm', volUnit: 'mm³', num: (v) => v.toFixed(1), vol: (v) => v.toFixed(0) };
  const rows = partsRows(kinds, fmt);
  assert.deepEqual(rows[0], ['#', 'part', 'qty', 'size X (mm)', 'size Y (mm)', 'size Z (mm)', 'volume each (mm³)', 'part number']);
  assert.deepEqual(rows[2], [2, 'Screw', 3, '4.5', '4.5', '6.0', '60', '']);
  assert.deepEqual(rows[4], [4, 'Label', 1, '20.0', '5.0', '0.0', '', '']);
  const withMass = partsRows(kinds, { ...fmt, mass: (v) => `${(v / 1000 * 7.85).toFixed(2)} g`, partNo: (k) => (k.name === 'Screw' ? 'ISO 7380 M2.5x4' : '') });
  assert.equal(withMass[0][7], 'mass each');
  assert.deepEqual(withMass[2].slice(6), ['60', '0.47 g', 'ISO 7380 M2.5x4']);
  assert.equal(withMass[4][7], '');
});

done();
