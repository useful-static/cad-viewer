// Interactive controller for list.html (the model-list maker). Keeps the draft in
// sessionStorage, updates models.json and per-host cad.place-only CORS files live,
// and opens a temporary blob: preview in cad.place.

import { formatModelList, inferListUrl, parseDraftLines, parseDuplicateAware, validateRows } from './list-kit.js';
import { CORS_HOSTS, corsConfig } from './cors-hosts.js';
import { MAX_LIST_BYTES, MAX_LIST_ENTRIES, fetchModelLists, timedFetch } from './model-list.js';

const ORIGIN = 'https://cad.place';
const DRAFT_KEY = 'cadv.listkit.draft';
const $ = (id) => document.getElementById(id);

const state = {
  rows: [{ url: '', name: '' }],
  listUrl: '',
  listUrlEdited: false,
  hostKinds: {},
  notice: '',
};

let previewBlobUrl = null;
let renderTimer = null;

function saveDraft() {
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify({
      rows: state.rows,
      listUrl: state.listUrl,
      listUrlEdited: state.listUrlEdited,
      hostKinds: state.hostKinds,
    }));
  } catch { /* storage off */ }
}

function loadDraft() {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return;
    const d = JSON.parse(raw);
    if (Array.isArray(d.rows) && d.rows.length) state.rows = d.rows;
    if (typeof d.listUrl === 'string') state.listUrl = d.listUrl;
    if (typeof d.listUrlEdited === 'boolean') state.listUrlEdited = d.listUrlEdited;
    if (d.hostKinds && typeof d.hostKinds === 'object') state.hostKinds = d.hostKinds;
  } catch { /* ignore */ }
}

function scheduleRender() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(renderOutputs, 60);
}

function downloadText(filename, text) {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function copyText(btn, text) {
  const prev = btn.textContent;
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = 'Copied';
  } catch {
    btn.textContent = 'Copy failed';
  }
  setTimeout(() => { btn.textContent = prev; }, 1400);
}

function renderRows() {
  const box = $('rows');
  box.textContent = '';
  const nonEmpty = state.rows.filter((r) => r.url.trim() || r.name.trim());
  const val = validateRows(state.rows);

  state.rows.forEach((row, idx) => {
    const div = document.createElement('div');
    div.className = 'mrow';
    const v = val.items[idx];
    const msgId = `row-msg-${idx}`;

    const uIn = document.createElement('input');
    uIn.type = 'url';
    uIn.value = row.url;
    uIn.placeholder = idx === 0 ? 'https://example.com/models/board.cadmesh.gz' : 'https://…';
    uIn.setAttribute('aria-label', `Model ${idx + 1} URL`);
    if (v.errors.length || v.warnings.length) uIn.setAttribute('aria-describedby', msgId);
    uIn.addEventListener('input', () => {
      row.url = uIn.value;
      if (!state.listUrlEdited) state.listUrl = inferListUrl(state.rows);
      scheduleRender();
    });

    const nIn = document.createElement('input');
    nIn.type = 'text';
    nIn.value = row.name;
    nIn.placeholder = idx === 0 ? 'Board' : 'Display name';
    nIn.setAttribute('aria-label', `Model ${idx + 1} name`);
    nIn.addEventListener('input', () => { row.name = nIn.value; scheduleRender(); });
    nIn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        state.rows.splice(idx + 1, 0, { url: '', name: '' });
        renderAll();
        box.children[idx + 1]?.querySelector('input')?.focus();
      }
    });

    const ctrls = document.createElement('div');
    ctrls.className = 'ctrls';
    const mkBtn = (label, aria, disabled, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.setAttribute('aria-label', aria);
      b.disabled = disabled;
      b.addEventListener('click', fn);
      return b;
    };
    ctrls.append(
      mkBtn('↑', `Move row ${idx + 1} up`, idx === 0, () => {
        [state.rows[idx - 1], state.rows[idx]] = [state.rows[idx], state.rows[idx - 1]];
        renderAll();
      }),
      mkBtn('↓', `Move row ${idx + 1} down`, idx === state.rows.length - 1, () => {
        [state.rows[idx + 1], state.rows[idx]] = [state.rows[idx], state.rows[idx + 1]];
        renderAll();
      }),
      mkBtn('×', `Remove row ${idx + 1}`, state.rows.length === 1 && !nonEmpty.length, () => {
        state.rows.splice(idx, 1);
        if (!state.rows.length) state.rows.push({ url: '', name: '' });
        if (!state.listUrlEdited) state.listUrl = inferListUrl(state.rows);
        renderAll();
      }),
    );

    div.append(uIn, nIn, ctrls);
    if ((row.url.trim() || row.name.trim()) && (v.errors.length || v.warnings.length)) {
      const p = document.createElement('p');
      p.id = msgId;
      p.className = `msg ${v.errors.length ? 'err' : 'warn'}`;
      p.textContent = [...v.errors, ...v.warnings].join(' · ');
      div.append(p);
    }
    box.append(div);
  });
}

function renderOutputs() {
  saveDraft();
  const activeRows = state.rows.filter((r) => r.url.trim());
  const val = validateRows(activeRows);
  if (!state.listUrlEdited) state.listUrl = inferListUrl(activeRows);
  $('listurl').value = state.listUrl;

  const fmt = formatModelList(activeRows, state.listUrl);
  $('jsonout').textContent = fmt.json;
  $('copyjson').disabled = !fmt.count;
  $('dljson').disabled = !fmt.count;
  $('preview').disabled = !fmt.count;

  const parts = [`${fmt.count} model${fmt.count === 1 ? '' : 's'} (${(fmt.bytes / 1024).toFixed(1)} KB / ${(MAX_LIST_BYTES / 1048576).toFixed(0)} MB max, ${MAX_LIST_ENTRIES.toLocaleString()} limit)`];
  if (val.errorCount) parts.push(`${val.errorCount} with errors`);
  if (val.warningCount) parts.push(`${val.warningCount} warning${val.warningCount === 1 ? '' : 's'}`);
  if (fmt.overCount) parts.push('over entry limit');
  if (fmt.overBytes) parts.push('over 4 MB limit');
  if (state.notice) parts.push(state.notice);
  $('summary').textContent = parts.join(' · ');

  const share = state.listUrl ? `${ORIGIN}/?list=${encodeURIComponent(state.listUrl)}` : '';
  $('shareurl').value = share;
  $('copyshare').disabled = !share;
  $('checklink').href = state.listUrl ? `check.html?list=${encodeURIComponent(state.listUrl)}` : 'check.html';

  // Hosts: list URL host + each distinct model host
  const hostsMap = new Map(val.hosts);
  if (state.listUrl) {
    try {
      const lu = new URL(state.listUrl);
      if (lu.protocol === 'https:') {
        const list = hostsMap.get(lu.origin) || [];
        list.push(lu.pathname);
        hostsMap.set(lu.origin, list);
      }
    } catch { /* ignore */ }
  }

  const hostsBox = $('hosts');
  const corsOut = $('corsout');
  hostsBox.textContent = '';
  corsOut.textContent = '';
  if (!hostsMap.size) {
    const p = document.createElement('p');
    p.className = 'hint';
    p.textContent = 'Add at least one https:// model URL above to generate its CORS snippet.';
    hostsBox.append(p);
    return;
  }

  for (const [origin, paths] of hostsMap.entries()) {
    const hostName = new URL(origin).hostname;
    const defaultKind = /(?:github\.io|raw\.githubusercontent\.com)$/i.test(hostName) ? 'github-pages' : 'cloudflare';
    const kind = state.hostKinds[origin] || defaultKind;
    state.hostKinds[origin] = kind;

    const card = document.createElement('div');
    card.className = 'hostcard';
    const lbl = document.createElement('label');
    lbl.textContent = `${hostName} — host type: `;
    const sel = document.createElement('select');
    sel.setAttribute('aria-label', `Host type for ${hostName}`);
    for (const h of CORS_HOSTS) {
      const o = document.createElement('option');
      o.value = h.id;
      o.textContent = h.label;
      if (h.id === kind) o.selected = true;
      sel.append(o);
    }
    sel.addEventListener('change', () => { state.hostKinds[origin] = sel.value; renderOutputs(); });
    lbl.append(sel);
    card.append(lbl);

    const cfg = corsConfig(kind, ORIGIN, paths);
    const note = document.createElement('p');
    note.className = 'hint';
    note.textContent = cfg.note;
    card.append(note);
    hostsBox.append(card);

    if (cfg.text) {
      const outCard = document.createElement('div');
      outCard.className = 'hostcard';
      const head = document.createElement('div');
      head.className = 'bar';
      const title = document.createElement('strong');
      title.textContent = `${hostName}: ${cfg.filename}`;
      const cbtn = document.createElement('button');
      cbtn.type = 'button';
      cbtn.textContent = 'Copy';
      cbtn.addEventListener('click', () => copyText(cbtn, cfg.text));
      const dbtn = document.createElement('button');
      dbtn.type = 'button';
      dbtn.textContent = `Download ${cfg.filename}`;
      dbtn.addEventListener('click', () => downloadText(cfg.filename, cfg.text));
      head.append(title, cbtn, dbtn);
      const pre = document.createElement('pre');
      pre.className = 'code';
      pre.textContent = cfg.text;
      outCard.append(head, pre);
      corsOut.append(outCard);
    }
  }
}

function renderAll() {
  renderRows();
  renderOutputs();
}

$('addpaste').addEventListener('click', () => {
  const added = parseDraftLines($('paste').value);
  if (!added.length) return;
  if (state.rows.length === 1 && !state.rows[0].url.trim() && !state.rows[0].name.trim()) state.rows = added;
  else state.rows.push(...added);
  $('paste').value = '';
  state.notice = '';
  if (!state.listUrlEdited) state.listUrl = inferListUrl(state.rows);
  renderAll();
});

$('addrow').addEventListener('click', () => {
  state.rows.push({ url: '', name: '' });
  renderAll();
  $('rows').lastElementChild?.querySelector('input')?.focus();
});

$('clearall').addEventListener('click', () => {
  state.rows = [{ url: '', name: '' }];
  state.listUrl = '';
  state.listUrlEdited = false;
  state.notice = '';
  renderAll();
});

$('listurl').addEventListener('input', () => {
  state.listUrl = $('listurl').value.trim();
  state.listUrlEdited = !!state.listUrl;
  scheduleRender();
});

$('copyshare').addEventListener('click', () => copyText($('copyshare'), $('shareurl').value));
$('copyjson').addEventListener('click', () => copyText($('copyjson'), $('jsonout').textContent));
$('dljson').addEventListener('click', () => downloadText('models.json', $('jsonout').textContent));

$('preview').addEventListener('click', () => {
  const activeRows = state.rows.filter((r) => r.url.trim());
  if (!activeRows.length) return;
  // Preview uses absolute URLs so a blob: list resolves every model URL cleanly.
  const abs = formatModelList(activeRows, '');
  if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
  previewBlobUrl = URL.createObjectURL(new Blob([abs.json], { type: 'application/json' }));
  window.open(`./?list=${encodeURIComponent(previewBlobUrl)}`, '_blank', 'noopener');
});

$('loadurl').addEventListener('click', async () => {
  const url = window.prompt('Existing models.json URL (must allow CORS):', state.listUrl || 'https://example.com/models/models.json');
  if (!url) return;
  try {
    const r = await timedFetch(url.trim());
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const text = await r.text();
    const base = r.url || url.trim();
    const { rows, duplicates } = parseDuplicateAware(text, base);
    state.rows = rows.length ? rows : [{ url: '', name: '' }];
    state.listUrl = base;
    state.listUrlEdited = true;
    state.notice = duplicates.length ? `duplicate keys in opened list: ${duplicates.join(', ')}` : `loaded ${rows.length} entries`;
    renderAll();
  } catch (e) {
    // Fallback to fetchModelLists error phrasing if needed
    void fetchModelLists;
    state.notice = `could not load list: ${e.message}`;
    renderOutputs();
  }
});

$('loadfile').addEventListener('change', async (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  try {
    const text = await f.text();
    const base = window.prompt('Where will this list live? (needed to resolve relative links; leave blank if all links are absolute):', state.listUrl || '') || '';
    const { rows, duplicates } = parseDuplicateAware(text, base.trim());
    state.rows = rows.length ? rows : [{ url: '', name: '' }];
    if (base.trim()) { state.listUrl = base.trim(); state.listUrlEdited = true; }
    state.notice = duplicates.length ? `duplicate keys in file: ${duplicates.join(', ')}` : `loaded ${rows.length} entries from ${f.name}`;
    renderAll();
  } catch (err) {
    state.notice = `could not read ${f.name}: ${err.message}`;
    renderOutputs();
  }
  e.target.value = '';
});

if (globalThis.Theme?.mount) globalThis.Theme.mount($('themebtn'));
loadDraft();
renderAll();

window.__listStarted = true;
document.getElementById('bootslow')?.remove();
