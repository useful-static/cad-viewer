#!/usr/bin/env node
// The service worker (sw.js) keeps, at install, the page and every module it can load: its APP_JS
// list against the files in js/ (a module missing from it is a dead page offline; a name not in
// js/ fails the install), and every module main.js imports reached from it.
//   node tests/test-sw.mjs   (exit 0 = all pass)

import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, skip, done } from './harness.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sw = readFileSync(join(root, 'sw.js'), 'utf8');
const m = /const APP_JS = \[([^\]]*)\]/.exec(sw);

test('APP_JS names exactly the files in js/', () => {
  assert.ok(m, 'APP_JS found in sw.js');
  const listed = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort();
  const files = readdirSync(join(root, 'js')).filter((f) => f.endsWith('.js')).sort();
  assert.deepEqual(listed, files);
});

test('every module reached from index.html by import is kept', () => {
  const listed = new Set([...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
  const seen = new Set();
  const visit = (f) => {
    if (seen.has(f)) return;
    seen.add(f);
    const src = readFileSync(join(root, 'js', f), 'utf8');
    // (static imports, dynamic import('./x.js'), workers and URLs)
    for (const x of src.matchAll(/(?:import|export)\s[^'"]*?from\s+['"]\.\/([\w.-]+\.js)['"]|(?:new (?:Worker|URL)|import)\(\s*['"]\.\/([\w.-]+\.js)['"]/g)) visit(x[1] || x[2]);
  };
  // the pages kept: index.html and check.html, and the scripts each loads
  for (const page of ['index.html', 'check.html']) {
    assert.ok(new RegExp(`'${page.replace('.', '\\.')}'`).test(sw), `${page} kept`);
    const html = readFileSync(join(root, page), 'utf8');
    for (const x of html.matchAll(/src="js\/([\w.-]+\.js)"|from '\.\/js\/([\w.-]+\.js)'/g)) visit(x[1] || x[2]);
  }
  assert.ok(seen.has('main.js') && seen.has('renderer-webgpu.js') && seen.size > 10, `reached ${seen.size}`);
  for (const f of seen) assert.ok(listed.has(f), `${f} is imported but not kept`);
});

test('every file of this site a page loads -- a script, a stylesheet, its icon, its manifest -- is kept', () => {
  // (theme.js was not: offline the page stopped at main.js's first use of Theme -- live check 2026-12-13)
  const shell = /const SHELL = \[([^\]]*?)\.\.\.APP_JS/s.exec(sw);
  assert.ok(shell, 'SHELL found in sw.js');
  const kept = new Set([...shell[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
  for (const page of ['index.html', 'check.html']) {
    const html = readFileSync(join(root, page), 'utf8');
    const tags = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"|<link\b[^>]*\bhref="([^"]+)"/g)].map((x) => x[1] || x[2]);
    const own = tags.filter((u) => !/^(?:[a-z]+:|\/\/|#)/i.test(u) && !u.startsWith('js/'));
    assert.ok(own.includes('theme.js'), `${page}: its own files found (${own})`);
    for (const u of own) assert.ok(kept.has(u), `${page} loads ${u}, which is not kept`);
  }
});

test('the service worker is registered once the start is over, never beside the first visit\'s downloads (live profile 2026-12-13)', () => {
  const main = readFileSync(join(root, 'js', 'main.js'), 'utf8');
  const reg = main.indexOf("navigator.serviceWorker.register('sw.js')");
  assert.ok(reg > 0, 'registered in main.js');
  assert.equal(main.split("navigator.serviceWorker.register(").length, 2, 'in one place');
  const wait = main.lastIndexOf('app.started.then(() => {', reg);
  assert.ok(wait > 0 && reg - wait < 200, 'inside app.started.then');
  // (resolved after startFromUrl, also when it throws, and when main() stops before it)
  assert.match(main, /try \{ await startFromUrl\(early\); \} finally \{ app\.startOver\(\); \}/);
  assert.match(main, /guard\(main\(\)\)\.finally\(\(\) => \{[^}]*app\.startOver\(\); \}\)/);
  assert.match(main, /app\.started = new Promise\(\(ok\) => \{ app\.startOver = ok; \}\);/);
});

// (the public copy itself carries no export-public.py: skipped there, said)
if (!existsSync(join(root, 'export-public.py'))) skip('export-public.py FILES holds every file in js/', 'no export-public.py here (the public copy)');
else test('export-public.py FILES holds every file in js/ (the public copy is built from it: a module missing there is a dead public page, r32 A7)', () => {
  const py = readFileSync(join(root, 'export-public.py'), 'utf8');
  const listed = new Set([...py.matchAll(/'js\/([\w.-]+\.js)'/g)].map((x) => x[1]));
  const files = readdirSync(join(root, 'js')).filter((f) => f.endsWith('.js'));
  const missing = files.filter((f) => !listed.has(f));
  assert.deepEqual(missing, []);
});

test('the cache name is made from the list (a client keeps an old cache until the name changes)', () => {
  assert.match(sw, /const CACHE = `cadv-app-\$\{\[\.\.\.SHELL\.join/);
});

done();
