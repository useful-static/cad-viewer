// Which converter build a STEP / IGES / BREP import runs on: the multi-core one
// (vendor/occt-import-js/mt/, occt-progress/build.sh --threads) or the
// single-threaded one (vendor/occt-import-js/); and, of each, the STEP + BREP
// one (lite/, build.sh --no-iges: no IGES reader, 86% of the bytes) for every
// file but an IGES one, which only the full converter reads.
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

// The converter's directory under vendor/occt-import-js/ for a build and a file format ('step',
// 'iges', 'brep'; none: a file not chosen yet, most likely a STEP one): js/step-worker.js loads it
// from there
export const converterDir = (threads, format) => `${format === 'iges' ? '' : 'lite/'}${threads ? 'mt/' : ''}`;

const converterUrl = (threads, format, f) => new URL(`../vendor/occt-import-js/${converterDir(threads, format)}${f}`, import.meta.url).href;

// The converter's files for a build and a format, as js/step-worker.js loads them: the script and
// its WebAssembly (4.9 MB without IGES, 1.1 MB as served, brotli; 10.6 and 2.0 MB with it). Not
// the side tables beside them (occt-tables.bin), which the converter reads only if a conversion
// needs one
export const converterFiles = (threads, format) => ['occt-import-js.js', 'occt-import-js.wasm']
  .map((f) => converterUrl(threads, format, f));

// The rest of the STEP + BREP converter (occt-cold.wasm, occt-progress/split-cold.py): the functions
// few files need, read by the converter the moment one is called. The full converter is whole.
export const converterRest = (threads, format) => (format === 'iges' ? null : converterUrl(threads, format, 'occt-cold.wasm'));

// A file fetched into the browser's cache: read to its end and let go (the cache keeps it, this page
// holds no 12 MB copy).
const drain = async (r, d) => {
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  if (!r.body?.getReader) await r.arrayBuffer();
  else {
    const rd = r.body.getReader();
    for (let s; !(s = await rd.read()).done;) d.got += s.value.length;
  }
  d.done = true;
};
// (one the cache holds already is not read again: on a second visit the warm-up read the 12 MB
// from the cache beside the worker's own read, and the conversion was 12% slower -- live profile
// 2026-12-13. Asked of the cache alone first; only a miss is downloaded.)
const fetchAhead = (u, fetchFn) => fetchFn(u, { cache: 'only-if-cached', mode: 'same-origin' })
  .then((r) => { if (!r.ok) return false; r.body?.cancel?.().catch(() => {}); return true; }, () => false)
  .then((hit) => {
    if (hit) return null;
    const d = { t: performance.now(), got: 0, done: false, taken: false };
    fetching.set(u, d);
    return fetchFn(u).then((r) => drain(r, d)).catch((e) => { fetching.delete(u); throw e; });
  });
const fetching = new Map(); // address -> this page's own download of it: when it began, the bytes come

// Whether the page itself is downloading this build's WebAssembly, or just has: the worker then reads
// the browser's copy as it is (js/step-worker.js fresh), where it asked the server again if the copy
// was still good, a round trip on a first conversion. Said once, and within a minute: a page left open
// over a deploy must not pair an old .wasm with a new script.
const FRESH_MS = 60e3;
const wasmFetch = (threads, format) => fetching.get(converterUrl(threads, format, 'occt-import-js.wasm'));
export function takeFresh(threads, format) {
  const d = wasmFetch(threads, format);
  if (!d || d.taken) return false;
  d.taken = true;
  return performance.now() - d.t < FRESH_MS;
}

// The megabytes of it come so far ("0.6"), while the page downloads it, else '': the card's words, as
// the worker that waits for it counts none
export function converterComing(threads, format) {
  const d = wasmFetch(threads, format);
  return d && !d.done ? (d.got / 2 ** 20).toFixed(1) : '';
}

// The converter fetched ahead of its first conversion, into the browser's cache (and the service
// worker's), so the worker reads it from there: once a STEP / IGES / BREP file is on its way (an
// address naming one: its download and the converter's side by side), or the visitor reaches for a
// file (Open, a file dragged over the page). A first conversion began by downloading the converter,
// after the model's own download (tests/live-profile.py, 2026-12-13). Each build once; a failed
// warm-up is forgotten (the conversion fetches it itself, and says why it cannot). format: the
// file's, where known (an address); Open and a drag fetch the STEP + BREP one.
const warmed = new Map(); // converter directory -> Promise
export function warmConverter(threads, fetchFn = globalThis.fetch, format = undefined) {
  const key = converterDir(threads, format);
  if (warmed.has(key)) return warmed.get(key);
  const p = Promise.all(converterFiles(threads, format).map((u) => fetchAhead(u, fetchFn)));
  p.catch(() => { warmed.delete(key); });
  warmed.set(key, p);
  return p;
}

// The rest of the converter fetched once its first part has come (js/step-worker.js 'loaded'): never
// beside the model's own download or the first part's, and by the page, as the converter's own thread
// is busy converting. A conversion that needs it before then waits for it. Each build once.
const rested = new Map(); // its address -> Promise
export function warmRest(threads, format, fetchFn = globalThis.fetch) {
  const u = converterRest(threads, format);
  if (!u) return Promise.resolve();
  if (!rested.has(u)) {
    const p = fetchAhead(u, fetchFn);
    p.catch(() => { rested.delete(u); });
    rested.set(u, p);
  }
  return rested.get(u);
}

export const browserEnv = (g = globalThis) => ({
  isolated: !!g.crossOriginIsolated,
  cores: g.navigator?.hardwareConcurrency,
  memoryGB: g.navigator?.deviceMemory,
  ua: g.navigator?.userAgent,
  mobile: g.navigator?.userAgentData?.mobile,
  touchPoints: g.navigator?.maxTouchPoints,
});
