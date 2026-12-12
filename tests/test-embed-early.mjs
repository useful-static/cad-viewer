#!/usr/bin/env node
// The first paint, now the family's shared theme (useful-static/theme, vendored
// as theme.css + theme.js): index.html's one inline script sets only the embed's
// frame (html.embed + data-theme from ?embed=1&theme=, dark the default), and
// theme.js boots the standalone page theme (the saved cadv.theme, else the
// system) before paint. This checks the inline script against the CSP hash that
// allows it, theme.js's boot against stand-ins, and main.js's reading of both:
//   node tests/test-embed-early.mjs   (exit 0 = all pass)
//
// Must-fire arm: a changed script with the old hash is reported, so a pass
// is the hash matching, not the check being blind.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, done } from './harness.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');
const themejs = readFileSync(join(root, 'theme.js'), 'utf8');

const inlineScripts = (h) => [...h.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const cspHashes = (h) => {
  const csp = h.match(/http-equiv="Content-Security-Policy" content="([^"]*)"/)?.[1] || '';
  const src = csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src ')) || '';
  return [...src.matchAll(/'sha256-([^']+)'/g)].map((m) => m[1]);
};
const hashOf = (s) => createHash('sha256').update(s, 'utf8').digest('base64');
const unallowed = (h) => inlineScripts(h).filter((s) => !cspHashes(h).includes(hashOf(s)));

test('the page has exactly one inline script, and the CSP allows it by its hash', () => {
  assert.equal(inlineScripts(html).length, 1);
  assert.deepEqual(unallowed(html), []);
  // and no blanket allowance beside it
  assert.ok(!/script-src[^;]*'unsafe-inline'/.test(html));
});

test('must fire: an edited script with the old hash is refused', () => {
  const edited = html.replace(/<script>try\{/, '<script>try{void 0;');
  assert.equal(unallowed(edited).length, 1);
});

// the embed inline script, run against a stand-in document: the class it adds
// and the data-theme it sets (the host page's theme; dark the default)
function embedFor(search) {
  const classes = new Set(); const attrs = {};
  const document = { documentElement: { classList: { add: (c) => classes.add(c) },
    setAttribute: (k, v) => { attrs[k] = v; } } };
  const location = { search };
  new Function('document', 'location', 'URLSearchParams', inlineScripts(html)[0])(document, location, URLSearchParams);
  return { classes: [...classes].sort(), theme: attrs['data-theme'] ?? null, resolved: attrs['data-theme-resolved'] ?? null };
}

test('the embed frame: html.embed and the host theme (dark the default)', () => {
  assert.deepEqual(embedFor(''), { classes: [], theme: null, resolved: null });
  assert.deepEqual(embedFor('?src=x.cadmesh.gz'), { classes: [], theme: null, resolved: null });
  assert.deepEqual(embedFor('?theme=light'), { classes: [], theme: null, resolved: null }); // a theme is the frame's only
  assert.deepEqual(embedFor('?embed=1'), { classes: ['embed'], theme: 'dark', resolved: 'dark' });
  assert.deepEqual(embedFor('?embed=1&theme=light'), { classes: ['embed'], theme: 'light', resolved: 'light' });
  assert.deepEqual(embedFor('?embed=1&theme=dark'), { classes: ['embed'], theme: 'dark', resolved: 'dark' });
  assert.deepEqual(embedFor('?embed=1&theme=LIGHT'), { classes: ['embed'], theme: 'dark', resolved: 'dark' }); // not a mode: the default
});

// theme.js's standalone boot, run against stand-ins: data-theme is the choice
// (absent = auto), data-theme-resolved what it paints. An embed defers to the host.
function bootFor({ stored = null, systemLight = false, embed = false, storageOff = false } = {}) {
  const attrs = {};
  const document = {
    documentElement: {
      classList: { add() {} },
      setAttribute: (k, v) => { attrs[k] = v; },
      removeAttribute: (k) => { delete attrs[k]; },
    },
    querySelector: () => null,
    querySelectorAll: () => [], // (the bar's global group: none in a stand-in)
    readyState: 'loading',
    addEventListener() {},
    dispatchEvent() {}, // (themechange)
    currentScript: { getAttribute: (k) => (k === 'data-key' ? 'cadv.theme' : null) },
  };
  const location = { search: embed ? '?embed=1' : '' };
  const localStorage = storageOff
    ? { getItem() { throw new Error('storage off'); }, setItem() {}, removeItem() {} }
    : { getItem: (k) => (k === 'cadv.theme' ? stored : null), setItem() {}, removeItem() {} };
  const matchMedia = (q) => ({ matches: q === '(prefers-color-scheme: light)' && systemLight, addEventListener() {} });
  // (addEventListener: theme.js binds the family's ? key on the window)
  const window = { matchMedia, addEventListener() {} };
  new Function('document', 'location', 'URLSearchParams', 'localStorage', 'matchMedia', 'window', themejs)(
    document, location, URLSearchParams, localStorage, matchMedia, window);
  return { theme: attrs['data-theme'] ?? null, resolved: attrs['data-theme-resolved'] ?? null };
}

test('theme.js boots the standalone theme: the saved choice, else the system', () => {
  assert.deepEqual(bootFor({}), { theme: null, resolved: 'dark' }); // auto, system dark
  assert.deepEqual(bootFor({ systemLight: true }), { theme: null, resolved: 'light' }); // auto follows the system
  assert.deepEqual(bootFor({ stored: 'light' }), { theme: 'light', resolved: 'light' });
  assert.deepEqual(bootFor({ stored: 'dark', systemLight: true }), { theme: 'dark', resolved: 'dark' }); // the choice beats the system
  assert.deepEqual(bootFor({ stored: 'auto', systemLight: true }), { theme: null, resolved: 'light' });
  assert.deepEqual(bootFor({ storageOff: true, systemLight: true }), { theme: null, resolved: 'light' }); // storage off, the system still read
  // an embedded instance defers: theme.js neither boots nor sets the theme
  assert.deepEqual(bootFor({ embed: true, stored: 'light', systemLight: true }), { theme: null, resolved: null });
});

test('main.js reads the theme the same way (embed ?theme=, standalone via Theme)', () => {
  const main = readFileSync(join(root, 'js', 'main.js'), 'utf8');
  // the dark ground is the family ground (an embed's dark is the same now)
  assert.match(main, /const BG = rgb\(VIEW_BG\);/);
  assert.match(main, /const themeLight = \(\) => Theme\.resolve\(Theme\.mode\(\)\) === 'light';/);
  // the embed's ?theme= still wins for the view's ground
  assert.match(main, /const theme = app\.embed \? embedParams\.get\('theme'\) : null;/);
  assert.match(main, /if \(theme === 'light' \|\| theme === 'dark'\) app\.lightBg = theme === 'light';/);
  // the standalone ground: the saved Light choice, else the page theme
  assert.match(main, /app\.lightBg = getPref\('cadv\.bg'\) \? getPref\('cadv\.bg'\) === 'light' : \(!app\.embed && themeLight\(\)\);/);
  // the shared component wires the toggle
  assert.match(main, /Theme\.mount\(\$\('themebtn'\)\);/);
});

done();