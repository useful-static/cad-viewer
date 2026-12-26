// A 2D drawing (plan feature 23): a DXF or DWG drawn on its own canvas (#view2d), its layers in the
// parts list, the 3D-only controls stepping aside (body.mode2d). Loaded by main.js with its readers
// (js/dxf.js, js/dxf-view.js) when a drawing is first opened, as the other formats' readers are: a
// 3D model never needs it. main.js keeps a function of each name exported here, which comes here
// once a drawing is shown (app.dxf), and hands over what this needs of it by init().

import * as dxfLib from './dxf.js';
import * as dxfViewLib from './dxf-view.js';
import { isGzip } from './cadmesh.js';
import { drawingReaderOf, SNIFF_BYTES } from './formats.js';
import { unitWord } from './units.js';

// main.js's, as it hands them over: none is reassigned there (the page's state is on app)
let app, $, unpackGz, setStatus, showProgress, sizeText, nextPaint, stale, fmtClock, readInWorker, fileReaders, tellReady, showInfo, announce, tell,
  hoverLabel, clearModel, forgetAddressModel, embedHint, keyTitle, refold, updateButtons, SHORT_TITLE, syncMenuButtons, readyText, toolFocus, tapWord,
  clearHover, pressFocus, fmtInt;
export function init(ctx) {
  ({ app, $, unpackGz, setStatus, showProgress, sizeText, nextPaint, stale, fmtClock, readInWorker, fileReaders, tellReady, showInfo, announce, tell,
    hoverLabel, clearModel, forgetAddressModel, embedHint, keyTitle, refold, updateButtons, SHORT_TITLE, syncMenuButtons, readyText, toolFocus, tapWord,
    clearHover, pressFocus, fmtInt } = ctx);
}

export async function loadDxf(buf, name, seq) {
  if (isGzip(buf) && !(buf = await unpackGz(buf, name, seq))) return;
  name = name.replace(/\.gz$/i, '');
  setStatus('loading', `reading ${name}`);
  // a DWG by its tag, a DXF by its start, else by its name: formats.js drawingReaderOf (r70, r80, r108)
  const format = drawingReaderOf(name, new Uint8Array(buf, 0, Math.min(SNIFF_BYTES, buf.byteLength)))?.label || 'DXF';
  showProgress(`Opening ${name}`, null, `reading ${sizeText(buf.byteLength)} of ${format}`);
  await nextPaint();
  if (stale(seq)) return;
  // a DWG read into a DXF's group codes, a DXF as its bytes, off the page's thread where it can be
  // (one that draws nothing refused by readDrawing: r87 A2)
  // (a DXF with no EOF is cut short: what was read is shown, and that said -- R167-11)
  const ended = format !== 'DXF' || /EOF/.test(new TextDecoder('latin1').decode(new Uint8Array(buf, Math.max(0, buf.byteLength - 64))));
  // (a clock beside the words while it reads: walk.dxf's 40-56 s read said only "reading 106 KB" --
  // R175-7)
  const t0 = performance.now(), what = `reading ${sizeText(buf.byteLength)} of ${format}`;
  const tick = setInterval(() => { if (!stale(seq)) showProgress(`Opening ${name}`, null, `${what} · ${fmtClock((performance.now() - t0) / 1000)} so far`); }, 1000);
  let got;
  try { got = await readInWorker({ kind: '2d', buf, format, name }, name); } finally { clearInterval(tick); }
  if (stale(seq)) return;
  const drawing = got ? got.drawing : (await fileReaders()).readDrawing({ buf, format, name });
  if (stale(seq)) return;
  show2D(drawing, name, app.urlOfLoad && app.urlOfLoad.seq === seq ? app.urlOfLoad.url : null);
  if (!ended) tellReady(`${name} may be cut short (it has no end mark): only what was read is shown -- download it again`, 8000);
}

// the 2D view's name, the layers the shown sheet draws on as the panel counts them, on opening and
// on a sheet's change (R144-5, R145-6) -> the layers' words
function sheetLabel() {
  const sh = app.dxf.shown || app.dxf.drawing, tl = layerTally(sh), nl = sh.layers.filter((l) => tl.get(l.name)).length;
  const ln = `${nl} ${nl === 1 ? 'layer' : 'layers'}`;
  $('view2d').setAttribute('aria-label', `${$('model').textContent}: ${ln}; arrows pan, plus and minus zoom`);
  return ln;
}
// The 2D view on a sheet: -1 model space, else layout i; which layers are off carries over
export function setSheet(i) {
  const d = app.dxf.drawing;
  const L = i >= 0 ? d.layouts[i] : null;
  const shown = L ? { ...d, paths: L.paths, texts: L.texts, extents: L.extents } : d;
  const old = app.dxf.view;
  const off = old ? d.layers.filter((l) => !old.layerOn(l.name)).map((l) => l.name) : [];
  if (old) old.destroy();
  app.dxf.sheet = i;
  app.dxf.shown = shown;
  $('sheet').value = String(i);
  app.dxf.view = dxfViewLib.createDxfView($('view2d'), shown, {
    // (a touch has no hover, so the layer a tap selects is named in the view, as a tapped part is:
    // UI design round 11 R11-4)
    // (a press on blank paper with nothing selected says nothing; a layer let go, 3D's words -- R129-3)
    onSelect: (layer) => { const had = app.dxf.selSaid; app.dxf.selSaid = layer || ''; syncLayerRows(); showInfo(); if (layer || had) announce(layer ? `layer ${layer} selected` : 'selection cleared'); if (layer && app.pointerType === 'touch') tell(`layer ${layer}`, 2500, ''); }, // (shown, said once: R130-5)
    onHover: (what, snap) => hoverLabel(!what ? '' : snap ? what : `layer ${what}`),
    onMeasure: (r) => { tell(r.text, 4000); app.measure?.sync2D(app.dxf?.view); },
    onPending: () => app.measure?.sync2D(app.dxf?.view),
  });
  for (const n of off) app.dxf.view.setLayerOn(n, false);
  $('measure').setAttribute('aria-pressed', 'false');
  if (old) { buildLayerList(); showInfo(); sheetLabel(); announce(L ? `layout ${L.name}` : 'the drawing'); } // (in the visitor's words: R159-5, R160-7)
  app.measure?.sync2D(app.dxf.view); // (R45-2)
}

// A drawing's tooltips for the controls it keeps; the 3D ones are put back on leaving (rounds 9-12)
const TITLES_2D = [
  ['measure', 'Measure the drawing: two points, which snap to line ends, middles and circle centres (M)'],
  ['savepic', 'Save the drawing as a PNG picture, as it is shown without the selection and the hover (P)'],
  ['fit', 'Fit the drawing in view (F)'],
  ['embedfit', 'Fit the drawing in view'],
  ['embedopen', 'Open this drawing in the full viewer, in a new tab'],
  ['sharelink', 'Copy a link that opens this drawing'],
  ['printbtn', 'Print the drawing, without the selection and the hover, with its name (Ctrl+P)'],
  ['panelbtn', 'Layers list'],
];

// The words naming what is shown: ☰, the drawer and the skip link (round 11-12)
function modeWords(is2d) {
  $('panelbtn').setAttribute('aria-label', is2d ? 'Layers' : 'Parts');
  $('panelbtn').querySelector('.lbl').textContent = is2d ? 'Layers' : 'Parts';
  $('skipview').textContent = is2d ? 'Skip to the drawing' : 'Skip to the 3D view';
  $('parts').setAttribute('aria-label', is2d ? 'Layers' : 'Parts');
}

function show2D(drawing, name, url) {
  leave2D();
  clearModel();
  document.body.classList.add('mode2d');
  const cv = $('view2d');
  cv.hidden = false;
  app.dxf = { drawing, name, url, sheet: -1 };
  app.sourceName = name;
  app.sourceUrl = url;
  forgetAddressModel();
  // the sheets: model space, then each layout that draws anything; a
  // drawing with nothing in model space opens on its first layout
  const sheets = dxfLib.sheetsOf(drawing);
  const sel = $('sheet');
  sel.replaceChildren(...[['-1', 'Model'], ...sheets.map(({ l, i }) => [String(i), l.name])].map(([v, t]) => {
    const o = document.createElement('option'); o.value = v; o.textContent = t; return o;
  }));
  sel.hidden = !sheets.length;
  embedHint();
  // (an embed's overlay buttons and hint lie over the view's edges: the drawing fits inside them)
  $('view2d').dataset.fitInset = app.embed ? '44' : '0';
  // the kept controls' tooltips in a drawing's words (Measure's named faces and hole centres,
  // Save picture the options ▾ that 2D hides: UI design round 9 R9-9)
  for (const [id, t] of TITLES_2D) { const b = $(id); if (b) { b.dataset.title3d ??= b.title; b.title = keyTitle(t); } } // (?noopen=1 removes embedopen)
  modeWords(true);
  // (the row changed -- View out, the 2D badge and the sheet select in -- and the header's size
  // may not have: after the select is shown, so the fold counts it, UI design round 8 R8-1)
  refold();
  setSheet(dxfLib.sheetDraws(drawing) || !sheets.length ? -1 : sheets[0].i);
  $('measure').setAttribute('aria-pressed', 'false');
  updateButtons(); // (clearModel ran them before app.dxf: Measure, Fit and Print come on for the drawing)
  buildLayerList();
  $('model').textContent = name;
  document.title = `${name} — ${SHORT_TITLE}`;
  const ln = sheetLabel();
  $('sharelink').disabled = !url;
  // (and why not, as a 3D model from this device has a link: R144-6)
  $('sharelink').title = url ? 'Copy a link that opens this drawing' : 'Copy view link: this drawing was opened from this device, so no link can open it; put it on a web page to share it';
  // (Save picture, Print and the picture options: updateButtons above sets them from app.dxf)
  syncMenuButtons();
  showInfo();
  setStatus('ready', readyText());
  announce(`${name} opened: ${ln}`); // (after "ready · 2D drawing", not "2D drawing" twice: R145-7)
}

// 2D Measure on or off: two clicks give a distance with ΔX and ΔY in the
// drawing's unit, snapping to line ends, middles and circle centres; off
// clears its results
export function toggle2DMeasure() {
  if (!app.dxf) return;
  const v = app.dxf.view, on = !v.measuring, n = on ? 0 : (v.results?.length || 0);
  const kb = $('measoff').matches(':focus-visible'); // (its ×: the focus to Measure)
  v.setMeasure(on);
  if (!on) v.clearMeasure();
  $('measure').setAttribute('aria-pressed', String(on));
  app.measure?.sync2D(v);
  if (kb && !on) toolFocus('measure').focus();
  // (a drawing's results go with Measure: said, as nothing else did -- R23-3)
  const off = n ? `measure off: ${n} ${n === 1 ? 'result' : 'results'} cleared` : 'measure off';
  tell(on ? `Measure: ${tapWord()} two points (they snap to line ends, middles and circle centres${tapWord() === 'click' ? '; Esc to stop' : ''})` : off, 3000, on ? 'measure on' : off); // (as 3D's: R129-5)
}

// out of 2D mode (a 3D model opened, or a new DXF replacing this one)
export function leave2D() {
  if (!app.dxf) return;
  app.dxf.view.destroy();
  app.dxf = null;
  app.measure?.sync2D(null); // (its bar goes with it)
  document.body.classList.remove('mode2d');
  $('view2d').hidden = true;
  $('sheet').hidden = true;
  clearHover();
  for (const [id] of TITLES_2D) { const b = $(id); if (b && b.dataset.title3d !== undefined) b.title = b.dataset.title3d; }
  modeWords(false);
  embedHint();
  refold();
}

// a sheet's items per layer, under each layer it answers to (r65 A3), by dxf.js isShape (R144-1)
function layerTally(d) {
  const count = new Map();
  const tally = (it) => { for (const n of dxfLib.layersOf(it)) count.set(n, (count.get(n) || 0) + 1); };
  for (const p of d.paths) if (dxfLib.isShape(p)) tally(p);
  for (const t of d.texts) tally(t);
  return count;
}

// the parts list as the drawing's layers: colour, name, line count, a box
function buildLayerList() {
  app.releaseInfo?.(); // (a list built afresh: the old panel's height is not this one's)
  app.listFresh = true; // (the drawer's first open scrolls to it: setPanel)
  const tree = $('tree');
  tree.textContent = '';
  $('treefilter').hidden = true;
  // (the sheet shown: a layout lists the layers it draws)
  const d = app.dxf.shown || app.dxf.drawing;
  const count = layerTally(d);
  for (const l of d.layers) {
    if (!count.get(l.name)) continue; // an empty layer: nothing to show or hide
    const li = document.createElement('li');
    li.dataset.layer = l.name;
    const row = document.createElement('div');
    row.className = 'row';
    const wrap = document.createElement('label');
    wrap.className = 'cbwrap';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = app.dxf.view.layerOn(l.name);
    cb.setAttribute('aria-label', `Show layer ${l.name}`);
    cb.onchange = () => {
      app.dxf.view.setLayerOn(l.name, cb.checked);
      // (a layer hidden is let go, as a hidden part is: it stayed tinted and named -- R129-9)
      if (!cb.checked && app.dxf.view.selected === l.name) app.dxf.view.select(null);
    };
    cb.tabIndex = -1; // (Space on the row shows / hides: one tab stop, as the parts list)
    wrap.append(cb);
    const lab = document.createElement('span');
    lab.className = 'label';
    lab.tabIndex = tree.children.length ? -1 : 0;
    const sw = document.createElement('span');
    sw.className = 'layer-swatch';
    sw.style.background = dxfLib.onPaper(l.colour);
    lab.append(sw, l.name);
    const pick = () => app.dxf.view.select(app.dxf.view.selected === l.name ? null : l.name);
    pressFocus(row, lab);
    row.onclick = (e) => { if (!e.target.closest('.cbwrap')) pick(); };
    // (the row focused by a click takes the one tab stop, as a parts row does: a click then ↓ left
    // two -- round 13 R13-1)
    lab.onfocus = () => {
      for (const x of tree.querySelectorAll('.label[tabindex="0"]')) if (x !== lab) x.tabIndex = -1;
      lab.tabIndex = 0;
    };
    lab.setAttribute('role', 'button'); // (a named button with a pressed state, as a parts row: R13-2)
    lab.setAttribute('aria-pressed', 'false');
    // the parts list's keys: one tab stop for the list, ↑ ↓ Home End move (a roving tabindex),
    // Enter selects, Space shows / hides (each row was two tab stops, with no arrows: round 12 R12-6)
    lab.onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); pick(); return; }
      if (e.key === ' ') { e.preventDefault(); cb.click(); return; }
      const labs = [...tree.querySelectorAll('.label')], i = labs.indexOf(lab);
      const j = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: labs.length - 1 }[e.key];
      if (j === undefined || !labs[j]) return;
      e.preventDefault();
      lab.tabIndex = -1; labs[j].tabIndex = 0; labs[j].focus();
    };
    const n = document.createElement('span');
    n.className = 'cnt'; // (the parts list's count style: R14-2)
    lab.title = l.name; // (R14-3)
    n.textContent = fmtInt(count.get(l.name));
    row.append(wrap, lab, n);
    li.append(row);
    tree.append(li);
  }
  syncLayerRows();
}
function syncLayerRows() {
  for (const li of $('tree').children) {
    const on = !!app.dxf && li.dataset.layer === app.dxf.view.selected;
    li.querySelector('.row').classList.toggle('sel', on);
    li.querySelector('.label')?.setAttribute('aria-pressed', String(on));
  }
}

// the info panel in 2D mode: the drawing's size, unit, layers and contents
export function fillInfo2D(el) {
  // (the sheet shown: model space, or a layout)
  const d = app.dxf.shown || app.dxf.drawing, full = app.dxf.drawing;
  const row = (k, v, tip) => { const p = document.createElement('div'); if (tip) p.title = tip; const b = document.createElement('b'); b.textContent = k; p.append(b, ` ${v}`); el.append(p); };
  row('file', `${app.dxf.name} · 2D drawing`);
  if (app.dxf.sheet >= 0) row('sheet', `${full.layouts[app.dxf.sheet].name} (a layout: its sheet, and the drawing seen through its windows)`);
  const e = d.extents;
  if (e) {
    // (Auto's unit by js/units.js, 2D Measure's words; a chosen layer's size in the row's place: R162-3)
    const l = app.dxf.view.selected, of = (it) => dxfLib.layersOf(it).includes(l);
    const lb = l ? dxfLib.itemsBox({ paths: d.paths.filter((p) => of(p) && dxfLib.isShape(p)), texts: [] }) : null;
    const [k, v] = dxfViewLib.sizeRow(lb || e, d.units);
    row(k.replace(/^size/, lb ? `size of layer ${l}` : 'size of all it draws'), v);
  }
  row('units', d.units ? unitWord(d.units) : 'not stored in the file', d.units ? `DXF $INSUNITS ${d.insunits}` : '');
  // (the layers the list shows, of the sheet shown: "layers 2" over one row -- R129-2)
  const tl = layerTally(d);
  row('layers', `${fmtInt(d.layers.filter((l) => tl.get(l.name)).length)}`);
  // (no outline or viewport frame a shape; what layers off or frozen hold said apart: dxf.js
  // openCounts -- r65 A3, r67 A5)
  const oc = dxfLib.openCounts(d, full.layers);
  row('contents', `${fmtInt(oc.shapes)} ${oc.shapes === 1 ? 'line or shape' : 'lines and shapes'}, ${fmtInt(oc.texts)} ${oc.texts === 1 ? 'text' : 'texts'}${oc.hidden ? ` (and ${fmtInt(oc.hidden)} on layers off or frozen)` : ''}`);
  // what the drawing holds that is not drawn here, by kind (it was left out without a word)
  const nd = Object.entries(full.notDrawn || {});
  if (nd.length) row('not drawn', nd.map(([k, n]) => `${fmtInt(n)} ${k}`).join(', '));
  // (a DWG whose format checks failed: what is drawn may be wrong, said as dwg-check says it)
  if (full.checkFailures && full.checkFailures.length) row('checks failed', full.checkFailures.join('; '));
  // (model space is drawn; a layout's sheet, title block and viewport frames
  // are paper space, left out)
  if (app.dxf.sheet < 0 && full.paperSpace) {
    row('layouts', `${fmtInt(full.paperSpace)} ${full.paperSpace === 1 ? 'line or shape' : 'lines and shapes'} on the layouts, not shown here${dxfLib.sheetsOf(full).length ? ` (${$('fhsheet').hidden ? 'the' : 'File >'} sheet menu, now "Model", shows a layout)` : ''}`); // (R159-5, R160-7) // (folded into File on a phone: R129-8) // (named as it reads on screen; where it stands -- the row, or File on a phone -- moves: round 9 R9-7)
  }
  if (app.dxf.view.selected) {
    const l = app.dxf.view.selected;
    // (its texts and a frozen reference's items too, as its row counts them; no viewport frame: r66, r67)
    const of = (it) => dxfLib.layersOf(it).includes(l);
    const np = d.paths.filter((p) => of(p) && dxfLib.isShape(p)).length, nt = d.texts.filter(of).length;
    row('selection', `layer ${l}: ${fmtInt(np)} ${np === 1 ? 'line or shape' : 'lines and shapes'}${nt ? `, ${fmtInt(nt)} ${nt === 1 ? 'text' : 'texts'}` : ''}`);
  } else row('selection', `none: ${tapWord()} a line or a layer`); // (a row either way: round 14 R14-1)
}
