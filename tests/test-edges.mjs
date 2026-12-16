#!/usr/bin/env node
// The edge list and body facts (js/edges.js) on bodies built the way
// OpenCascade meshes them: every face with its own vertices.
//   node tests/test-edges.mjs  (exit 0 = all pass)

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EDGE_STRIDE, SIL_STRIDE, bodyTable, buildEdges, edgeInstances, silhouetteInstances, typedList } from '../js/edges.js';
import { decodeCadmesh, encodeCadmesh } from '../js/cadmesh.js';

import { test, done } from './harness.mjs';

// (lever 55) an edge's slot is in its lower vertex's own table: one vertex on every edge of a fan
// has a table as large as the fan, and no long probe run in it
test('a 300,000-triangle fan about one corner: its rim and no more, at once', () => {
  const n = 300000, positions = new Float32Array((n + 2) * 3), indices = new Uint32Array(n * 3);
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI;
    positions.set([1000 * Math.cos(a), 1000 * Math.sin(a), 0], (i + 1) * 3);
  }
  for (let i = 0; i < n; i++) indices.set([0, i + 1, i + 2], i * 3);
  const mesh = { vtxStart: 0, vtxCount: n + 2, idxStart: 0, idxCount: n * 3, bbox: { min: [-1000, 0, 0], max: [1000, 1000, 0] } };
  const t0 = Date.now();
  const { edges, facts } = buildEdges({ position: positions, index: indices, meshes: [mesh] });
  assert.ok(Date.now() - t0 < 5000, `${Date.now() - t0} ms`);
  assert.equal(edges.length / 2, n + 2);
  assert.ok(!facts.closed[0]);
});

// one body from faces, each a list of quads [p0, p1, p2, p3] (CCW seen from
// outside) sharing vertices within the face only
function body(faces, kind = null) {
  const positions = [];
  const indices = [];
  for (const quads of faces) {
    const base = positions.length / 3;
    const ids = new Map();
    const vid = (p) => {
      const k = p.join(',');
      if (!ids.has(k)) { ids.set(k, base + ids.size); positions.push(...p); }
      return ids.get(k);
    };
    for (const [a, b, c, d] of quads) {
      const [ia, ib, ic, id] = [a, b, c, d].map(vid);
      indices.push(ia, ib, ic, ia, ic, id);
    }
  }
  return { name: 'b', positions: Float32Array.from(positions), indices: Uint32Array.from(indices), kind };
}

// the six faces of an axis box, outward CCW
function boxFaces(x0, y0, z0, x1, y1, z1, skip = []) {
  const f = {
    bottom: [[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]],
    top: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
    front: [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
    back: [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]],
    left: [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]],
    right: [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]],
  };
  return Object.entries(f).filter(([k]) => !skip.includes(k)).map(([, q]) => [q]);
}

// a decoded model from bodies
const model = (bodies) => {
  const m = decodeCadmesh(encodeCadmesh({ meshes: bodies }, { edges: false }));
  return { position: m.position, index: m.index, meshes: m.header.meshes };
};

test('a box has 12 unique edges, no silhouette candidates, and is closed by the mesh', () => {
  const r = buildEdges(model([body(boxFaces(0, 0, 0, 2, 3, 4))]));
  assert.equal(r.edges.length / 2, 12);
  assert.equal(r.silhouettes.length, 0);
  assert.deepEqual(r.facts.closed, [true]);
  assert.ok(Math.abs(r.facts.area[0] - 2 * (6 + 8 + 12)) < 1e-9, `area ${r.facts.area[0]}`);
  assert.ok(Math.abs(r.facts.volume[0] - 24) < 1e-9, `volume ${r.facts.volume[0]}`);
});
test('the kept copy of an edge is the lower-numbered face\'s', () => {
  const m = model([body(boxFaces(0, 0, 0, 1, 1, 1))]);
  const r = buildEdges(m);
  // the bottom face is first (vertices 0-3): its 4 edges all come from it
  const fromBottom = [];
  for (let e = 0; e < r.edges.length; e += 2) if (r.edges[e] < 4 && r.edges[e + 1] < 4) fromBottom.push(e / 2);
  assert.equal(fromBottom.length, 4);
});
test('a box missing its top is open; still 12 edges (the rim once)', () => {
  const r = buildEdges(model([body(boxFaces(0, 0, 0, 1, 1, 1, ['top']))]));
  assert.equal(r.edges.length / 2, 12);
  assert.deepEqual(r.facts.closed, [false]);
});
test('the converter\'s kind decides closed, not the mesh', () => {
  const r = buildEdges(model([body(boxFaces(0, 0, 0, 1, 1, 1, ['top']), 'capped'), body(boxFaces(2, 0, 0, 3, 1, 1), 'open')]));
  assert.deepEqual(r.facts.closed, [true, false]);
});
test('a body of no area is not closed, whatever its converter calls it (UI design round 32, R32-1: the RK3399\'s 2-triangle bodies of no size, "closed", read "≈ 0 mm³ · 6 closed")', () => {
  // (one quad, all four corners at one point: two triangles of no area)
  const p = [5, 5, 5];
  const r = buildEdges(model([body([[[p, p, p, p]]], 'closed'), body(boxFaces(0, 0, 0, 1, 1, 1), 'closed')]));
  assert.deepEqual(r.facts.closed, [false, true]);
});
test('a mirrored body has a positive volume', () => {
  const b = body(boxFaces(0, 0, 0, 2, 2, 2));
  for (let i = 0; i < b.positions.length; i += 3) b.positions[i] = -b.positions[i];
  const r = buildEdges(model([b]));
  assert.ok(Math.abs(r.facts.volume[0] - 8) < 1e-9, `volume ${r.facts.volume[0]}`);
});
test('-0 and +0 weld: a face meeting another at x = -0 still joins it', () => {
  const b = body(boxFaces(0, 0, 0, 1, 1, 1));
  // the left face (x0 = 0) written with -0
  const faces = boxFaces(0, 0, 0, 1, 1, 1);
  const left = body([faces[4]]);
  for (let i = 0; i < left.positions.length; i += 3) left.positions[i] = -0;
  const merged = body([...faces.slice(0, 4), faces[5]]);
  const off = merged.positions.length / 3;
  merged.positions = Float32Array.from([...merged.positions, ...left.positions]);
  merged.indices = Uint32Array.from([...merged.indices, ...[...left.indices].map((i) => i + off)]);
  assert.equal(buildEdges(model([merged])).edges.length / 2, 12);
  assert.equal(buildEdges(model([b])).edges.length / 2, 12);
});
test('two bodies sharing a face position do not weld across bodies', () => {
  const r = buildEdges(model([body(boxFaces(0, 0, 0, 1, 1, 1)), body(boxFaces(1, 0, 0, 2, 1, 1))]));
  assert.equal(r.edges.length / 2, 24);
});

// a curved face: a half-tube of n flat strips, one face (shared vertices)
function tube(n, flipOne = false) {
  const quads = [];
  for (let i = 0; i < n; i++) {
    const a0 = (Math.PI * i) / n, a1 = (Math.PI * (i + 1)) / n;
    quads.push([[Math.cos(a0), Math.sin(a0), 0], [Math.cos(a0), Math.sin(a0), 1], [Math.cos(a1), Math.sin(a1), 1], [Math.cos(a1), Math.sin(a1), 0]]);
  }
  const b = body([quads]);
  if (flipOne) { const t = 3; [b.indices[t * 3 + 1], b.indices[t * 3 + 2]] = [b.indices[t * 3 + 2], b.indices[t * 3 + 1]]; }
  return b;
}
test('a curved face: its rib edges are candidates, the coplanar diagonals are not', () => {
  const r = buildEdges(model([tube(8)]));
  // 8 strips: 7 ribs between strips; each strip's diagonal joins coplanar triangles
  assert.equal(r.silhouettes.length / 2, 7);
  assert.equal(r.edges.length / 2, 2 * 8 + 2, 'two arcs of 8 segments and the two straight ends');
});
test('a flipped triangle does not make its edges outline candidates', () => {
  const r = buildEdges(model([tube(8, true)]));
  assert.equal(r.silhouettes.length / 2, 7);
  // each candidate's normals: unit, and within the strip angle of each other
  const n = r.silhouetteNormals;
  for (let i = 0; i < n.length; i += 8) {
    const dot = (n[i] * n[i + 4] + n[i + 1] * n[i + 5] + n[i + 2] * n[i + 6]) / 32767 ** 2;
    assert.ok(dot > Math.cos(Math.PI / 4), `candidate ${i / 8} normals dot ${dot}`);
  }
});
test('past the cap the candidates are left out and counted', () => {
  const r = buildEdges(model([tube(8)]), { silhouetteCap: 6 });
  assert.equal(r.silhouettes, null);
  assert.equal(r.silhouettesOmitted, 7);
  assert.equal(r.edges.length / 2, 18, 'boundary edges are kept');
  // exactly at the cap: all kept, the same as with no cap
  const at = buildEdges(model([tube(8)]), { silhouetteCap: 7 }), all = buildEdges(model([tube(8)]));
  assert.deepEqual([at.silhouettesOmitted, [...at.silhouettes], [...at.silhouetteNormals]], [0, [...all.silhouettes], [...all.silhouetteNormals]]);
});
test('the edges and silhouettes collect in typed lists, the candidates only up to the cap: no plain array, which V8 cannot grow past 112.8 M entries (a 9.9 M-triangle PLY refused, r40 Q1)', () => {
  const l = typedList(Uint32Array, 2);
  for (let i = 0; i < 9; i++) { l.room(1); l.a[l.n++] = i; }
  assert.deepEqual([[...l.done()], l.done() instanceof Uint32Array], [[0, 1, 2, 3, 4, 5, 6, 7, 8], true]);
  // (the elements a plain array was asked to hold while building: per body only its facts)
  const m = model([tube(64)]), push = Array.prototype.push;
  let pushed = 0;
  Array.prototype.push = function (...xs) { pushed += xs.length; return push.apply(this, xs); };
  let r;
  try { r = buildEdges(m, { silhouetteCap: 3 }); } finally { Array.prototype.push = push; }
  assert.deepEqual([r.silhouettesOmitted, r.edges.length / 2], [63, 2 * 64 + 2]);
  assert.ok(pushed <= 32, `elements pushed into plain arrays: ${pushed}`);
  // (the candidates' lists never hold more than the cap's: past it they are only counted -- r41 Q6)
  const most = [];
  const watched = (T) => {
    const l = typedList(T), k = most.push(0) - 1, room = l.room;
    l.room = (n) => { room(n); most[k] = Math.max(most[k], l.n + n); };
    return l;
  };
  const w = buildEdges(m, { silhouetteCap: 3, list: watched });
  assert.deepEqual([w.silhouettesOmitted, most[1], most[2]], [63, 2 * 3, 8 * 3], 'the edges, then the pairs and normals up to the cap');
});

test('edge instances: both ends, the body id and the kept face\'s colour, 32 bytes each', () => {
  const faces = boxFaces(0, 0, 0, 1, 1, 1);
  const m = decodeCadmesh(encodeCadmesh({ meshes: [body(faces.slice(0, 1)), body(faces)] }, { edges: false }));
  // colour the second body's first face (vertices 4-7) red, the rest stays grey
  for (let v = 4; v < 8; v++) m.color.set([255, 0, 0, 255], v * 4);
  const r = buildEdges({ position: m.position, index: m.index, meshes: m.header.meshes });
  const buf = edgeInstances(m, r.edges);
  assert.equal(buf.byteLength, (r.edges.length / 2) * EDGE_STRIDE);
  const f = new Float32Array(buf);
  const b = new Uint8Array(buf);
  const n = r.edges.length / 2;
  for (let e = 0; e < n; e++) {
    const a = r.edges[e * 2], c = r.edges[e * 2 + 1];
    assert.deepEqual([...f.slice(e * 8, e * 8 + 6)], [...m.position.slice(a * 3, a * 3 + 3), ...m.position.slice(c * 3, c * 3 + 3)]);
    assert.deepEqual([...b.slice(e * 32 + 24, e * 32 + 28)], [...m.id.slice(a * 4, a * 4 + 4)]);
  }
  // the second body's bottom face is its lowest: its 4 edges come out red
  const red = [];
  for (let e = 0; e < n; e++) if (b[e * 32 + 28] === 255 && b[e * 32 + 29] === 0) red.push(e);
  assert.equal(red.length, 4);
});

test('silhouette instances: the edge instance, then both normals, 48 bytes each', () => {
  const m = decodeCadmesh(encodeCadmesh({ meshes: [tube(8)] }, { edges: false }));
  const r = buildEdges({ position: m.position, index: m.index, meshes: m.header.meshes });
  const buf = silhouetteInstances(m, r.silhouettes, r.silhouetteNormals);
  const n = r.silhouettes.length / 2;
  assert.equal(buf.byteLength, n * SIL_STRIDE);
  const plain = new Uint8Array(edgeInstances(m, r.silhouettes));
  const b = new Uint8Array(buf);
  const s = new Int16Array(buf);
  for (let e = 0; e < n; e++) {
    assert.deepEqual([...b.slice(e * 48, e * 48 + 32)], [...plain.slice(e * 32, e * 32 + 32)]);
    assert.deepEqual([...s.slice(e * 24 + 16, e * 24 + 24)], [...r.silhouetteNormals.slice(e * 8, e * 8 + 8)]);
  }
});

test('the body table: slot 0 empty, then each body\'s centre and half-diagonal', () => {
  const h = { meshes: [{ bbox: { min: [0, 0, 0], max: [2, 2, 1] } }, { bbox: null }, { bbox: { min: [-1, -1, -1], max: [1, 1, 1] } }] };
  const t = bodyTable(h);
  assert.equal(t.length, 4 * 8);
  assert.deepEqual([...t.slice(0, 8)], [0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual([...t.slice(12, 16)], [1, 1, 0.5, 1.5]);
  assert.deepEqual([...t.slice(20, 24)], [0, 0, 0, 0], 'no vertices: radius 0');
  assert.ok(Math.abs(t[31] - Math.sqrt(3)) < 1e-6);
});
// (r112 M edges-O14) the half-diagonal is each axis's own extent, for a body away from the origin
test('the body table\'s radius is the half-diagonal of a box away from the origin (r112 M edges-O14)', () => {
  const t = bodyTable({ meshes: [{ bbox: { min: [10, 0, 0], max: [12, 2, 2] } }, { bbox: { min: [0, 10, 0], max: [2, 12, 2] } }] });
  assert.deepEqual([...t.slice(12, 15)], [11, 1, 1]);
  assert.ok(Math.abs(t[15] - Math.sqrt(3)) < 1e-6, String(t[15]));
  assert.ok(Math.abs(t[23] - Math.sqrt(3)) < 1e-6, String(t[23]));
});

// A body whose triangles share no edge has 3 boundary edges per triangle: the
// hash tables must not fill (a full open-addressed table probes forever). Run
// in a child process with a time limit, so a hang fails instead of stalling.
test('one-triangle faces and a triangle soup finish: no hash table fills', () => {
  const edgesUrl = new URL('../js/edges.js', import.meta.url).href;
  const ribbon = `
    import { buildEdges } from ${JSON.stringify(edgesUrl)};
    const nt = 512, pts = [];
    for (let i = 0; i < nt + 2; i++) pts.push([Math.floor(i / 2), i % 2, 0]);
    const position = new Float32Array(nt * 9), index = new Uint32Array(nt * 3);
    for (let t = 0; t < nt; t++) {
      const tri = t % 2 ? [t, t + 2, t + 1] : [t, t + 1, t + 2];
      tri.forEach((p, k) => { position.set(pts[p], (t * 3 + k) * 3); index[t * 3 + k] = t * 3 + k; });
    }
    const r = buildEdges({ position, index, meshes: [{ vtxStart: 0, vtxCount: nt * 3, idxStart: 0, idxCount: nt * 3, kind: 'sheet',
      bbox: { min: [0, 0, 0], max: [nt / 2 + 1, 1, 0] } }] });
    console.log(r.edges.length / 2);`;
  const soup = `
    import { buildEdges } from ${JSON.stringify(edgesUrl)};
    const nt = 1000, position = new Float32Array(nt * 9);
    for (let i = 0; i < nt * 9; i++) position[i] = i * 0.001 + 1;
    const index = Uint32Array.from({ length: nt * 3 }, (_, i) => i);
    const r = buildEdges({ position, index, meshes: [{ vtxStart: 0, vtxCount: nt * 3, idxStart: 0, idxCount: nt * 3,
      bbox: { min: [0, 0, 0], max: [100, 100, 100] } }] });
    console.log(r.edges.length / 2);`;
  for (const [name, code, want] of [['ribbon', ribbon, 2 * 512 + 1], ['soup', soup, 3000]]) {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { timeout: 10000, encoding: 'utf8' });
    assert.equal(r.signal, null, `${name}: still running after 10 s (killed)`);
    assert.equal(Number(r.stdout.trim()), want, `${name}: ${r.stdout} ${r.stderr}`);
  }
});

done();
