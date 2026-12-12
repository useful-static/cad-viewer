#!/usr/bin/env node
// Centre of mass and moments of inertia (js/mass-props.js) against closed forms: a box, a box far
// from the origin, two boxes, a box wound inside out, a box with a cavity, a cylinder.
//   node tests/test-mass-props.mjs   (exit 0 = all pass)

import assert from 'node:assert/strict';
import { bodyIntegrals, massProps, jacobi } from '../js/mass-props.js';
import { test, done } from './harness.mjs';

// A mesh builder: bodies appended to one vertex and index array, as a model holds them
function mesh() {
  const P = [], I = [], bodies = [];
  const body = (tris) => {
    const t0 = I.length / 3;
    for (const tri of tris) for (const p of tri) { I.push(P.length / 3); P.push(...p); }
    bodies.push([t0, tris.length]);
  };
  return { P, I, bodies, body, done: () => ({ pos: Float32Array.from(P), index: Uint32Array.from(I) }) };
}
// a box's 12 triangles, wound outward (inward: flip)
function boxTris(lo, size, flip = false) {
  const [x0, y0, z0] = lo, [x1, y1, z1] = lo.map((v, k) => v + size[k]);
  const q = (a, b, c, d) => (flip ? [[a, c, b], [a, d, c]] : [[a, b, c], [a, c, d]]);
  const p = (x, y, z) => [x, y, z];
  return [
    ...q(p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), p(x1, y0, z0)), // bottom (-z)
    ...q(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1)), // top
    ...q(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1)), // -y
    ...q(p(x0, y1, z0), p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0)), // +y
    ...q(p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0)), // -x
    ...q(p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), p(x1, y0, z1)), // +x
  ];
}
const close = (a, b, rel, what) => assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(b)), `${what}: ${a} against ${b}`);
const props = (m, o = [0, 0, 0], normal = null) => {
  const { pos, index } = m.done();
  return massProps(m.bodies.map(([t0, nt]) => bodyIntegrals(pos, index, normal, t0, nt, o)), o);
};

test('a box: its volume, its centre, its moments V(b² + c²) / 12 along its axes', () => {
  const m = mesh();
  m.body(boxTris([0, 0, 0], [4, 2, 1]));
  const r = props(m);
  close(r.volume, 8, 1e-12, 'volume');
  r.centre.forEach((v, k) => close(v, [2, 1, 0.5][k], 1e-12, `centre ${k}`));
  const want = [8 * (4 + 1) / 12, 8 * (16 + 1) / 12, 8 * (16 + 4) / 12].sort((a, b) => a - b);
  r.principal.forEach((v, k) => close(v, want[k], 1e-9, `principal ${k}`));
  // the smallest moment is about the longest side, x
  assert.ok(Math.abs(Math.abs(r.axes[0][0]) - 1) < 1e-9, JSON.stringify(r.axes));
});

test('far from the origin: the same moments, the origin given near it (float32 positions)', () => {
  const m = mesh();
  m.body(boxTris([1000, 2000, -500], [4, 2, 1]));
  const r = props(m, [1002, 2001, -499.5]);
  r.centre.forEach((v, k) => close(v, [1002, 2001, -499.5][k], 1e-9, `centre ${k}`));
  const want = [8 * 5 / 12, 8 * 17 / 12, 8 * 20 / 12];
  r.principal.forEach((v, k) => close(v, want[k], 1e-6, `principal ${k}`));
});

test('two boxes: the centre between them by volume, the moments by the parallel axis', () => {
  const m = mesh();
  m.body(boxTris([0, 0, 0], [2, 2, 2]));   // V 8, centre (1, 1, 1)
  m.body(boxTris([10, 0, 0], [2, 2, 2]));  // V 8, centre (11, 1, 1)
  const r = props(m);
  close(r.volume, 16, 1e-12, 'volume');
  r.centre.forEach((v, k) => close(v, [6, 1, 1][k], 1e-12, `centre ${k}`));
  // about x: 2 x 8 (4 + 4) / 12; about y and z each: that plus 2 x 8 x 5²
  const own = 2 * 8 * 8 / 12;
  [own, own + 2 * 8 * 25, own + 2 * 8 * 25].forEach((w, k) => close(r.principal[k], w, 1e-9, `principal ${k}`));
});

test('wound inside out: the same answer, by its sign or by its normals', () => {
  const m = mesh();
  m.body(boxTris([0, 0, 0], [4, 2, 1], true));
  const r = props(m);
  close(r.volume, 8, 1e-12, 'volume by its sign');
  // normals pointing out (snorm16 x4) turn each triangle: the same answer
  const { pos } = m.done();
  const N = new Int16Array((pos.length / 3) * 4);
  for (let v = 0; v < pos.length / 3; v++) {
    const p = [pos[3 * v] - 2, pos[3 * v + 1] - 1, pos[3 * v + 2] - 0.5], l = Math.hypot(...p);
    for (let k = 0; k < 3; k++) N[4 * v + k] = Math.round((p[k] / l) * 32767);
  }
  const rn = props(m, [0, 0, 0], N);
  close(rn.volume, 8, 1e-12, 'volume by its normals');
  rn.centre.forEach((v, k) => close(v, [2, 1, 0.5][k], 1e-12, `centre ${k}`));
});

test('a cavity (an inner shell wound inward) is taken off', () => {
  const m = mesh();
  m.body([...boxTris([0, 0, 0], [4, 4, 4]), ...boxTris([0.5, 0.5, 0.5], [1, 1, 1], true)]);
  const r = props(m);
  close(r.volume, 63, 1e-12, 'volume');
  // the centre moves away from the cavity's corner: (64 x 2 - 1 x 1) / 63
  r.centre.forEach((v, k) => close(v, 127 / 63, 1e-12, `centre ${k}`));
});

test('a cylinder of 512 sides: within its tessellation of π r² h and m(3r² + h²)/12', () => {
  const m = mesh(), n = 512, R = 3, H = 10, tris = [];
  for (let i = 0; i < n; i++) {
    const a0 = (2 * Math.PI * i) / n, a1 = (2 * Math.PI * (i + 1)) / n;
    const p0 = [R * Math.cos(a0), R * Math.sin(a0)], p1 = [R * Math.cos(a1), R * Math.sin(a1)];
    tris.push([[0, 0, 0], [p1[0], p1[1], 0], [p0[0], p0[1], 0]]);
    tris.push([[0, 0, H], [p0[0], p0[1], H], [p1[0], p1[1], H]]);
    tris.push([[p0[0], p0[1], 0], [p1[0], p1[1], 0], [p1[0], p1[1], H]]);
    tris.push([[p0[0], p0[1], 0], [p1[0], p1[1], H], [p0[0], p0[1], H]]);
  }
  m.body(tris);
  const r = props(m, [0, 0, 5]);
  const V = Math.PI * R * R * H;
  close(r.volume, V, 1e-4, 'volume');
  close(r.centre[2], 5, 1e-6, 'centre z');
  close(r.principal[0], (V * R * R) / 2, 1e-4, 'about its axis');
  close(r.principal[1], (V * (3 * R * R + H * H)) / 12, 1e-4, 'across it');
});

test('jacobi: a symmetric matrix\'s eigenvalues and orthonormal eigenvectors', () => {
  const A = [[4, 1, 2], [1, 3, 0.5], [2, 0.5, 5]];
  const { values, vectors } = jacobi(A);
  for (let k = 0; k < 3; k++) {
    const v = [0, 1, 2].map((r) => vectors[r][k]);
    const Av = A.map((row) => row.reduce((s, x, j) => s + x * v[j], 0));
    Av.forEach((x, r) => close(x, values[k] * v[r], 1e-10, `A v = λ v, ${k}`));
  }
  close(values.reduce((s, x) => s + x, 0), 12, 1e-12, 'trace');
});

test('no closed volume: no answer', () => {
  assert.equal(massProps([], [0, 0, 0]), null);
});

done();
