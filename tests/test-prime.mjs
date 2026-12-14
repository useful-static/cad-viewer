#!/usr/bin/env node
// The primed converter (lever 37, js/step-worker.js prime): a converter that has already converted
// the prime's small STEP (PRIME_FILE) converts the next file exactly as a fresh one does.
//  - the sample STEP converted after the prime: the same bodies, points, normals, triangles and
//    colours as in a module that converted nothing before it
//  - the prime's file is the one the worker fetches, and the public site carries it (export-public.py)
// The converter is CADV_OCCT=<dir> (an occt-progress build) or the staged vendor/occt-import-js.
//
//   node tests/test-prime.mjs   (exit 0 = all pass)
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, skip, done } from './harness.mjs';
import { DEFAULT_TESSELLATION } from '../js/cadmesh.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const CV = join(HERE, '..');
const OCCT = process.env.CADV_OCCT || join(CV, 'vendor', 'occt-import-js');

const worker = readFileSync(join(CV, 'js', 'step-worker.js'), 'utf8');
const primeRel = /const PRIME_FILE = '\.\.\/(.+?)';/.exec(worker)?.[1];
// (the public repo leaves models/ out: the prime's file must be one it serves)
await test('the prime\'s file is outside models/', () => assert.ok(primeRel && !primeRel.startsWith('models/'), primeRel));

await test('the prime\'s file: in the repo, and on the public site', () => {
  assert.ok(primeRel, 'step-worker.js PRIME_FILE in its known form');
  assert.ok(existsSync(join(CV, primeRel)), primeRel);
  assert.ok(readFileSync(join(CV, 'export-public.py'), 'utf8').includes(`'${primeRel}'`), 'export-public.py FILES');
});

// a conversion's result as the bytes that make the model
const digest = (r) => JSON.stringify(r.meshes.map((m) => [m.name, m.color, m.brep_faces,
  Array.from(m.attributes.position.array), Array.from(m.attributes.normal?.array || []), Array.from(m.index.array)]));

if (!existsSync(join(OCCT, 'occt-import-js.js'))) {
  skip('primed conversion', `no converter at ${OCCT} (fetch-deps.sh, or CADV_OCCT=<dir>)`);
} else if (primeRel) {
  if (typeof globalThis.navigator === 'undefined') globalThis.navigator = { hardwareConcurrency: availableParallelism() };
  const load = () => createRequire(import.meta.url)(join(OCCT, 'occt-import-js.js'))({ locateFile: (f) => join(OCCT, f), print: () => {} });
  const sample = () => new Uint8Array(readFileSync(join(CV, 'samples', 'sample-case.stp')));
  const fresh = await load();
  const a = fresh.ReadFile('step', sample(), DEFAULT_TESSELLATION);
  // (a second module of the same script: the first is the one already run)
  delete createRequire(import.meta.url).cache[join(OCCT, 'occt-import-js.js')];
  const primed = await load();
  const p = primed.ReadFile('step', new Uint8Array(readFileSync(join(CV, primeRel))), DEFAULT_TESSELLATION);
  const b = primed.ReadFile('step', sample(), DEFAULT_TESSELLATION);

  await test('the prime converts, and the sample after it is what a fresh converter makes of it', () => {
    assert.equal(p.success, true, 'the prime');
    assert.equal(a.success, true);
    assert.equal(b.success, true);
    assert.equal(b.meshes.length, a.meshes.length);
    assert.ok(digest(a) === digest(b), 'the same bodies, points, normals, triangles and colours');
  });
}
done();
