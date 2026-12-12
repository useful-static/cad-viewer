// t(): the words the code writes, in the page's language (README "Languages"). English is the key; a
// key may hold blanks, {name}, filled from vars after the lookup, so a translation can move them:
//   t('{n} bodies', { n: fmtInt(n) })
// With no catalogue (English, or one still loading) t() returns the English filled in. The catalogue
// is set by js/i18n.js, loaded only for a language other than English; this module is the small part
// every page loads. i18n-extract.py lists each t('...') key for translation.

let cat = null;

export function setCatalogue(c) { cat = c || null; }

export function t(s, vars) {
  let r = (cat && cat[s]) || s;
  if (vars) r = r.replace(/\{(\w+)\}/g, (m, k) => (Object.hasOwn(vars, k) ? String(vars[k]) : m));
  return r;
}
