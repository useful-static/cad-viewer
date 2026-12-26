#!/usr/bin/env node
// Pure-function tests for the model-list maker (js/list-kit.js + js/cors-hosts.js):
// object vs integer-key array form, colon-segment "./" escaping, relative vs absolute
// keys, round-trip through parseModelList, duplicate-aware object parsing, validation,
// and CORS snippet generation naming the given origin and never "*".
//   node tests/test-list-kit.mjs   (exit 0 = all pass)

import assert from 'node:assert/strict';
import { test, done } from './harness.mjs';
import { defaultName, formatModelList, inferListUrl, parseDraftLines, parseDuplicateAware, relativeKey, validateRows } from '../js/list-kit.js';
import { CORS_HOSTS, commonDir, corsConfig } from '../js/cors-hosts.js';
import { parseModelList } from '../js/model-list.js';

test('parseDraftLines splits bare URLs, comma-separated names and tabs', () => {
  const rows = parseDraftLines([
    'https://example.com/models/board.stp',
    'https://example.com/models/case%20v2.stl, Outer Case',
    'https://example.com/models/lid.3mf\tTop Lid',
  ].join('\n'));
  assert.deepEqual(rows, [
    { url: 'https://example.com/models/board.stp', name: 'board.stp' },
    { url: 'https://example.com/models/case%20v2.stl', name: 'Outer Case' },
    { url: 'https://example.com/models/lid.3mf', name: 'Top Lid' },
  ]);
  assert.equal(defaultName('https://example.com/a/my%20part.step'), 'my part.step');
});

test('inferListUrl prefills longest common folder for one host and blanks for two', () => {
  assert.equal(inferListUrl([
    { url: 'https://a.example/cad/v1/one.stp' },
    { url: 'https://a.example/cad/v2/two.stp' },
  ]), 'https://a.example/cad/models.json');
  assert.equal(inferListUrl([
    { url: 'https://a.example/one.stp' },
    { url: 'https://a.example/two.stp' },
  ]), 'https://a.example/models.json');
  assert.equal(inferListUrl([
    { url: 'https://a.example/one.stp' },
    { url: 'https://b.example/two.stp' },
  ]), '');
});

test('relativeKey escapes colon in first segment with ./ and keeps off-folder links absolute', () => {
  const listUrl = 'https://a.example/models/models.json';
  assert.equal(relativeKey('https://a.example/models/part.stp', listUrl), 'part.stp');
  assert.equal(relativeKey('https://a.example/models/c:part.stp', listUrl), './c:part.stp');
  assert.equal(relativeKey('https://a.example/other/part.stp', listUrl), 'https://a.example/other/part.stp');
  assert.equal(relativeKey('https://b.example/models/part.stp', listUrl), 'https://b.example/models/part.stp');
});

test('formatModelList uses object form normally, array form for integer-like keys, and round-trips through parseModelList', () => {
  const listUrl = 'https://a.example/models/models.json';
  const normal = formatModelList([
    { url: 'https://a.example/models/a.stp', name: 'Alpha', extra: { orient: 'up:+z,front:-y' } },
    { url: 'https://a.example/models/c:part.stp', name: 'Colon Part' },
  ], listUrl);
  assert.equal(normal.useArray, false);
  const parsedNormal = parseModelList(normal.json, listUrl);
  assert.deepEqual(parsedNormal.map((e) => [e.url, e.name, e.orient]), [
    ['https://a.example/models/a.stp', 'Alpha', '+z-y'],
    ['https://a.example/models/c:part.stp', 'Colon Part', undefined],
  ]);

  const intKey = formatModelList([
    { url: 'https://a.example/models/10', name: 'Ten' },
    { url: 'https://a.example/models/b.stp', name: 'Bee' },
  ], listUrl);
  assert.equal(intKey.useArray, true);
  const parsedInt = parseModelList(intKey.json, listUrl);
  assert.deepEqual(parsedInt.map((e) => e.name), ['Ten', 'Bee']);
});

test('parseDuplicateAware catches duplicate top-level keys in object lists and preserves extras', () => {
  const { rows, duplicates } = parseDuplicateAware(
    '{"a.stp": "First", "b.stp": {"name": "Bee", "orient": "up:+z,front:-y"}, "a.stp": "Second"}',
    'https://a.example/m/models.json',
  );
  assert.deepEqual(duplicates, ['a.stp']);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[1].extra, { orient: 'up:+z,front:-y' });
});

test('validateRows flags http, unsupported hosts, duplicates and signed URLs', () => {
  const v = validateRows([
    { url: 'http://a.example/x.stp', name: 'X' },
    { url: 'https://github.com/org/repo/releases/download/v1/x.stp', name: 'Rel' },
    { url: 'https://drive.google.com/file/d/123/view', name: 'Drive' },
    { url: 'https://a.example/ok.stp?X-Amz-Signature=abc', name: 'Dup' },
    { url: 'https://a.example/ok.stp?X-Amz-Signature=abc#v1', name: 'Dup' },
  ]);
  assert.ok(v.items[0].errors.some((e) => /use https/.test(e)));
  assert.ok(v.items[1].errors.some((e) => /not supported/.test(e)));
  assert.ok(v.items[2].errors.some((e) => /not supported/.test(e)));
  assert.ok(v.items[3].warnings.some((w) => /signed/.test(w)));
  assert.ok(v.items[4].errors.some((e) => /duplicate link/.test(e)));
  assert.ok(v.items[4].warnings.some((w) => /duplicate name/.test(w)));
});

test('corsConfig names the given origin for every host kind and never emits *', () => {
  const origin = 'https://viewer.test.example';
  assert.throws(() => corsConfig('nginx', '*', ['/m/a.stp']));
  assert.equal(commonDir(['/a/b/1.stp', '/a/c/2.stp']), '/a/');
  for (const h of CORS_HOSTS) {
    const c = corsConfig(h.id, origin, ['/models/a.stp', '/models/sub/b.stp']);
    if (h.id === 'github-pages') {
      assert.equal(c.text, '');
      assert.ok(c.note.includes(origin));
    } else {
      assert.ok(c.text.includes(origin), `${h.id} missing origin`);
      assert.ok(!/Access-Control-Allow-Origin[^"\n]*\*/.test(c.text), `${h.id} emitted wildcard ACAO`);
      assert.ok(!/"\*"/.test(c.text), `${h.id} emitted "*"`);
    }
  }
});

done();
