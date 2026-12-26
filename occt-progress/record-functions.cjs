// The node side of record-functions.py: converts files, one after another in one module, with a converter
// wasm-split instrumented (DIR/instr.wasm beside DIR's occt-import-js.js), and writes which functions ran on
// any thread: a byte-for-byte wasm-split profile (8 bytes, then a 32-bit count per function).
//
//   node record-functions.cjs DIR OUT TIMES FILE...    each file TIMES times
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const threads = require('worker_threads');

if (!globalThis.navigator) globalThis.navigator = { hardwareConcurrency: os.cpus().length };
const [dir, out, times, ...files] = process.argv.slice(2);
const DIR = path.resolve(dir);
const kind = (f) => (/\.brep$/i.test(f) ? 'brep' : 'step');

// the counts: a second memory, one for every thread
const counts = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });
threads.setEnvironmentData('counts', counts);
const js = path.join(DIR, `instr-${process.pid}.js`); // (its threads start from this file too)
let src = fs.readFileSync(path.join(DIR, 'occt-import-js.js'), 'utf8');
for (const [a, b] of [
  ['return{a:wasmImports}}', 'return{a:wasmImports,env:{"profile-data":require("worker_threads").getEnvironmentData("counts")}}}'],
  ['function receiveInstance(instance,module){', 'function receiveInstance(instance,module){globalThis.instance=instance;']]) {
  if (src.split(a).length !== 2) throw new Error(`occt-import-js.js: not one ${a}`);
  src = src.replace(a, () => b);
}
fs.writeFileSync(js, src);
process.on('exit', () => fs.rmSync(js, { force: true }));

// (called as the page calls it, js/step-worker.js: with its settings and told of the progress, both of which
// the converter has functions for; every second time with neither setting, as other callers may)
let told = 0;
Promise.all([import('../js/cadmesh.js'), require(js)({
  locateFile: (f) => path.join(DIR, f === 'occt-import-js.wasm' ? 'instr.wasm' : f),
  mainScriptUrlOrBlob: js, print() {}, printErr() {}, onProgress() { told++; },
})]).then(([{ DEFAULT_TESSELLATION }, mod]) => {
  let ok = 0;
  for (const f of files) {
    const bytes = new Uint8Array(fs.readFileSync(f));
    for (let i = 0; i < Number(times); i++) if (mod.ReadFile(kind(f), bytes, i % 2 ? null : DEFAULT_TESSELLATION).success) ok++;
  }
  // (a small BREP file tells of none)
  if (ok && !told && files.some((f) => kind(f) === 'step')) throw new Error('no progress was told');
  // (written over the end of the converter's memory: nothing converts any more)
  const heap = mod.HEAPU8, room = 262144, at = heap.length - room;
  const n = globalThis.instance.exports.__write_profile(at, room);
  if (n > room) throw new Error(`a profile of ${n} bytes`);
  fs.writeFileSync(out, Uint8Array.from(heap.subarray(at, at + n)));
  fs.writeSync(1, `${ok} of ${files.length * times} converted\n`);
  process.exit(0);
}).catch((e) => { console.error(e); process.exit(1); });
