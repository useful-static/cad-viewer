#!/usr/bin/env node
// worker.js (cad.place's script for /vendor/*) against a stand-in assets binding, and
// brotli-wasm.mjs, which writes the .br files it serves:
//  - a .wasm asked for by a browser that accepts br: the stored .br, as stored, labelled br
//  - the side tables (.bin) the same, labelled octet-stream; another extension never
//  - no br accepted, no .br stored, another file, a POST: the static asset, untouched
//  - a conditional request answered 304 and a HEAD: no body, the same headers
//  - brotli-wasm.mjs: X.wasm.br / X.bin.br decompress to their files; anything else is refused
//
//   node tests/test-worker.mjs   (exit 0 = all pass)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import { test, done } from './harness.mjs';

// (WORKER_SRC=<file>: another worker.js in its place -- a mutant, to see these arms fail)
const { default: worker } = await import(process.env.WORKER_SRC || new URL('../worker.js', import.meta.url));
const BASE = 'https://cad.example';

// the assets binding: path -> body, an ETag each; If-None-Match on it answers 304
function assets(files) {
  const asked = [];
  return {
    asked,
    async fetch(req) {
      const p = new URL(req.url).pathname;
      asked.push(p);
      if (!(p in files)) return new Response('not found', { status: 404 });
      const etag = `"${p}"`;
      const h = { ETag: etag, 'Content-Type': p.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream', 'Content-Length': String(files[p].length) };
      if (req.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers: h });
      return new Response(req.method === 'HEAD' ? null : files[p], { status: 200, headers: h });
    },
  };
}
const FILES = {
  '/vendor/c.wasm': 'PLAIN', '/vendor/c.wasm.br': 'BROTLI', '/vendor/c.js': 'JS', '/vendor/n.wasm': 'NOBR',
  '/vendor/t.bin': 'TPLAIN', '/vendor/t.bin.br': 'TBROTLI', '/vendor/x.constructor': 'X', '/vendor/x.constructor.br': 'XBR',
};
const CHROME = 'gzip, deflate, br, zstd';
const get = (path, enc, init = {}) => new Request(BASE + path, { ...init, headers: { ...(enc ? { 'Accept-Encoding': enc } : {}), ...(init.headers || {}) } });

await test('a .wasm for a browser accepting br: the stored .br as stored, labelled br and wasm', async () => {
  const env = { ASSETS: assets(FILES) };
  const res = await worker.fetch(get('/vendor/c.wasm?v=1', CHROME), env);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'BROTLI');
  assert.equal(res.headers.get('content-encoding'), 'br');
  assert.equal(res.headers.get('content-type'), 'application/wasm');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('vary'), 'Accept-Encoding');
  assert.equal(res.headers.get('content-length'), null);
  assert.deepEqual(env.ASSETS.asked, ['/vendor/c.wasm.br']);
});

await test('the side tables (.bin): the stored .br, labelled br and octet-stream', async () => {
  const env = { ASSETS: assets(FILES) };
  const res = await worker.fetch(get('/vendor/t.bin', CHROME), env);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'TBROTLI');
  assert.equal(res.headers.get('content-encoding'), 'br');
  assert.equal(res.headers.get('content-type'), 'application/octet-stream');
  assert.deepEqual(env.ASSETS.asked, ['/vendor/t.bin.br']);
  const plain = await worker.fetch(get('/vendor/t.bin', 'gzip'), { ASSETS: assets(FILES) });
  assert.equal(await plain.text(), 'TPLAIN');
});

await test('another extension, even an Object property\'s name, is the static asset', async () => {
  const res = await worker.fetch(get('/vendor/x.constructor', CHROME), { ASSETS: assets(FILES) });
  assert.equal(await res.text(), 'X');
  assert.equal(res.headers.get('content-encoding'), null);
});

await test('br among others, in any case and with a q-value, counts; "brotli" or "xbr" does not', async () => {
  for (const [enc, want] of [['br', 'BROTLI'], ['BR;q=1.0, gzip', 'BROTLI'], ['gzip,br', 'BROTLI'], ['brotli', 'PLAIN'], ['xbr, gzip', 'PLAIN']]) {
    const res = await worker.fetch(get('/vendor/c.wasm', enc), { ASSETS: assets(FILES) });
    assert.equal(await res.text(), want, enc);
  }
});

await test('no br accepted, no .br stored, another file, a POST: the static asset itself', async () => {
  for (const [req, want] of [[get('/vendor/c.wasm', 'gzip, deflate'), 'PLAIN'], [get('/vendor/c.wasm', ''), 'PLAIN'],
    [get('/vendor/n.wasm', CHROME), 'NOBR'], [get('/vendor/c.js', CHROME), 'JS'],
    [get('/vendor/c.wasm', CHROME, { method: 'POST', body: 'x' }), 'PLAIN']]) {
    const res = await worker.fetch(req, { ASSETS: assets(FILES) });
    assert.equal(await res.text(), want, `${req.method} ${req.url} ${req.headers.get('accept-encoding')}`);
    assert.equal(res.headers.get('content-encoding'), null);
  }
});

await test('a revalidation the .br still matches: 304, no body, labelled br', async () => {
  const res = await worker.fetch(get('/vendor/c.wasm', CHROME, { headers: { 'If-None-Match': '"/vendor/c.wasm.br"' } }), { ASSETS: assets(FILES) });
  assert.equal(res.status, 304);
  assert.equal(res.body, null);
  assert.equal(res.headers.get('content-encoding'), 'br');
  assert.equal(res.headers.get('etag'), '"/vendor/c.wasm.br"');
});

await test('HEAD: the .br\'s headers, no body', async () => {
  const res = await worker.fetch(get('/vendor/c.wasm', CHROME, { method: 'HEAD' }), { ASSETS: assets(FILES) });
  assert.equal(res.status, 200);
  assert.equal(res.body, null);
  assert.equal(res.headers.get('content-encoding'), 'br');
});

await test('brotli-wasm.mjs: X.wasm.br and X.bin.br decompress to their files; another file is refused', () => {
  const d = mkdtempSync(join(tmpdir(), 'cadv-brotli-'));
  try {
    const w = join(d, 'm.wasm');
    const bytes = Buffer.concat([Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]), Buffer.alloc(200000, 'occt ')]);
    writeFileSync(w, bytes);
    const tool = new URL('../brotli-wasm.mjs', import.meta.url).pathname;
    const r = spawnSync(process.execPath, [tool, w], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const br = readFileSync(`${w}.br`);
    assert.ok(br.length < bytes.length / 10, `${br.length} bytes`);
    assert.equal(Buffer.compare(brotliDecompressSync(br), bytes), 0);
    const t = join(d, 'occt-tables.bin');
    const tb = Buffer.concat([Buffer.from('OCCTSIDE'), Buffer.alloc(100000, 7)]);
    writeFileSync(t, tb);
    const rt = spawnSync(process.execPath, [tool, t], { encoding: 'utf8' });
    assert.equal(rt.status, 0, rt.stderr);
    assert.equal(Buffer.compare(brotliDecompressSync(readFileSync(`${t}.br`)), tb), 0);
    writeFileSync(join(d, 'x.js'), '1');
    const bad = spawnSync(process.execPath, [tool, join(d, 'x.js')], { encoding: 'utf8' });
    assert.equal(bad.status, 2);
    assert.equal(existsSync(join(d, 'x.js.br')), false);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

done();
