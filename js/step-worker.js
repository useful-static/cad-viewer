// In-browser STEP / IGES / BREP import: OpenCascade (occt-import-js, WASM)
// tessellates the file off the main thread and posts back a .cadmesh buffer.
// A classic worker, because occt-import-js is an emscripten script that
// expects importScripts(); the format code is pulled in with dynamic import().
// Messages to the page say "the converter", never the library's name.
//
// The WASM is not in git (binary): fetch-deps.sh stages it
// into ../vendor/occt-import-js/.

// threads: the multi-core build (js/converter-choice.js), in mt/ beside the
// single-threaded one; every format but IGES on the STEP + BREP build in lite/
// (js/converter-choice.js converterDir: the same rule, which this classic
// worker cannot import; tests/test-converter-choice.mjs holds the two equal)
const vendorDir = (threads, format) => new URL(`../vendor/occt-import-js/${format === 'iges' ? '' : 'lite/'}${threads ? 'mt/' : ''}`, self.location.href).href;

// Every module the conversion imports below, with all they import, asked for at once as the worker
// starts: found by each one's imports, the five levels came one after another, about 0.2 s of a
// first conversion's start (a worker has no modulepreload). tests/test-first-phase.mjs holds the
// list equal to the import graph of the three it uses.
const MODULES = ['step-features.js', 'cadmesh.js', 'source-units.js', 'step-text.js', 'edges.js', 'units.js',
  'solid.js', 'box-tree.js', 'tri-distance.js', 'vec3.js'];
const STEP_TEXT = MODULES.indexOf('step-text.js');

const post = (stage, converting = false) => postMessage({ type: 'progress', stage, converting });
// A converter that cannot be loaded (offline, a dropped connection, or not
// on this site) is said as such, never as a crash, an out-of-memory or
// a "run fetch-deps.sh" to a visitor (review r23)
const unavailable = () => new Error('converter unavailable: it could not be downloaded (offline, or the connection dropped). '
  + 'Reconnect and open the file again');
// (asked for before the converter's script, whose importScripts holds this thread while it comes;
// a failure is the import's own below, to say)
let modsP = null;
const modules = () => {
  if (!modsP) {
    modsP = MODULES.map((m) => import(`./${m}`));
    modsP.forEach((p) => p.catch(() => {}));
  }
  return modsP;
};

// The converter this worker has loaded, or is loading: { vendor, p } (p: its script and WebAssembly
// fetched, resolving to { starting }, the module's own start). A primed worker (below) loaded it
// before its conversion came, which then takes it as it is.
let loaded = null;
let taken = false; // a conversion has come: a prime not yet run gives way
// The converter asked for its side tables (occt-tables.bin) or its rest (occt-cold.wasm) -- only some
// files' conversions do -- and it did not come: it aborts, which is said as a download that failed, not
// as a crash. (On the multi-core build's other threads it is not heard here; the page's second try, on
// one thread, hears it.)
let partLost = false;
// (a load that failed is forgotten: the next message loads it again, and says its own failure)
const startLoad = (VENDOR, mark, fresh = false) => {
  const l = { vendor: VENDOR, p: loadConverter(VENDOR, mark, fresh) };
  l.p.then(({ starting }) => starting, () => Promise.reject()).catch(() => { if (loaded === l) loaded = null; });
  loaded = l;
  return l;
};

// A primed converter (lever 37): main.js starts this worker when a visitor reaches for a file (the
// Open button, a file dragged over the page), and it loads the converter and converts a small STEP
// while they choose one. The first conversion in a module pays for compiling the code it runs
// (WebAssembly compiled function by function as first called) and OpenCascade's first-use set-up:
// the sample STEP's ReadFile 610-642 ms first, 430-456 ms after this prime (node, 2026-12-14),
// with the same result. The conversion that follows starts on a module already started and run.
const PRIME_FILE = '../samples/prime.stp'; // (a copy of models/plate4-solid.stp, a site file: models/ is not)
async function prime({ threads, fresh }) {
  try {
    const VENDOR = vendorDir(threads, undefined);
    const { starting } = await (loaded || startLoad(VENDOR, () => {}, fresh)).p;
    const [occt, fmt, text] = await Promise.all([starting, modules()[1],
      fetch(new URL(PRIME_FILE, self.location.href)).then((r) => (r.ok ? r.arrayBuffer() : null))]);
    if (taken || !text) return;
    const t0 = performance.now();
    const r = occt.ReadFile('step', new Uint8Array(text), fmt.DEFAULT_TESSELLATION);
    postMessage({ type: 'primed', ok: !!r.success, ms: Math.round(performance.now() - t0) });
  } catch (e) {
    // (the conversion, if one comes, loads it again and says why it cannot: startLoad)
  }
}

// the converter's script and WebAssembly fetched, and its module started: { starting }, the start's
// promise (not waited for: the file is read meanwhile). mark(k): when each part ended. fresh: the page
// is downloading the WebAssembly itself, or just has (js/converter-choice.js takeFresh)
async function loadConverter(VENDOR, mark, fresh) {
    try {
      importScripts(`${VENDOR}occt-import-js.js`);
    } catch (e) {
      throw unavailable();
    }
    mark('script');
    // (the page's own download: the browser's copy read as it is and compiled as it comes, the server
    // not asked again whether it is still good; a copy that cannot be read is fetched)
    if (fresh && WebAssembly.instantiateStreaming) {
      const from = (init, imports) => WebAssembly.instantiateStreaming(fetch(`${VENDOR}occt-import-js.wasm`, init), imports);
      return { starting: startModule(VENDOR, (imports) => from({ cache: 'force-cache' }, imports)
        .catch(() => from({}, imports))
        .then((r) => { mark('wasm'); postMessage({ type: 'loaded' }); return r; })) };
    }
    // its 12 MB of WebAssembly fetched here, how much has come said as it comes, and the module then
    // built from those bytes: a minute of "loading the converter" on a slow link said only a clock
    // (R175-5). Not fetched (an old browser, a stream refused): left to the module, as before.
    let wasmBinary = null;
    // (one the cache holds already is left to the module: it compiles it as it streams, and the
    // browser keeps that compiled code for the next visit -- built from bytes read here, it was
    // compiled again each time: a second visit's "loading the converter" was 0.6 s)
    const cached = await fetch(`${VENDOR}occt-import-js.wasm`, { cache: 'only-if-cached', mode: 'same-origin' })
      .then((r) => { r.body?.cancel?.().catch(() => {}); return r.ok; }, () => false);
    if (cached) post('starting the converter');
    else try {
      const res = await fetch(`${VENDOR}occt-import-js.wasm`);
      if (!res.ok) throw unavailable();
      const total = Number(res.headers.get('content-length')) || 0;
      if (res.body && res.body.getReader) {
        const rd = res.body.getReader(), parts = [];
        const mbs = (b) => (b / 2 ** 20).toFixed(1);
        let got = 0, t0 = 0, g0 = 0, last = 0;
        for (;;) {
          const { done, value } = await rd.read();
          if (done) break;
          parts.push(value);
          got += value.length;
          const now = performance.now();
          if (!t0) { t0 = now; g0 = got; }
          if (now - last > 500) {
            last = now;
            const secs = (now - t0) / 1000, rate = secs >= 2 && got > g0 ? (got - g0) / secs : 0;
            const leftS = rate && total > got ? Math.ceil((total - got) / rate) : 0;
            post(`downloading the converter · ${total && got <= total ? `${mbs(got)} of ${mbs(total)} MB` : `${mbs(got)} MB`}${leftS ? ` · ${leftS < 60 ? `${leftS} s` : `${Math.ceil(leftS / 60)} min`} left` : ''}`);
          }
        }
        const all = new Uint8Array(got);
        let o = 0;
        for (const p of parts) { all.set(p, o); o += p.length; }
        wasmBinary = all.buffer;
      } else wasmBinary = await res.arrayBuffer();
      post('starting the converter');
    } catch (e) {
      if (e && /converter unavailable/.test(e.message)) throw e;
      if (e instanceof TypeError) throw unavailable(); // (a network failure)
      wasmBinary = null;
    }
    mark('wasm');
    // (the page then fetches the converter's rest: js/converter-choice.js warmRest)
    postMessage({ type: 'loaded' });
    return { starting: startModule(VENDOR, null, wasmBinary) };
}

// The script the multi-core build's four threads start from: the converter's own, just run here, as an
// address in this browser's memory. From the site's address each thread asked the server again whether
// its copy was still good, one after another (four round trips of every conversion, 0.17 s at 40 ms),
// and where one such request failed, the converter waited for that thread without end (found
// 2026-12-26, lever 111). A script in memory has no address of its own for the files
// beside it (occt-cold.wasm, occt-tables.bin: threads read them too), so its last statement, by which a
// thread starts itself, is given it. Another build's script, without that statement: the site's address.
const THREAD_START = '\nisPthread && occtimportjs();';
const THREADS_S = 30, NO_THREADS = 'the converter could not start its threads';
async function threadScript(VENDOR) {
  const url = `${VENDOR}occt-import-js.js`;
  try {
    const r = await fetch(url, { cache: 'force-cache' });
    const parts = r.ok ? (await r.text()).split(THREAD_START) : [];
    if (parts.length !== 2) return url;
    const start = `\nisPthread && occtimportjs({ locateFile: (p) => ${JSON.stringify(VENDOR)} + p });`;
    return URL.createObjectURL(new Blob([parts[0], start, parts[1]], { type: 'text/javascript' }));
  } catch { return url; }
}

// The converter's module started: its start's promise. instantiate(imports): where given, what
// answers { instance, module }; else wasmBinary, the bytes, or null (the module fetches its own)
function startModule(VENDOR, instantiate, wasmBinary) {
    let lost;
    const failed = new Promise((_, no) => { lost = no; });
    // (the module waits for its threads for as long as it takes, and hears of none that failed: one
    // that has not come THREADS_S after the WebAssembly is said, and the page converts on one thread)
    const threads = VENDOR.endsWith('/mt/');
    let watch = 0;
    const waitThreads = () => { if (threads) watch = setTimeout(() => lost(new Error(NO_THREADS)), THREADS_S * 1000); };
    // Our build of occt-import-js (occt-progress/) calls onProgress(phase,
    // fraction) from inside the import: 1 = reading the file (start / end
    // only), 2 = building the parts, 3 = meshing. The stock npm build never
    // calls it, and the page then goes by its forecast alone.
    // (its 12 MB WebAssembly is fetched here: a failed fetch is the same case)
    // Started before the file is read below, which runs while it compiles (off this thread): the
    // file's features and its unit were read first, 0.05-0.09 s before the converter began.
    const module = (threads ? threadScript(VENDOR) : Promise.resolve()).then((script) => {
      if (!instantiate) waitThreads();
      return self.occtimportjs({
        ...(wasmBinary ? { wasmBinary } : {}),
        ...(instantiate ? { instantiateWasm: (imports, receive) => { instantiate(imports).then((r) => { waitThreads(); receive(r.instance, r.module); }).catch(lost); return {}; } } : {}),
        locateFile: (p) => VENDOR + p,
        // the multi-core build starts its threads from this script; left to
        // itself it would take this worker's own URL
        mainScriptUrlOrBlob: script,
        printErr: (t) => {
          if (/^occt-(tables\.bin|cold\.wasm) could not be read/.test(t)) partLost = true;
          if (/^worker sent an error!/.test(t)) lost(new Error(NO_THREADS)); // (once started: heard by no one)
          console.error(t);
        },
        onProgress: (phase, fraction) => postMessage({ type: 'occt', phase, fraction }),
      });
    });
    const starting = Promise.race([module, failed]).finally(() => clearTimeout(watch))
      .catch((e) => { throw /fetch|network|load|404/i.test(String(e && e.message ? e.message : e)) ? unavailable() : e; });
    starting.catch(() => {}); // (its failure is said where it is waited for)
    return starting;
}

onmessage = async (ev) => {
  if (ev.data && ev.data.prime) { prime(ev.data); return; }
  taken = true;
  const { buffer, format, params, threads, fresh } = ev.data;
  const VENDOR = vendorDir(threads, format);
  // when each part of loading the converter ended, on the clock the page shares (timeOrigin + now):
  // the selftest's converter load in parts (main.js tessellate)
  const at = {}, mark = (k) => { at[k] = performance.timeOrigin + performance.now(); };
  mark('message');
  const mods = modules();
  try {
    // (a primed worker's converter, loaded or loading, is this conversion's if it is the same build)
    const primed = !!loaded && loaded.vendor === VENDOR;
    if (!primed) {
      post('loading the converter');
      startLoad(VENDOR, mark, fresh);
    }
    const { starting } = await loaded.p;
    if (primed) { mark('script'); mark('wasm'); at.primed = true; }
    // what the file holds, for the page's time forecast (js/import-progress.js)
    // (one pass over its bytes for this and the unit below: each made text of the whole file)
    const { stepFeatures } = await mods[0];
    const scan = (await mods[STEP_TEXT]).stepScan(buffer);
    postMessage({ type: 'features', features: stepFeatures(buffer, scan) });
    const fmt = await mods[1];
    // the unit the file declares, read before the converter sees the bytes
    const { sourceUnits } = await mods[2];
    const declared = sourceUnits(buffer, format, scan);
    mark('features');
    const occt = await starting;
    mark('module');
    // (as the card's own size, main.js sizeText: KB under a MiB, else MiB to the tenth up -- R142-4, R144-4)
    const n = buffer.byteLength;
    post(`converting ${format.toUpperCase()} (${n < 2 ** 20 ? `${Math.max(1, Math.ceil(n / 1024)).toLocaleString('en')} KB` : `${(Math.ceil((n / 2 ** 20) * 10) / 10).toFixed(1)} MB`})`, true);
    const t0 = performance.now();
    const tess = params || fmt.DEFAULT_TESSELLATION;
    const result = occt.ReadFile(format, new Uint8Array(buffer), tess);
    const t1 = performance.now();
    post('packing mesh');
    const model = fmt.conversionModel(result, { sourceUnits: declared, angularDeflection: tess.angularDeflection, bytes: buffer.byteLength });
    // (kept without edges and facts when their build throws: the page's edges worker builds them and
    // says why there are none -- js/cadmesh.js KEEP_WITHOUT_EDGES)
    const out = fmt.encodeCadmesh(model, { onEdgesError: fmt.KEEP_WITHOUT_EDGES });
    postMessage({ type: 'done', buffer: out, ms: Math.round(t1 - t0), unmeshedFaces: model.unmeshedFaces, at }, [out]);
  } catch (err) {
    const e = partLost ? unavailable() : err;
    postMessage({ type: 'error', message: String(e && e.message ? e.message : e) });
  }
};
