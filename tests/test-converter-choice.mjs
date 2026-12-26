#!/usr/bin/env node
// Which converter build an import runs on (js/converter-choice.js), and the
// multi-core build's meshing forecast (js/import-progress.js):
//   node tests/test-converter-choice.mjs   (exit 0 = all pass)

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { browserEnv, converterDir, converterFiles, converterRest, useThreads, warmConverter, warmRest } from '../js/converter-choice.js';
import { THREADED_MESH, forecast } from '../js/import-progress.js';

import { test, done } from './harness.mjs';

const DESKTOP_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
const PHONE_UA = 'Mozilla/5.0 (Linux; Android 15; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36';
const IPAD_UA = 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const desk = { isolated: true, cores: 16, memoryGB: 8, ua: DESKTOP_UA, mobile: false };

test('a cross-origin-isolated desktop with 8 GB and 16 cores gets the multi-core build', () => {
  assert.equal(useThreads(desk), true);
});

test('never without cross-origin isolation (no SharedArrayBuffer)', () => {
  assert.equal(useThreads({ ...desk, isolated: false }), false);
});

test('never on fewer than 4 cores, or when the core count is unknown', () => {
  assert.equal(useThreads({ ...desk, cores: 2 }), false);
  assert.equal(useThreads({ ...desk, cores: undefined }), false);
  assert.equal(useThreads({ ...desk, cores: 4 }), true);
});

test('a browser that says under 8 GB keeps one thread, even on a desktop', () => {
  assert.equal(useThreads({ ...desk, memoryGB: 4 }), false);
});

test('never on a phone or tablet, even one that says 8 GB', () => {
  assert.equal(useThreads({ ...desk, ua: PHONE_UA, mobile: true }), false);
  assert.equal(useThreads({ ...desk, ua: IPAD_UA }), false);
  assert.equal(useThreads({ ...desk, mobile: true }), false, 'userAgentData.mobile alone');
});

test('an iPad whose Safari says "Macintosh" is told apart from a Mac by its touch points', () => {
  const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
  const safari = { ...desk, ua: MAC_UA, memoryGB: undefined, mobile: undefined };
  assert.equal(useThreads({ ...safari, touchPoints: 5 }), false, 'iPad');
  assert.equal(useThreads({ ...safari, touchPoints: 0 }), true, 'Mac');
});
// (r112 M converter-choice-O2) more than one touch point is an iPad: two is the first count that is
test('a "Macintosh" with 2 touch points is an iPad, with 1 a Mac (r112 M converter-choice-O2)', () => {
  const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
  const mac = { isolated: true, cores: 8, memoryGB: 16, ua: MAC_UA, mobile: false };
  assert.equal(useThreads({ ...mac, touchPoints: 2 }), false);
  assert.equal(useThreads({ ...mac, touchPoints: 1 }), true);
});

test('a desktop browser that does not say its memory (Firefox, Safari) gets it', () => {
  assert.equal(useThreads({ ...desk, memoryGB: undefined }), true);
});

test('browserEnv reads a page or worker global', () => {
  const g = { crossOriginIsolated: true,
    navigator: { hardwareConcurrency: 8, deviceMemory: 4, userAgent: 'x', userAgentData: { mobile: false }, maxTouchPoints: 0 } };
  assert.deepEqual(browserEnv(g), { isolated: true, cores: 8, memoryGB: 4, ua: 'x', mobile: false, touchPoints: 0 });
  assert.deepEqual(browserEnv({}),
    { isolated: false, cores: undefined, memoryGB: undefined, ua: undefined, mobile: undefined, touchPoints: undefined });
});

test('the multi-core forecast shortens meshing only', () => {
  const f = { bytes: 25.7e6, step: true, entities: 556028, bounds15: 300000 };
  const one = forecast(f), mt = forecast(f, true);
  assert.equal(mt.read, one.read);
  assert.equal(mt.transfer, one.transfer);
  assert.equal(mt.write, one.write);
  assert.ok(Math.abs(mt.mesh - one.mesh * THREADED_MESH) < 1e-9);
  const g = { bytes: 5e6, step: false };
  assert.ok(Math.abs(forecast(g, true).mesh - forecast(g).mesh * THREADED_MESH) < 1e-9, 'and for a file with only its size');
});

await test('the converter fetched ahead is the files step-worker.js loads, each build once, read to its end, a failure forgotten (live profile 2026-12-13)', async () => {
  const here = (p) => new URL(p, new URL('../js/', import.meta.url)).href;
  const files = (d) => [here(`../vendor/occt-import-js/${d}occt-import-js.js`), here(`../vendor/occt-import-js/${d}occt-import-js.wasm`)];
  // an IGES file on the full converter, every other format (and none yet) on the STEP + BREP one
  assert.deepEqual(converterFiles(true, 'iges'), files('mt/'));
  assert.deepEqual(converterFiles(false, 'iges'), files(''));
  assert.deepEqual(converterFiles(true, 'step'), files('lite/mt/'));
  assert.deepEqual(converterFiles(false, 'brep'), files('lite/'));
  assert.deepEqual(converterFiles(true), files('lite/mt/'));
  assert.deepEqual(converterFiles(false), files('lite/'));
  // (the worker's own rule, read from it, the same as converterDir for each case: the same directory and names)
  const worker = readFileSync(new URL('../js/step-worker.js', import.meta.url), 'utf8');
  const m = worker.match(/const vendorDir = \(threads, format\) => new URL\(`\.\.\/vendor\/occt-import-js\/\$\{(.*?)\}\$\{(.*?)\}`, self\.location\.href\)\.href;/);
  assert.ok(m, 'step-worker.js vendorDir in its known form');
  const workerDir = new Function('threads', 'format', `return \`\${${m[1]}}\${${m[2]}}\`;`);
  for (const t of [true, false]) {
    for (const f of ['step', 'iges', 'brep', undefined]) assert.equal(workerDir(t, f), converterDir(t, f), `threads ${t}, ${f}`);
  }
  assert.match(worker, /const VENDOR = vendorDir\(threads, format\);/);
  assert.match(worker, /importScripts\(`\$\{VENDOR\}occt-import-js\.js`\)/);
  assert.match(worker, /fetch\(`\$\{VENDOR\}occt-import-js\.wasm`\)/);
  const asked = [];
  let read = 0, fail = true;
  const fake = async (u, init) => {
    // (the cache asked first: this arm's has nothing)
    if (init?.cache === 'only-if-cached') { assert.equal(init.mode, 'same-origin'); throw new TypeError('not cached'); }
    asked.push(u.split('/').slice(-2).join('/'));
    if (fail) return new Response('no', { status: 503 });
    return new Response(new ReadableStream({ pull(c) { if (read++ < 3) c.enqueue(new Uint8Array(4)); else c.close(); } }));
  };
  await assert.rejects(warmConverter(true, fake), /503/);
  fail = false;
  await warmConverter(true, fake);
  await warmConverter(true, fake);
  assert.deepEqual(asked, ['mt/occt-import-js.js', 'mt/occt-import-js.wasm', 'mt/occt-import-js.js', 'mt/occt-import-js.wasm'], 'tried again after a failure, then once');
  // an IGES address warms the full converter, apart from the STEP + BREP one
  const iges = [];
  await warmConverter(true, async (u, init) => {
    if (init?.cache === 'only-if-cached') throw new TypeError('not cached');
    iges.push(new URL(u).pathname.split('/vendor/occt-import-js/')[1]);
    return new Response(new Uint8Array(4));
  }, 'iges');
  assert.deepEqual(iges, ['mt/occt-import-js.js', 'mt/occt-import-js.wasm']);
  assert.ok(read >= 3, 'the bodies read to their end');
  // a build the cache holds: asked of the cache, its body let go unread, nothing downloaded
  const seen = [];
  let cancelled = 0;
  const hit = async (u, init) => {
    seen.push(init?.cache || 'network');
    return { ok: true, body: { cancel: async () => { cancelled++; } } };
  };
  await warmConverter(false, hit);
  assert.deepEqual(seen, ['only-if-cached', 'only-if-cached']);
  assert.equal(cancelled, 2);
});

await test('the converter\'s rest is fetched once per build, after a failure again, never for an IGES file\'s whole converter', async () => {
  assert.equal(converterRest(true, 'iges'), null);
  assert.match(converterRest(true, 'step'), /\/vendor\/occt-import-js\/lite\/mt\/occt-cold\.wasm$/);
  assert.match(converterRest(false, undefined), /\/vendor\/occt-import-js\/lite\/occt-cold\.wasm$/);
  const asked = [];
  let fail = true;
  const fake = async (u, init) => {
    if (init?.cache === 'only-if-cached') throw new TypeError('not cached');
    asked.push(new URL(u).pathname.split('/vendor/occt-import-js/')[1]);
    return fail ? new Response('no', { status: 503 }) : new Response(new Uint8Array(4));
  };
  await warmRest(true, 'iges', fake);
  assert.deepEqual(asked, []);
  await assert.rejects(warmRest(true, 'step', fake), /503/);
  fail = false;
  await warmRest(true, 'step', fake);
  await warmRest(true, 'brep', fake);
  await warmRest(true, undefined, fake);
  assert.deepEqual(asked, ['lite/mt/occt-cold.wasm', 'lite/mt/occt-cold.wasm']);
  // the worker says when the first part has come, and the page asks for the rest then, for a file and a primer
  const worker = readFileSync(new URL('../js/step-worker.js', import.meta.url), 'utf8');
  assert.match(worker, /mark\('wasm'\);\n[^\n]*\n\s*postMessage\(\{ type: 'loaded' \}\);/);
  const main = readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
  assert.equal(main.match(/type === 'loaded'\) warmRest\(threads, (?:format|undefined)\)/g)?.length, 2);
});

done();
