#!/usr/bin/env node
// Tests for build-catalog.mjs (C1 OEM CI catalog builder): file discovery,
// display-name normalization, relative .cadmesh.gz catalog output, --keep-step,
// mtime skip, and round-trip through js/model-list.js parseModelList.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, done } from './harness.mjs';
import { buildCatalog, displayName, findCadFiles } from '../build-catalog.mjs';
import { parseModelList } from '../js/model-list.js';

test('displayName cleans stems and strips .gz', () => {
  assert.equal(displayName('enclosure_top-v2.step'), 'enclosure top v2');
  assert.equal(displayName('sub/bracket-01.stp.gz'), 'bracket 01');
  assert.equal(displayName('panel.brep'), 'panel');
});

test('buildCatalog converts sorted CAD files, writes valid models.json, and honors --keep-step and mtime skip', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cadv-cat-'));
  try {
    const src = join(dir, 'src'), out = join(dir, 'out');
    mkdirSync(join(src, 'sub'), { recursive: true });
    writeFileSync(join(src, 'bracket_main.step'), 'ISO-10303-21;');
    writeFileSync(join(src, 'sub', 'lid-cover.stp.gz'), 'fake-gz');
    writeFileSync(join(src, 'notes.txt'), 'ignored');
    assert.equal(findCadFiles(src).length, 2);

    const calls = [];
    const fakeConvert = (inF, outF) => { calls.push([inF, outF]); writeFileSync(outF, 'mesh'); };
    const r1 = buildCatalog({ src, out, list: 'models.json', keepStep: true, baseUrl: '', threads: false, noEdges: false, force: false }, { convert: fakeConvert });
    assert.equal(r1.count, 2);
    assert.equal(r1.converted, 2);
    assert.equal(r1.skipped, 0);
    assert.equal(calls.length, 2);
    assert.ok(existsSync(join(out, 'bracket_main.cadmesh.gz')));
    assert.ok(existsSync(join(out, 'bracket_main.step')));
    assert.ok(existsSync(join(out, 'sub', 'lid-cover.cadmesh.gz')));

    const parsed = parseModelList(readFileSync(r1.listPath, 'utf8'), 'https://example.com/models/models.json');
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].url, 'https://example.com/models/bracket_main.cadmesh.gz');
    assert.equal(parsed[0].name, 'bracket main');
    assert.equal(parsed[0].step, 'https://example.com/models/bracket_main.step');
    assert.equal(parsed[1].url, 'https://example.com/models/sub/lid-cover.cadmesh.gz');
    assert.equal(parsed[1].name, 'lid cover');

    // second run skips up-to-date outputs
    const r2 = buildCatalog({ src, out, list: 'models.json', keepStep: false, baseUrl: '', threads: false, noEdges: false, force: false }, { convert: fakeConvert });
    assert.equal(r2.converted, 0);
    assert.equal(r2.skipped, 2);
    assert.equal(calls.length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

done();
