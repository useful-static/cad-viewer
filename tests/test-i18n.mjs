#!/usr/bin/env node
// The interface's languages (README "Languages"): i18n/strings.json is the page's English as it is
// now (i18n-extract.py --check); the extractor's and translator's own rules pass their self-tests;
// no catalogue holds a defect (a lost tag, a changed number, a kept name translated --
// i18n-translate.py --check; a string not yet translated is not one: it shows English); and the
// Language menu offers exactly the languages the translator writes, each with its catalogue.
// The page applying them is the ui-checks `i18n` check.
//   node tests/test-i18n.mjs   (exit 0 = all pass)

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, skip, done } from './harness.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const py = (...a) => spawnSync('python3', a, { cwd: ROOT, encoding: 'utf8' });
// (the translator runs on our own model and stays out of the public export: its arms skip there)
const TRANSLATOR = existsSync(join(ROOT, 'i18n-translate.py'));

test('i18n/strings.json is the page\'s English as it is now', () => {
  const r = py('i18n-extract.py', '--check');
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
test('the extractor\'s and the translator\'s rules pass their self-tests', () => {
  for (const f of ['i18n-extract.py', ...(TRANSLATOR ? ['i18n-translate.py'] : [])]) {
    const r = py(f, '--self-test');
    assert.equal(r.status, 0, `${f}: ${r.stdout}${r.stderr}`);
  }
});
if (TRANSLATOR) {
  test('no catalogue holds a defect', () => {
    const r = py('i18n-translate.py', '--check');
    assert.equal(r.status, 0, r.stdout.split('\n').filter((l) => !/ of \d+ translated$/.test(l)).join('\n'));
  });
} else skip('no catalogue holds a defect', 'the translator is not in this copy');
test('the Language menu offers the translated languages, each with its catalogue', () => {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const menu = html.match(/<select id="lang"[^>]*>(.*?)<\/select>/s)[1];
  const offered = [...menu.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(offered[0], 'en');
  for (const c of offered.slice(1)) {
    const cat = JSON.parse(readFileSync(join(ROOT, 'i18n', `${c}.json`), 'utf8'));
    assert.ok(Object.keys(cat).length > 300, `i18n/${c}.json`);
  }
  if (TRANSLATOR) {
    const src = readFileSync(join(ROOT, 'i18n-translate.py'), 'utf8');
    const written = [...src.match(/LANGUAGE = \{(.*?)\n\}/s)[1].matchAll(/'([\w-]+)': '/g)].map((m) => m[1]);
    assert.deepEqual(offered.slice(1).sort(), written.sort());
  }
});

done();
