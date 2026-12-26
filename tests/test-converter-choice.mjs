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

await test('the page\'s own download of the converter is said to the worker once, within a minute, never one the cache held or that failed; its megabytes while it comes (lever 109)', async () => {
  const url = '../js/converter-choice.js?fresh';
  const m = await import(url);
  const miss = (body) => async (u, init) => {
    if (init?.cache === 'only-if-cached') throw new TypeError('not cached');
    return body(u);
  };
  assert.equal(m.takeFresh(true, 'step'), false, 'nothing downloaded');
  assert.equal(m.converterComing(true, 'step'), '');
  // while it comes, and after
  let go;
  const gate = new Promise((r) => { go = r; });
  const p = m.warmConverter(true, miss((u) => new Response(new ReadableStream({
    async start(c) { c.enqueue(new Uint8Array(u.endsWith('.wasm') ? 1.5 * 2 ** 20 : 8)); await gate; c.close(); },
  }))), 'step');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(m.converterComing(true, 'brep'), '1.5', 'the same build for STEP and BREP');
  assert.equal(m.converterComing(true, 'iges'), '');
  assert.equal(m.takeFresh(false, 'step'), false, 'another build');
  assert.equal(m.takeFresh(true, 'step'), true);
  assert.equal(m.takeFresh(true, 'step'), false, 'once: a later conversion asks the server');
  go();
  await p;
  assert.equal(m.converterComing(true, 'step'), '', 'all come');
  // one the cache held: the server must be asked, a deploy may have come since
  await m.warmConverter(false, async () => ({ ok: true, body: { cancel: async () => {} } }), 'step');
  assert.equal(m.takeFresh(false, 'step'), false);
  // one that failed
  await assert.rejects(m.warmConverter(true, miss(() => new Response('no', { status: 503 })), 'iges'), /503/);
  assert.equal(m.takeFresh(true, 'iges'), false);
  // over a minute old
  await m.warmConverter(false, miss(() => new Response(new Uint8Array(4))), 'iges');
  const now = performance.now;
  try {
    const late = now.call(performance) + 60001;
    performance.now = () => late;
    assert.equal(m.takeFresh(false, 'iges'), false);
  } finally { performance.now = now; }
});

await test('the worker reads the page\'s own download as the browser holds it, fetches it where that fails, and says a download that cannot be had (lever 109)', async () => {
  const src = readFileSync(new URL('../js/step-worker.js', import.meta.url), 'utf8');
  const from = src.indexOf('async function loadConverter('), to = src.indexOf('\nonmessage = ');
  assert.ok(from > 0 && to > from, 'step-worker.js loadConverter, startModule in their known form');
  const load = async (fresh, answers) => {
    const asked = [], marks = [], posted = [];
    const fetch = async (u, init) => { asked.push(init?.cache || 'network'); return answers(init?.cache || 'network'); };
    const WebAssembly = { instantiateStreaming: async (r) => { const v = await r; if (!v.wasm) throw new TypeError('bad magic'); return { instance: `i-${v.wasm}`, module: `m-${v.wasm}` }; } };
    const self = { occtimportjs: (o) => (o.instantiateWasm
      ? new Promise((yes) => { assert.deepEqual(o.instantiateWasm({ a: 1 }, (i, m) => yes([i, m])), {}); }) : Promise.resolve('its own')) };
    const loadConverter = new Function('importScripts', 'fetch', 'WebAssembly', 'self', 'postMessage', 'post', 'unavailable', 'partLost', `${src.slice(from, to)}; return loadConverter;`)(
      () => {}, fetch, WebAssembly, self, (m) => posted.push(m.type), () => {}, () => new Error('converter unavailable: x'), false);
    const { starting } = await loadConverter('V/', (k) => marks.push(k), fresh);
    return { got: await starting.catch((e) => e.message), asked, marks, posted };
  };
  assert.deepEqual(await load(true, () => ({ wasm: 'page' })), { got: ['i-page', 'm-page'], asked: ['force-cache'], marks: ['script', 'wasm'], posted: ['loaded'] });
  assert.deepEqual(await load(true, (c) => (c === 'network' ? { wasm: 'net' } : {})), { got: ['i-net', 'm-net'], asked: ['force-cache', 'network'], marks: ['script', 'wasm'], posted: ['loaded'] });
  const lost = await load(true, () => { throw new TypeError('Failed to fetch'); });
  assert.equal(lost.got, 'converter unavailable: x');
  assert.deepEqual(lost.posted, []);
  // not the page's own: the cache asked, and the module's own fetch asks the server if it is still good
  const old = await load(false, () => ({ ok: true, body: { cancel: async () => {} } }));
  assert.deepEqual([old.got, old.asked], ['its own', ['only-if-cached']]);
});

await test('the multi-core build\'s threads start from the script in memory, told where its files are, and one that never comes is said, not waited for (2026-12-26)', async () => {
  const src = readFileSync(new URL('../js/step-worker.js', import.meta.url), 'utf8');
  const code = src.slice(src.indexOf('const THREAD_START'), src.indexOf('\nonmessage = '));
  assert.ok(code.includes('async function threadScript(') && code.includes('function startModule('), 'step-worker.js in its known form');
  const V = 'https://x.example/vendor/occt-import-js/lite/mt/';
  const TEXT = 'var isPthread = 1;\nisPthread && occtimportjs();\n\nif (0) 1;';
  // module: what occtimportjs answers, given its options
  const start = (module, { text = TEXT, vendor = V, instantiate = null } = {}) => {
    const asked = [], timers = [], cleared = [];
    let opts;
    const startModule = new Function('fetch', 'self', 'postMessage', 'unavailable', 'partLost', 'console', 'setTimeout', 'clearTimeout', `${code}; return startModule;`)(
      async (u, init) => { asked.push([u, init?.cache]); return new Response(text); }, { occtimportjs: (o) => { opts = o; return module(o); } }, () => {}, () => new Error('unavailable'), false,
      { error() {} }, (f, ms) => timers.push([f, ms]), (t) => cleared.push(t));
    const got = startModule(vendor, instantiate, null).then((v) => v, (e) => e.message);
    return { got, asked, timers, cleared, opts: () => opts };
  };
  const a = start(async () => 'on');
  assert.equal(await a.got, 'on');
  assert.deepEqual(a.asked, [[`${V}occt-import-js.js`, 'force-cache']], 'the browser\'s copy, the server not asked');
  assert.match(a.opts().mainScriptUrlOrBlob, /^blob:/);
  const { resolveObjectURL } = await import('node:buffer');
  const said = await resolveObjectURL(a.opts().mainScriptUrlOrBlob).text();
  // (run as a thread runs it: its files are the site's, not beside a blob: address)
  const where = new Function('occtimportjs', said.replace('var isPthread = 1;', 'var isPthread = 1; '));
  let file;
  where((o) => { file = o.locateFile('occt-cold.wasm'); });
  assert.equal(file, `${V}occt-cold.wasm`);
  assert.deepEqual(a.cleared, [1], 'started: its watch ended');
  // another build's script; the one-thread build, which has none
  const b = start(async () => 'on', { text: 'something else' });
  await b.got;
  assert.equal(b.opts().mainScriptUrlOrBlob, `${V}occt-import-js.js`);
  const c = start(async () => 'on', { vendor: V.replace('mt/', '') });
  await c.got;
  assert.deepEqual([c.asked, c.timers, c.opts().mainScriptUrlOrBlob], [[], [], undefined]);
  // a thread that never comes, one that fails
  const never = start(() => new Promise(() => {}));
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(never.timers[0][1], 30000);
  never.timers[0][0]();
  assert.equal(await never.got, 'the converter could not start its threads');
  const fails = start((o) => { o.printErr('worker sent an error! undefined:undefined: undefined'); return new Promise(() => {}); });
  assert.equal(await fails.got, 'the converter could not start its threads');
  // (while the WebAssembly still downloads, nothing is timed: a slow line is not a lost thread)
  let come;
  const slow = start((o) => new Promise((ok) => { o.instantiateWasm({}, () => ok('on')); }), { instantiate: () => new Promise((r) => { come = r; }) });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(slow.timers.length, 0);
  come({});
  assert.equal(await slow.got, 'on');
  assert.equal(slow.timers.length, 1);
  // the builds themselves, where staged: the statement is there, once
  for (const d of ['mt/', 'lite/mt/']) {
    let js;
    try { js = readFileSync(new URL(`../vendor/occt-import-js/${d}occt-import-js.js`, import.meta.url), 'utf8'); } catch { continue; }
    assert.equal(js.split('\nisPthread && occtimportjs();').length, 2, d);
  }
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
  assert.equal(main.match(/type === 'loaded'\) warmRest\(threads, format\)/g)?.length, 1);
});

// main.js's primed converter, its functions run as they are in a stand-in page
await test('a primed converter\'s rest: asked for once its first part has come, beside a model\'s own download only when the conversion takes it (lever 112)', () => {
  const main = readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
  const code = main.slice(main.indexOf('const PRIME_HOLD_MS'), main.indexOf('async function convert('));
  assert.ok(code.includes('function primeConverter(') && code.includes('const takePrimed'), 'main.js in its known form');
  const page = () => {
    const rests = [], workers = [];
    class Worker { constructor() { workers.push(this); } postMessage(m) { this.sent = m; } terminate() { this.ended = true; } }
    const api = new Function('Worker', 'URL', 'converterDir', 'warmRest', 'takeFresh', 'setTimeout', 'clearTimeout',
      `${code.replaceAll('import.meta.url', '"https://x.example/js/main.js"')}; return { primeConverter, takePrimed };`)(
      Worker, URL, (t, f) => `${f === 'iges' ? 'full' : 'lite'}${t ? '/mt' : ''}`, async (t, f) => { rests.push([t, f]); }, () => true, () => 1, () => {});
    return { ...api, rests, workers };
  };
  const loaded = (w) => w.onmessage({ data: { type: 'loaded' } });
  // reached for (Open, a drag): the rest at once
  const a = page();
  a.primeConverter(true);
  assert.deepEqual(a.workers[0].sent, { prime: true, threads: true, fresh: true });
  loaded(a.workers[0]);
  assert.deepEqual(a.rests, [[true, undefined]]);
  assert.equal(a.takePrimed(true, 'step'), a.workers[0]);
  assert.equal(a.rests.length, 1, 'not asked for again');
  // beside a model: when it is taken, and by no other build's conversion
  const b = page();
  b.primeConverter(true, true);
  b.primeConverter(true, true);
  assert.equal(b.workers.length, 1, 'one worker');
  loaded(b.workers[0]);
  assert.deepEqual(b.rests, []);
  assert.equal(b.takePrimed(false, 'step'), null);
  assert.equal(b.takePrimed(true, 'iges'), null);
  assert.deepEqual(b.rests, []);
  assert.equal(b.takePrimed(true, 'brep'), b.workers[0]);
  assert.deepEqual(b.rests, [[true, undefined]]);
  assert.equal(b.takePrimed(true, 'step'), null, 'taken once');
  // (taken before its first part has come: the conversion's own handler hears that, tessellate)
  const c = page();
  c.primeConverter(true, true);
  assert.equal(c.takePrimed(true, 'step').onmessage, null);
  assert.deepEqual(c.rests, []);
});

done();
