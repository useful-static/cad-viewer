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
await test('t() fills its blanks in English and in a catalogue, where the translation puts them', async () => {
  const { t, setCatalogue } = await import('../js/lang.js');
  try {
    setCatalogue(null);
    assert.equal(t('{n} bodies', { n: '1,790' }), '1,790 bodies');
    assert.equal(t('Open…'), 'Open…');
    assert.equal(t('{n} of {m}', { n: 2 }), '2 of {m}'); // (a blank with no value stays, to be seen)
    setCatalogue({ '{n} bodies': '{n} 個のボディ', 'size ({unit})': '({unit}) Größe' });
    assert.equal(t('{n} bodies', { n: 3 }), '3 個のボディ');
    assert.equal(t('size ({unit})', { unit: 'mm' }), '(mm) Größe');
    assert.equal(t('not in it'), 'not in it');
    assert.equal(t('{n} bodies', { n: '$&' }), '$& 個のボディ'); // (a value is text, never a pattern)
  } finally { setCatalogue(null); }
});
await test('t() of a sentence the code built: matched to its key with blanks, its values carried over; else by " · " pieces', async () => {
  const { t, setCatalogue } = await import('../js/lang.js');
  try {
    setCatalogue({ '{n} parts selected': '{n} Teile ausgewählt', '{n} part selected': '{n} Teil ausgewählt', 'ready': 'bereit',
      'loading {file}': 'lade {file}', '{a} removed; {b} cleared': '{b} geleert; {a} entfernt', '{x}': 'never', 'at {x}': 'bei {x}' });
    assert.equal(t('3 parts selected'), '3 Teile ausgewählt');
    assert.equal(t('1 part selected'), '1 Teil ausgewählt');
    assert.equal(t('bolt removed; Measure cleared'), 'Measure geleert; bolt entfernt'); // (moved where the translation puts it)
    assert.equal(t('ready · loading plate.stp'), 'bereit · lade plate.stp'); // (piece by piece)
    assert.equal(t('ready · something new'), 'bereit · something new'); // (a piece with no key: English)
    assert.equal(t('nothing like it'), 'nothing like it');
    assert.equal(t('a'), 'a'); // (a key all blank matches nothing: too little fixed text)
    assert.equal(t('loading a $1 b.stp'), 'lade a $1 b.stp'); // (a value is text, never a pattern)
    setCatalogue(null);
    assert.equal(t('3 parts selected'), '3 parts selected');
  } finally { setCatalogue(null); }
});
test('every key the code looks up has its blanks in every catalogue', () => {
  const keys = Object.keys(JSON.parse(readFileSync(join(ROOT, 'i18n', 'strings.json'), 'utf8')));
  const blanks = (s) => (s.match(/\{\w+\}/g) || []).sort().join(' ');
  for (const f of ['de', 'ja', 'zh-Hans']) {
    const cat = JSON.parse(readFileSync(join(ROOT, 'i18n', `${f}.json`), 'utf8'));
    for (const k of keys) if (cat[k] !== undefined) assert.equal(blanks(cat[k]), blanks(k), `${f}: ${k}`);
  }
});

done();
