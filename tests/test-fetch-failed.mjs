#!/usr/bin/env node
// A blocked cross-origin read is a warning that names CORS and the remedy.
// A host that does not answer is not called a CORS failure.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, done } from './harness.mjs';

const src = readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
const at = src.indexOf('async function fetchFailedText(');
const body = src.slice(at, src.indexOf('\n}\n', at) + 2);
const fetchFailedText = new Function(`${body}; return fetchFailedText;`)();

globalThis.self = globalThis;
const saved = {
  location: globalThis.location,
  navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
  fetch: globalThis.fetch,
};
function setNav(onLine) {
  Object.defineProperty(globalThis, 'navigator', { value: { onLine }, configurable: true, writable: true });
}
function setIsolated(on) {
  Object.defineProperty(globalThis, 'crossOriginIsolated', { value: on, configurable: true });
}
function restore() {
  if (saved.location === undefined) delete globalThis.location;
  else globalThis.location = saved.location;
  if (saved.navigator) Object.defineProperty(globalThis, 'navigator', saved.navigator);
  globalThis.fetch = saved.fetch;
  setIsolated(false);
}

await test('an isolated page warns that CORS, a missing file, and no answer look the same', async () => {
  globalThis.location = { href: 'https://cad.place/', origin: 'https://cad.place' };
  setNav(true);
  setIsolated(true);
  let probed = false;
  globalThis.fetch = async () => { probed = true; return {}; };
  const text = await fetchFailedText('https://files.example/part.step', 'part.step', new TypeError('Failed to fetch'));
  assert.equal(probed, false);
  assert.match(text, /^could not download part\.step from files\.example: Warning:/);
  assert.match(text, /not there/);
  assert.match(text, /no CORS: files\.example must send Access-Control-Allow-Origin/);
  assert.match(text, /does not say which/);
  assert.match(text, /Download the file and drop it here\.$/);
  restore();
});

await test('a host that answers without CORS is a warning, and one that does not answer is not', async () => {
  globalThis.location = { href: 'https://cad.place/', origin: 'https://cad.place' };
  setNav(true);
  setIsolated(false);
  globalThis.fetch = async () => ({});
  const blocked = await fetchFailedText('https://files.example/part.step', 'part.step', new TypeError('Failed to fetch'));
  assert.match(blocked, /Warning: files\.example answered but would not let this page read the file/);
  assert.match(blocked, /no CORS: it must send Access-Control-Allow-Origin/);
  assert.match(blocked, /Download the file and drop it here\.$/);
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  const down = await fetchFailedText('http://127.0.0.1:9/part.stp', 'part.stp', new TypeError('Failed to fetch'));
  assert.match(down, /127\.0\.0\.1:9 did not answer/);
  assert.equal(down.includes('CORS'), false);
  assert.equal(down.includes('Warning'), false);
  restore();
});

await test('offline and this site are not CORS warnings', async () => {
  globalThis.location = { href: 'https://cad.place/viewer.html', origin: 'https://cad.place' };
  setIsolated(true);
  setNav(false);
  const off = await fetchFailedText('https://files.example/a.step', 'a.step', new TypeError('Failed to fetch'));
  assert.match(off, /this device is offline/);
  assert.equal(off.includes('CORS'), false);
  setNav(true);
  const own = await fetchFailedText('models/a.step', 'a.step', new TypeError('Failed to fetch'));
  assert.match(own, /this site did not answer/);
  assert.equal(own.includes('CORS'), false);
  const bad = await fetchFailedText('http://[', 'x', new TypeError('Failed to fetch'));
  assert.match(bad, /not a web address/);
  restore();
});

done();
