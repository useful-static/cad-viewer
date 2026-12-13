#!/usr/bin/env node
// What the page loads before its first card: main.js's static import graph. The format readers
// (DWG, DXF, the mesh formats, read-file.js) and the 2D view load when a file needs them
// (main.js meshReaders / fileReaders / twoD), not before: an embed showing a .cadmesh.gz loaded
// them all first -- 1.16 MB in 46 modules, "Loading the 3D viewer…" for 33.9 s on a throttled 3G
// link from a server that does not compress (r51).
//   node tests/test-first-phase.mjs   (exit 0 = all pass)

import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, done } from './harness.mjs';

const js = join(dirname(fileURLToPath(import.meta.url)), '..', 'js');
const src = (f) => readFileSync(join(js, f), 'utf8');
// a module's static edges, every form: import … from, export … from, a bare import './x.js', either
// quote -- not its import() calls (the first form alone missed palettes.js's `export … from
// './styles.js'`, and a re-export of a reader would have passed: r52 A4, Q5)
const STATIC = /^\s*(?:import|export)\b(?:[^;'"()]*?\bfrom\s*)?\s*(['"])\.\/([\w.-]+\.js)\1/gm;
const edgesIn = (text) => [...text.matchAll(STATIC)].map((m) => m[2]);
const staticImports = (f) => edgesIn(src(f));
function closure(entry) {
  const seen = new Set();
  const walk = (f) => { if (seen.has(f)) return; seen.add(f); staticImports(f).forEach(walk); };
  walk(entry);
  return seen;
}

test('the reader of static edges sees every form, and not an import() or a comment (must-fire)', () => {
  const text = [
    "import { a } from './a.js';", "export { b } from './b.js';", "import './c.js';", 'import { d } from "./d.js";',
    "export * from './e.js';", "import {\n  f,\n  g,\n} from './f.js';", "const m = await import('./not-static.js');",
    "// import { x } from './comment.js'", "  const s = \"import './in-a-string.js'\";",
  ].join('\n');
  assert.deepEqual(edgesIn(text), ['a.js', 'b.js', 'c.js', 'd.js', 'e.js', 'f.js']);
  assert.ok(staticImports('palettes.js').includes('styles.js'), 'palettes.js re-exports from styles.js');
});
test('the step worker asks at once for every module its conversion imports: its MODULES list is the import graph of the three it uses, in order (lever 20)', () => {
  const text = src('step-worker.js');
  const list = JSON.parse(text.match(/const MODULES = (\[[^\]]*\])/)[1].replace(/'/g, '"').replace(/\s+/g, ''));
  const used = list.slice(0, 3);
  assert.deepEqual(used, ['step-features.js', 'cadmesh.js', 'source-units.js'], 'the three, first, as mods[0..2] reads them');
  const graph = new Set(used.flatMap((f) => [...closure(f)]));
  assert.deepEqual([...list].sort(), [...graph].sort());
  // and the worker imports nothing else of ours by name
  const named = [...text.matchAll(/import\(\s*['"]\.\/([\w.-]+\.js)['"]\s*\)/g)].map((m) => m[1]);
  assert.deepEqual(named, [], 'every import goes through MODULES');
});
const LATER = ['dwg.js', 'dxf.js', 'dxf-view.js', 'mesh-formats.js', 'read-file.js', 'codepages.js'];

test('the first phase: none of the format readers or the 2D view is in main.js\'s static graph', () => {
  const first = closure('main.js');
  assert.deepEqual(LATER.filter((f) => first.has(f)), []);
  const bytes = [...first].reduce((n, f) => n + statSync(join(js, f)).size, 0);
  // (a ceiling, so a new static import of a large module is seen: 806 KB in 39 modules at r51,
  // 852 KB in 40 at r64 -- the round's own code in main.js and formats.js, no new import; 866 KB in 40
  // at r67, the hole table's countersinks and untold rims, no new import; 880 KB in 40 at r69, the
  // hole read by its wall, fillets and drill points, no new import; 897 KB in 41 at r73, formats.js's
  // size and header rules and main.js's tour waits, no new import; 911 KB in 41 at r77, the zip's
  // companions moved from main.js into formats.js beside zipModel and the gzip reader's turns, no new
  // import; 926 KB in 42 at r81, js/companions.js (r80) and formats.js's glTF, reader and companion
  // rules moved into it from mesh-formats.js and list-check.js; 941 KB in 42 at r88, units.js's one
  // unit name and digits, datum.js's above / below words, cadmesh.js's mm rule by it, no new import;
  // r111's 956 KB went back under 955 at r112, its comments' measurements left to its audit; 955.3 KB
  // in 42 at r114, code: main.js's scene to build on (sceneNow), step-meta.js's placeholders,
  // formats.js's OFF sniff -- no new import; 957.1 KB in 42 at r117, code: main.js's four review fixes
  // -- the tour's pictures, the add's own offset, a unit-less mesh's reading, every model's missing
  // faces -- no new import; 958.0 KB in 42 at r122, code: measure-geom.js's hole order by rank
  // (orderHoles) -- no new import; 959.9 KB in 42 at r124, code: measure-geom.js's arcs measured on
  // the arc (arcOf) -- no new import; 961.9 KB in 42 at r126, code: measure-ui.js's snaps under a
  // section, the cut-away and the hidden behind a cut face (insideClosed) -- no new import; 964.9 KB
  // in 42 at r129, code: main.js's tour cut on the tour's own model (sectionTOf), the export's
  // "uncut" -- no new import; 968.6 KB in 42 at r130, code: measure-ui.js's tilted parity walks,
  // raycast.js's edgeNearness, export-mesh.js's 6 decimals, the tour maker's kept-at-edge note -- no
  // new import; 972.2 KB in 42 at r131, code: main.js's and measure-ui.js's review lows, scene.js's
  // copiesOf -- no new import; 975.3 KB in 42 at r136, code: main.js's kept cut (keepingCut, held,
  // viewLanding) and measure-ui.js's snap budget -- no new import; 979.0 KB in 42 after r137, code:
  // measure-ui.js's edge spheres and hole-size union, main.js's export note -- no new import; 982.5 KB
  // in 42 after UI design round 5, code: measure-ui.js's hole fold, caption, note and empty table, the
  // touch-only words, main.js's reference line and 2D plurals -- no new import; 985.6 KB in 42 after
  // UI design round 9, code: main.js's 2D fold step, embed hint, 2D tooltips and the tap word -- no
  // new import; 988.4 KB in 42 after UI design round 11, code: main.js's 2D keyboard, mode words,
  // one picture offer for a model and a drawing -- no new import; 991.1 KB in 42 after UI design
  // round 14, code: main.js's layer-list keys and steady info rows -- no new import; 994.7 KB in 42
  // after UI design round 20, code: measure-ui.js's label collision, main.js's print on white and
  // Section's state -- no new import; rounds 17-19 cut comments instead of raising it; 997.7 KB in 42
  // after UI design round 22, code: measure-ui.js's clearOf and two-pass picture labels, main.js's
  // no-GPU page -- no new import; 1002.7 KB in 42 after UI design round 25, code: main.js's
  // syncHoles, measure-ui.js's holeNumbers and the results list's focus -- no new import; 1006.7 KB
  // after round 27, code: measure-geom.js's pass over two rims alike on one axis; 1010.0 KB after
  // round 34, code: the empty bodies' count, fitParts and noSurface -- no new import; 1015.2 KB after
  // round 39, code: the list's names for parts (rounds 35-39) and the hint's placing -- no new import;
  // 1020.1 KB after round 45, code: a drawing's Measure bar (rounds 44-45) -- no new import; 1027.4 KB
  // after UI design round 176, code: the hole table and its geometry in steps, the saved copy's line
  // -- no new import; 1031.6 KB after UI design round 178, code: the phone's tool row (placeThumb),
  // a tour's card beside the model in a short landscape window -- no new import; 1037.0 KB after the
  // page theme (the light/dark toggle, the system default, the brand a link home), code: main.js's
  // theme helpers and wiring -- no new import; 1044.4 KB after the assembly checks, code: main.js's
  // buttons, rows and refreshes for the parts list, centre of mass and overlaps, their panels and
  // modules (js/assembly-ui.js, bom.js, mass-props.js, overlaps.js, 34 KB) loaded when first used);
  // 1049.7 KB after the view cube and ground grid, code: renderer-webgl.js's grid in the ground
  // shader, main.js's Grid toggle and loader -- the cube and grid themselves (js/view-aids.js) loaded
  // with the first model
  // 1053.6 KB after View in AR on the Full screen button, code: main.js's button menu and the parts
  // AR is given -- AR itself (js/ar.js, js/usdz.js) loaded only where the browser has it
  // 1055.0 KB after Languages, code: main.js's choice of language -- the translating (js/i18n.js)
  // and the catalogues loaded only for a language other than English
  // 1059.9 KB after the code's words translated, code: js/lang.js t() (its matching of a built
  // sentence to a key with blanks) and main.js's lookups -- the catalogues still loaded only when asked
  // 1063.2 KB after the start-up profile, code: js/early.js's read of a ?tour= (its model fetched
  // before main.js runs) and the converter fetched ahead (js/converter-choice.js warmConverter) --
  // each saving a wait on the network a first visit had (tests/live-profile.py)
  assert.ok(bytes < 1066e3, `first phase ${bytes} bytes in ${first.size} modules`);
});

test('each one held back is loaded by main.js when a file needs it', () => {
  // (in code, not a comment: the string anywhere passed -- r52 Q5)
  const code = src('main.js').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  for (const f of ['mesh-formats.js', 'read-file.js', 'dxf-ui.js', 'export-mesh.js', 'drawing-svg.js', 'measure-ui.js']) assert.ok(code.includes(`import('./${f}')`), f);
  // (a drawing's own code brings its readers: js/dxf-ui.js)
  for (const f of ['dxf.js', 'dxf-view.js']) assert.ok(closure('dxf-ui.js').has(f), f);
  // (the readers' own graph is still whole: the worker and a page with no worker load it)
  for (const f of ['dwg.js', 'dxf.js', 'mesh-formats.js']) assert.ok(closure('read-file.js').has(f), f);
});

test('index.html asks for every first-phase module at once: its modulepreload list is the import graph of early.js and main.js, early.js\'s first', () => {
  const html = readFileSync(join(js, '..', 'index.html'), 'utf8');
  const pre = [...html.matchAll(/<link rel="modulepreload" href="js\/([\w.-]+\.js)">/g)].map((m) => m[1]);
  const early = closure('early.js'), all = new Set([...early, ...closure('main.js')]);
  assert.deepEqual([...pre].sort(), [...all].sort(), 'the list and the graph');
  assert.equal(new Set(pre).size, pre.length, 'each once');
  // (the early graph before anything else: the address's downloads wait on it alone)
  assert.deepEqual(pre.slice(0, early.size).sort(), [...early].sort(), 'early.js\'s graph first');
  assert.ok(!pre.some((f) => LATER.includes(f)), 'nothing held back');
});

await test('a reader that could not be downloaded is said in plain words, and tried again by the next file (r52 A8, Q8)', async () => {
  const m = src('main.js');
  const at = m.indexOf('const once = (load, what');
  const logged = [];
  const df = m.indexOf('const DOWNLOAD_FAILED = '), dfLine = df < 0 ? '' : m.slice(df, m.indexOf('\n', df) + 1);
  const once = new Function('console', `${dfLine}${m.slice(at, m.indexOf('\n};\n', at) + 4)}; return once;`)({ error: (e) => logged.push(e) });
  // (a module that does not run is not a connection: said as itself, its cause logged -- r53 A6, Q7)
  const broken = once(async () => { throw new SyntaxError('Unexpected token'); }, '2D drawings');
  await assert.rejects(broken(), { message: 'the viewer\'s reader for 2D drawings did not load: Unexpected token' });
  assert.equal(logged.length, 1);
  let tries = 0;
  const reader = once(async () => { tries++; if (tries === 1) throw new TypeError('Failed to fetch dynamically imported module: https://x.test/js/mesh-formats.js'); return { ok: 1 }; }, 'meshes and zips');
  await assert.rejects(reader(), { message: 'the viewer\'s reader for meshes and zips could not be downloaded: check the connection, then try again' });
  // (Firefox's and Safari's words for a failed download too, not Chromium's alone -- r55 Q9)
  for (const msg of ['error loading dynamically imported module: https://x.test/js/dxf.js', 'Importing a module script failed.']) {
    const r2 = once(async () => { throw new TypeError(msg); }, '2D drawings');
    await assert.rejects(r2(), { message: 'the viewer\'s reader for 2D drawings could not be downloaded: check the connection, then try again' }, msg);
  }
  // (a TypeError that is no download -- the reader downloaded, then threw: said as itself -- r54 A9, Q9)
  const threw = once(async () => { throw new TypeError('x is not a function'); }, 'meshes and zips');
  await assert.rejects(threw(), { message: 'the viewer\'s reader for meshes and zips did not load: x is not a function' });
  assert.deepEqual(await reader(), { ok: 1 }, 'the next file tries again');
  assert.equal(await reader(), await reader(), 'fetched once after that');
  assert.equal(tries, 2);
});

done();
