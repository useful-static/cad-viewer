#!/usr/bin/env node
// Writes X.wasm.br beside every X.wasm given (and X.bin.br beside the converter's side tables,
// X.bin): brotli at its highest quality (11) and its largest standard window (16 MB, which every
// browser decodes), checked to decompress to the file byte for byte. worker.js serves the .br to
// a browser that accepts br; Cloudflare's own compression of the converter sends 3,925,269 bytes
// where this sends 2,800,863, and it does not compress a .bin at all.
//
// usage: node brotli-wasm.mjs FILE.wasm|FILE.bin...
import { readFileSync, writeFileSync } from 'node:fs';
import { brotliCompressSync, brotliDecompressSync, constants as Z } from 'node:zlib';

const files = process.argv.slice(2);
if (!files.length || files.some((f) => f === '--help' || !/\.(wasm|bin)$/.test(f))) {
  console.error('usage: node brotli-wasm.mjs FILE.wasm|FILE.bin...  (writes FILE.wasm.br / FILE.bin.br beside each)');
  process.exit(2);
}
for (const f of files) {
  const data = readFileSync(f);
  const br = brotliCompressSync(data, {
    params: { [Z.BROTLI_PARAM_QUALITY]: 11, [Z.BROTLI_PARAM_LGWIN]: 24, [Z.BROTLI_PARAM_SIZE_HINT]: data.length },
  });
  if (Buffer.compare(brotliDecompressSync(br), data) !== 0) {
    console.error(`${f}: the brotli copy does not decompress to the file`);
    process.exit(1);
  }
  writeFileSync(`${f}.br`, br);
  console.log(`${f}.br: ${data.length} -> ${br.length} bytes`);
}
