// The assembly checks' panels (README "Assembly checks"): the parts list, the centre of mass and
// moments of inertia, the overlap list, and two versions compared. Loaded by main.js when one is
// first used, so none of it is in the first phase (tests/test-first-phase.mjs); main.js hands it
// its helpers once (init).

import { partsList, partsRows } from './bom.js';
import { bodyIntegrals, massProps } from './mass-props.js';
import { compareModels } from './compare.js';
import { modelRanges } from './scene.js';
import { printJob } from './print-check.js';

// main.js's helpers and state, by init
let app, $, lenUnit, geomMm, density, fmtMass, lenNum, meshLabel, ofFirstModel, isSel, nameWords, fmtInt, select, announce, tell, workerJob, showChanges, hexToRgb, recolour, PRINT_ID;
export function init(c) {
  ({ app, $, lenUnit, geomMm, density, fmtMass, lenNum, meshLabel, ofFirstModel, isSel, nameWords, fmtInt, select, announce, tell, workerJob, showChanges, hexToRgb, recolour, PRINT_ID } = c);
}

// The Colours scheme "Print check" worked out for `base` along `up` (js/print-check.js), its
// colours kept in app.printView for main.js's printView to draw, and what it found said
// (in a worker, js/print-check-worker.js; here where none can start. A newer run stops this one)
let printing = null;
export async function runPrintCheck(base, up, run, bodies) {
  const facts = base.edgeInfo?.value?.facts;
  const plain = {
    meshes: base.header.meshes.map(({ vtxStart, vtxCount, idxStart, idxCount }) => ({ vtxStart, vtxCount, idxStart, idxCount })),
    bodies, up, closed: base.header.meshes.map((_, mi) => !!facts?.closed[mi]),
  };
  if (printing) printing.stop();
  const job = printing = workerJob('./print-check-worker.js', () => {
    const position = base.position.slice(), index = base.index.slice(), color = base.color.slice(), normal = base.normal ? base.normal.slice() : null;
    return [{ position, index, color, normal, ...plain }, [position.buffer, index.buffer, color.buffer, ...(normal ? [normal.buffer] : [])]];
  });
  let v = await job.promise;
  if (printing === job) printing = null;
  if (v.noWorker && app.printRun === run) {
    try { v = { ok: { result: printJob({ position: base.position, index: base.index, color: base.color, normal: base.normal || null, ...plain }) } }; } catch (e) { v = { error: e }; }
  }
  if (app.printRun !== run) return; // (a newer run's to say; or the parts shown changed)
  app.printRun = null;
  if (app.baseMesh !== base) return;
  if (!v.ok) {
    const e = v.error || v.stopped;
    tell(`print check failed: ${e?.message || e}`, 5000);
    return;
  }
  const { r, color } = v.ok.result;
  app.printView = { of: base, up, key: run.key, color, r };
  if (app.palette !== PRINT_ID) return;
  recolour();
  tell(printWords(r, up), 9000);
}
// what a print check found, in words (and to the screen reader)
function printWords(r, up) {
  const ax = `${up.find((v) => v) > 0 ? '+' : '-'}${'XYZ'[up.findIndex((v) => v)]}`;
  const area = (mm2) => (lenUnit() === 'in' ? `${Number((mm2 / 645.16).toPrecision(3))} in²` : `${Number((mm2 / 100).toPrecision(3))} cm²`);
  const parts = (n) => `${fmtInt(n)} ${n === 1 ? 'part' : 'parts'}`;
  const over = r.overhangArea ? `red: ${area(r.overhangArea)} overhangs past 45° on ${parts(r.overhangParts.length)}` : 'no overhangs past 45°';
  const thin = !r.wallsChecked ? 'walls not checked (too many triangles)'
    : r.thinArea ? `orange: walls under 0.8 mm on ${parts(r.thinParts.length)}, the thinnest ${lenNum(r.thinnest, 'size')} ${lenUnit()}` : 'no walls under 0.8 mm';
  return `print check, built along ${ax} (the view's up): ${over}; ${thin}`;
}

// Two versions compared (js/compare.js): the scene's first model as rev A, its second as rev B,
// each part that differs a row selecting it in both; "Show the changes" hides A's parts but the
// removed and colours every part by its change
const CHANGE = {
  changed: { colour: '#e8a33d', word: 'changed' },
  moved: { colour: '#4a90d9', word: 'moved' },
  added: { colour: '#3fae5a', word: 'added' },
  removed: { colour: '#d9534f', word: 'removed' },
  same: { colour: '#9aa0a6', word: 'the same' },
};
export function showCmp(on) {
  if (!on) { app.cmp = null; $('cmp').hidden = true; }
}
export function compareScene() {
  const sc = app.scene;
  if (!sc || sc.length < 2) return;
  const [A, B] = sc, [ra, rb] = modelRanges(sc);
  const r = compareModels(A.base.header.meshes, B.base.header.meshes);
  const idA = (a) => (a < 0 ? null : ra.first + a), idB = (b) => (b < 0 ? null : rb.first + b);
  app.cmp = { r, idA, idB };
  const c = r.counts, u = lenUnit();
  const diffs = r.rows.filter((x) => x.status !== 'same');
  // (the names in the note: in the head row beside its buttons a file's name wrapped a few letters a line)
  $('cmptitle').textContent = diffs.length ? `Compared: ${fmtInt(diffs.length)} ${diffs.length === 1 ? 'difference' : 'differences'}` : 'Compared: the same';
  const matched = c.same + c.moved + c.changed, most = Math.max(A.base.header.meshes.length, B.base.header.meshes.length);
  $('cmpnote').textContent = `${B.name} against ${A.name}${sc.length > 2 ? ` (the first two of ${fmtInt(sc.length)} models)` : ''}: `
    + [['changed', c.changed], ['moved', c.moved], ['added', c.added], ['removed', c.removed], ['the same', c.same]]
      .filter(([, n]) => n).map(([w, n]) => `${fmtInt(n)} ${w}`).join(' · ')
    + '. Parts are matched by name and shape, each in its own file\'s place'
    // (two exports with little in common: their "moved" pairs are chance, a numbered name and a
    // shape alike -- said rather than left to read as a design's moves)
    + (most && matched < 0.1 * most ? `. Only ${fmtInt(matched)} of ${fmtInt(most)} parts match: these may not be two versions of one design, or their files name parts differently` : '');
  const num = (v) => lenNum(v, 'size');
  const detail = (x) => {
    if (x.status === 'moved') return `${num(x.moved)} ${u}`;
    if (x.status !== 'changed') return '';
    const s = (v) => (v ? v.map(num).join(' × ') : '–');
    const sizes = s(x.sizeA) !== s(x.sizeB);
    return sizes ? `${s(x.sizeA)} → ${s(x.sizeB)} ${u}` : `${fmtInt(x.trisA)} → ${fmtInt(x.trisB)} triangles`;
  };
  const tb = $('cmprows');
  tb.replaceChildren();
  diffs.forEach((x, n) => {
    const tr = document.createElement('tr');
    tr.tabIndex = n === 0 ? 0 : -1;
    const ids = [idA(x.a), idB(x.b)].filter((v) => v !== null);
    const name = meshLabel(ids[ids.length - 1]).split(' › ').pop();
    const first = document.createElement('td'), second = document.createElement('td'), sw = document.createElement('i');
    sw.style.background = CHANGE[x.status].colour;
    first.append(sw, name);
    second.textContent = CHANGE[x.status].word;
    const d = detail(x);
    if (d) { const sm = document.createElement('small'); sm.textContent = d; second.append(sm); }
    tr.append(first, second);
    tr.title = ids.map((id) => meshLabel(id)).join('\n');
    const pick = () => {
      for (const y of tb.children) { y.classList.toggle('pick', y === tr); y.tabIndex = y === tr ? 0 : -1; }
      select(ids, false, name);
      announce(`${name}: ${CHANGE[x.status].word}${d ? `, ${d}` : ''}`);
    };
    tr.onclick = pick;
    tr.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); return; }
      const rows = [...tb.children], i = rows.indexOf(tr);
      const j = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: rows.length - 1 }[e.key];
      if (j === undefined || !rows[j]) return;
      e.preventDefault();
      for (const y of rows) y.tabIndex = y === rows[j] ? 0 : -1;
      rows[j].focus();
    };
    tb.append(tr);
  });
  $('cmpshow').disabled = false;
  $('cmpshow').onclick = () => {
    const hide = [], colours = new Map();
    for (const x of r.rows) {
      const a = idA(x.a), b = idB(x.b);
      if (a !== null && x.status !== 'removed') hide.push(a);
      const id = x.status === 'removed' ? a : b;
      colours.set(id, hexToRgb(CHANGE[x.status].colour));
    }
    showChanges(hide, colours);
    tell(`${B.name} coloured by change (orange changed, blue moved, green added, red removed, grey the same): Undo puts it back`, 6000);
  };
  $('cmpcsv').disabled = !r.rows.length;
  $('cmpcsv').onclick = () => {
    const lines = [[`${B.name} against ${A.name}`], ['part', 'change', 'detail', A.name, B.name],
      ...r.rows.map((x) => [x.name, CHANGE[x.status].word, detail(x), x.a >= 0 ? meshLabel(idA(x.a)) : '', x.b >= 0 ? meshLabel(idB(x.b)) : ''])];
    const tsv = lines.map((l) => l.join('\t')).join('\n');
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(tsv).then(() => tell('comparison copied', 3000), () => tell('copy refused: select the table and copy it', 4000));
    else tell('copy refused: select the table and copy it', 4000);
  };
  $('cmp').hidden = false;
  announce(`${$('cmptitle').textContent}: ${$('cmpnote').textContent}`);
}

// The parts list (js/bom.js) of the parts `f.ids` ({ ids, name, shown }): each kind of part once,
// its count, size, one part's volume, and its mass when a material gives a density; a row selects
// every copy. null closes it
function bomCells() {
  const u = lenUnit(), inch = u === 'in';
  const volUnit = inch ? 'in³' : 'cm³';
  const sig = (v) => String(Number(v.toPrecision(4)));
  const vol = (mm3) => sig(inch ? mm3 / 16387.064 : mm3 / 1000);
  const d = geomMm() ? density() : null;
  const mass = d === null ? null : (mm3) => fmtMass((mm3 / 1000) * d, u);
  return { unit: u, volUnit, num: (v) => lenNum(v, 'size'), vol, mass };
}

export function showBom(f) {
  app.bomFor = f;
  const box = $('bom');
  if (!f || !app.header) { box.hidden = true; return; }
  const facts = app.baseMesh?.edgeInfo?.value?.facts || null;
  app.bomFacts = facts;
  const kinds = partsList(app.header.meshes, f.ids, { bbox: app.header.bbox, facts, label: meshLabel });
  const c = bomCells();
  const partNo = (k) => {
    const meta = ofFirstModel(k.ids) && app.stepMeta && app.stepMeta.get(app.header.meshes[k.ids[0] - 1].name);
    return meta ? [meta.id, meta.description].filter(Boolean).join(' · ') : '';
  };
  const named = f.shown ? 'Parts shown' : `Parts of ${isSel(f.ids) ? 'the selection' : nameWords(f.name)}`;
  $('bomtitle').textContent = `${named} (${fmtInt(kinds.length)} ${kinds.length === 1 ? 'kind' : 'kinds'}, ${fmtInt(f.ids.length)} in all)`;
  $('bomsize').textContent = `part, size (${c.unit})`;
  $('bomvol').textContent = `volume (${c.volUnit})`;
  $('bommass').hidden = !c.mass;
  $('bommass').textContent = `mass (${$('material').selectedOptions[0]?.textContent.replace(/ \(.*$/, '') || 'material'})`;
  // what the columns are: one part's volume, and what a blank one means
  $('bomnote').textContent = facts
    ? `Volume and mass are each part's (blank: not a closed solid)${c.mass ? '' : '. Pick a material under "mass if" for the mass'}`
    : 'Volume: computing…';
  const tb = $('bomrows');
  tb.replaceChildren();
  kinds.forEach((k, n) => {
    const tr = document.createElement('tr');
    tr.tabIndex = n === 0 ? 0 : -1;
    const size = k.size ? k.size.map(c.num).join(' × ') : '–';
    const v = k.volume === null ? '' : c.vol(k.volume), m = k.volume === null || !c.mass ? '' : c.mass(k.volume);
    // (its own name, the groups above it in the tooltip: "Case › Base" left a 300 px panel's name
    // column a letter wide; its size a second line under it)
    const own = k.name.split(' › ').pop();
    const first = document.createElement('td'), sz = document.createElement('small');
    sz.textContent = size;
    first.append(own, sz);
    tr.append(first);
    for (const s of [fmtInt(k.count), v, ...(c.mass ? [m] : [])]) {
      const td = document.createElement('td');
      td.textContent = s;
      tr.append(td);
    }
    const no = partNo(k);
    tr.title = [k.name, no].filter(Boolean).join('\n');
    tr.setAttribute?.('aria-label', `${k.name}: ${fmtInt(k.count)}, ${size} ${c.unit}${v ? `, ${v} ${c.volUnit} each` : ''}${m ? `, ${m} each` : ''}`);
    const pick = () => {
      for (const x of tb.children) {
        x.classList.toggle('pick', x === tr);
        x.tabIndex = x === tr ? 0 : -1;
      }
      select(k.ids, false, k.name);
      announce(`${k.name}: ${fmtInt(k.count)} selected`);
    };
    tr.onclick = pick;
    tr.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); return; }
      const rows = [...tb.children], i = rows.indexOf(tr);
      const j = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: rows.length - 1 }[e.key];
      if (j === undefined || !rows[j]) return;
      e.preventDefault();
      for (const x of rows) x.tabIndex = x === rows[j] ? 0 : -1;
      rows[j].focus();
    };
    tb.append(tr);
  });
  // (a spreadsheet's paste: tab-separated text, and an HTML table where the clipboard takes one, as
  // the hole table's Copy)
  $('bomcsv').onclick = () => {
    const lines = [[$('bomtitle').textContent], ...partsRows(kinds, { ...c, partNo })];
    const tsv = lines.map((l) => l.join('\t')).join('\n');
    const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const html = `<table>${lines.map((l) => `<tr>${l.map((x) => `<td>${esc(x)}</td>`).join('')}</tr>`).join('')}</table>`;
    const done = 'parts list copied: paste it into a spreadsheet';
    const plain = () => (navigator.clipboard?.writeText ? navigator.clipboard.writeText(tsv).then(() => tell(done, 3000), () => tell('copy refused: select the table and copy it', 4000)) : tell('copy refused: select the table and copy it', 4000));
    if (globalThis.ClipboardItem && navigator.clipboard?.write) {
      navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([tsv], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]).then(() => tell(done, 3000), plain);
    } else plain();
  };
  const opened = box.hidden;
  box.hidden = false;
  if (opened) announce(`${fmtInt(kinds.length)} kinds of part, ${fmtInt(f.ids.length)} in all`);
}

// The overlap check (js/overlaps.js) of the parts `ids`, in a worker (the page's own thread where
// no worker can start), its list deepest first: a row selects the two parts. A model change
// stops a run and closes the list (showOvl(null)).
export function checkOverlaps(ids, name, shown) {
  if (app.ovlRun) app.ovlRun.stop();
  const base = app.baseMesh;
  if (!base?.position || !base.index || !app.header) return;
  const facts = base.edgeInfo?.value?.facts || null;
  const bodies = ids.map((id) => {
    const m = app.header.meshes[id - 1];
    return { id, t0: m.idxStart / 3, nt: m.idxCount / 3, closed: !!facts?.closed[id - 1] };
  });
  app.ovlFor = { ids, name, shown };
  showOvlState(`Checking ${fmtInt(ids.length)} parts…`);
  const job = workerJob('./overlaps-worker.js', () => {
    const position = base.position.slice(), index = base.index.slice(), normal = base.normal ? base.normal.slice() : null;
    return [{ position, index, normal, bodies }, [position.buffer, index.buffer, ...(normal ? [normal.buffer] : [])]];
  });
  const run = { stop: () => job.stop() };
  app.ovlRun = run;
  job.promise.then((v) => {
    if (app.ovlRun !== run) return;
    app.ovlRun = null;
    if (v.stopped) return;
    if (v.noWorker) {
      // (no worker: here, the page held for it)
      import('./overlaps.js').then(({ findOverlaps }) => {
        if (app.ovlFor?.ids !== ids) return;
        showOvl(findOverlaps(base.position, base.index, base.normal || null, bodies), facts);
      }).catch((e) => showOvlState(`The check failed: ${e?.message || e}`));
      return;
    }
    if (v.error) { showOvlState(`The check failed: ${v.error}`); return; }
    showOvl(v.ok.result, facts);
  });
}
function showOvlState(text) {
  $('ovltitle').textContent = 'Overlaps';
  $('ovlnote').textContent = text;
  $('ovlrows').replaceChildren();
  $('ovlcsv').disabled = true;
  $('ovl').hidden = false;
}
export function showOvl(r, facts) {
  if (!r) {
    if (app.ovlRun) { app.ovlRun.stop(); app.ovlRun = null; }
    app.ovlFor = null;
    $('ovl').hidden = true;
    return;
  }
  const f = app.ovlFor, u = lenUnit(), n = r.pairs.length;
  const of = f.shown ? 'the parts shown' : isSel(f.ids) ? 'the selection' : nameWords(f.name);
  $('ovltitle').textContent = n ? `${fmtInt(n)} ${n === 1 ? 'pair' : 'pairs'} of ${of} overlap` : `No overlaps in ${of}`;
  $('ovldepth').textContent = `depth (${u})`;
  const notes = [];
  if (n) notes.push('Deepest first; a row selects its parts. Depth: how far one reaches into the other, at least');
  if (!facts) notes.push('Volumes not yet worked out: no depths');
  if (r.stopped) notes.push(`Stopped after ${fmtInt(r.checked)} of ${fmtInt(r.candidates)} close pairs: the model is too large to check whole; select fewer parts`);
  $('ovlnote').textContent = notes.join('. ') || `${fmtInt(r.candidates)} pairs close enough to touch, none inside each other`;
  const depthText = (p) => (p.depth === null ? (p.kind === 'inside' ? 'inside' : 'crosses') : lenNum(p.depth, 'size'));
  const label = (id) => meshLabel(id).split(' › ').pop();
  const words = (p, strip = (s) => s) => (p.kind === 'inside'
    ? `${strip(label(p.inner))} inside ${strip(label(p.inner === p.a ? p.b : p.a))}`
    : `${strip(label(p.a))} ↔ ${strip(label(p.b))}`);
  // pairs of the same two kinds of part, as deep, one row (the sample's 40 pins through the header
  // were 40 rows of "Header ↔ Pin #N"); the row selects every part of them
  const kindOf = (s) => s.replace(/ #\d+$/, '');
  const rows = [];
  const byKey = new Map();
  for (const p of r.pairs) {
    const key = `${words(p, kindOf)}\0${depthText(p)}`;
    let g = byKey.get(key);
    if (!g) { g = { p, pairs: [], words: words(p, kindOf) }; byKey.set(key, g); rows.push(g); }
    g.pairs.push(p);
  }
  const tb = $('ovlrows');
  tb.replaceChildren();
  rows.forEach((g, k) => {
    const tr = document.createElement('tr');
    tr.tabIndex = k === 0 ? 0 : -1;
    const a = document.createElement('td'), d = document.createElement('td');
    const many = g.pairs.length > 1;
    const text = many ? `${g.words} ×${fmtInt(g.pairs.length)}` : words(g.p);
    a.textContent = text;
    d.textContent = depthText(g.p);
    tr.append(a, d);
    const ids = [...new Set(g.pairs.flatMap((p) => [p.a, p.b]))];
    tr.title = many ? `${fmtInt(g.pairs.length)} pairs, e.g.\n${meshLabel(g.p.a)}\n${meshLabel(g.p.b)}` : `${meshLabel(g.p.a)}\n${meshLabel(g.p.b)}`;
    const pick = () => {
      for (const x of tb.children) { x.classList.toggle('pick', x === tr); x.tabIndex = x === tr ? 0 : -1; }
      select(ids, false, text);
      announce(`${text}: ${fmtInt(ids.length)} parts selected`);
    };
    tr.onclick = pick;
    tr.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); return; }
      const rows = [...tb.children], i = rows.indexOf(tr);
      const j = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: rows.length - 1 }[e.key];
      if (j === undefined || !rows[j]) return;
      e.preventDefault();
      for (const x of rows) x.tabIndex = x === rows[j] ? 0 : -1;
      rows[j].focus();
    };
    tb.append(tr);
  });
  $('ovlcsv').disabled = !n;
  $('ovlcsv').onclick = () => {
    const lines = [[$('ovltitle').textContent], ['part', 'part', `depth (${u})`], ...r.pairs.map((p) => [meshLabel(p.a), meshLabel(p.b), depthText(p)])];
    const tsv = lines.map((l) => l.join('\t')).join('\n');
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(tsv).then(() => tell('overlap list copied', 3000), () => tell('copy refused: select the table and copy it', 4000));
    else tell('copy refused: select the table and copy it', 4000);
  };
  $('ovl').hidden = false;
  announce($('ovltitle').textContent);
}

// The centre of mass and principal moments (js/mass-props.js) of the closed bodies among ids, each
// body's integrals kept for the model they were taken from (about its box's centre, so float32
// positions far from the origin keep their digits); null with no closed volume or no facts yet
export function massOf(ids) {
  const base = app.baseMesh, facts = base?.edgeInfo?.value?.facts;
  if (!base || !facts || !base.position || !base.index) return null;
  if (!app.massCache || app.massCache.of !== base) {
    const bb = app.header.bbox;
    app.massCache = { of: base, o: [0, 1, 2].map((k) => (bb.min[k] + bb.max[k]) / 2), map: new Map() };
  }
  const { o, map } = app.massCache, parts = [];
  for (const id of ids) {
    if (!facts.closed[id - 1]) continue;
    let p = map.get(id);
    if (!p) {
      const m = app.header.meshes[id - 1];
      p = bodyIntegrals(base.position, base.index, base.normal || null, m.idxStart / 3, m.idxCount / 3, o);
      map.set(id, p);
    }
    parts.push(p);
  }
  const r = massProps(parts, o);
  return r && { ...r, closed: parts.length };
}
// principal moments per unit density (mm⁵) at d g/cm³, in g·mm² (kg·m² past 1 kg·m²), or lb·in²
export function inertiaWords(principal, d) {
  const gmm2 = principal.map((x) => (x * d) / 1000);
  const sig = (v) => String(Number(v.toPrecision(4)));
  if (lenUnit() === 'in') return `${gmm2.map((x) => sig(x / 453.59237 / 645.16)).join(' · ')} lb·in²`;
  if (gmm2[2] >= 1e9) return `${gmm2.map((x) => sig(x / 1e9)).join(' · ')} kg·m²`;
  return `${gmm2.map(sig).join(' · ')} g·mm²`;
}
