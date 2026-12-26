#!/usr/bin/env node
// strip-comments.mjs, the deploy's served copy of js/*.js without comments: what it takes out,
// what it never touches (a "//" in a string, a template, a regular expression), the line breaks
// automatic semicolons read, and every module of js/ stripped with its tokens unchanged.
//   node tests/test-strip-comments.mjs   (exit 0 = all pass; skipped where acorn is not installed)

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { test, skip, done } from './harness.mjs';
import { loadAcorn, strip, stripCss, stripHtml } from '../strip-comments.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let acorn = null;
try { acorn = loadAcorn(); } catch { /* skipped below, said */ }

if (!acorn) {
  skip('strip-comments', 'acorn is not installed here (npm install acorn, or apt install node-acorn)');
} else {
  await test('comments go, code stays: a "//" in a string, a template or a regex is code', () => {
    const src = [
      '// a header',
      'const a = "http://x/y"; // after code',
      "const b = `a // b ${1 /* in a template's code */ + 2}`;",
      'const c = /\\/\\/ not a comment/g;',
      '/* a block',
      '   over lines */',
      'const d = 1 /* inline */ + 2;',
      '/*! kept: a licence */',
      'export { a, b, c, d };',
    ].join('\n');
    const out = strip(src, acorn);
    assert.equal(out, [
      'const a = "http://x/y";',
      // (an inline block comment leaves one space where it was: the spaces around it stay)
      "const b = `a // b ${1   + 2}`;",
      'const c = /\\/\\/ not a comment/g;',
      'const d = 1   + 2;',
      '/*! kept: a licence */',
      'export { a, b, c, d };',
    ].join('\n'));
  });

  await test('a line break a comment held is kept: no automatic semicolon changes', () => {
    // (return /* … */ value: with the comment's newline dropped, the function would return 1)
    const src = 'function f() {\n  return /* the\n  value */ 1;\n}\nexport { f };\n';
    const out = strip(src, acorn);
    assert.equal(new Function(`${out.replace('export { f };', '')}; return f();`)(), undefined, 'still returns nothing, as written');
    assert.match(out, /return\s*\n\s*1;/);
  });

  await test('every module in js/ stripped with its tokens and line breaks unchanged, and much smaller', () => {
    let was = 0, now = 0;
    for (const f of readdirSync(join(root, 'js')).filter((n) => n.endsWith('.js'))) {
      const src = readFileSync(join(root, 'js', f), 'utf8');
      const out = strip(src, acorn); // (throws on any changed token)
      was += gzipSync(src).length;
      now += gzipSync(out).length;
    }
    assert.ok(now < 0.75 * was, `compressed ${was} -> ${now}`);
  });
}

await test('stripCss removes CSS comments while preserving strings and /*! comments', () => {
  const src = [
    '/* header comment */',
    '.a { content: "/* not a comment */"; color: red; /* inline */ }',
    '/*! kept license */',
    '.b { content: \'/* also kept */\'; }',
  ].join('\n');
  const out = stripCss(src);
  assert.ok(!out.includes('header comment'));
  assert.ok(!out.includes('inline'));
  assert.ok(out.includes('content: "/* not a comment */"'));
  assert.ok(out.includes("content: '/* also kept */'"));
  assert.ok(out.includes('/*! kept license */'));
});

await test('stripHtml removes HTML and inline style comments while keeping <script> byte-identical', () => {
  for (const f of ['index.html', 'check.html']) {
    const src = readFileSync(join(root, f), 'utf8');
    const out = stripHtml(src);
    assert.ok(!/<!--(?!!)/.test(out), `${f}: HTML comments remain`);
    const beforeScripts = [...src.matchAll(/<script\b[^>]*>[\s\S]*?<\/script>/gi)].map((m) => m[0]);
    const afterScripts = [...out.matchAll(/<script\b[^>]*>[\s\S]*?<\/script>/gi)].map((m) => m[0]);
    assert.deepEqual(afterScripts, beforeScripts, `${f}: <script> blocks changed`);
    if (f === 'index.html') {
      assert.ok(gzipSync(out).length < 0.75 * gzipSync(src).length, `index.html gzip ${gzipSync(src).length} -> ${gzipSync(out).length}`);
    }
  }
});

done();
