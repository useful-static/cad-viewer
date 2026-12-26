#!/usr/bin/env node
// The site's served copy of js/*.js without its comments: run by build-site.sh --serve, in the
// deploy's clean export only (the repo keeps every comment; this tree's own build never strips).
// The comments are 43% of main.js compressed (173 KB of which 75 KB), and a first visit downloads
// every first-phase module before the page starts (plan: a 4G first visit is bound by its bytes).
//
// Comments are found by a real tokenizer (acorn), never by pattern, so a "//" in a string, a
// template or a regular expression is code. Every line break is kept (a line comment leaves its
// newline; a block comment spanning lines leaves one), so no automatic semicolon changes; a
// comment alone on its line goes with its line. "/*!" comments and "@license" ones are kept.
// Each file is written only when its tokens, and the line breaks between them, are the same
// before and after; any difference stops the build with nothing of that file changed.
//
//   node strip-comments.mjs [--check] FILE...   (--check: strip in memory, verify, write nothing)

import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// acorn: a node_modules one, else the system's (Debian's node-acorn); none -> the build says so
export function loadAcorn() {
  for (const p of ['acorn', '/usr/share/nodejs/acorn']) {
    try { return require(p); } catch { /* the next */ }
  }
  throw new Error('acorn not found (npm install acorn, or apt install node-acorn): the served copy cannot be stripped');
}

const OPTS = { ecmaVersion: 'latest', allowHashBang: true, allowAwaitOutsideFunction: true, allowReturnOutsideFunction: true };

// Tokens and comments of src, as a module, else as a classic script (the workers)
function scan(acorn, src) {
  for (const sourceType of ['module', 'script']) {
    try {
      const comments = [], tokens = [];
      acorn.parse(src, { ...OPTS, sourceType, onComment: comments, onToken: tokens });
      return { comments, tokens, sourceType };
    } catch (e) {
      if (sourceType === 'script') throw e;
    }
  }
  return null;
}

// (a line break as ECMAScript counts one: LF, CR, LS, PS -- built from char codes, the last two
// not being written into this file as themselves)
const LINE_BREAK = new RegExp(`[${String.fromCharCode(10, 13, 0x2028, 0x2029)}]`);

const kept = (c) => c.value.startsWith('!') || /@license|sourceMappingURL/.test(c.value);

// What the tokens say, with whether a line break comes between each and the one before (what ASI
// reads; the first has none before it)
function signature(src, tokens) {
  return tokens.map((t, i) => `${t.type.label}|${src.slice(t.start, t.end)}|${i && LINE_BREAK.test(src.slice(tokens[i - 1].end, t.start)) ? 1 : 0}`);
}

export function strip(src, acorn = loadAcorn()) {
  const { comments, tokens, sourceType } = scan(acorn, src);
  let out = '', at = 0;
  for (const c of comments) {
    if (kept(c)) continue;
    let start = c.start, end = c.end;
    const lineStart = src.lastIndexOf('\n', start - 1) + 1;
    const before = src.slice(lineStart, start);
    const nl = src.indexOf('\n', end);
    const after = src.slice(end, nl < 0 ? src.length : nl);
    let fill = c.type === 'Block' && LINE_BREAK.test(c.value) ? '\n' : (c.type === 'Block' ? ' ' : '');
    if (!before.trim() && !after.trim() && lineStart >= at) {
      // alone on its line(s): the line goes, its newline with it
      start = lineStart;
      end = nl < 0 ? src.length : nl + 1;
      fill = '';
    } else if (c.type === 'Line' || !after.trim()) {
      // after code: the spaces before it go too (code's, never a template's: the comment is code-level)
      while (start > at && (src[start - 1] === ' ' || src[start - 1] === '\t')) start--;
      if (c.type === 'Block' && fill === ' ') fill = '';
    }
    if (start < at) continue; // (inside a line already taken)
    out += src.slice(at, start) + fill;
    at = end;
  }
  out += src.slice(at);
  // the proof: the same tokens, the same line breaks between them
  const again = scan(acorn, out);
  const a = signature(src, tokens), b = signature(out, again.tokens);
  if (again.sourceType !== sourceType || a.length !== b.length || a.some((x, i) => x !== b[i])) {
    const i = a.findIndex((x, k) => x !== b[k]);
    throw new Error(`stripping changed the code at token ${i}: ${a[i]} -> ${b[i]}`);
  }
  return out;
}

// CSS block comments stripped without touching strings ('...' or "...") or /*! / @license comments.
export function stripCss(src) {
  let out = '', i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (ch === '"' || ch === "'") {
      const q = ch;
      let j = i + 1;
      while (j < n && src[j] !== q) { j += src[j] === '\\' ? 2 : 1; }
      out += src.slice(i, Math.min(n, j + 1));
      i = j + 1;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end < 0) { out += src.slice(i); break; }
      const body = src.slice(i + 2, end);
      if (body.startsWith('!') || /@license|sourceMappingURL/.test(body)) {
        out += src.slice(i, end + 2);
        i = end + 2;
        continue;
      }
      // Drop whole comment-only lines cleanly; otherwise collapse trailing horizontal spaces.
      const lineStart = out.lastIndexOf('\n') + 1;
      const before = out.slice(lineStart);
      const nl = src.indexOf('\n', end + 2);
      const after = src.slice(end + 2, nl < 0 ? n : nl);
      if (!before.trim() && !after.trim()) {
        out = out.slice(0, lineStart);
        i = nl < 0 ? n : nl + 1;
      } else {
        if (!after.trim()) out = out.replace(/[ \t]+$/, '');
        else if (/\S$/.test(out) && /^\S/.test(after)) out += ' ';
        i = end + 2;
      }
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

// HTML comments (outside <script>/<style>) and inline <style> CSS comments stripped.
// Every <script> block is left byte-identical (preserving CSP hashes, e.g. test-embed-early.mjs).
export function stripHtml(src) {
  const scriptsBefore = [...src.matchAll(/<script\b[^>]*>[\s\S]*?<\/script>/gi)].map((m) => m[0]);
  let out = '', i = 0;
  const n = src.length;
  while (i < n) {
    const nextScript = src.slice(i).search(/<script\b/i);
    const nextStyle = src.slice(i).search(/<style\b/i);
    const nextCmt = src.indexOf('<!--', i);
    const cands = [
      nextScript >= 0 ? [i + nextScript, 'script'] : null,
      nextStyle >= 0 ? [i + nextStyle, 'style'] : null,
      nextCmt >= 0 ? [nextCmt, 'cmt'] : null,
    ].filter(Boolean).sort((a, b) => a[0] - b[0]);
    if (!cands.length) { out += src.slice(i); break; }
    const [pos, kind] = cands[0];
    out += src.slice(i, pos);
    if (kind === 'script') {
      const close = src.slice(pos).search(/<\/script>/i);
      if (close < 0) { out += src.slice(pos); break; }
      const end = pos + close + '</script>'.length;
      out += src.slice(pos, end);
      i = end;
    } else if (kind === 'style') {
      const openEnd = src.indexOf('>', pos);
      const close = src.slice(pos).search(/<\/style>/i);
      if (openEnd < 0 || close < 0 || pos + close < openEnd) { out += src.slice(pos); break; }
      const bodyEnd = pos + close;
      const end = bodyEnd + '</style>'.length;
      out += src.slice(pos, openEnd + 1) + stripCss(src.slice(openEnd + 1, bodyEnd)) + src.slice(bodyEnd, end);
      i = end;
    } else {
      const end = src.indexOf('-->', pos + 4);
      if (end < 0) { out += src.slice(pos); break; }
      const body = src.slice(pos + 4, end);
      if (body.startsWith('!') || /@license/.test(body)) {
        out += src.slice(pos, end + 3);
        i = end + 3;
        continue;
      }
      const lineStart = out.lastIndexOf('\n') + 1;
      const before = out.slice(lineStart);
      const nl = src.indexOf('\n', end + 3);
      const after = src.slice(end + 3, nl < 0 ? n : nl);
      if (!before.trim() && !after.trim()) {
        out = out.slice(0, lineStart);
        i = nl < 0 ? n : nl + 1;
      } else {
        i = end + 3;
      }
    }
  }
  const scriptsAfter = [...out.matchAll(/<script\b[^>]*>[\s\S]*?<\/script>/gi)].map((m) => m[0]);
  if (scriptsBefore.length !== scriptsAfter.length || scriptsBefore.some((s, k) => s !== scriptsAfter[k])) {
    throw new Error('stripping HTML altered a <script> block');
  }
  return out;
}

function main(argv) {
  const check = argv[0] === '--check';
  const files = check ? argv.slice(1) : argv;
  if (!files.length || files.includes('--help')) {
    console.log('usage: node strip-comments.mjs [--check] FILE...');
    return files.includes('--help') ? 0 : 2;
  }
  let acorn = null;
  let was = 0, now = 0;
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    const out = /\.html?$/i.test(f) ? stripHtml(src)
      : /\.css$/i.test(f) ? stripCss(src)
      : strip(src, (acorn ||= loadAcorn()));
    was += Buffer.byteLength(src);
    now += Buffer.byteLength(out);
    if (!check) writeFileSync(f, out);
  }
  console.log(`${check ? 'checked' : 'stripped'} ${files.length} files: ${was} -> ${now} bytes (${(100 * now / was).toFixed(1)}%)`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main(process.argv.slice(2)));
