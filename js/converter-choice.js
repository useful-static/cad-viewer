// Which converter build a STEP / IGES / BREP import runs on: the multi-core one
// (vendor/occt-import-js/mt/, occt-progress/build.sh --threads) or the
// single-threaded one (vendor/occt-import-js/).
//
// The multi-core build meshes faces on up to 4 threads, with the same result:
// on a 25.7 MB assembly the conversion took 38.4 s against 44.6 s. Its cost is
// memory -- 1.6 GB of WASM at its peak against 0.7 GB, from the thread-friendly
// allocator it needs -- so it runs only where that is safe:
//   - the page is cross-origin isolated (threads need SharedArrayBuffer, which
//     browsers give only to a page served with COOP + COEP headers);
//   - the device has at least 4 cores (fewer gain nothing);
//   - it is not a phone or tablet: there a tab out of memory can be closed by
//     the system, with no error for the page to retry from;
//   - it has 8 GB of memory or more, where the browser says (Chromium's
//     navigator.deviceMemory, capped at 8; Firefox and Safari do not say).
// When the multi-core conversion fails or leaves faces unmeshed, the page
// converts again on the single-threaded build.

export const THREADED_MIN_CORES = 4;
export const THREADED_MIN_MEMORY_GB = 8;
const HANDHELD = /Mobi|Android|iPhone|iPad|iPod/i;

// env: { isolated, cores, memoryGB (undefined when the browser does not say),
//        ua, mobile, touchPoints }
export function useThreads(env) {
  if (!env.isolated || !(env.cores >= THREADED_MIN_CORES)) return false;
  if (env.mobile || HANDHELD.test(env.ua || '')) return false;
  // an iPad's Safari says "Macintosh"; a Mac has no touch screen
  if (/Macintosh/.test(env.ua || '') && env.touchPoints > 1) return false;
  return typeof env.memoryGB !== 'number' || env.memoryGB >= THREADED_MIN_MEMORY_GB;
}

// The environment of this page or worker.
// The converter's files for a build, as js/step-worker.js loads them (its vendorDir): the script and
// its WebAssembly (10.6 MB; 2.0 MB as served, brotli). Not the side tables beside them
// (occt-tables.bin), which the converter reads only if a conversion needs one
export const converterFiles = (threads) => ['occt-import-js.js', 'occt-import-js.wasm']
  .map((f) => new URL(`../vendor/occt-import-js/${threads ? 'mt/' : ''}${f}`, import.meta.url).href);

// The converter fetched ahead of its first conversion, into the browser's cache (and the service
// worker's), so the worker reads it from there: once a STEP / IGES / BREP file is on its way (an
// address naming one: its download and the converter's side by side), or the visitor reaches for a
// file (Open, a file dragged over the page). A first conversion began by downloading the converter,
// after the model's own download (tests/live-profile.py, 2026-12-13). Each build once; a failed
// warm-up is forgotten (the conversion fetches it itself, and says why it cannot).
const warmed = new Map(); // threads -> Promise
export function warmConverter(threads, fetchFn = globalThis.fetch) {
  if (warmed.has(threads)) return warmed.get(threads);
  const drain = async (r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    // (read to its end and let go: the cache keeps it, this page holds no 12 MB copy)
    if (!r.body?.getReader) { await r.arrayBuffer(); return; }
    const rd = r.body.getReader();
    while (!(await rd.read()).done) { /* to the end */ }
  };
  // (one the cache holds already is not read again: on a second visit the warm-up read the 12 MB
  // from the cache beside the worker's own read, and the conversion was 12% slower -- live profile
  // 2026-12-13. Asked of the cache alone first; only a miss is downloaded.)
  const cached = (u) => fetchFn(u, { cache: 'only-if-cached', mode: 'same-origin' })
    .then((r) => { if (!r.ok) return false; r.body?.cancel?.().catch(() => {}); return true; }, () => false);
  const one = (u) => cached(u).then((hit) => (hit ? null : fetchFn(u).then(drain)));
  const p = Promise.all(converterFiles(threads).map(one));
  p.catch(() => { warmed.delete(threads); });
  warmed.set(threads, p);
  return p;
}

export const browserEnv = (g = globalThis) => ({
  isolated: !!g.crossOriginIsolated,
  cores: g.navigator?.hardwareConcurrency,
  memoryGB: g.navigator?.deviceMemory,
  ua: g.navigator?.userAgent,
  mobile: g.navigator?.userAgentData?.mobile,
  touchPoints: g.navigator?.maxTouchPoints,
});
