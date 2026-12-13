// In-browser STEP / IGES / BREP import: OpenCascade (occt-import-js, WASM)
// tessellates the file off the main thread and posts back a .cadmesh buffer.
// A classic worker, because occt-import-js is an emscripten script that
// expects importScripts(); the format code is pulled in with dynamic import().
// Messages to the page say "the converter", never the library's name.
//
// The WASM is not in git (binary): fetch-deps.sh stages it
// into ../vendor/occt-import-js/.

// threads: the multi-core build (js/converter-choice.js), in mt/ beside the
// single-threaded one
const vendorDir = (threads) => new URL(`../vendor/occt-import-js/${threads ? 'mt/' : ''}`, self.location.href).href;

// Every module the conversion imports below, with all they import, asked for at once as the worker
// starts: found by each one's imports, the five levels came one after another, about 0.2 s of a
// first conversion's start (a worker has no modulepreload). tests/test-first-phase.mjs holds the
// list equal to the import graph of the three it uses.
const MODULES = ['step-features.js', 'cadmesh.js', 'source-units.js', 'step-text.js', 'edges.js', 'units.js',
  'solid.js', 'box-tree.js', 'tri-distance.js', 'vec3.js'];

onmessage = async (ev) => {
  const { buffer, format, params, threads } = ev.data;
  const VENDOR = vendorDir(threads);
  // when each part of loading the converter ended, on the clock the page shares (timeOrigin + now):
  // the selftest's converter load in parts (main.js tessellate)
  const at = {}, mark = (k) => { at[k] = performance.timeOrigin + performance.now(); };
  mark('message');
  // (asked for before the converter's script, whose importScripts holds this thread while it comes;
  // a failure is the import's own below, to say)
  const mods = MODULES.map((m) => import(`./${m}`));
  mods.forEach((p) => p.catch(() => {}));
  try {
    const post = (stage, converting = false) => postMessage({ type: 'progress', stage, converting });
    post('loading the converter');
    // A converter that cannot be loaded (offline, a dropped connection, or not
    // on this site) is said as such, never as a crash, an out-of-memory or
    // a "run fetch-deps.sh" to a visitor (review r23)
    const unavailable = () => new Error('converter unavailable: it could not be downloaded (offline, or the connection dropped). '
      + 'Reconnect and open the file again');
    try {
      importScripts(`${VENDOR}occt-import-js.js`);
    } catch (e) {
      throw unavailable();
    }
    mark('script');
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
    // Our build of occt-import-js (occt-progress/) calls onProgress(phase,
    // fraction) from inside the import: 1 = reading the file (start / end
    // only), 2 = building the parts, 3 = meshing. The stock npm build never
    // calls it, and the page then goes by its forecast alone.
    // (its 12 MB WebAssembly is fetched here: a failed fetch is the same case)
    // Started before the file is read below, which runs while it compiles (off this thread): the
    // file's features and its unit were read first, 0.05-0.09 s before the converter began.
    const starting = self.occtimportjs({
      ...(wasmBinary ? { wasmBinary } : {}),
      locateFile: (p) => VENDOR + p,
      // the multi-core build starts its threads from this script; left to
      // itself it would take this worker's own URL
      mainScriptUrlOrBlob: `${VENDOR}occt-import-js.js`,
      onProgress: (phase, fraction) => postMessage({ type: 'occt', phase, fraction }),
    }).catch((e) => { throw /fetch|network|load|404/i.test(String(e && e.message ? e.message : e)) ? unavailable() : e; });
    starting.catch(() => {}); // (its failure is said below, where it is waited for)
    // what the file holds, for the page's time forecast (js/import-progress.js)
    const { stepFeatures } = await mods[0];
    postMessage({ type: 'features', features: stepFeatures(buffer) });
    const fmt = await mods[1];
    // the unit the file declares, read before the converter sees the bytes
    const { sourceUnits } = await mods[2];
    const declared = sourceUnits(buffer, format);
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
  } catch (e) {
    postMessage({ type: 'error', message: String(e && e.message ? e.message : e) });
  }
};
