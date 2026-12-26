#!/usr/bin/env node
// The STEP + BREP converter in two parts (occt-progress/split-cold.py): occt-import-js.wasm, the
// functions conversions run, and occt-cold.wasm, the rest, read when one of them is called.
//  - the sample and the primer STEP convert with no second part beside the converter, called as the page
//    calls it
//  - a function of the second part (the side tables' check calls some) answers as it should
//  - one called with no second part, one cut short, or another build's: the module stops, saying so
//    in the words js/step-worker.js knows; never a result without it
//  - no function's name is left in either part
//
// Each case runs in a child process (a module that stopped is done for). The converters are
// CADV_OCCT_LITE=<dir>, or the staged vendor/occt-import-js/lite and lite/mt; one in one part is skipped.
//
//   node tests/test-cold-part.mjs   (exit 0 = all pass)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const HERE = dirname(SELF);
const VENDOR = join(HERE, '..', 'vendor', 'occt-import-js');

// --- the child: one case against the converter in DIR, its result as JSON on stdout ---
if (process.argv[2] === '--child') {
  const [, , , mode, dir] = process.argv;
  if (typeof globalThis.navigator === 'undefined') globalThis.navigator = { hardwareConcurrency: availableParallelism() };
  const errors = [];
  let told = 0;
  const { DEFAULT_TESSELLATION } = await import('../js/cadmesh.js');
  const occt = await createRequire(import.meta.url)(join(dir, 'occt-import-js.js'))({
    locateFile: (p) => join(dir, p),
    printErr: (s) => errors.push(String(s)),
    onProgress: () => { told++; },
  });
  let out;
  try {
    if (mode === 'check') out = { check: occt.SideTablesCheck() };
    else {
      out = { meshes: [] };
      // (as js/step-worker.js calls it, with settings and a progress callback, then without settings: called
      // without them alone, this passed while every first conversion in the browser read the second part)
      for (const [f, tess] of [['sample-case.stp', DEFAULT_TESSELLATION], ['prime.stp', DEFAULT_TESSELLATION],
        ['sample-case.stp', DEFAULT_TESSELLATION], ['sample-case.stp', null]]) {
        const r = occt.ReadFile('step', new Uint8Array(readFileSync(join(HERE, '..', 'samples', f))), tess);
        out.meshes.push(r.success ? r.meshes.length : -1);
      }
      out.told = told;
    }
  } catch (e) {
    out = { threw: String(e && e.message ? e.message : e) };
  }
  process.stdout.write(JSON.stringify({ ...out, errors }) + '\n', () => process.exit(0));
  await new Promise(() => {});
}

const { test, skip, done } = await import('./harness.mjs');

function child(mode, dir) {
  const r = spawnSync(process.execPath, [SELF, '--child', mode, dir], { encoding: 'utf8', timeout: 300000 });
  let out = null;
  try { out = JSON.parse((r.stdout || '').trim().split('\n').pop()); } catch { /* a stopped module may end the child without its line */ }
  return { status: r.status, out, said: (r.stdout || '') + (r.stderr || '') + (out?.errors || []).join('\n') };
}

// a copy of the converter with its second part as given: 'same', 'none', 'cut' or 'other'; run, then removed
function copied(DIR, second, fn) {
  const d = mkdtempSync(join(tmpdir(), 'cadv-cold-'));
  try {
    for (const f of ['occt-import-js.js', 'occt-import-js.wasm', 'occt-tables.bin']) copyFileSync(join(DIR, f), join(d, f));
    writeFileSync(join(d, 'package.json'), '{ "type": "commonjs" }');
    if (second !== 'none') {
      let b = readFileSync(join(DIR, 'occt-cold.wasm'));
      if (second === 'cut') b = b.subarray(0, b.length >> 1);
      else if (second === 'other') b[b.length - 1] ^= 1; // (the name of the first part it goes with ends it)
      writeFileSync(join(d, 'occt-cold.wasm'), b);
    }
    return fn(d);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}

const dirs = process.env.CADV_OCCT_LITE ? [process.env.CADV_OCCT_LITE] : [join(VENDOR, 'lite'), join(VENDOR, 'lite', 'mt')];
for (const DIR of dirs) {
  const name = DIR.split('/').slice(-2).join('/');
  if (!existsSync(join(DIR, 'occt-cold.wasm'))) { skip(name, 'no converter in two parts there (fetch-deps.sh, or CADV_OCCT_LITE=<dir>)'); continue; }

  await test(`${name}: the sample and the primer convert with no second part there, again and again`, () => {
    const whole = copied(DIR, 'same', (d) => child('convert', d));
    const first = copied(DIR, 'none', (d) => child('convert', d));
    assert.ok(whole.out?.meshes?.every((n) => n > 0), whole.said);
    assert.ok(whole.out.told > 0, 'the progress was told');
    assert.deepEqual(first.out?.meshes, whole.out.meshes, first.said);
    assert.doesNotMatch(first.said, /occt-cold/);
  });

  await test(`${name}: the second part's functions answer`, () => {
    const r = copied(DIR, 'same', (d) => child('check', d));
    assert.equal(r.out?.check?.vbernsteinLast, 0.941545833904841, r.said);
    assert.equal(r.out.check.fromSjis, 0x3042, 'SJIS 82A0 is あ');
  });

  await test(`${name}: a function of a second part that is missing, cut short or another build's stops the converter, in words the page knows`, () => {
    const known = /if \(\/(\^occt-.+?)\/\.test\(t\)\) partLost = true/.exec(readFileSync(join(HERE, '..', 'js', 'step-worker.js'), 'utf8'))?.[1];
    assert.ok(known, 'step-worker.js partLost in its known form');
    for (const second of ['none', 'cut', 'other']) {
      const r = copied(DIR, second, (d) => child('check', d));
      assert.ok(!r.out?.check, `${second}: no answer without the second part`);
      assert.match(r.said, new RegExp(known, 'm'), second);
      assert.match(r.said, /occt-cold\.wasm could not be read/, second);
      if (second === 'other') assert.match(r.said, /another build's/);
    }
  });

  await test(`${name}: neither part has its functions' names`, () => {
    for (const f of ['occt-import-js.wasm', 'occt-cold.wasm']) {
      const m = new WebAssembly.Module(readFileSync(join(DIR, f)));
      assert.equal(WebAssembly.Module.customSections(m, 'name').length, 0, f);
    }
  });
}

done();
