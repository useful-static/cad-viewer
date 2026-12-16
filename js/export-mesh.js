// The shown model as a mesh file, for a printer, a slicer or another 3D tool
// (feature review 2026-10-29, item 9): STL (binary, no colour), 3MF (a zip,
// one object per body, per-triangle colours) and GLB (binary glTF, one node
// per body, per-vertex colours). Pure: no DOM; the zip uses CompressionStream.
//
// model: a decoded model's global arrays (js/cadmesh.js): position (mm),
// normal (snorm16 x4), color (unorm8 x4, the drawn colours), index (absolute
// vertex numbers), header.meshes (vtxStart, vtxCount, idxStart, idxCount, name).
// ids: the bodies (mesh index + 1) to write, in order.
// basis: three model-frame unit vectors [x, y, z] the output's axes are taken
// along (main.js gives the orientation's: Z up for STL and 3MF, the printing
// convention; Y up for glTF, its own). Coordinates stay in mm except GLB's,
// which glTF fixes in metres.

import { crc32, turn } from './crc32.js';
import { SRGB_TO_LINEAR } from './srgb.js';
import { orientBasis } from './orient.js';
import { MAX_ACCESSOR_VALUES, MAX_PLACED_PARTS, MAX_PLACED_TRIANGLES, MAX_TEXT_BYTES, TEXT_LIMIT_WORDS } from './formats.js';
import { windsAgainstNormals } from './raycast.js';
import { EXPORT_FORMATS } from './export-formats.js';

const dot3 = (P, i, b) => P[i] * b[0] + P[i + 1] * b[1] + P[i + 2] * b[2];

// one body's vertices (in the basis, scaled) and triangles (local numbers). A triangle whose
// winding disagrees with its vertex normals (their sum) is written turned round: the normals are
// the body's outside to the view and to Measure (js/measure-geom.js facingNormals), and STL and
// 3MF carry the winding alone, so a mirrored placement -- wound inward, normals out -- went to a
// slicer inside out while the view showed it right.
// (the vertices [v0, v1) and the triangles' indices [t0, t1) of it, so a writer that gives the page
// turns can take it in pieces: bodyOfInTurns -- r71 A6, Q3)
function bodyRange(model, m, basis, scale, pos, idx, v0, v1, t0, t1) {
  const P = model.position, N = model.normal;
  for (let v = v0; v < v1; v++) {
    const i = (m.vtxStart + v) * 3;
    for (let k = 0; k < 3; k++) pos[v * 3 + k] = dot3(P, i, basis[k]) * scale;
  }
  for (let t = t0; t < t1; t += 3) {
    const a = model.index[m.idxStart + t], b = model.index[m.idxStart + t + 1], c = model.index[m.idxStart + t + 2];
    const turn = windsAgainstNormals(P, N, a, b, c);
    idx[t] = a - m.vtxStart;
    idx[t + 1] = (turn ? c : b) - m.vtxStart;
    idx[t + 2] = (turn ? b : c) - m.vtxStart;
  }
}
// (in pieces, a turn when the export's work since its last turn reaches BODY_PIECE vertices or
// triangles -- one pacer for the whole export: a 5 M-triangle body took 223 ms in one task, and a
// turn after every body's piece cost 4 ms a body, seconds over an assembly of small ones -- r72)
const BODY_PIECE = 200000;
// pacer() -> step(n): true when n more units bring the work since the last turn to BODY_PIECE
export function pacer() {
  let left = BODY_PIECE;
  return (n = 1) => ((left -= n) <= 0 ? ((left = BODY_PIECE), true) : false);
}
export async function bodyOfInTurns(model, id, basis, scale, pace) {
  const m = model.header.meshes[id - 1];
  const pos = new Float32Array(m.vtxCount * 3), idx = new Uint32Array(m.idxCount);
  for (let v = 0; v < m.vtxCount; v += BODY_PIECE) {
    const v1 = Math.min(m.vtxCount, v + BODY_PIECE);
    bodyRange(model, m, basis, scale, pos, idx, v, v1, 0, 0);
    if (pace(v1 - v)) await turn();
  }
  for (let t = 0; t < m.idxCount; t += 3 * BODY_PIECE) {
    const t1 = Math.min(m.idxCount, t + 3 * BODY_PIECE);
    bodyRange(model, m, basis, scale, pos, idx, 0, 0, t, t1);
    if (pace((t1 - t) / 3)) await turn();
  }
  return { m, pos, idx };
}

// ---- STL ----
// s as UTF-8 in at most n bytes, cut before a character that would not fit whole
export function utf8Within(s, n) {
  const b = new TextEncoder().encode(s);
  if (b.length <= n) return b;
  let e = n;
  while (e > 0 && (b[e] & 0xc0) === 0x80) e--;
  return b.subarray(0, e);
}
// (async, a turn between pieces, as 3MF's: 2 M triangles held the page 422 ms here and 1,179 ms in
// GLB, against 399 ms at most for 3MF -- r72 A7)
export async function toSTL(model, ids0, basis, name = 'model') {
  const [ids] = withTriangles(model, ids0, []);
  const pace = pacer();
  let n = 0;
  for (const id of ids) n += model.header.meshes[id - 1].idxCount / 3;
  const buf = new ArrayBuffer(84 + 50 * n);
  const dv = new DataView(buf);
  // the header must not start with "solid" (an ASCII STL's first word)
  // (80 BYTES, cut at a whole character: cut at 80 characters, a name of 21 CJK characters was
  // more than 80 bytes of UTF-8 and the export threw "offset is out of bounds" -- r64 A1)
  new Uint8Array(buf, 0, 80).set(utf8Within(`cad.place export: ${name}`, 80));
  dv.setUint32(80, n, true);
  let o = 84;
  for (const id of ids) {
    const { pos, idx } = await bodyOfInTurns(model, id, basis, 1, pace);
    for (let t = 0; t < idx.length; t += 3) {
      if (pace()) await turn();
      const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      for (const f of [nx, ny, nz]) { dv.setFloat32(o, f, true); o += 4; }
      for (const q of [a, b, c]) for (let k = 0; k < 3; k++) { dv.setFloat32(o, pos[q + k], true); o += 4; }
      dv.setUint16(o, 0, true);
      o += 2;
    }
  }
  return new Uint8Array(buf);
}

// ---- a zip (3MF's container): deflated entries, CRC-32 ----
export { crc32 };
// (written a piece at a time, the page given a turn once DEFLATE_MS of it has passed: a browser
// compresses on the page's own thread, and a Blob's stream fed it a 3MF's whole text in one task,
// 1.96 s for the rack -- lever 47)
const DEFLATE_PIECE = 2 ** 18, DEFLATE_MS = 12;
async function deflateRaw(chunks) {
  const s = new CompressionStream('deflate-raw'), w = s.writable.getWriter();
  const out = new Response(s.readable).arrayBuffer();
  out.catch(() => {}); // (a failure is the write's to tell)
  let since = performance.now();
  for (const c of chunks) for (let at = 0; at < c.length; at += DEFLATE_PIECE) {
    await w.write(c.subarray(at, at + DEFLATE_PIECE));
    if (performance.now() - since >= DEFLATE_MS) { await turn(); since = performance.now(); }
  }
  await w.close();
  return new Uint8Array(await out);
}
// files: [[name, Uint8Array | [Uint8Array, ...]]] -> the zip's bytes. An entry may come in chunks,
// so no one string or array holds a large part whole (a 3MF of 9 M triangles, one string, ran past
// the engine's string limit: "Invalid string length" -- r70 Q4)
export async function zip(files) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, entry] of files) {
    const chunks = Array.isArray(entry) ? entry : [entry];
    const nm = enc.encode(name);
    let crc = 0, size = 0;
    // (a turn between chunks of an entry in many: the CRC over a 436 MB part, one task, held the page
    // 1.4 s after to3MF's batches had let it answer -- r71 A6, Q3)
    // (every 8 MB, about 25 ms of it: not after each chunk, a turn's 4 ms each of 378)
    let since = 0;
    for (const c of chunks) {
      if (since >= 8 * 2 ** 20) { await turn(); since = 0; }
      crc = crc32(c, 0, c.length, crc); size += c.length; since += c.length;
    }
    const comp = await deflateRaw(chunks);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(8, 8, true); // deflate
    local.setUint32(14, crc, true);
    local.setUint32(18, comp.length, true);
    local.setUint32(22, size, true);
    local.setUint16(26, nm.length, true);
    parts.push(new Uint8Array(local.buffer), nm, comp);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(10, 8, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, comp.length, true);
    cd.setUint32(24, size, true);
    cd.setUint16(28, nm.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), nm);
    offset += 30 + nm.length + comp.length;
  }
  const cdSize = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of all) { out.set(p, o); o += p.length; }
  return out;
}

// ---- 3MF ----
// (a character XML 1.0 does not allow -- a control character, a lone surrogate, U+FFFE/FFFF --
// becomes U+FFFD: written as it was, a body name with one made a 3MF no strict XML parser reads -- r64 A3)
export const xmlEsc = (s) => String(s)
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '�')
  .replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const hex2 = (v) => v.toString(16).padStart(2, '0').toUpperCase();
// (6 decimals, a micrometre's thousandth: 5 collapsed 65 more of the rack's sliver triangles than
// STL's float32 does, read back 1,084,285 of 1,085,051 against STL's 1,084,350; 6 reads back
// 1,084,350, the file 1.45 % larger -- r128 L1)
// (v a float32: v * 1e6 is exact in a double, so this rounds as toFixed(6) does, without its zeros to
// cut off; past 1e9, toFixed itself)
export const num = (v) => {
  if (Number.isInteger(v)) return String(v);
  const a = Math.abs(v);
  if (!(a < 1e9)) return v.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
  const s = String(Math.round(a * 1e6) / 1e6);
  return v < 0 ? `-${s}` : s;
};

// The bodies an export writes: those with a triangle (an empty one became a glTF accessor of count
// 0 with min / max [null, null, null], invalid glTF 2.0, and a 3MF object with an empty mesh),
// each with its name
// (the one rule for the page's export, its "saved: N bodies" note and cadmesh-export.mjs: each
// counts and refuses by it -- counted before the writers dropped the empty ones, a GLB of 1 node
// said 2 bodies, and one of none was written: invalid glTF, a 3MF without a material)
export const exportable = (model, ids) => ids.filter((id) => model.header.meshes[id - 1].idxCount > 0);
// (the one refusal, said one way, by every writer -- STL's too, which wrote an 84-byte file)
export const NOTHING_TO_EXPORT = 'nothing to export (no body left to write has a triangle)';
// A writer's refusal -- what the viewer would not read back, nothing to write -- told apart from a
// writer's own fault (a TypeError), which cadmesh-export.mjs reported as a format's refusal (r73 Q5).
// Its name stays "Error": the page and the tests read its words as they were.
export class ExportRefused extends Error {}
export function withTriangles(model, ids, names) {
  const keep = ids.map((id, j) => [id, names[j]]);
  const ok = new Set(exportable(model, ids));
  const kept = keep.filter(([id]) => ok.has(id));
  if (!kept.length) throw new ExportRefused(NOTHING_TO_EXPORT);
  // (no more triangles than the viewer's own readers place: 10,000,001 were written as STL and GLB,
  // and the viewer then refused to open either -- r72 A6. Every writer, by the one cap)
  let n = 0;
  for (const [id] of kept) n += model.header.meshes[id - 1].idxCount / 3;
  if (n > MAX_PLACED_TRIANGLES) throw new ExportRefused(tooManyToExport(n));
  return [kept.map((x) => x[0]), kept.map((x) => x[1])];
}
export const tooManyToExport = (n) => `not written: ${n.toLocaleString('en-US')} triangles, more than the ${MAX_PLACED_TRIANGLES.toLocaleString('en-US')} this viewer reads`;

// (maxText, maxColours: the reader's limits, a test's smaller ones)
export async function to3MF(model, ids0, basis, names0 = [], maxText = MAX_TEXT_BYTES, maxColours = MAX_PLACED_PARTS) {
  const [ids, names] = withTriangles(model, ids0, names0);
  const pace = pacer();
  // one base material per distinct colour (each triangle takes its first
  // vertex's), so a body's per-face colours survive
  const colours = new Map();
  const C = model.color;
  // (kept by number: its "#RRGGBB" made once a colour, not once a triangle)
  const colourOf = (v) => {
    const k = (C[4 * v] << 16) | (C[4 * v + 1] << 8) | C[4 * v + 2];
    let i = colours.get(k);
    if (i === undefined) colours.set(k, (i = colours.size));
    return i;
  };
  // (the objects as bytes, a batch of vertices or triangles at a time: r70 Q4)
  const enc = new TextEncoder();
  const objects = [];
  // (and the page given a turn between batches: 5 M triangles held its thread 16.8 s, the tab frozen
  // with "exporting…" -- r70 Q4)
  const BATCH = 20000;
  let batch = [], bytes = 0;
  // (no larger a model part than the viewer's own reader takes: past it, a 7.6 M-triangle plate wrote
  // a 3MF the viewer then refused to open, "unpacks to 618 MB, more than the 500 MB of text this
  // viewer reads" -- r71 A5. Refused as soon as the text passes it, the other two named)
  const flush = () => {
    if (!batch.length) return;
    const b = enc.encode(batch.join(''));
    batch = [];
    if ((bytes += b.length) > maxText) throw new ExportRefused(`not written as 3MF: its model part would be ${TEXT_LIMIT_WORDS} (STL or GLB writes it)`);
    objects.push(b);
  };
  const put = async (s) => { batch.push(s); if (batch.length >= BATCH) { flush(); await turn(); } };
  for (const [j, id] of ids.entries()) {
    const { m, pos, idx } = await bodyOfInTurns(model, id, basis, 1, pace);
    // (pid and pindex on the object too, its first triangle's colour: "If this object contains any
    // triangles with assigned properties, the object MUST specify pid and pindex", 3MF core spec
    // ch. 4 -- the triangles alone carried them, r128's unverified point)
    const pindex = colourOf(m.vtxStart + idx[0]);
    await put(`<object id="${j + 2}" type="model" pid="1" pindex="${pindex}" name="${xmlEsc(names[j] || m.name || `body ${id}`)}"><mesh><vertices>`);
    for (let v = 0; v < m.vtxCount; v++) {
      batch.push(`<vertex x="${num(pos[3 * v])}" y="${num(pos[3 * v + 1])}" z="${num(pos[3 * v + 2])}"/>`);
      if (batch.length >= BATCH) { flush(); await turn(); }
    }
    await put('</vertices><triangles>');
    for (let t = 0; t < idx.length; t += 3) {
      batch.push(`<triangle v1="${idx[t]}" v2="${idx[t + 1]}" v3="${idx[t + 2]}" pid="1" p1="${colourOf(m.vtxStart + idx[t])}"/>`);
      if (batch.length >= BATCH) { flush(); await turn(); }
    }
    await put('</triangles></mesh></object>');
  }
  flush();
  // (no more colours than the reader takes base materials: a scan of 2.1 M colours wrote a 3MF the
  // viewer refused -- r72 Q5)
  if (colours.size > maxColours) throw new ExportRefused(`not written as 3MF: its ${colours.size.toLocaleString('en-US')} colours are more than the ${maxColours.toLocaleString('en-US')} this viewer reads (GLB writes them)`);
  // (the materials are known once every triangle has been: written before the objects in the file)
  const mats = [...colours.keys()].map((c, i) => `<base name="colour ${i + 1}" displaycolor="#${hex2(c >> 16)}${hex2((c >> 8) & 255)}${hex2(c & 255)}"/>`).join('');
  const modelXml = [enc.encode('<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">'
    + `<resources><basematerials id="1">${mats}</basematerials>`), ...objects,
  enc.encode(`</resources><build>${ids.map((_, j) => `<item objectid="${j + 2}"/>`).join('')}</build></model>`)];
  // (the whole part, its materials and build too, as the reader counts it)
  if (modelXml.reduce((s, p) => s + p.length, 0) > maxText) throw new ExportRefused(`not written as 3MF: its model part would be ${TEXT_LIMIT_WORDS} (STL or GLB writes it)`);
  return zip([
    ['[Content_Types].xml', enc.encode('<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>')],
    ['_rels/.rels', enc.encode('<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>')],
    ['3D/3dmodel.model', modelXml],
  ]);
}

// ---- GLB ----
export async function toGLB(model, ids0, basis, names0 = []) { // (async with turns: r72 A7, as toSTL)
  const [ids, names] = withTriangles(model, ids0, names0);
  const chunks = [];
  let binLen = 0;
  const views = [], accessors = [], meshes = [], nodes = [];
  const add = (arr, target) => {
    const pad = (4 - (binLen % 4)) % 4;
    if (pad) { chunks.push(new Uint8Array(pad)); binLen += pad; }
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    views.push({ buffer: 0, byteOffset: binLen, byteLength: bytes.length, ...(target ? { target } : {}) });
    chunks.push(bytes);
    binLen += bytes.length;
    return views.length - 1;
  };
  // (no accessor of more values than the reader takes, before any is built: a body's colours are 4
  // a vertex, and 7.6 M triangles of their own vertices wrote 91.2 M of them -- r73 A3)
  for (const id of ids) {
    const m = model.header.meshes[id - 1], most = Math.max(4 * m.vtxCount, m.idxCount);
    if (most > MAX_ACCESSOR_VALUES) throw new ExportRefused(`not written as GLB: ${m.name || `body ${id}`} would need an accessor of ${most.toLocaleString('en-US')} values, more than the ${MAX_ACCESSOR_VALUES.toLocaleString('en-US')} this viewer reads (STL or 3MF writes it)`);
  }
  const pace = pacer();
  for (const [j, id] of ids.entries()) {
    const { m, pos, idx } = await bodyOfInTurns(model, id, basis, 0.001, pace);
    const nrm = new Float32Array(m.vtxCount * 3);
    // (linear, as glTF's COLOR_0 is, in normalized 16 bits -- in 8 the darks band: r70 Q1)
    const col = new Uint16Array(m.vtxCount * 4);
    const lin = (b) => Math.round(SRGB_TO_LINEAR[b] * 65535);
    const N = model.normal, C = model.color;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let v = 0; v < m.vtxCount; v++) {
      if (pace()) await turn();
      const g = m.vtxStart + v;
      const n0 = [N[4 * g] / 32767, N[4 * g + 1] / 32767, N[4 * g + 2] / 32767];
      const r = basis.map((b) => n0[0] * b[0] + n0[1] * b[1] + n0[2] * b[2]);
      const l = Math.hypot(...r) || 1;
      for (let k = 0; k < 3; k++) {
        nrm[3 * v + k] = r[k] / l;
        lo[k] = Math.min(lo[k], pos[3 * v + k]);
        hi[k] = Math.max(hi[k], pos[3 * v + k]);
      }
      col.set([lin(C[4 * g]), lin(C[4 * g + 1]), lin(C[4 * g + 2]), 65535], 4 * v);
    }
    const a0 = accessors.length;
    accessors.push({ bufferView: add(pos, 34962), componentType: 5126, count: m.vtxCount, type: 'VEC3', min: lo, max: hi });
    accessors.push({ bufferView: add(nrm, 34962), componentType: 5126, count: m.vtxCount, type: 'VEC3' });
    accessors.push({ bufferView: add(col, 34962), componentType: 5123, normalized: true, count: m.vtxCount, type: 'VEC4' });
    accessors.push({ bufferView: add(idx, 34963), componentType: 5125, count: idx.length, type: 'SCALAR' });
    const name = names[j] || m.name || `body ${id}`;
    meshes.push({ name, primitives: [{ attributes: { POSITION: a0, NORMAL: a0 + 1, COLOR_0: a0 + 2 }, indices: a0 + 3, material: 0 }] });
    nodes.push({ name, mesh: j });
  }
  const json = {
    asset: { version: '2.0', generator: 'cad.place' },
    scene: 0, scenes: [{ nodes: nodes.map((_, i) => i) }], nodes, meshes,
    // white, so the vertex colours show as they are
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.8 }, doubleSided: true }],
    accessors, bufferViews: views, buffers: [{ byteLength: binLen }],
  };
  let js = new TextEncoder().encode(JSON.stringify(json));
  const jpad = (4 - (js.length % 4)) % 4;
  if (jpad) { const t = new Uint8Array(js.length + jpad).fill(0x20); t.set(js); js = t; }
  const bpad = (4 - (binLen % 4)) % 4;
  const total = 12 + 8 + js.length + 8 + binLen + bpad;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); // "glTF"
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, js.length, true);
  dv.setUint32(16, 0x4e4f534a, true); // "JSON"
  out.set(js, 20);
  let o = 20 + js.length;
  dv.setUint32(o, binLen + bpad, true);
  dv.setUint32(o + 4, 0x004e4942, true); // "BIN\0"
  o += 8;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

// The axes an export takes, as model-frame unit vectors [x, y, z], for the model's orientation
// (js/orient.js, "+z-y") and the file's up ('z': the printing convention, STL and 3MF; 'y':
// glTF's): the page's File > Export and cadmesh-export.mjs alike
export function exportBasis(orient, up) {
  const b = orientBasis(orient);
  return up === 'z' ? [b.right, b.front.map((v) => -v), b.up] : [b.right, b.up, b.front];
}

// The export formats: js/export-formats.js's rows (label, MIME type, which way is up), each with
// its writer, all called alike: write(model, ids, basis, { names, base }) -> bytes (or a promise
// of them). main.js builds File > Export's buttons from those rows at the start and loads this
// module when a format is first used.
export const EXPORTS = {
  stl: { ...EXPORT_FORMATS.stl, write: (m, ids, b, { base }) => toSTL(m, ids, b, base) },
  '3mf': { ...EXPORT_FORMATS['3mf'], write: (m, ids, b, { names }) => to3MF(m, ids, b, names) },
  glb: { ...EXPORT_FORMATS.glb, write: (m, ids, b, { names }) => toGLB(m, ids, b, names) },
  // (its writer, js/usdz.js, loaded when first used)
  usdz: { ...EXPORT_FORMATS.usdz, write: async (m, ids, b, { names }) => (await import('./usdz.js')).toUSDZ(m, ids, b, names) },
};
