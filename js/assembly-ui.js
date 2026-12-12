// The assembly checks' panels (README "Assembly checks"): the parts list, the centre of mass and
// moments of inertia, and the overlap list. Loaded by main.js when one is first used, so none of
// it is in the first phase (tests/test-first-phase.mjs); main.js hands it its helpers once (init).

import { partsList, partsRows } from './bom.js';
import { bodyIntegrals, massProps } from './mass-props.js';

// main.js's helpers and state, by init
let app, $, lenUnit, geomMm, density, fmtMass, lenNum, meshLabel, ofFirstModel, isSel, nameWords, fmtInt, select, announce, tell, workerJob;
export function init(c) {
  ({ app, $, lenUnit, geomMm, density, fmtMass, lenNum, meshLabel, ofFirstModel, isSel, nameWords, fmtInt, select, announce, tell, workerJob } = c);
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
