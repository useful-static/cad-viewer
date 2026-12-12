// PMI on the page (README "PMI"): a STEP file's annotations drawn over the
// model as the file draws them, and its dimensions, tolerances and datums
// listed in the info panel (js/step-pmi.js reads them). Loaded only for a
// STEP file, once its model is shown (main.js pmiFor).

import { readPmi } from './step-pmi.js';
import { sourceUnits } from './source-units.js';

let ctx = null;
let show = true;   // the annotations drawn (the panel's "Show in the view")
let hot = null;    // the row whose annotations are lit: { i, held }
const NS = 'http://www.w3.org/2000/svg';
const KIND = { dimension: 'dimensions', tolerance: 'tolerances', datum: 'datums' };

// ctx: { app, $, announce, tell, queueFrame, measureView }
export function init(c) {
  ctx = c;
  const { $ } = ctx;
  $('pmibtn').onclick = () => panel(!!$('pmi').hidden);
  $('pmiclose').onclick = () => { panel(false); $('pmibtn').focus(); };
  $('pmishow').onchange = () => { show = $('pmishow').checked; ctx.queueFrame(); };
  $('pmicsv').onclick = () => {
    const p = ctx.app.pmi;
    if (!p) return;
    const rows = [['kind', 'value', 'name'], ...p.items.map((it) => [it.label, it.value, it.name])];
    navigator.clipboard?.writeText(rows.map((r) => r.join('\t')).join('\n')).then(() => ctx.tell('PMI table copied', 1500), () => ctx.tell('could not copy', 2000));
  };
  const rowOf = (e) => e.target.closest?.('tr[data-i]');
  const tb = $('pmirows');
  tb.addEventListener('pointerover', (e) => { const r = rowOf(e); if (r && !hot?.held) light(+r.dataset.i, false); });
  tb.addEventListener('pointerleave', () => { if (hot && !hot.held) light(null); });
  tb.addEventListener('focusin', (e) => { const r = rowOf(e); if (r) light(+r.dataset.i, false); });
  tb.addEventListener('click', (e) => { const r = rowOf(e); if (r) light(hot?.held && hot.i === +r.dataset.i ? null : +r.dataset.i, true); });
}

// a STEP file's bytes, for the model of load seq
export function load(bytes, seq) {
  const { app } = ctx;
  let pmi = null;
  try {
    const unit = sourceUnits(bytes, 'step');
    pmi = readPmi(new TextDecoder('latin1').decode(bytes), unit === 'mixed' ? null : unit);
  } catch (e) {
    console.error('PMI:', e);
  }
  if (app.pmiSeq !== seq) return; // (another model since)
  app.pmi = pmi;
  hot = null;
  sync();
  if (pmi) ctx.announce(`the file carries PMI: ${words(pmi)}`);
  ctx.queueFrame();
}

function words(p) {
  const n = {};
  for (const it of p.items) n[it.kind] = (n[it.kind] || 0) + 1;
  const parts = Object.entries(KIND).filter(([k]) => n[k]).map(([k, w]) => `${n[k]} ${n[k] === 1 ? w.slice(0, -1) : w}`);
  return `${p.annotations.length} annotation${p.annotations.length === 1 ? '' : 's'}${parts.length ? ` · ${parts.join(', ')}` : ''}`;
}

// the button and panel as the model's PMI is (none: both hidden)
export function sync() {
  const { app, $ } = ctx;
  const p = app.pmi;
  $('pmibtn').hidden = !p;
  if (p) $('pmibtn').textContent = `PMI (${p.items.length || p.annotations.length})`;
  if (!p) { $('pmi').hidden = true; $('pmisvg').replaceChildren(); return; }
  if (!$('pmi').hidden) fill();
}

function panel(on) {
  const { $ } = ctx;
  $('pmi').hidden = !on;
  $('pmibtn').setAttribute('aria-expanded', String(on));
  if (on) fill();
  else light(null);
}

function fill() {
  const { app, $ } = ctx;
  const p = app.pmi;
  $('pmititle').textContent = `PMI · ${words(p)}`;
  $('pmishow').checked = show;
  const scene = app.scene && app.scene.length > 1;
  $('pminote').textContent = scene
    ? 'The first model\'s PMI, drawn where that file puts it.'
    : `As the file gives it${p.unit && p.unit !== 'mm' ? `, values in ${p.unit}` : ''}. Point at a row to light up its annotation; click to keep it lit.`;
  const tb = $('pmirows');
  tb.replaceChildren();
  p.items.forEach((it, i) => {
    const tr = document.createElement('tr');
    tr.dataset.i = i;
    tr.tabIndex = 0;
    if (!it.annotations.length) tr.className = 'nodraw';
    const a = document.createElement('td');
    a.textContent = it.value;
    const b = document.createElement('td');
    b.textContent = it.label;
    if (it.name && it.name !== it.label && !it.label.endsWith(it.name)) {
      const s = document.createElement('small');
      s.textContent = it.name;
      b.append(s);
    }
    tr.append(a, b);
    tb.append(tr);
  });
  if (!p.items.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 2;
    td.textContent = 'Annotations only: the file says nothing of what they mean.';
    tr.append(td);
    tb.append(tr);
  }
}

// light up row i's annotations (null: none); held: stays lit after the pointer leaves
function light(i, held) {
  const { app, $ } = ctx;
  hot = i === null || i === undefined ? null : { i, held };
  for (const tr of $('pmirows').querySelectorAll('tr[data-i]')) tr.classList.toggle('hot', !!hot && +tr.dataset.i === hot.i);
  const it = hot && app.pmi?.items[hot.i];
  if (it && !it.annotations.length) ctx.tell('the file draws no annotation for this one', 2000);
  ctx.queueFrame();
}

// a line colour that shows on the view's background: the file's, unless it would vanish there
function lineColour(c, light) {
  if (!c) return light ? '#1d3f8f' : '#9fd0ff';
  const v = parseInt(c.slice(1), 16);
  const lum = (0.2126 * (v >> 16) + 0.7152 * ((v >> 8) & 255) + 0.0722 * (v & 255)) / 255;
  if (light && lum > 0.6) return '#1d3f8f';
  if (!light && lum < 0.3) return '#9fd0ff';
  return c;
}

// each frame: the annotations projected onto the view
export function draw() {
  const { app, $ } = ctx;
  const svg = $('pmisvg');
  const p = app.pmi;
  if (!p || !show || !app.header) { if (svg.firstChild) svg.replaceChildren(); return; }
  const v = ctx.measureView();
  const m = v.vp, w = v.w, h = v.h;
  const lit = new Set(hot && p.items[hot.i] ? p.items[hot.i].annotations : []);
  const light = !!app.lightBg || $('stage').dataset.bg === 'paper';
  const paths = [];
  p.annotations.forEach((a, ai) => {
    const s = a.segs, t = a.tris;
    let d = '', f = '';
    for (let i = 0; i < s.length; i += 6) {
      const pa = proj(m, s, i, w, h), pb = proj(m, s, i + 3, w, h);
      if (pa && pb) d += `M${pa}L${pb}`;
    }
    // (the filled glyphs and arrowheads)
    for (let i = 0; t && i < t.length; i += 9) {
      const pa = proj(m, t, i, w, h), pb = proj(m, t, i + 3, w, h), pc = proj(m, t, i + 6, w, h);
      if (pa && pb && pc) f += `M${pa}L${pb}L${pc}Z`;
    }
    if (!d && !f) return;
    const col = lit.has(ai) ? '#ff9f1c' : lineColour(a.colour, light);
    const el = document.createElementNS(NS, 'g');
    if (d) { const e = document.createElementNS(NS, 'path'); e.setAttribute('d', d); e.setAttribute('stroke', col); el.append(e); }
    if (f) { const e = document.createElementNS(NS, 'path'); e.setAttribute('d', f); e.setAttribute('fill', col); e.setAttribute('class', 'fill'); el.append(e); }
    if (lit.has(ai)) el.setAttribute('class', 'lit');
    else if (lit.size) el.setAttribute('opacity', '0.35');
    paths.push(el);
  });
  // (the lit ones last, over the rest)
  paths.sort((x, y) => (x.getAttribute('class') ? 1 : 0) - (y.getAttribute('class') ? 1 : 0));
  svg.replaceChildren(...paths);
}

function proj(m, s, i, w, h) {
  const x = s[i], y = s[i + 1], z = s[i + 2];
  const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
  if (!(cw > 1e-9)) return null;
  const cx = (m[0] * x + m[4] * y + m[8] * z + m[12]) / cw, cy = (m[1] * x + m[5] * y + m[9] * z + m[13]) / cw;
  return `${((cx + 1) * w / 2).toFixed(1)} ${((1 - cy) * h / 2).toFixed(1)}`;
}
