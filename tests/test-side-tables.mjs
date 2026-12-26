#!/usr/bin/env node
// The converter's side tables (occt-tables.bin, occt-progress/side-tables.py): OpenCascade's
// largest constant tables, read from beside the .wasm the first time one is used.
//  - each table read through the code that uses it (SideTablesCheck): VBernstein's first and last
//    values, an AdvApp2Var block's and the Jacobi weights' are the file's own doubles (and the
//    sources' literals), and the four code pages give the code points they define
//  - a conversion needs no side file: with none beside the converter, the sample STEP converts
//  - a table wanted with no side file, or a side file one byte off: the module refuses, saying why
//
// Each case runs in a child process (a refused file aborts the module). The converter is
// CADV_OCCT=<dir> (an occt-progress build) or the staged vendor/occt-import-js; one built before
// the side tables (no SideTablesCheck) is skipped.
//
//   node tests/test-side-tables.mjs   (exit 0 = all pass)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SELF = fileURLToPath(import.meta.url);

// --- the child: one case against the converter in DIR, its result as JSON on stdout ---
if (process.argv[2] === '--child') {
  const [, , , mode, dir] = process.argv;
  if (typeof globalThis.navigator === 'undefined') globalThis.navigator = { hardwareConcurrency: availableParallelism() };
  const errors = [];
  const occt = await createRequire(import.meta.url)(join(dir, 'occt-import-js.js'))({
    locateFile: (p) => join(dir, p),
    printErr: (s) => errors.push(String(s)),
  });
  let out;
  try {
    if (mode === 'has-check') out = { has: typeof occt.SideTablesCheck === 'function' };
    else if (mode === 'check') out = { check: occt.SideTablesCheck() };
    else if (mode === 'convert') {
      const r = occt.ReadFile('step', new Uint8Array(readFileSync(join(HERE, '..', 'samples', 'sample-case.stp'))), null);
      out = { success: r.success, meshes: r.meshes.length };
    }
  } catch (e) {
    out = { threw: String(e && e.message ? e.message : e) };
  }
  process.stdout.write(JSON.stringify({ ...out, errors }) + '\n');
  process.exit(0);
}

const { test, skip, done } = await import('./harness.mjs');
const OCCT = process.env.CADV_OCCT || join(HERE, '..', 'vendor', 'occt-import-js');

function child(mode, dir) {
  const r = spawnSync(process.execPath, [SELF, '--child', mode, dir], { encoding: 'utf8', timeout: 300000 });
  const line = (r.stdout || '').trim().split('\n').pop();
  let parsed = null;
  try { parsed = JSON.parse(line); } catch { /* an aborted module ends the child without its line */ }
  return { status: r.status, out: parsed, stderr: r.stderr || '', stdout: r.stdout || '' };
}

// a copy of the converter (js + wasm), with the side file as given: 'none', 'same', or 'flipped'
function copyWith(tables) {
  const d = mkdtempSync(join(tmpdir(), 'cadv-side-'));
  for (const f of ['occt-import-js.js', 'occt-import-js.wasm', 'occt-cold.wasm']) if (existsSync(join(OCCT, f))) copyFileSync(join(OCCT, f), join(d, f));
  writeFileSync(join(d, 'package.json'), '{ "type": "commonjs" }');
  if (tables !== 'none') {
    const b = readFileSync(join(OCCT, 'occt-tables.bin'));
    if (tables === 'flipped') b[b.length - 1] ^= 1;
    writeFileSync(join(d, 'occt-tables.bin'), b);
  }
  return d;
}

const present = existsSync(join(OCCT, 'occt-import-js.js'));
const has = present && child('has-check', OCCT).out?.has === true;
if (!present) skip('side tables', `no converter at ${OCCT} (fetch-deps.sh, or CADV_OCCT=<dir>)`);
else if (!has) skip('side tables', `${OCCT}: a converter built before the side tables (no SideTablesCheck)`);
else {
  const bin = readFileSync(join(OCCT, 'occt-tables.bin'));
  // the k-th double of the payload (after the 16-byte header); the tables in side-tables.py's order
  const vb = (k) => bin.readDoubleLE(16 + 8 * k);
  // where each double table starts, in doubles: VBMatrix, the AdvApp2Var blocks, the Jacobi tables
  const start = {};
  let at = 0;
  for (const [name, n] of [['VBMatrix', 105000], ['mlgdrtl', 1891], ['mmjcobi', 7936],
    ['mmapgss', 5069], ['mmapgs0', 4810], ['mmapgs1', 4551], ['mmapgs2', 4292], ['TransMatrix_C0', 992],
    ['TransMatrix_C1', 992], ['TransMatrix_C2', 992], ['WeightsDB_C0', 4761], ['WeightsDB_C1', 4505],
    ['WeightsDB_C2', 4249], ['WeightsDB0_C0', 49], ['WeightsDB0_C1', 46], ['WeightsDB0_C2', 43]]) {
    start[name] = at;
    at += n;
  }
  // the code pages: 4 + 1 + 1 tables of 2, 4 and 2 bytes after the doubles
  const codePageBytes = 4 * 65536 * 2 + 19782 * 4 + 23940 * 2;

  await test('each table read through its code: the file\'s values and the code pages\' code points', () => {
    const r = child('check', OCCT);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.out && r.out.check, r.stdout + r.stderr);
    const c = r.out.check;
    assert.equal(c.vbernsteinFirst, vb(104376));
    assert.equal(c.vbernsteinLast, vb(104999));
    assert.equal(c.vbernsteinLast, 0.941545833904841);
    // each read through its own code, and compared with the file and the OpenCascade source's literal
    assert.equal(c.advMmjcobiFirst, vb(start.mmjcobi));
    assert.equal(c.advMmjcobiFirst, Number('.70710678118654752440084436210485'));
    assert.equal(c.jacobiWeight, vb(start.WeightsDB_C0), 'Weights (8): WeightsDB_C0[0] at (1, 0)');
    assert.equal(c.jacobiWeight, Number('0.339350899760562168358542462460598e+00'));
    assert.equal(c.jacobiWeight0, vb(start.WeightsDB0_C0), 'Weights (15): WeightsDB0_C0[0] at (0, 0)');
    assert.equal(c.jacobiWeight0, Number('0.196145539320418982378623767812232e+00'));
    assert.equal(bin.length, 16 + 8 * at + codePageBytes, 'the file is the header, the doubles and the code pages');
    assert.equal(c.fromSjis, 0x3042, 'SJIS 82A0 is あ');
    assert.equal(c.fromGb, 0x554a, 'GB2312 B0A1 is 啊');
    assert.equal(c.fromBig5, 0x4e00, 'Big5 A440 is 一');
    assert.equal(c.fromGbk, 0x4e02, 'GBK 8140 is 丂');
    assert.equal(c.toSjis, 0x82a0);
    assert.equal(c.toGb, 0xb0a1);
  });

  await test('a conversion needs no side file: none beside the converter, the sample converts', () => {
    const d = copyWith('none');
    try {
      const r = child('convert', d);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual([r.out?.success, r.out?.meshes > 0], [true, true], r.stdout + r.stderr);
      assert.ok(!r.out.errors.some((e) => e.includes('occt-tables')), r.out.errors.join('\n'));
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  await test('a table wanted with no side file: refused, saying the file could not be read', () => {
    const d = copyWith('none');
    try {
      const r = child('check', d);
      assert.ok(!r.out?.check, 'no values without the file');
      const said = r.stdout + r.stderr + (r.out?.errors || []).join('\n');
      assert.match(said, /occt-tables\.bin could not be read/);
      // (the words js/step-worker.js knows it by: said to the visitor as a download that failed)
      const known = /if \(\/(\^occt-.+?)\/\.test\(t\)\) partLost = true/.exec(readFileSync(join(HERE, '..', 'js', 'step-worker.js'), 'utf8'))?.[1];
      assert.ok(known, 'step-worker.js partLost in its known form');
      assert.match(said, new RegExp(known, 'm'));
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  await test('a side file one byte off: refused, not used', () => {
    const d = copyWith('flipped');
    try {
      const r = child('check', d);
      assert.ok(!r.out?.check, 'no values from a wrong file');
      assert.match(r.stdout + r.stderr + (r.out?.errors || []).join('\n'), /not the one this build was made with/);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
}

done();
