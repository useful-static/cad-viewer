#!/usr/bin/env node
// The converter's IGES reader, on an IGES 5.3 file written here (no IGES file is in the repo): three
// bilinear B-spline surfaces (entity 128), 10 x 10 mm squares side by side in the plane z = 0.
//  - each surface is a body of two triangles, its points on its own square
//  - the file's unit (millimetres, global parameter 14-15) is what source-units.js reads
//  - the STEP + BREP converter beside it (lite/) converts a STEP file and does not read IGES
// The converter is CADV_OCCT=<dir> (an occt-progress build) or the staged vendor/occt-import-js.
// It guards the reader's set-up, which occt.patch changes (no write actor in an emscripten build).
//
//   node tests/test-iges-read.mjs   (exit 0 = all pass)
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, skip, done } from './harness.mjs';
import { sourceUnits } from '../js/source-units.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const OCCT = process.env.CADV_OCCT || join(HERE, '..', 'vendor', 'occt-import-js');

// an IGES file of n planar bilinear B-spline surfaces, the k-th over x in [10k, 10k + 10], y in [0, 10]
function igesSquares(n) {
  const h = (s) => `${s.length}H${s}`;
  const g = ['1H,', '1H;', h('CADV'), h('test.igs'), h('cadv test'), h('1.0'), '32', '38', '6', '308', '15',
    h('CADV'), '1.0', '2', h('MM'), '1', '0.0', h('20261214.000000'), '1.0E-6', '100.0', h('cadv'), h('cadv'),
    '11', '0'].join(',') + ';';
  const cut = (s, w) => s.match(new RegExp(`.{1,${w}}`, 'g'));
  const d = [];
  const p = [];
  for (let k = 0; k < n; k++) {
    const x0 = 10 * k;
    const pts = [[x0, 0, 0], [x0 + 10, 0, 0], [x0, 10, 0], [x0 + 10, 10, 0]];
    // K1 K2 M1 M2 (one span, degree 1 each way), PROP1-5 (polynomial), knots, weights, points, U0 U1 V0 V1
    const params = ['128', '1', '1', '1', '1', '0', '0', '1', '0', '0', '0.', '0.', '1.', '1.', '0.', '0.', '1.', '1.',
      '1.', '1.', '1.', '1.', ...pts.flat().map((c) => c.toFixed(1)), '0.', '1.', '0.', '1.'];
    const toks = (params.join(',') + ';').split(/(?<=,)/);
    const rows = [''];
    for (const t of toks) {
      if (rows[rows.length - 1].length + t.length > 64) rows.push('');
      rows[rows.length - 1] += t;
    }
    const de = 2 * k + 1;
    const start = p.length + 1;
    for (const r of rows) p.push(r.padEnd(64) + String(de).padStart(8));
    const f = (v) => String(v).padStart(8);
    d.push([128, start, 0, 0, 0, 0, 0, 0].map(f).join('') + '00000000');
    d.push([128, 0, 0, rows.length, 0, '', '', '', 0].map(f).join(''));
  }
  const out = [];
  for (const [letter, lines] of [['S', ['cadv test IGES: bilinear B-spline surfaces']], ['G', cut(g, 72)], ['D', d], ['P', p]]) {
    lines.forEach((l, i) => out.push(l.padEnd(72) + letter + String(i + 1).padStart(7)));
  }
  out.push(`S${'1'.padStart(7)}G${String(cut(g, 72).length).padStart(7)}D${String(d.length).padStart(7)}P${String(p.length).padStart(7)}`.padEnd(72) + 'T' + '1'.padStart(7));
  return new TextEncoder().encode(out.join('\n') + '\n');
}

if (!existsSync(join(OCCT, 'occt-import-js.js'))) {
  skip('IGES read', `no converter at ${OCCT} (fetch-deps.sh, or CADV_OCCT=<dir>)`);
} else {
  if (typeof globalThis.navigator === 'undefined') globalThis.navigator = { hardwareConcurrency: availableParallelism() };
  const occt = await createRequire(import.meta.url)(join(OCCT, 'occt-import-js.js'))({
    locateFile: (f) => join(OCCT, f),
    print: () => {},
  });
  const bytes = igesSquares(3);

  await test('three IGES surfaces: three bodies of two triangles, each on its own square', () => {
    const r = occt.ReadFile('iges', bytes, null);
    assert.equal(r.success, true);
    assert.equal(r.meshes.length, 3);
    const squares = r.meshes.map((m) => {
      assert.equal(m.index.array.length, 6, 'two triangles');
      const pos = m.attributes.position.array;
      const xs = [], ys = [], zs = [];
      for (let i = 0; i < pos.length; i += 3) { xs.push(pos[i]); ys.push(pos[i + 1]); zs.push(pos[i + 2]); }
      assert.deepEqual([Math.min(...ys), Math.max(...ys), Math.min(...zs), Math.max(...zs)], [0, 10, 0, 0]);
      assert.equal(Math.max(...xs) - Math.min(...xs), 10);
      return Math.min(...xs);
    });
    assert.deepEqual(squares.sort((a, b) => a - b), [0, 10, 20]);
  });

  await test('the file\'s unit, as the page reads it: millimetres', () => {
    assert.equal(sourceUnits(bytes, 'iges'), 'mm');
  });

  // the STEP + BREP converter beside it (lite/, build.sh --no-iges): STEP read, IGES not -- the
  // page sends an IGES file to the full one (js/converter-choice.js converterDir)
  const LITE = join(OCCT, 'lite');
  if (!existsSync(join(LITE, 'occt-import-js.js'))) skip('the STEP + BREP converter', `none at ${LITE}`);
  else {
    const lite = await createRequire(import.meta.url)(join(LITE, 'occt-import-js.js'))({
      locateFile: (f) => join(LITE, f),
      print: () => {},
    });
    await test('the STEP + BREP converter: the sample STEP converts, an IGES file is not read', () => {
      const step = lite.ReadFile('step', new Uint8Array(readFileSync(join(HERE, '..', 'samples', 'sample-case.stp'))), null);
      assert.equal(step.success, true);
      assert.ok(step.meshes.length > 0);
      const full = occt.ReadFile('iges', bytes, null).success;
      const r = lite.ReadFile('iges', bytes, null);
      // (the stock converter staged in lite/ reads IGES too: only a build without it refuses)
      if (full && typeof lite.ReadIgesFile === 'function') assert.equal(r.success, true, 'a full converter in lite/ (the stock one)');
      else assert.equal(r.success, false, 'no IGES reader in lite/');
    });
  }
}

done();
