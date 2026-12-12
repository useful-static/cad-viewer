// PMI (product and manufacturing information) from an AP242 STEP file's own
// text: the converter (OpenCascade's import) keeps the shapes only. Two kinds,
// as the file carries them:
//   graphical -- each annotation as it is drawn: polylines in 3D (a
//     TESSELLATED_ANNOTATION_OCCURRENCE's curve sets, placed by their
//     REPOSITIONED_TESSELLATED_ITEM), with the line colour of its style;
//   semantic -- what it means: sizes and locations with their values and
//     plus-minus tolerances, geometric tolerances with their zone, modifiers
//     and datums, and the datums, each linked to the annotations that show it
//     (DRAUGHTING_MODEL_ITEM_ASSOCIATION -> DRAUGHTING_CALLOUT).
// Coordinates come back in mm (the file's length unit given), as the
// converter's mesh is. Pure ES module, no DOM.

// ---------- the file's records ----------

// Every "#id = ..." record's span, found in one pass (a ';' inside a string
// does not end one); a record is parsed when first asked for.
export function indexStep(text) {
  const at = new Map();
  const n = text.length;
  let i = text.indexOf('DATA;');
  if (i < 0) i = 0;
  while (i < n) {
    const h = text.indexOf('#', i);
    if (h < 0) break;
    let j = h + 1;
    while (j < n && text.charCodeAt(j) >= 48 && text.charCodeAt(j) <= 57) j++;
    let k = j;
    while (k < n && (text[k] === ' ' || text[k] === '\t' || text[k] === '\r' || text[k] === '\n')) k++;
    if (j === h + 1 || text[k] !== '=') { i = j > h + 1 ? j : h + 1; continue; }
    // its end: the first ';' outside a string
    let e = k + 1;
    while (e < n) {
      const c = text[e];
      if (c === "'") { e++; while (e < n && !(text[e] === "'" && text[e + 1] !== "'")) e += text[e] === "'" ? 2 : 1; e++; continue; }
      if (c === ';') break;
      e++;
    }
    at.set(+text.slice(h + 1, j), [k + 1, e]);
    i = e + 1;
  }
  return at;
}

// A record's value: { type, args } for a simple entity, { parts: { TYPE: args } } for a complex one.
// Within args: a number, a string, null ($ or *), { r: id } a reference, { e: 'NAME' } an enum,
// { t: 'TYPE', v: [...] } a typed value, or an array (a list).
export function parseRecord(s) {
  let p = 0;
  const ws = () => { while (p < s.length && /\s/.test(s[p])) p++; };
  const value = () => {
    ws();
    const c = s[p];
    if (c === "'") {
      let out = '';
      p++;
      while (p < s.length) {
        if (s[p] === "'") { if (s[p + 1] === "'") { out += "'"; p += 2; continue; } p++; break; }
        out += s[p++];
      }
      return decode(out);
    }
    if (c === '#') { p++; const m = /^\d+/.exec(s.slice(p, p + 20)); p += m[0].length; return { r: +m[0] }; }
    if (c === '$' || c === '*') { p++; return null; }
    if (c === '.') { const e = s.indexOf('.', p + 1); const v = { e: s.slice(p + 1, e) }; p = e + 1; return v; }
    if (c === '(') return list();
    if (c === '"') { const e = s.indexOf('"', p + 1); p = e + 1; return null; } // (binary)
    const m = /^[A-Z_][A-Z0-9_]*/i.exec(s.slice(p, p + 200));
    if (m) { p += m[0].length; ws(); return { t: m[0].toUpperCase(), v: s[p] === '(' ? list() : [] }; }
    const num = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?/.exec(s.slice(p, p + 64));
    if (num) { p += num[0].length; return +num[0]; }
    p++;
    return null;
  };
  const list = () => {
    const out = [];
    p++; // (
    ws();
    if (s[p] === ')') { p++; return out; }
    for (;;) {
      out.push(value());
      ws();
      if (s[p] === ',') { p++; continue; }
      p++; // )
      return out;
    }
  };
  ws();
  if (s[p] === '(') {
    // a complex entity: (A(...) B(...) ...)
    p++;
    const parts = {};
    for (;;) {
      ws();
      if (p >= s.length || s[p] === ')') break;
      const m = /^[A-Z_][A-Z0-9_]*/i.exec(s.slice(p, p + 200));
      if (!m) break;
      p += m[0].length;
      ws();
      parts[m[0].toUpperCase()] = s[p] === '(' ? list() : [];
    }
    return { parts };
  }
  const m = /^[A-Z_][A-Z0-9_]*/i.exec(s.slice(p, p + 200));
  if (!m) return null;
  p += m[0].length;
  ws();
  return { type: m[0].toUpperCase(), args: list() };
}

// STEP's string encodings: \X2\hhhh...\X0\ (UTF-16), \X\hh (ISO 8859-1), \S\c (high half)
function decode(s) {
  if (!s.includes('\\')) return s;
  return s.replace(/\\X2\\([0-9A-F]+)\\X0\\/gi, (_, h) => String.fromCharCode(...h.match(/.{4}/g).map((x) => parseInt(x, 16))))
    .replace(/\\X\\([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\S\\(.)/g, (_, c) => String.fromCharCode(c.charCodeAt(0) + 128))
    .replace(/\\\\/g, '\\');
}

// The records, parsed as asked for
export function stepRecords(text) {
  const at = indexStep(text);
  const cache = new Map();
  const get = (id) => {
    if (id && typeof id === 'object') id = id.r;
    if (cache.has(id)) return cache.get(id);
    const span = at.get(id);
    const v = span ? parseRecord(text.slice(span[0], span[1])) : null;
    cache.set(id, v);
    return v;
  };
  // the ids whose record names TYPE (simple, or among a complex one's parts): every record's
  // type names read once, from its head (a complex one's at its top level), unparsed
  let byType = null;
  const index = () => {
    byType = new Map();
    const add = (t, id) => { let l = byType.get(t); if (!l) byType.set(t, (l = [])); l.push(id); };
    const ident = /[A-Z_][A-Z0-9_]*/iy;
    for (const [id, [a, b]] of at) {
      let p = a;
      while (p < b && text.charCodeAt(p) <= 32) p++;
      if (text[p] !== '(') { ident.lastIndex = p; const m = ident.exec(text); if (m) add(m[0].toUpperCase(), id); continue; }
      let depth = 0;
      for (let q = p; q < b; q++) {
        const c = text[q];
        if (c === "'") { q++; while (q < b && !(text[q] === "'" && text[q + 1] !== "'")) q += text[q] === "'" ? 2 : 1; continue; }
        if (c === '(') depth++;
        else if (c === ')') depth--;
        else if (depth === 1 && /[A-Z_]/i.test(c)) { ident.lastIndex = q; const m = ident.exec(text); add(m[0].toUpperCase(), id); q += m[0].length - 1; }
      }
    }
  };
  const ofType = (...types) => {
    if (!byType) index();
    return [...new Set(types.flatMap((t) => byType.get(t) || []))].sort((x, y) => x - y);
  };
  return { get, ofType, size: at.size };
}

// an entity's arguments under TYPE: its own, or that part of a complex one
const argsOf = (rec, type) => (!rec ? null : rec.parts ? rec.parts[type] || null : rec.type === type ? rec.args : null);
const typesOf = (rec) => (!rec ? [] : rec.parts ? Object.keys(rec.parts) : [rec.type]);

// ---------- what the PMI says ----------

const GEO_TOL = {
  POSITION_TOLERANCE: ['⌖', 'Position'], FLATNESS_TOLERANCE: ['⏥', 'Flatness'], STRAIGHTNESS_TOLERANCE: ['⏤', 'Straightness'],
  ROUNDNESS_TOLERANCE: ['○', 'Circularity'], CYLINDRICITY_TOLERANCE: ['⌭', 'Cylindricity'],
  SURFACE_PROFILE_TOLERANCE: ['⌓', 'Profile of a surface'], LINE_PROFILE_TOLERANCE: ['⌒', 'Profile of a line'],
  PERPENDICULARITY_TOLERANCE: ['⟂', 'Perpendicularity'], PARALLELISM_TOLERANCE: ['∥', 'Parallelism'], ANGULARITY_TOLERANCE: ['∠', 'Angularity'],
  CONCENTRICITY_TOLERANCE: ['◎', 'Concentricity'], COAXIALITY_TOLERANCE: ['◎', 'Coaxiality'], SYMMETRY_TOLERANCE: ['⌯', 'Symmetry'],
  CIRCULAR_RUNOUT_TOLERANCE: ['↗', 'Circular runout'], TOTAL_RUNOUT_TOLERANCE: ['⌰', 'Total runout'],
};
const MODIFIER = { MAXIMUM_MATERIAL_REQUIREMENT: 'Ⓜ', LEAST_MATERIAL_REQUIREMENT: 'Ⓛ', FREE_STATE: 'Ⓕ', TANGENT_PLANE: 'Ⓣ',
  UNEQUALLY_DISPOSED_TOLERANCE_ZONE: 'Ⓤ', STATISTICAL_TOLERANCE: '〈ST〉', PROJECTED: 'Ⓟ', MAXIMUM_MATERIAL_CONDITION: 'Ⓜ', LEAST_MATERIAL_CONDITION: 'Ⓛ' };
const SIZE_PREFIX = { diameter: '⌀', radius: 'R', 'spherical diameter': 'S⌀', 'spherical radius': 'SR' };

// mm per unit of a few names (the file's declared unit: js/source-units.js)
const MM = { mm: 1, cm: 10, m: 1000, um: 0.001, in: 25.4, ft: 304.8 };

// text: the STEP file's text (latin1 is fine); unit: the length unit it declares ('mm', 'in', ...,
// null taken as mm). Returns null when it carries no PMI, else
//   { annotations: [{ name, colour, segs: Float32Array (x1 y1 z1 x2 y2 z2 ..., mm) }],
//     items: [{ kind: 'dimension' | 'tolerance' | 'datum', label, name, value, annotations: [index] }],
//     unit }
export function readPmi(text, unit = null) {
  if (!/TESSELLATED_ANNOTATION_OCCURRENCE|DIMENSIONAL_SIZE|DIMENSIONAL_LOCATION|GEOMETRIC_TOLERANCE|_TOLERANCE\s*\(|DATUM\s*\(/.test(text)) return null;
  const R = stepRecords(text);
  const k = MM[unit] || 1;
  const annotations = [];
  const occIndex = new Map(); // occurrence id -> annotation index
  for (const id of R.ofType('TESSELLATED_ANNOTATION_OCCURRENCE', 'ANNOTATION_CURVE_OCCURRENCE', 'ANNOTATION_OCCURRENCE')) {
    const rec = R.get(id);
    const a = argsOf(rec, 'TESSELLATED_ANNOTATION_OCCURRENCE') || argsOf(rec, 'ANNOTATION_CURVE_OCCURRENCE') || argsOf(rec, 'ANNOTATION_OCCURRENCE');
    if (!a) continue;
    const segs = [], tris = [];
    collectCurves(R, a[2], identity(), segs, 0, tris);
    if (!segs.length && !tris.length) continue;
    occIndex.set(id, annotations.length);
    annotations.push({ name: a[0] || '', colour: styleColour(R, a[1]), segs: new Float32Array(segs.map((v) => v * k)),
      tris: new Float32Array(tris.map((v) => v * k)) });
  }
  // callouts: each the occurrences it is drawn with
  const calloutOcc = new Map();
  for (const id of R.ofType('DRAUGHTING_CALLOUT')) {
    const a = argsOf(R.get(id), 'DRAUGHTING_CALLOUT');
    if (a) calloutOcc.set(id, (a[1] || []).map((x) => occIndex.get(x && x.r)).filter((x) => x !== undefined));
  }
  // what each semantic item is shown by
  const shownBy = new Map();
  for (const id of R.ofType('DRAUGHTING_MODEL_ITEM_ASSOCIATION', 'DRAUGHTING_MODEL_ITEM_ASSOCIATION_WITH_PLACEHOLDER')) {
    const rec = R.get(id);
    const a = argsOf(rec, 'DRAUGHTING_MODEL_ITEM_ASSOCIATION') || argsOf(rec, 'DRAUGHTING_MODEL_ITEM_ASSOCIATION_WITH_PLACEHOLDER');
    if (!a || !a[2] || !a[4]) continue;
    const def = a[2].r, item = a[4].r;
    const occ = calloutOcc.get(item) ?? (occIndex.has(item) ? [occIndex.get(item)] : []);
    if (!shownBy.has(def)) shownBy.set(def, new Set());
    for (const o of occ) shownBy.get(def).add(o);
  }
  const shown = (id) => [...(shownBy.get(id) || [])].sort((x, y) => x - y);

  const items = [];
  // sizes and locations: their values (DIMENSIONAL_CHARACTERISTIC_REPRESENTATION) and tolerances
  const values = new Map();
  for (const id of R.ofType('DIMENSIONAL_CHARACTERISTIC_REPRESENTATION')) {
    const a = argsOf(R.get(id), 'DIMENSIONAL_CHARACTERISTIC_REPRESENTATION');
    const rep = a && argsOf(R.get(a[1]), 'SHAPE_DIMENSION_REPRESENTATION');
    if (rep) values.set(a[0] && a[0].r, (rep[1] || []).map((x) => measure(R, x, k)).filter(Boolean));
  }
  const tolOf = new Map();
  for (const id of R.ofType('PLUS_MINUS_TOLERANCE')) {
    const a = argsOf(R.get(id), 'PLUS_MINUS_TOLERANCE');
    if (!a) continue;
    const range = R.get(a[0]);
    const tv = argsOf(range, 'TOLERANCE_VALUE');
    const lf = argsOf(range, 'LIMITS_AND_FITS');
    const dim = a[1] && a[1].r;
    if (tv) tolOf.set(dim, { lo: measure(R, tv[0], k), hi: measure(R, tv[1], k) });
    else if (lf) tolOf.set(dim, { fit: `${lf[0] || ''}${lf[2] || ''}${lf[1] || ''}`.trim() || null });
  }
  for (const id of R.ofType('DIMENSIONAL_SIZE', 'DIMENSIONAL_LOCATION', 'ANGULAR_SIZE', 'ANGULAR_LOCATION', 'DIMENSIONAL_SIZE_WITH_PATH',
    'DIMENSIONAL_LOCATION_WITH_PATH', 'DIRECTED_DIMENSIONAL_LOCATION', 'DIMENSIONAL_SIZE_WITH_DATUM_FEATURE')) {
    const rec = R.get(id);
    const t = typesOf(rec).find((x) => /^(DIRECTED_)?(DIMENSIONAL|ANGULAR)_(SIZE|LOCATION)/.test(x));
    const a = argsOf(rec, t);
    if (!a) continue;
    const size = /SIZE/.test(t);
    const name = (size ? a[1] : a[0]) || '';
    const vs = values.get(id) || [];
    const nominal = vs.find((v) => /nominal/i.test(v.name)) || vs.find((v) => !/limit/i.test(v.name)) || null;
    const lower = vs.find((v) => /lower limit/i.test(v.name)), upper = vs.find((v) => /upper limit/i.test(v.name));
    const tol = tolOf.get(id) || null;
    items.push({ kind: 'dimension', label: `${size ? 'Size' : 'Location'}${name ? `: ${name}` : ''}`, name, id,
      prefix: SIZE_PREFIX[name.toLowerCase()] || '', nominal, lower, upper, tol, annotations: shown(id) });
  }
  // geometric tolerances
  const zoneForm = new Map();
  for (const id of R.ofType('TOLERANCE_ZONE')) {
    const a = argsOf(R.get(id), 'TOLERANCE_ZONE');
    const form = a && argsOf(R.get(a[5]), 'TOLERANCE_ZONE_FORM');
    if (form) for (const d of a[4] || []) zoneForm.set(d && d.r, form[0]);
  }
  for (const id of R.ofType(...Object.keys(GEO_TOL), 'GEOMETRIC_TOLERANCE')) {
    const rec = R.get(id);
    const types = typesOf(rec);
    const kind = types.find((x) => GEO_TOL[x]);
    const g = argsOf(rec, 'GEOMETRIC_TOLERANCE') || (kind && argsOf(rec, kind));
    if (!g || !kind) continue;
    const mag = measure(R, g[2], k);
    const mods = (argsOf(rec, 'GEOMETRIC_TOLERANCE_WITH_MODIFIERS')?.[0] || []).map((m) => m && MODIFIER[m.e]).filter(Boolean);
    const sys = argsOf(rec, 'GEOMETRIC_TOLERANCE_WITH_DATUM_REFERENCE')?.[0] || [];
    const datums = [];
    for (const ds of sys) {
      const s = argsOf(R.get(ds), 'DATUM_SYSTEM');
      if (s) for (const c of s[4] || []) datums.push(datumRef(R, c));
      else { const d = argsOf(R.get(ds), 'DATUM_REFERENCE'); if (d) datums.push(datumLetter(R, d[1])); }
    }
    const cyl = /cylindrical|circular/i.test(zoneForm.get(id) || '');
    const [sym, word] = GEO_TOL[kind];
    items.push({ kind: 'tolerance', label: word, name: g[0] || '', id, symbol: sym, zone: mag, diameter: cyl, modifiers: mods,
      datums: datums.filter(Boolean), annotations: shown(id) });
  }
  // datums (and datum targets)
  for (const id of R.ofType('DATUM')) {
    const a = argsOf(R.get(id), 'DATUM');
    if (!a || typeof a[4] !== 'string') continue;
    items.push({ kind: 'datum', label: `Datum ${a[4]}`, name: a[0] || '', id, letter: a[4], annotations: shown(id) });
  }
  // a datum's annotations are its datum feature's, joined to it by a shape aspect relationship
  const datumOf = new Map();
  for (const id of R.ofType('SHAPE_ASPECT_RELATIONSHIP')) {
    const a = argsOf(R.get(id), 'SHAPE_ASPECT_RELATIONSHIP');
    if (a && a[2] && a[3]) datumOf.set(a[2].r, a[3].r);
  }
  for (const id of R.ofType('DATUM_FEATURE', 'PLACED_DATUM_TARGET_FEATURE', 'DATUM_TARGET')) {
    const d = datumOf.get(id);
    const it = items.find((x) => x.kind === 'datum' && x.id === d);
    if (it) for (const o of shown(id)) if (!it.annotations.includes(o)) it.annotations.push(o);
  }
  for (const it of items) it.value = valueText(it, unit);
  if (!annotations.length && !items.length) return null;
  return { annotations, items, unit: unit || null };
}

// ---------- the pieces ----------

function identity() { return [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]; } // rows x, y, z axes then origin
function placement(R, ref) {
  const a = argsOf(R.get(ref), 'AXIS2_PLACEMENT_3D');
  if (!a) return identity();
  const loc = argsOf(R.get(a[1]), 'CARTESIAN_POINT')?.[1] || [0, 0, 0];
  const dir = (r, d) => { const v = argsOf(R.get(r), 'DIRECTION')?.[1]; return v ? norm(v) : d; };
  const z = dir(a[2], [0, 0, 1]);
  let x = dir(a[3], Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]);
  const d = x[0] * z[0] + x[1] * z[1] + x[2] * z[2];
  x = norm([x[0] - d * z[0], x[1] - d * z[1], x[2] - d * z[2]]);
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  return [...x, ...y, ...z, loc[0] || 0, loc[1] || 0, loc[2] || 0];
}
function norm(v) { const l = Math.hypot(v[0], v[1], v[2] || 0) || 1; return [v[0] / l, v[1] / l, (v[2] || 0) / l]; }
// m then the parent's p: a point in m's frame, in p's
function compose(p, m) {
  const ap = (v, o) => [0, 1, 2].map((j) => p[j] * v[0] + p[3 + j] * v[1] + p[6 + j] * v[2] + (o ? p[9 + j] : 0));
  return [...ap(m.slice(0, 3)), ...ap(m.slice(3, 6)), ...ap(m.slice(6, 9)), ...ap(m.slice(9, 12), true)];
}
const apply = (m, v) => [0, 1, 2].map((j) => m[j] * v[0] + m[3 + j] * v[1] + m[6 + j] * (v[2] || 0) + m[9 + j]);

// an annotation's item: tessellated sets and curve sets (placed), polylines, curve sets of either
function collectCurves(R, ref, m, segs, depth, tris = null) {
  if (!ref || depth > 8) return;
  const rec = R.get(ref);
  if (!rec) return;
  const moved = argsOf(rec, 'REPOSITIONED_TESSELLATED_ITEM');
  const mm = moved ? compose(m, placement(R, moved[0])) : m;
  // (within a complex entity an item's name is REPRESENTATION_ITEM's, and these lose their first
  // argument: the set's children, the curve set's coordinates and strips, are its last ones)
  const named = !rec.parts;
  const set = argsOf(rec, 'TESSELLATED_GEOMETRIC_SET');
  if (set) { for (const c of set[named ? 1 : 0] || []) collectCurves(R, c, mm, segs, depth + 1, tris); return; }
  const curves = argsOf(rec, 'TESSELLATED_CURVE_SET');
  if (curves) {
    const [coords, strips] = named ? curves.slice(1) : curves;
    const pts = argsOf(R.get(coords), 'COORDINATES_LIST')?.[2] || [];
    for (const strip of strips || []) {
      for (let i = 1; i < strip.length; i++) {
        const a = pts[strip[i - 1] - 1], b = pts[strip[i] - 1];
        if (a && b) segs.push(...apply(mm, a), ...apply(mm, b));
      }
    }
    return;
  }
  // filled: arrowheads and the text's glyphs, as triangles (strips and fans, or a list), each
  // vertex an index into the coordinates (through pnindex when that is given); counted from the
  // end, as an edition may lack geometric_link
  const cts = argsOf(rec, 'COMPLEX_TRIANGULATED_SURFACE_SET'), ts = argsOf(rec, 'TRIANGULATED_SURFACE_SET');
  if ((cts || ts) && tris) {
    const a = cts || ts, n = a.length;
    const pts = argsOf(R.get(named ? a[1] : a[0]), 'COORDINATES_LIST')?.[2] || [];
    const pn = (cts ? a[n - 3] : a[n - 2]) || [];
    const at = (i) => pts[(pn.length ? pn[i - 1] : i) - 1];
    const tri = (i, j, l) => {
      if (i === j || j === l || i === l) return;
      const p = at(i), q = at(j), r = at(l);
      if (p && q && r) tris.push(...apply(mm, p), ...apply(mm, q), ...apply(mm, r));
    };
    if (cts) {
      for (const s of a[n - 2] || []) for (let i = 2; i < s.length; i++) tri(s[i - 2], s[i - 1], s[i]);
      for (const f of a[n - 1] || []) for (let i = 2; i < f.length; i++) tri(f[0], f[i - 1], f[i]);
    } else for (const t of a[n - 1] || []) tri(t[0], t[1], t[2]);
    return;
  }
  const poly = argsOf(rec, 'POLYLINE');
  if (poly) {
    const pts = (poly[1] || []).map((p) => argsOf(R.get(p), 'CARTESIAN_POINT')?.[1]).filter(Boolean);
    for (let i = 1; i < pts.length; i++) segs.push(...apply(mm, pts[i - 1]), ...apply(mm, pts[i]));
    return;
  }
  const gset = argsOf(rec, 'GEOMETRIC_CURVE_SET') || argsOf(rec, 'GEOMETRIC_SET');
  if (gset) for (const c of gset[1] || []) collectCurves(R, c, mm, segs, depth + 1, tris);
}

// the line colour of an occurrence's styles, '#rrggbb', or null
const NAMED = { black: '#000000', white: '#ffffff', red: '#ff0000', green: '#00ff00', blue: '#0000ff', yellow: '#ffff00', magenta: '#ff00ff', cyan: '#00ffff' };
function styleColour(R, styles) {
  for (const s of styles || []) {
    for (const st of argsOf(R.get(s), 'PRESENTATION_STYLE_ASSIGNMENT')?.[0] || []) {
      const cs = argsOf(R.get(st), 'CURVE_STYLE');
      if (!cs) continue;
      const col = R.get(cs[3]);
      const rgb = argsOf(col, 'COLOUR_RGB');
      if (rgb) return '#' + rgb.slice(1, 4).map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');
      const pre = argsOf(col, 'DRAUGHTING_PRE_DEFINED_COLOUR');
      if (pre) return NAMED[String(pre[0]).toLowerCase()] || null;
    }
  }
  return null;
}

// a measure: { v, angle, name } -- lengths in mm, angles in degrees -- from a measure entity or a typed value
function measure(R, ref, k) {
  if (ref == null) return null;
  if (typeof ref === 'number') return { v: ref * k, angle: false, name: '' };
  if (ref.t) return { v: (ref.v[0] ?? 0) * (/ANGLE/.test(ref.t) ? 1 : k), angle: /ANGLE/.test(ref.t), name: '' };
  const rec = R.get(ref);
  if (!rec) return null;
  const name = argsOf(rec, 'REPRESENTATION_ITEM')?.[0] || argsOf(rec, 'MEASURE_REPRESENTATION_ITEM')?.[0] || '';
  for (const t of typesOf(rec)) {
    const a = argsOf(rec, t);
    if (!/MEASURE_WITH_UNIT$/.test(t) || !a) continue;
    const raw = a[0] && a[0].t ? a[0].v[0] : a[0];
    if (typeof raw !== 'number') continue;
    if (/ANGLE/.test(t) || /ANGLE/.test(a[0]?.t || '')) return { v: degrees(R, a[1], raw), angle: true, name };
    return { v: raw * k, angle: false, name };
  }
  return null;
}
// an angle's value in degrees: a conversion-based unit named degree says so; else radians
function degrees(R, unit, v) {
  const u = R.get(unit);
  const conv = argsOf(u, 'CONVERSION_BASED_UNIT');
  if (conv && /deg/i.test(conv[0] || '')) return v;
  return v * 180 / Math.PI;
}

function datumLetter(R, ref) {
  const rec = R.get(ref);
  const d = argsOf(rec, 'DATUM');
  if (d) return d[4];
  const common = argsOf(rec, 'COMMON_DATUM_LIST') ?? (Array.isArray(ref) ? ref : null);
  if (common) return common.map((x) => datumLetter(R, x)).filter(Boolean).join('-');
  return null;
}
function datumRef(R, ref) {
  const rec = R.get(ref);
  const c = argsOf(rec, 'DATUM_REFERENCE_COMPARTMENT') || argsOf(rec, 'DATUM_REFERENCE_ELEMENT');
  if (!c) return null;
  const base = c[4];
  const letter = Array.isArray(base) ? base.map((x) => datumRef(R, x) || datumLetter(R, x)).filter(Boolean).join('-') : datumLetter(R, base);
  const mods = (c[5] || []).map((m) => (m && m.e ? MODIFIER[m.e] : null)).filter(Boolean).join('');
  return letter ? letter + mods : null;
}

// ---------- words ----------

// a number as a drawing writes it: up to 4 decimals, trailing zeros dropped
export function num(v) {
  if (v == null || !isFinite(v)) return '?';
  const s = (Math.round(v * 1e4) / 1e4).toFixed(4).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
}
// a length in the file's own unit (mm in, mm out: the drawing's numbers as drawn)
function len(m, unitK) { return m ? (m.angle ? `${num(m.v)}°` : num(m.v / unitK)) : '?'; }

export function valueText(it, unit = null) {
  const k = MM[unit] || 1;
  if (it.kind === 'dimension') {
    // (limits given: written as limits, as the drawing does)
    if (it.lower && it.upper && !it.tol) return `${it.prefix}${len(it.lower, k)} – ${len(it.upper, k)}`;
    if (!it.nominal) return 'no value given';
    let s = `${it.prefix}${len(it.nominal, k)}`;
    const t = it.tol;
    if (t && t.fit) s += ` ${t.fit}`;
    else if (t && t.lo && t.hi) {
      const lo = t.lo.v / (t.lo.angle ? 1 : k), hi = t.hi.v / (t.hi.angle ? 1 : k);
      s += Math.abs(lo + hi) < 1e-9 ? ` ±${num(hi)}` : ` +${num(hi)} / ${lo > 0 ? '+' : ''}${num(lo)}`;
    }
    return s;
  }
  if (it.kind === 'tolerance') {
    return [`${it.symbol} ${it.diameter ? '⌀' : ''}${it.zone ? len(it.zone, k) : '?'}${it.modifiers.join('')}`, ...it.datums].join(' | ');
  }
  return it.letter || '';
}
