// The shown model as USDZ, for Apple's AR Quick Look (File > Save as USDZ, and
// View in AR on an iPhone or iPad: js/ar.js). A USDZ is a zip, stored (not
// compressed), each file's data starting on a 64-byte boundary; this one holds
// a single USDA text layer: Y up, metres, the model standing on the ground
// (its lowest point at y = 0) and centred over the origin, as Quick Look sets
// a model down. Quick Look draws materials, not vertex colours, so each body
// is a mesh per colour of its triangles, each colour a UsdPreviewSurface.
// Loaded when first used (js/export-mesh.js EXPORTS). Pure: no DOM.

import { crc32 } from './crc32.js';
import { SRGB_TO_LINEAR } from './srgb.js';
import { bodyOfInTurns, pacer, withTriangles, ExportRefused } from './export-mesh.js';

// AR Quick Look slows past a few hundred thousand triangles; past this many the file is not written
export const USDZ_MAX_TRIANGLES = 1500000;

const turn = () => new Promise((res) => setTimeout(res, 0));
// a number in the layer: at most 5 decimals (10 µm in metres), no trailing zeros
const f = (v) => { const r = Math.round(v * 1e5) / 1e5; return Object.is(r, -0) ? '0' : String(r); };

// a part's name inside a USDA string: its quote and backslash escaped, control characters spaces
export const usdString = (s) => String(s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[\\"]/g, (c) => `\\${c}`);

// model, ids, basis, names: as js/export-mesh.js's writers take them. -> the .usdz's bytes
export async function toUSDZ(model, ids0, basis, names0 = []) {
  const [ids, names] = withTriangles(model, ids0, names0);
  let tris = 0;
  for (const id of ids) tris += model.header.meshes[id - 1].idxCount / 3;
  if (tris > USDZ_MAX_TRIANGLES) {
    throw new ExportRefused(`not written as USDZ: ${tris.toLocaleString('en-US')} triangles, more than the ${USDZ_MAX_TRIANGLES.toLocaleString('en-US')} AR Quick Look is given here (hide parts first, or save as GLB)`);
  }
  const pace = pacer();
  const N = model.normal, C = model.color;
  // every body's vertices and triangles first: the whole model's box puts it on the ground
  const bodies = [];
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const id of ids) {
    const b = await bodyOfInTurns(model, id, basis, 0.001, pace);
    for (let i = 0; i < b.pos.length; i++) { const k = i % 3; if (b.pos[i] < lo[k]) lo[k] = b.pos[i]; if (b.pos[i] > hi[k]) hi[k] = b.pos[i]; }
    bodies.push(b);
  }
  const shift = [-(lo[0] + hi[0]) / 2, -lo[1], -(lo[2] + hi[2]) / 2];
  const enc = new TextEncoder();
  const out = [];
  const put = (s) => out.push(enc.encode(s));
  put('#usda 1.0\n(\n    defaultPrim = "Root"\n    metersPerUnit = 1\n    upAxis = "Y"\n    customLayerData = {\n        string creator = "cad.place"\n    }\n)\n\n');
  put('def Xform "Root" (\n    kind = "component"\n)\n{\n');
  const materials = new Map(); // "r,g,b" (sRGB bytes) -> its name
  for (const [j, b] of bodies.entries()) {
    const { m, pos, idx } = b;
    // the body's triangles by colour (a triangle's first vertex's)
    const groups = new Map();
    for (let t = 0; t < idx.length; t += 3) {
      const g = m.vtxStart + idx[t];
      const key = `${C[4 * g]},${C[4 * g + 1]},${C[4 * g + 2]}`;
      let l = groups.get(key);
      if (!l) groups.set(key, (l = []));
      l.push(t);
    }
    let k = 0;
    for (const [key, list] of groups) {
      if (!materials.has(key)) materials.set(key, `Colour_${materials.size}`);
      // this piece's own vertices, numbered from 0
      const local = new Map();
      const order = [];
      const fi = new Array(list.length * 3);
      list.forEach((t, n) => {
        for (let c = 0; c < 3; c++) {
          const v = idx[t + c];
          let w = local.get(v);
          if (w === undefined) { w = order.length; local.set(v, w); order.push(v); }
          fi[3 * n + c] = w;
        }
      });
      const pts = [], nrm = [];
      for (const v of order) {
        if (pace()) await turn();
        pts.push(`(${f(pos[3 * v] + shift[0])}, ${f(pos[3 * v + 1] + shift[1])}, ${f(pos[3 * v + 2] + shift[2])})`);
        const g = m.vtxStart + v;
        const n0 = [N[4 * g] / 32767, N[4 * g + 1] / 32767, N[4 * g + 2] / 32767];
        const r = basis.map((a) => n0[0] * a[0] + n0[1] * a[1] + n0[2] * a[2]);
        const l = Math.hypot(...r) || 1;
        nrm.push(`(${f(r[0] / l)}, ${f(r[1] / l)}, ${f(r[2] / l)})`);
      }
      const name = names[j] || m.name || `body ${ids[j]}`;
      put(`    def Mesh "Body_${ids[j]}_${k++}" (\n        doc = "${usdString(name)}"\n    )\n    {\n`);
      put(`        int[] faceVertexCounts = [${new Array(list.length).fill(3).join(', ')}]\n`);
      put(`        int[] faceVertexIndices = [${fi.join(', ')}]\n`);
      put(`        rel material:binding = </Root/Materials/${materials.get(key)}>\n`);
      put(`        normal3f[] normals = [${nrm.join(', ')}] (\n            interpolation = "vertex"\n        )\n`);
      put(`        point3f[] points = [${pts.join(', ')}]\n`);
      put('        uniform token subdivisionScheme = "none"\n        uniform bool doubleSided = 1\n    }\n\n');
    }
  }
  put('    def Scope "Materials"\n    {\n');
  for (const [key, name] of materials) {
    const rgb = key.split(',').map((x) => f(SRGB_TO_LINEAR[+x]));
    put(`        def Material "${name}"\n        {\n            token outputs:surface.connect = </Root/Materials/${name}/Surface.outputs:surface>\n\n`);
    put(`            def Shader "Surface"\n            {\n                uniform token info:id = "UsdPreviewSurface"\n`);
    put(`                color3f inputs:diffuseColor = (${rgb.join(', ')})\n                float inputs:metallic = 0\n                float inputs:roughness = 0.6\n                token outputs:surface\n            }\n        }\n\n`);
  }
  put('    }\n}\n');
  return storedZip64([['model.usda', out]]);
}

// files: [[name, [Uint8Array, ...]]] -> a stored zip whose every file's data starts on a 64-byte
// boundary (USDZ's rule: a reader maps the layer in place), the padding an extra field
export function storedZip64(files) {
  const enc = new TextEncoder();
  const parts = [], central = [];
  let offset = 0;
  for (const [name, chunks] of files) {
    const nm = enc.encode(name);
    let crc = 0, size = 0;
    for (const c of chunks) { crc = crc32(c, 0, c.length, crc); size += c.length; }
    let pad = (64 - ((offset + 30 + nm.length) % 64)) % 64;
    if (pad > 0 && pad < 4) pad += 64; // (an extra field is at least its 4-byte head)
    const local = new DataView(new ArrayBuffer(30 + nm.length + pad));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(8, 0, true); // stored
    local.setUint32(14, crc, true);
    local.setUint32(18, size, true);
    local.setUint32(22, size, true);
    local.setUint16(26, nm.length, true);
    local.setUint16(28, pad, true);
    const lb = new Uint8Array(local.buffer);
    lb.set(nm, 30);
    if (pad) { local.setUint16(30 + nm.length, 0x1986, true); local.setUint16(32 + nm.length, pad - 4, true); }
    parts.push(lb, ...chunks);
    const cd = new DataView(new ArrayBuffer(46 + nm.length));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, size, true);
    cd.setUint32(24, size, true);
    cd.setUint16(28, nm.length, true);
    cd.setUint32(42, offset, true);
    const cb = new Uint8Array(cd.buffer);
    cb.set(nm, 46);
    central.push(cb);
    offset += lb.length + size;
  }
  const cdSize = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const bytes = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of all) { bytes.set(p, o); o += p.length; }
  return bytes;
}
