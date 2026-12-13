// The page in another language (README "Languages"): loaded only when one other than English is
// chosen (main.js pickLang). The catalogue i18n/<lang>.json maps English text to its translation;
// English is the key, so text with no entry stays English and an English change shows English
// until it is translated again (tools/i18n-translate.py).
//
// What is translated is the page's own text, found by the rules below -- the same rules as
// tools/i18n-extract.py, which lists the English (the ui-checks `i18n` check holds the two equal):
//   - an attribute a person reads: title, aria-label, placeholder, alt;
//   - a block: an element whose children are its own text and inline elements (a, b, kbd, span, ...)
//     holding text alone and no id, written as a key with the inline elements as bare tags
//     ("Drag to turn, <kbd>Shift</kbd>-drag to pan") so a sentence is translated whole;
//   - else every text node by itself.
// Text the code writes later is translated as it is written, when it is a catalogue key (a
// MutationObserver). Left English: <kbd> and <code> (key names, file names), anything marked
// translate="no", and the live readouts the code writes itself (LIVE) -- the note line under the
// view, the status, the facts -- whose words the code translates where it writes them (js/lang.js t()).

import { setCatalogue, t as tLang } from './lang.js';

// A text's translation: the catalogue's, or -- for text the code built, a number or a name in it --
// the key with blanks it matches (js/lang.js). Not in the parts tree, where a text is a part's name
// that may happen to read like a key ("Gear view"): there only an exact key.
const NAMES = '#tree';
function look(s, el) {
  if (Object.hasOwn(cat, s)) return cat[s];
  if (!s.includes(' ') || el?.closest?.(NAMES)) return undefined;
  const r = tLang(s);
  return r !== s ? r : undefined;
}

export const INLINE = new Set(['a', 'abbr', 'b', 'br', 'code', 'em', 'i', 'kbd', 'small', 'span', 'strong', 'sub', 'sup']);
const SKIP = new Set(['script', 'style', 'svg', 'kbd', 'code', 'textarea', 'noscript', 'template', 'canvas', 'meta', 'link']);
export const ATTRS = ['title', 'aria-label', 'placeholder', 'alt'];
const LIVE = '#hover, #status, #announce, #treenone, #secval, #model, #backend, #gfxnote, #arsay';
const VERBATIM = new Set(['kbd', 'code']);

export const norm = (s) => s.replace(/\s+/g, ' ').trim();
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

const skipped = (el) => SKIP.has(el.localName) || el.getAttribute('translate') === 'no' || el.matches(LIVE);

// A block's key, or null when the element is not one
export function blockKey(el) {
  let own = false, inline = false, out = '';
  for (const n of el.childNodes) {
    if (n.nodeType === 3) { if (n.data.trim()) own = true; out += esc(n.data); }
    else if (n.nodeType === 1) {
      const t = n.localName;
      if (!INLINE.has(t) || n.id || n.getAttribute('translate') === 'no' || [...n.childNodes].some((c) => c.nodeType === 1)) return null;
      inline = true;
      out += t === 'br' ? '<br>' : `<${t}>${esc(n.textContent)}</${t}>`;
    }
  }
  return own && inline ? norm(out) : null;
}

// Every unit under root, in document order: { kind: 'attr', el, name } | { kind: 'block', el } |
// { kind: 'text', node }, each with its key
export function units(root) {
  const out = [];
  const walk = (el) => {
    if (skipped(el)) return;
    for (const name of ATTRS) {
      const v = el.getAttribute(name);
      if (v && norm(v)) out.push({ kind: 'attr', el, name, key: norm(v) });
    }
    const b = blockKey(el);
    if (b) { out.push({ kind: 'block', el, key: b }); return; }
    for (const n of el.childNodes) {
      if (n.nodeType === 1) walk(n);
      else if (n.nodeType === 3 && n.data.trim()) out.push({ kind: 'text', node: n, key: norm(n.data) });
    }
  };
  if (root.nodeType === 1) walk(root);
  return out;
}

let cat = null;       // the catalogue in use, or null (English)
let lang = 'en';
const english = new WeakMap();  // node -> its English (a text node's data; a block's child nodes)
const englishAttr = new WeakMap(); // el -> { name: English }
let observer = null;

export const current = () => lang;

// (the translated block: its tags mapped in order, per tag name, to the original inline elements)
function blockNodes(el, tr) {
  const orig = english.get(el);
  const by = {};
  for (const n of orig) if (n.nodeType === 1) (by[n.localName] ||= []).push(n);
  const nodes = [];
  const re = /<br>|<([a-z]+)>([^<]*)<\/\1>/g;
  let last = 0, m;
  while ((m = re.exec(tr))) {
    if (m.index > last) nodes.push(document.createTextNode(unesc(tr.slice(last, m.index))));
    if (m[0] === '<br>') nodes.push(document.createElement('br'));
    else {
      const src = by[m[1]]?.shift();
      if (!src) return null;
      const c = src.cloneNode(true);
      if (!VERBATIM.has(m[1])) c.textContent = unesc(m[2]);
      nodes.push(c);
    }
    last = re.lastIndex;
  }
  if (last < tr.length) nodes.push(document.createTextNode(unesc(tr.slice(last))));
  return nodes;
}

const edges = (s) => [s.match(/^\s*/)[0], s.match(/\s*$/)[0]];

function applyUnit(u) {
  if (u.kind === 'attr') {
    const m = englishAttr.get(u.el) || {};
    if (!(u.name in m)) { m[u.name] = u.el.getAttribute(u.name); englishAttr.set(u.el, m); }
    const tr = cat && look(u.key, u.el);
    if (tr) u.el.setAttribute(u.name, tr);
  } else if (u.kind === 'text') {
    if (!english.has(u.node)) english.set(u.node, u.node.data);
    const tr = cat && look(u.key, u.node.parentElement);
    if (tr) { const [a, b] = edges(u.node.data); u.node.data = a + tr + b; }
  } else {
    const tr = cat?.[u.key];
    if (!tr) return;
    if (!english.has(u.el)) english.set(u.el, [...u.el.childNodes]);
    const nodes = blockNodes(u.el, tr);
    if (nodes) u.el.replaceChildren(...nodes);
  }
}

// The page back in English: every text, attribute and block this module changed
function restore(root) {
  const walk = (el) => {
    const m = englishAttr.get(el);
    if (m) { for (const [k, v] of Object.entries(m)) el.setAttribute(k, v); englishAttr.delete(el); }
    const kids = english.get(el);
    if (kids) { el.replaceChildren(...kids); english.delete(el); }
    for (const n of el.childNodes) {
      if (n.nodeType === 1) walk(n);
      else if (n.nodeType === 3 && english.has(n)) { n.data = english.get(n); english.delete(n); }
    }
  };
  walk(root);
}

function translateTree(root) {
  for (const u of units(root)) applyUnit(u);
}

function within(n) {
  for (let e = n.nodeType === 1 ? n : n.parentElement; e; e = e.parentElement) if (skipped(e)) return false;
  return true;
}

function watch() {
  observer = new MutationObserver((records) => {
    if (!cat) return;
    for (const r of records) {
      if (r.type === 'childList') {
        for (const n of r.addedNodes) {
          if (!n.isConnected || !within(n)) continue;
          if (n.nodeType === 1) translateTree(n);
          else if (n.nodeType === 3 && n.data.trim()) {
            const p = n.parentElement;
            // (text added into a block: the block's key again)
            if (p && blockKey(p)) { english.delete(p); translateTree(p); }
            else applyUnit({ kind: 'text', node: n, key: norm(n.data) });
          }
        }
      } else if (r.type === 'characterData') {
        const n = r.target;
        if (!n.isConnected || !within(n) || !n.data.trim()) continue;
        english.set(n, n.data); // (the code's new text is the English now)
        const tr = look(norm(n.data), n.parentElement);
        if (tr) { const [a, b] = edges(n.data); n.data = a + tr + b; }
      } else if (r.type === 'attributes') {
        const el = r.target, v = el.getAttribute(r.attributeName);
        if (!v || !within(el)) continue;
        const m = englishAttr.get(el) || {};
        m[r.attributeName] = v;
        englishAttr.set(el, m);
        const tr = look(norm(v), el);
        if (tr) el.setAttribute(r.attributeName, tr);
      }
    }
    observer.takeRecords(); // (this module's own changes, not the code's)
  });
  observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}

// Show the page in lang: its catalogue fetched, the page restored to English and translated.
// English ends the watching. Resolves to the language shown (English if the catalogue is not there).
export async function use(code) {
  let next = null;
  if (code !== 'en') {
    try {
      const r = await fetch(`i18n/${code}.json`);
      if (r.ok) next = await r.json();
    } catch { /* offline, never kept: English */ }
  }
  if (cat) restore(document.documentElement);
  observer?.takeRecords();
  cat = next;
  setCatalogue(cat); // (the code's own words, js/lang.js t(): main.js redraws them after this)
  lang = next ? code : 'en';
  document.documentElement.lang = lang;
  if (cat) {
    translateTree(document.documentElement);
    if (!observer) watch();
    observer.takeRecords();
  }
  return lang;
}
