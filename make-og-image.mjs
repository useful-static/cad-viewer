#!/usr/bin/env node
// Generate the 1200x630 Open Graph preview image (og-image.png) at build time
// with pure Node (zero external dependencies, deterministic bytes, never committed
// as a binary in git).
//
//   node make-og-image.mjs [out.png]

import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const W = 1200, H = 630;
const out = process.argv[2] || 'og-image.png';
const buf = new Uint8Array(W * H * 4);

const clamp = (v, lo = 0, hi = 255) => (v < lo ? lo : v > hi ? hi : v | 0);
function setPx(x, y, r, g, b, a = 255) {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 4;
  if (a >= 255) { buf[i] = r; buf[i + 1] = g; buf[i + 2] = b; buf[i + 3] = 255; return; }
  const ia = a / 255, ba = 1 - ia;
  buf[i] = clamp(r * ia + buf[i] * ba);
  buf[i + 1] = clamp(g * ia + buf[i + 1] * ba);
  buf[i + 2] = clamp(b * ia + buf[i + 2] * ba);
  buf[i + 3] = 255;
}

// 1. Background (#0f1115) with subtle radial glow behind the 3D mark + blueprint grid
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const dx = (x - 910) / 360, dy = (y - 315) / 290;
    const glow = Math.max(0, 1 - Math.hypot(dx, dy)) ** 2;
    let r = 15 + glow * 26, g = 17 + glow * 20, b = 21 + glow * 32;
    if (x % 40 === 0 || y % 40 === 0) { r += 8; g += 10; b += 14; }
    setPx(x, y, r | 0, g | 0, b | 0);
  }
}

// 2. Filled polygon + anti-aliased line helpers
function fillPoly(pts, r, g, b, a = 255) {
  let minY = H, maxY = 0;
  for (const [, y] of pts) { if (y < minY) minY = y; if (y > maxY) maxY = y; }
  minY = Math.max(0, Math.floor(minY));
  maxY = Math.min(H - 1, Math.ceil(maxY));
  for (let y = minY; y <= maxY; y++) {
    const xs = [];
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
      if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) xs.push(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1));
    }
    xs.sort((u, v) => u - v);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = Math.max(0, Math.ceil(xs[k])), x1 = Math.min(W - 1, Math.floor(xs[k + 1]));
      for (let x = x0; x <= x1; x++) setPx(x, y, r, g, b, a);
    }
  }
}

function drawLine(x0, y0, x1, y1, r, g, b, thick = 2, a = 255) {
  const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy);
  if (len < 0.5) return;
  const steps = Math.ceil(len * 1.5);
  const rad = thick / 2;
  for (let s = 0; s <= steps; s++) {
    const cx = x0 + (dx * s) / steps, cy = y0 + (dy * s) / steps;
    for (let oy = -Math.ceil(rad); oy <= Math.ceil(rad); oy++) {
      for (let ox = -Math.ceil(rad); ox <= Math.ceil(rad); ox++) {
        const px = Math.round(cx + ox), py = Math.round(cy + oy);
        const d = Math.hypot(px - cx, py - cy);
        if (d <= rad + 0.6) {
          const cov = Math.min(1, Math.max(0, rad + 0.6 - d));
          setPx(px, py, r, g, b, Math.round(a * cov));
        }
      }
    }
  }
}

function fillRect(x0, y0, w, h, r, g, b, a = 255) {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) setPx(x, y, r, g, b, a);
}

// 3. Isometric 3D CAD stepped enclosure on the right (centered ~910, 315)
const iso = (x, y, z) => [910 + (x - y) * 1.05, 340 + (x + y) * 0.56 - z * 1.12];
function box(x0, y0, z0, x1, y1, z1, topC, leftC, rightC) {
  const p = [
    iso(x0, y0, z0), iso(x1, y0, z0), iso(x1, y1, z0), iso(x0, y1, z0),
    iso(x0, y0, z1), iso(x1, y0, z1), iso(x1, y1, z1), iso(x0, y1, z1),
  ];
  fillPoly([p[4], p[5], p[6], p[7]], ...topC);
  fillPoly([p[3], p[2], p[6], p[7]], ...leftC);
  fillPoly([p[1], p[2], p[6], p[5]], ...rightC);
  const edges = [[4, 5], [5, 6], [6, 7], [7, 4], [3, 2], [2, 1], [3, 7], [2, 6], [1, 5]];
  for (const [u, v] of edges) drawLine(p[u][0], p[u][1], p[v][0], p[v][1], 235, 240, 248, 2.2, 230);
}
// Base plate + raised housing + accent cap
box(-135, -105, -55, 135, 105, 10, [56, 68, 86], [38, 46, 60], [28, 34, 46]);
box(-95, -75, 10, 95, 75, 105, [238, 96, 66], [198, 66, 44], [148, 46, 30]);
box(-48, -38, 105, 48, 38, 138, [88, 166, 255], [58, 128, 214], [42, 96, 170]);

// Dimension witness lines in cyan
const dA = iso(-135, 125, -55), dB = iso(135, 125, -55);
const wA = iso(-135, 105, -55), wB = iso(135, 105, -55);
drawLine(wA[0], wA[1], dA[0], dA[1], 77, 166, 255, 1.5, 190);
drawLine(wB[0], wB[1], dB[0], dB[1], 77, 166, 255, 1.5, 190);
drawLine(dA[0], dA[1], dB[0], dB[1], 77, 166, 255, 2.2, 240);

// 4. Crisp 5x7 bitmap font for brand & copy on the left
const FONT = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  '·': ['00000', '00000', '00000', '00100', '00000', '00000', '00000'],
  '&': ['01100', '10010', '10100', '01000', '10101', '10010', '01101'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  a: ['00000', '00000', '01110', '00001', '01111', '10001', '01111'],
  c: ['00000', '00000', '01110', '10000', '10000', '10001', '01110'],
  d: ['00001', '00001', '01101', '10011', '10001', '10001', '01111'],
  e: ['00000', '00000', '01110', '10001', '11111', '10000', '01110'],
  l: ['01100', '00100', '00100', '00100', '00100', '00100', '01110'],
  p: ['00000', '00000', '11110', '10001', '11110', '10000', '10000'],
};

function drawText(text, x0, y0, scale, r, g, b, gap = 1) {
  let x = x0;
  for (const ch of text) {
    const g5 = FONT[ch] || FONT[ch.toUpperCase()] || FONT[' '];
    for (let row = 0; row < 7; row++) {
      for (let col = 0; col < 5; col++) {
        if (g5[row][col] === '1') fillRect(x + col * scale, y0 + row * scale, scale, scale, r, g, b);
      }
    }
    x += (5 + gap) * scale;
  }
}

// Accent top bar + brand + tagline + feature pills
fillRect(0, 0, W, 6, 238, 96, 66);
drawText('cad.place', 84, 155, 11, 245, 247, 252, 1);
drawText('3D CAD & 2D DXF', 86, 286, 5, 238, 96, 66, 1);
drawText('IN YOUR BROWSER', 86, 336, 5, 224, 230, 240, 1);
fillRect(86, 404, 520, 2, 46, 54, 68);
drawText('STEP · IGES · BREP · STL · 3MF · GLB · DXF', 86, 434, 2, 168, 178, 196, 1);
drawText('MEASURE · SECTION · EXPLODE · AR · ZERO UPLOAD', 86, 468, 2, 130, 144, 166, 1);

// 5. Encode PNG (IHDR + IDAT + IEND)
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  crcTable[n] = c >>> 0;
}
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const t = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([t, data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

const raw = Buffer.alloc(H * (1 + W * 4));
for (let y = 0; y < H; y++) {
  raw[y * (1 + W * 4)] = 0;
  Buffer.from(buf.buffer, y * W * 4, W * 4).copy(raw, y * (1 + W * 4) + 1);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
writeFileSync(out, png);
console.log(`og-image: wrote ${out} (${W}x${H}, ${png.length} bytes)`);
