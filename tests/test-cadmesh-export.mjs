#!/usr/bin/env node
// cadmesh-export.mjs: a small gzipped .cadmesh (two named bodies) exported to STL, 3MF and GLB
// through the CLI, each read back: the STL's size and triangle count, its Z-up turn of a Y-up
// model, the 3MF a zip, the GLB's magic and node names, --skip leaving a body out, and a bad
// option refused with exit 2.   node tests/test-cadmesh-export.mjs   (exit 0 = all pass)
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { gzipSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { encodeCadmesh } from '../js/cadmesh.js';
import { test, done } from './harness.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const CLI = join(here, '..', 'cadmesh-export.mjs');
const dir = mkdtempSync(join(tmpdir(), 'cadmesh-export-'));

// a Y-up model: a 10 x 10 floor quad at y 0 ("floor") and one triangle up at y 5 ("arrow 1")
const quad = { name: 'floor', color: [1, 0, 0], positions: Float32Array.from([0, 0, 0, 10, 0, 0, 10, 0, 10, 0, 0, 10]), normals: null, colors: null, indices: Uint32Array.from([0, 2, 1, 0, 3, 2]) };
const tri = { name: 'arrow 1', color: [0, 0, 1], positions: Float32Array.from([0, 5, 0, 4, 5, 0, 0, 5, 4]), normals: null, colors: null, indices: Uint32Array.from([0, 2, 1]) };
const enc = encodeCadmesh({ units: 'millimeter', sourceUnits: 'mm', meshes: [quad, tri], root: { name: '', meshes: [], children: [{ name: 't', meshes: [0, 1], children: [] }] } });
const raw = enc instanceof ArrayBuffer ? Buffer.from(enc) : Buffer.from(enc.buffer, enc.byteOffset, enc.byteLength);
const inp = join(dir, 'two.cadmesh.gz');
writeFileSync(inp, gzipSync(raw));
const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

await test('all three formats written from a .cadmesh.gz', () => {
  const r = run(inp, '--model-up', 'y');
  assert.equal(r.status, 0, r.stderr);
  for (const ext of ['stl', '3mf', 'glb', 'usdz']) assert.ok(existsSync(join(dir, `two.${ext}`)), ext);
  assert.match(r.stdout, /two\.stl: 2 of 2 bodies/);
});

await test('STL: 84 + 50 n bytes, 3 triangles, the Y-up model turned Z up', () => {
  const b = readFileSync(join(dir, 'two.stl'));
  const n = b.readUInt32LE(80);
  assert.equal(n, 3);
  assert.equal(b.length, 84 + 50 * n);
  // the third triangle (the arrow at model y 5) lies at output z 5
  const t = 84 + 50 * 2 + 12;
  for (let v = 0; v < 3; v++) assert.equal(b.readFloatLE(t + v * 12 + 8), 5);
});

await test('3MF is a zip; GLB has the glTF magic and the bodies as named nodes', () => {
  assert.equal(readFileSync(join(dir, 'two.3mf')).subarray(0, 2).toString(), 'PK');
  const g = readFileSync(join(dir, 'two.glb'));
  assert.equal(g.subarray(0, 4).toString(), 'glTF');
  const json = JSON.parse(g.subarray(20, 20 + g.readUInt32LE(12)).toString());
  // (labelled as the page labels them: the part's tree node, then the body)
  assert.deepEqual(json.nodes.map((n) => n.name), ['t › floor', 't › arrow 1']);
});

await test('--skip leaves out the bodies it matches; --out names the files', () => {
  const r = run(inp, '--to', 'glb', '--skip', '^arrow', '--out', join(dir, 'only'), '--model-up', 'y');
  assert.equal(r.status, 0, r.stderr);
  const g = readFileSync(join(dir, 'only.glb'));
  const json = JSON.parse(g.subarray(20, 20 + g.readUInt32LE(12)).toString());
  assert.deepEqual(json.nodes.map((n) => n.name), ['t › floor']);
  assert.match(r.stdout, /1 of 2 bodies/);
  // a pattern copied from the page's label matches too
  const r2 = run(inp, '--to', 'glb', '--skip', '^t › arrow', '--out', join(dir, 'only2'), '--model-up', 'y');
  assert.equal(r2.status, 0, r2.stderr);
  assert.match(r2.stdout, /1 of 2 bodies/);
  // every body skipped: refused, nothing written (an empty GLB is invalid glTF)
  const r3 = run(inp, '--to', 'glb', '--skip', '.', '--out', join(dir, 'none'), '--model-up', 'y');
  assert.equal(r3.status, 1, r3.stderr);
  assert.ok(!existsSync(join(dir, 'none.glb')));
  // help is not an error; a bad --skip is an option's error
  assert.equal(run('-h').status, 0);
  assert.equal(run(inp, '--skip', '(').status, 2);
  // an option with no value, or one it does not know, is a usage error; a write that fails is one line, exit 1
  assert.equal(run(inp, '--to').status, 2);
  assert.equal(run(inp, '--skp', 'part').status, 2);
  assert.equal(run(inp, '--model_up', 'y').status, 2);
  // a second input, an option twice, a --to of no format: usage errors (each was taken, exit 0)
  assert.equal(run(inp, inp).status, 2);
  assert.equal(run(inp, '--to', 'stl', '--to', 'glb').status, 2);
  assert.equal(run(inp, '--to', ',').status, 2);
  const w = run(inp, '--to', 'stl', '--out', join(dir, 'no-such-dir', 'x'));
  assert.equal(w.status, 1);
  assert.match(w.stderr, /^cadmesh-export: could not write .*x\.stl: /);
});

await test('a bad option is refused with exit 2', () => {
  assert.equal(run(inp, '--model-up', 'x').status, 2);
  assert.equal(run(inp, '--to', 'obj').status, 2);
  assert.equal(run().status, 2);
  // a damaged input is a refusal: exit 1, its error said, not the usage
  const bad = join(dir, 'bad.cadmesh');
  writeFileSync(bad, Buffer.from('not a cadmesh at all'));
  const rb = run(bad);
  assert.equal(rb.status, 1, rb.stderr);
  assert.match(rb.stderr, /bad\.cadmesh: cadmesh:/);
});
await test('a format that refuses is that format\'s result: the others still written (r72 A10: one refusal wrote none, and "STL or GLB writes it" was untrue)', async () => {
  const { exportCadmesh } = await import('../cadmesh-export.mjs');
  const { EXPORTS, ExportRefused } = await import('../js/export-mesh.js');
  const table = { ...EXPORTS, '3mf': { ...EXPORTS['3mf'], write: async () => { throw new ExportRefused('not written as 3MF: too much'); } } };
  const out = await exportCadmesh(readFileSync(inp), { modelUp: 'y', table });
  assert.deepEqual(out.map((f) => [f.kind, f.error || (f.bytes.length > 0)]), [['stl', true], ['3mf', 'not written as 3MF: too much'], ['glb', true], ['usdz', true]], 'must fire: thrown, nothing written');
  // (and only a refusal: a writer's own fault is thrown as one, not said as that format's refusal -- r73 Q5)
  const broken = { ...EXPORTS, glb: { ...EXPORTS.glb, write: async () => { throw new TypeError("Cannot read properties of undefined (reading 'length')"); } } };
  await assert.rejects(exportCadmesh(readFileSync(inp), { modelUp: 'y', table: broken }), TypeError, 'must fire: reported as glb\'s refusal');
});
await test('a model in another unit is refused, not written as mm; an inherited key is no format; dwg-check imports without running (r84 A5, A7, Q8)', async () => {
  // (a 1-inch triangle read back as 1 mm from every writer: r84 A5)
  const inch = encodeCadmesh({ units: 'inch', sourceUnits: 'in', meshes: [tri], root: { name: '', meshes: [0], children: [] } });
  const inchFile = join(dir, 'inch.cadmesh');
  writeFileSync(inchFile, Buffer.from(inch instanceof ArrayBuffer ? inch : inch.buffer));
  const ri = run(inchFile, '--out', join(dir, 'inch'));
  assert.equal(ri.status, 1, ri.stdout);
  assert.match(ri.stderr, /lengths are in in, not converted/); // (the page's spelling: r90 A4)
  for (const ext of ['stl', '3mf', 'glb', 'usdz']) assert.ok(!existsSync(join(dir, `inch.${ext}`)), `must fire: inch.${ext} written`);
  const { geomIsMm, notMmWords } = await import('../js/cadmesh.js');
  assert.deepEqual([geomIsMm(null), geomIsMm({}), geomIsMm({ units: 'millimeter' }), geomIsMm({ units: 'mm' }), geomIsMm({ units: 'inch' })], [true, true, true, true, false]);
  assert.equal(notMmWords({ units: 'mm' }, 'x'), null);
  // (own keys only: "constructor" passed the plain lookup and threw past the usage words: r84 A7)
  for (const k of ['constructor', '__proto__', 'toString']) assert.equal(run(inp, '--to', k).status, 2, `--to ${k}`);
  for (const k of ['constructor', 'toString']) assert.equal(run(inp, '--model-up', k).status, 2, `--model-up ${k}`);
  // (imported, it runs nothing and exits nothing, as the other CLIs: r84 Q8)
  const imp = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(join(here, '..', 'dwg-check.mjs'))}); console.log('imported')`], { encoding: 'utf8' });
  assert.equal(imp.status, 0, imp.stderr);
  assert.equal(imp.stdout.trim(), 'imported');
});
await test('the exported API holds own keys too; every tool imports without running (r85 A4, A6)', async () => {
  const { exportCadmesh } = await import('../cadmesh-export.mjs');
  // (must fire: "TypeError ex.write is not a function" in place of the tool's words)
  for (const k of ['constructor', 'toString', 'nope']) await assert.rejects(exportCadmesh(readFileSync(inp), { modelUp: 'y', to: [k] }), new RegExp(`^Error: unknown format "${k}"`), k);
  // (one guard, js/cli-args.js runCliIfMain: stp2mesh had none and ran when imported. Imported by a
  // program of its own -- argv[1] that program, the guard's comparison what keeps the tool still: the
  // arm's "node -e" had no argv[1], returned before the comparison, and passed with it deleted (r86
  // Q4) -- and by "node -e" given an argument that is no file, which rejected with ENOENT (r86 A6))
  const importer = join(dir, 'importer.mjs');
  writeFileSync(importer, "await import(process.argv[2]); console.log('imported');\n");
  for (const t of ['stp2mesh', 'cadmesh-export', 'dwg-check', 'split-board', 'set-colours']) {
    const tool = join(here, '..', `${t}.mjs`);
    const imp = spawnSync(process.execPath, [importer, tool], { encoding: 'utf8' });
    assert.equal(imp.status, 0, `${t} from a program: ${imp.stderr}`);
    assert.equal(imp.stdout.trim(), 'imported', t);
    const e = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(tool)}); console.log('imported')`, 'some-arg'], { encoding: 'utf8' });
    assert.equal(e.status, 0, `${t} from -e with an argument: ${e.stderr}`);
    assert.equal(e.stdout.trim(), 'imported', t);
  }
});

done();
