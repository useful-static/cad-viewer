#!/usr/bin/env node
// Batch-convert a directory of STEP / IGES / BREP files into instant-loading
// .cadmesh.gz files and a cad.place models.json catalog. Designed for CI
// (action.yml) and OEM product-catalog builds.
//
//   node build-catalog.mjs --src models/ --out dist/models/
//                          [--list models.json] [--keep-step] [--base-url URL]
//                          [--threads] [--no-edges] [--force]

import { copyFileSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { basename, dirname, join, posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatModelList } from './js/list-kit.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const CAD_RE = /\.(?:stp|step|igs|iges|brep|brp)(?:\.gz)?$/i;

export function displayName(relPath) {
  const stem = basename(relPath).replace(CAD_RE, '');
  return stem.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() || stem;
}

export function findCadFiles(rootDir) {
  const out = [];
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (ent.name.startsWith('.')) continue;
      const full = join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile() && CAD_RE.test(ent.name)) out.push(full);
    }
  };
  walk(rootDir);
  return out;
}

export function parseArgs(argv) {
  const o = { src: '', out: '', list: 'models.json', keepStep: false, baseUrl: '', threads: false, noEdges: false, force: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--src') o.src = argv[++i] || '';
    else if (a === '--out') o.out = argv[++i] || '';
    else if (a === '--list') o.list = argv[++i] || 'models.json';
    else if (a === '--base-url') o.baseUrl = (argv[++i] || '').replace(/\/+$/, '');
    else if (a === '--keep-step') o.keepStep = true;
    else if (a === '--threads') o.threads = true;
    else if (a === '--no-edges') o.noEdges = true;
    else if (a === '--force') o.force = true;
    else if (a === '-h' || a === '--help') { o.help = true; return o; }
    else throw new Error(`unknown option: ${a}`);
  }
  return o;
}

export function buildCatalog(opts, { convert } = {}) {
  const srcRoot = resolve(opts.src);
  const outRoot = resolve(opts.out);
  const files = findCadFiles(srcRoot);
  if (!files.length) throw new Error(`no CAD files (.stp/.step/.igs/.iges/.brep) found under ${srcRoot}`);
  mkdirSync(outRoot, { recursive: true });
  const runConvert = convert || ((inFile, outFile) => {
    const args = [join(HERE, 'stp2mesh.mjs'), inFile, '-o', outFile];
    if (opts.threads) args.push('--threads');
    if (opts.noEdges) args.push('--no-edges');
    execFileSync(process.execPath, args, { stdio: 'inherit' });
  });

  const rows = [];
  let converted = 0, skipped = 0;
  for (const inFile of files) {
    const rel = relative(srcRoot, inFile).split('\\').join('/');
    const meshRel = rel.replace(CAD_RE, '.cadmesh.gz');
    const outFile = join(outRoot, meshRel);
    mkdirSync(dirname(outFile), { recursive: true });
    let upToDate = false;
    if (!opts.force) {
      try { upToDate = statSync(outFile).mtimeMs >= statSync(inFile).mtimeMs; } catch {}
    }
    if (upToDate) skipped++;
    else { runConvert(inFile, outFile); converted++; }
    let extra = null;
    if (opts.keepStep) {
      const stepOut = join(outRoot, rel);
      copyFileSync(inFile, stepOut);
      extra = { step: rel };
    }
    rows.push({ url: `https://catalog.invalid/${posix.normalize(meshRel)}`, name: displayName(rel), extra });
  }

  const listUrl = 'https://catalog.invalid/models.json';
  const built = formatModelList(rows, listUrl);
  const listPath = join(outRoot, opts.list);
  writeFileSync(listPath, `${built.json}\n`);
  return { count: rows.length, converted, skipped, listPath, listText: built.json };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts.src || !opts.out) {
    console.log('usage: build-catalog.mjs --src <dir> --out <dir> [--list models.json] [--keep-step] [--base-url https://...] [--threads] [--no-edges] [--force]');
    process.exit(opts.help ? 0 : 2);
  }
  const r = buildCatalog(opts);
  console.log(`catalog: ${r.count} model(s) (${r.converted} converted, ${r.skipped} up-to-date) -> ${r.listPath}`);
  if (opts.baseUrl) {
    const listHref = `${opts.baseUrl}/${opts.list}`;
    console.log(`viewer: https://cad.place/?list=${encodeURIComponent(listHref)}`);
    console.log(`embed:  <iframe src="https://cad.place/?embed=1&list=${encodeURIComponent(listHref)}" width="800" height="600" allowfullscreen></iframe>`);
  }
}
