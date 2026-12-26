#!/usr/bin/env node
// sw.js itself, run in a stand-in service worker world (its caches, its clients, the network), for
// what a deploy does to the pages open:
//  - a checkout's copy (BUILD 'dev') is network first: the server's file, the cache only offline
//  - a deployed build is cache first: a second visit's files come from its cache, no request
//  - a deploy while a page is open: that page, and a worker it starts after, keep the build it began
//    with; a page opened after it has the new build's every file, never one of each
//  - the old build's cache goes once no open page began on it; the converter's (vendor/) stays
//  - offline, a build's page still opens
//
//   node tests/test-sw-cache.mjs   (exit 0 = all pass)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, done } from './harness.mjs';

// (SW_SRC=<file>: another sw.js run in its place -- a mutant, to see these arms fail)
const SRC = readFileSync(process.env.SW_SRC || new URL('../sw.js', import.meta.url), 'utf8');
const BASE = 'https://cad.example/';

// a response that came through a redirect, its copies too
class Redirected extends Response {
  get redirected() { return true; }
  clone() { const c = super.clone(); Object.defineProperty(c, 'redirected', { value: true }); return c; }
}

// the world: one origin's caches and open pages, and a server whose files name the build it serves
function world() {
  const stores = new Map(); // cache name -> Map(url -> Response)
  const keyOf = (k) => (typeof k === 'string' ? new URL(k, BASE).href : k.url);
  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const m = stores.get(name);
      return {
        async match(k) { const r = m.get(keyOf(k)); return r ? r.clone() : undefined; },
        async put(k, r) { m.set(keyOf(k), r); },
        async delete(k) { return m.delete(keyOf(k)); },
        async keys() { return [...m.keys()].map((url) => ({ url })); },
        async addAll(reqs) { for (const q of reqs) { const r = await net.fetch(q); if (!r.ok) throw new Error('addAll'); m.set(keyOf(q), r); } },
      };
    },
    async keys() { return [...stores.keys()]; },
    async delete(name) { return stores.delete(name); },
    async match(k) { for (const m of stores.values()) { const r = m.get(keyOf(k)); if (r) return r.clone(); } return undefined; },
  };
  const net = {
    build: 'A', online: true, asked: [], now: 1e12,
    async fetch(q) {
      const url = typeof q === 'string' ? new URL(q, BASE).href : q.url;
      if (!net.online) throw new TypeError('Failed to fetch');
      net.asked.push(new URL(url).pathname.slice(1));
      // (the converter is the same in every build: a deploy of the page does not change it)
      const p = new URL(url).pathname.slice(1);
      // (the host answers index.html and check.html with a redirect to ./ and check, followed: the
      // response is marked redirected -- kept so, it answered the next visit's page, which a browser
      // refuses, live 2026-12-13)
      // (a navigation passed through is the browser's to follow -- its redirect mode is manual -- so
      // only a fetch the worker makes itself comes back followed)
      if ((p === 'index.html' || p === 'check.html') && q.mode !== 'navigate') return new Redirected(`${net.build}:${p}`, { status: 200 });
      // (./ is the page itself, the body index.html's redirect ends at)
      return new Response(p.startsWith('vendor/') ? `converter:${p}` : `${net.build}:${p || 'index.html'}`, { status: 200 });
    },
  };
  const open = new Set(); // ids of the pages and workers open
  class Req {
    constructor(u, o = {}) {
      this.url = typeof u === 'string' || u instanceof URL ? new URL(String(u), BASE).href : u.url;
      this.method = 'GET'; this.mode = o.mode || 'cors'; this.cache = o.cache || 'default'; this.destination = o.destination || '';
    }
  }
  // one worker, as the browser runs a sw.js: its build stamped in as build-site.sh --serve does
  function worker(build) {
    const on = {};
    const self = {
      location: new URL(`${BASE}sw.js`),
      addEventListener: (t, f) => { on[t] = f; },
      skipWaiting: async () => {},
      clients: { matchAll: async () => [...open].map((id) => ({ id })), claim: async () => {} },
    };
    const src = build === 'dev' ? SRC : SRC.replace("const BUILD = 'dev';", `const BUILD = '${build}';`);
    assert.ok(build === 'dev' || src !== SRC, 'sw.js has the line build-site.sh stamps');
    // (its clock the world's: a pin is kept a minute before its page is listed)
    const clock = { now: () => net.now };
    new Function('self', 'caches', 'fetch', 'Request', 'Response', 'Date', src)(self, caches, net.fetch, Req, Response, clock);
    const life = async (type) => { const w = []; on[type]({ waitUntil: (p) => w.push(p) }); await Promise.all(w); };
    // a request as the browser hands it to the worker -> the body's text
    const get = async (path, { client = '', becomes = '', mode = 'cors', destination = '' } = {}) => {
      const w = [];
      let answer = null;
      on.fetch({ request: new Req(path, { mode, destination }), clientId: client, resultingClientId: becomes, respondWith: (p) => { answer = p; }, waitUntil: (p) => w.push(p) });
      assert.ok(answer, `${path}: answered by the worker`);
      const res = await answer;
      // (a browser refuses a redirected response for a navigation: the page does not open)
      if (mode === 'navigate') assert.equal(res.redirected, false, `${path}: a page answered with a redirected response`);
      const text = await res.text();
      await Promise.all(w);
      return text;
    };
    return { install: () => life('install'), activate: () => life('activate'), get };
  }
  // a page opened: its navigation, then the files it loads
  // (listed among the clients only once its navigation is answered, as Chromium lists it: a pin
  // dropped for its page being unlisted then was the page left unpinned)
  const visit = async (w, id, files) => {
    const page = await w.get('index.html?src=x.stp', { becomes: id, mode: 'navigate', destination: 'document' });
    open.add(id);
    const got = [page];
    for (const f of files) got.push(await w.get(f, { client: id }));
    return got;
  };
  return { stores, net, open, worker, visit };
}

await test('a checkout\'s copy (BUILD \'dev\') is network first: the server\'s file each time, the kept one offline', async () => {
  const W = world(), w = W.worker('dev');
  await w.install(); await w.activate();
  W.net.asked = [];
  assert.deepEqual(await W.visit(w, 'p1', ['js/main.js']), ['A:index.html', 'A:js/main.js']);
  assert.deepEqual(W.net.asked, ['index.html', 'js/main.js'], 'both asked of the server');
  W.net.build = 'B';
  assert.equal(await w.get('js/main.js', { client: 'p1' }), 'B:js/main.js', 'a newer file at once');
  W.net.online = false;
  assert.equal(await w.get('js/main.js', { client: 'p1' }), 'B:js/main.js', 'offline: the kept copy');
});

await test('the install asks for no file twice, the page once as ./, and the page then opens offline by either address', async () => {
  const W = world(), w = W.worker('A1');
  await w.install(); await w.activate();
  assert.deepEqual(W.net.asked.filter((p) => p === '' || p === 'index.html'), [''], 'the page, once, by the address that is not a redirect');
  assert.equal(new Set(W.net.asked).size, W.net.asked.length, 'no file twice');
  W.net.online = false;
  for (const at of ['./', './?sample=1', 'index.html']) assert.equal(await w.get(at, { becomes: at, mode: 'navigate', destination: 'document' }), 'A:index.html', at);
});

await test('a deployed build is cache first: a second visit asks the server for none of the app\'s files', async () => {
  const W = world(), w = W.worker('A1');
  await w.install(); await w.activate();
  W.net.asked = [];
  assert.deepEqual(await W.visit(w, 'p1', ['js/main.js', 'js/early.js', 'theme.js']), ['A:index.html', 'A:js/main.js', 'A:js/early.js', 'A:theme.js']);
  assert.deepEqual(W.net.asked, [], 'every file from the build\'s cache');
  W.net.online = false;
  assert.deepEqual(await W.visit(w, 'p2', ['js/main.js']), ['A:index.html', 'A:js/main.js'], 'offline: the page opens');
});

await test('a deploy while a page is open: the page, and a worker it starts, keep their build; a page opened after has the new one\'s every file', async () => {
  const W = world();
  const a = W.worker('A1');
  await a.install(); await a.activate();
  await W.visit(a, 'p1', ['js/main.js']);
  // the deploy: the server has build B, the browser finds the new sw.js and installs it whole
  W.net.build = 'B';
  const b = W.worker('B1');
  await b.install(); await b.activate();
  assert.equal(await b.get('js/measure-ui.js', { client: 'p1' }), 'A:js/measure-ui.js', 'the open page\'s later module: its own build\'s');
  // a worker the old page starts after the deploy, and the module that worker imports
  assert.equal(await b.get('js/step-worker.js', { client: 'p1', becomes: 'w1', destination: 'worker' }), 'A:js/step-worker.js');
  W.open.add('w1');
  assert.equal(await b.get('js/step-text.js', { client: 'w1' }), 'A:js/step-text.js', 'the worker\'s own import: the page\'s build');
  W.net.asked = [];
  assert.deepEqual(await W.visit(b, 'p2', ['js/main.js', 'js/measure-ui.js']), ['B:index.html', 'B:js/main.js', 'B:js/measure-ui.js'], 'a new page: the new build alone');
  assert.deepEqual(W.net.asked, [], 'from the cache the install filled');
  assert.equal(await b.get('js/main.js', { client: 'p1' }), 'A:js/main.js', 'the old page still on its build');
});

await test('the old build\'s cache goes once no open page began on it; the converter\'s stays across builds', async () => {
  const W = world();
  const a = W.worker('A1');
  await a.install(); await a.activate();
  await W.visit(a, 'p1', []);
  assert.equal(await a.get('vendor/occt.wasm', { client: 'p1' }), 'converter:vendor/occt.wasm');
  W.net.build = 'B';
  const b = W.worker('B1');
  await b.install(); await b.activate();
  const builds = () => [...W.stores.keys()].filter((k) => k.startsWith('cadv-app-')).map((k) => k.split('-')[2]).sort();
  assert.deepEqual(builds(), ['A1', 'B1'], 'kept for the page still open on it');
  W.open.delete('p1');
  W.net.now += 61e3; // (past a pin's minute: p1 is closed, not just not yet listed)
  await W.visit(b, 'p2', []);
  assert.deepEqual(builds(), ['B1'], 'gone with the last page on it');
  W.net.online = false;
  assert.equal(await b.get('vendor/occt.wasm', { client: 'p2' }), 'converter:vendor/occt.wasm', 'the converter, kept across the build, offline');
});

await test('a language\'s strings (not kept at install) are fetched once into the build\'s cache, never into an older build\'s', async () => {
  const W = world();
  const a = W.worker('A1');
  await a.install(); await a.activate();
  await W.visit(a, 'p1', []);
  W.net.build = 'B';
  const b = W.worker('B1');
  await b.install(); await b.activate();
  await W.visit(b, 'p2', []);
  W.net.asked = [];
  assert.equal(await b.get('i18n/de.json', { client: 'p2' }), 'B:i18n/de.json');
  assert.equal(await b.get('i18n/de.json', { client: 'p2' }), 'B:i18n/de.json');
  assert.deepEqual(W.net.asked, ['i18n/de.json'], 'once');
  assert.equal(await b.get('i18n/fr.json', { client: 'p1' }), 'B:i18n/fr.json', 'the old page: the server\'s (no older copy to give)');
  const old = W.stores.get([...W.stores.keys()].find((k) => k.startsWith('cadv-app-A1')));
  assert.ok(![...old.keys()].some((u) => u.endsWith('i18n/fr.json')), 'not put into the old build\'s cache');
});

await test('vendor/occt-import-js/VERSION is cache-first per build (no warm STEP network round-trip)', async () => {
  const W = world();
  const a = W.worker('A1');
  await a.install(); await a.activate();
  await W.visit(a, 'p1', []);
  W.net.asked = [];
  assert.equal(await a.get('vendor/occt-import-js/VERSION', { client: 'p1' }), 'converter:vendor/occt-import-js/VERSION');
  assert.equal(await a.get('vendor/occt-import-js/VERSION', { client: 'p1' }), 'converter:vendor/occt-import-js/VERSION');
  assert.deepEqual(W.net.asked, ['vendor/occt-import-js/VERSION'], 'fetched once per build, then from build cache');
  // a new build fetches its own VERSION once
  W.net.build = 'B';
  const b = W.worker('B1');
  await b.install(); await b.activate();
  await W.visit(b, 'p2', []);
  W.net.asked = [];
  assert.equal(await b.get('vendor/occt-import-js/VERSION', { client: 'p2' }), 'converter:vendor/occt-import-js/VERSION');
  assert.equal(await b.get('vendor/occt-import-js/VERSION', { client: 'p2' }), 'converter:vendor/occt-import-js/VERSION');
  assert.deepEqual(W.net.asked, ['vendor/occt-import-js/VERSION'], 'new build fetches VERSION once');
});

done();
