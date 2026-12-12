// t(): the words the code writes, in the page's language (README "Languages"). English is the key; a
// key may hold blanks, {name}, filled from vars after the lookup, so a translation can move them:
//   t('{n} bodies', { n: fmtInt(n) })
// With no vars, a sentence the code built whole -- `${n} parts selected` -- is matched against the
// keys with blanks ("{n} parts selected": i18n-extract.py writes one per told template), its values
// carried into the translation; failing that, each " · " piece on its own. So the code keeps its
// English (it compares it), and only what is shown or said is translated.
// With no catalogue (English, or one still loading) t() returns the English filled in. The catalogue
// is set by js/i18n.js, loaded only for a language other than English; this module is the small part
// every page loads.

let cat = null, pats = null;
const memo = new Map();
const BLANK = /\{(\w+)\}/g;

export function setCatalogue(c) {
  cat = c || null;
  pats = null;
  memo.clear();
}

const fill = (r, vars) => r.replace(BLANK, (m, k) => (Object.hasOwn(vars, k) ? String(vars[k]) : m));

// the keys with blanks as patterns, the most fixed text first (a longer fixed text is the surer
// match); a key whose fixed text is under 3 characters or has no letter would match too much
function patterns() {
  if (pats) return pats;
  pats = [];
  for (const [k, v] of Object.entries(cat)) {
    if (!k.includes('{')) continue;
    const parts = k.split(/\{(\w+)\}/); // [text, name, text, name, ..., text]
    const lit = parts.filter((_, i) => i % 2 === 0).join('');
    const names = parts.filter((_, i) => i % 2 === 1);
    if (lit.length < 3 || !/\p{L}/u.test(lit) || new Set(names).size !== names.length) continue;
    const src = parts.map((p, i) => (i % 2 ? '(.+?)' : p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('');
    pats.push({ re: new RegExp(`^${src}$`, 's'), names, to: v, weight: lit.length });
  }
  pats.sort((a, b) => b.weight - a.weight);
  return pats;
}

function match(s) {
  for (const p of patterns()) {
    const m = p.re.exec(s);
    if (m) return fill(p.to, Object.fromEntries(p.names.map((n, i) => [n, m[i + 1]])));
  }
  return null;
}

const one = (s) => (Object.hasOwn(cat, s) ? cat[s] : match(s));

function whole(s) {
  const r = one(s);
  if (r !== null) return r;
  if (s.includes(' · ')) return s.split(' · ').map((p) => one(p) ?? p).join(' · ');
  return s;
}

export function t(s, vars) {
  if (vars) return fill((cat && Object.hasOwn(cat, s) && cat[s]) || s, vars);
  if (!cat || typeof s !== 'string' || !s) return s;
  if (memo.has(s)) return memo.get(s);
  const r = whole(s);
  if (memo.size > 500) memo.clear();
  memo.set(s, r);
  return r;
}
