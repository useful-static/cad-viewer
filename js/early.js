// The page's first module (index.html loads it before main.js): it starts the downloads the
// address names -- its ?list=, and the model it opens -- while main.js's modules arrive and the GPU
// starts, and hands them to main.js through js/early-fetch.js. On a 3G link the model's download
// began only at 20 s, after every module and the GPU; its URL is known as soon as the list is read,
// or at once for a full-URL ?src=. Which model the address names, and whether a poster holds it
// back, are js/model-list.js modelUrlFrom / modelNameFrom / posterAsked: the rules main.js reads the
// address by. A ?tour= with no ?src= is read here too, and the model it names fetched (main.js opens
// the tour's own model then): its read handed to main.js's (readTour). The sample (?sample=1, a tour)
// waited for every module before its tour was asked for, then for the tour before its model was:
// 450 ms of its 1.5 s on a 4G link (tests/live-profile.py, 2026-12-13).

import { answeredFrom, fetchModelLists, modelNameFrom, modelUrlFrom, posterAsked, readCapped, timedFetch } from './model-list.js';
import { directFor, fileUrl } from './open-url.js';
import { setEarlyLists, shareEarly, startEarly } from './early-fetch.js';
import { MAX_TOUR_BYTES, parseTour } from './tour.js';

// ?sample=1 (the sample model, with its tour), ?sample=drawing (the sample drawing), and ?url=
// (an alias of ?src=): written as the viewer's own ?tour= / ?src= before this module and main.js
// read the address (this module runs first: index.html)
const SAMPLE ={ model: 'samples/sample-case.cadtour.json', drawing: 'samples/sample-panel.dxf' };
{
  const p = new URLSearchParams(location.search);
  let changed = false;
  const s = p.get('sample');
  if (s !== null) {
    p.delete('sample');
    if (s === 'drawing') p.set('src', SAMPLE.drawing);
    else p.set('tour', SAMPLE.model);
    changed = true;
  }
  const u = p.get('url');
  if (u !== null) {
    p.delete('url');
    if (!p.has('src') && u) p.set('src', u);
    changed = true;
  }
  if (changed) history.replaceState(history.state, '', `${location.pathname}?${p}${location.hash}`);
}

const params = new URLSearchParams(location.search);
const lists = params.getAll('list');
const poster = posterAsked(params);
// the model the address opens, as main.js will ask for it (loadUrl: a share page's file, directFor),
// and beside a STEP / IGES / BREP its converter, the larger download of the two: asked for by main.js
// alone it began 0.2 s after the model (live profile 2026-12-26). main.js's own ask then finds it begun.
// (The two modules, main.js's own, on their way already, are imported once the model is asked for: as
// this module's static imports, every address's downloads would wait for them)
// The converter first on the visitor's line, the model after it (its priority low): the conversion
// needs both, and a converter that has come runs its small STEP meanwhile (main.js warmConv, lever
// 112). Its worker's script is asked for here, at high priority: a worker's own request for it is a
// browser's least urgent, sent by the server after both downloads.
// CONVERTED: js/formats.js's extensions that a converter reads (tests/test-early.mjs holds them equal)
const CONVERTED = /\.(?:stp|step|igs|iges|brep|brp)(?:[?#]|$)/i;
const fetchModel = async (url) => {
  if (!url || poster) return;
  const converted = CONVERTED.test(url);
  startEarly(directFor(url).url, converted ? { priority: 'low' } : undefined);
  if (converted) fetch(new URL('./step-worker.js', import.meta.url).href, { priority: 'high' }).then((r) => r.arrayBuffer()).catch(() => {});
  try {
    const [{ fileNameOfUrl, formatOfName }, { browserEnv, useThreads, warmConverter }] = await Promise.all([import('./formats.js'), import('./converter-choice.js')]);
    const f = formatOfName(fileNameOfUrl(url));
    if (f?.kind === 'cad') await warmConverter(useThreads(browserEnv()), undefined, f.cad);
  } catch { /* the conversion fetches it itself, and says why it cannot */ }
};
const src = params.get('src');

if (lists.length) {
  const read = fetchModelLists(lists, location.href, timedFetch);
  setEarlyLists(lists, read);
  // (what the address names by the list: main.js's own test, modelNameFrom -- this module kept its
  // own, and an empty ?model= beside a ?tour= fetched the list's first for no one: r54 A4)
  const place = modelNameFrom(params, lists);
  if (src && !place) {
    // a full-URL ?src= beside a list: not a name the list must be read for, fetched at once (it was
    // fetched after the list, when main.js had asked for it already: two downloads -- r53 A1)
    fetchModel(src);
  } else {
    // the model a name gives, or the list's first (for a name the list lacks); with nothing named,
    // the list's first where main.js opens it -- not beside a ?tour=, whose own model opens first
    // (a name the list lacks, beside a ?tour=: the tour's own model opens, not the list's first --
    // the start-up's one order, r55 A4)
    const first = (r) => (params.get('tour') ? null : r.entries[0]?.url);
    read.then((r) => { fetchModel(place ? modelUrlFrom(params, lists, r.entries, location.href) || first(r) : first(r)); },
      () => { /* a read that failed outright: main.js reads the lists itself (readLists) */ });
  }
} else {
  fetchModel(src);
}

// the tour the address plays, read as main.js reads it (readTour: the file a share page names, its
// model resolved against the URL that answered), when its own model is the one the page opens: no
// ?src=, no poster (a tour carried in the link itself, z:…, is main.js's: no download)
// (a list's model named beside it opens instead: main.js's src, modelNameFrom)
const tour = params.get('tour');
if (tour && !src && !poster && !tour.startsWith('z:') && !(lists.length && modelNameFrom(params, lists))) {
  let abs = null;
  try { abs = fileUrl(new URL(tour, location.href).href); } catch { /* not a URL: main.js says so */ }
  const read = abs && shareEarly(abs);
  if (read) {
    read.then(async (r) => {
      if (!r.ok) return;
      const t = parseTour(await readCapped(r, MAX_TOUR_BYTES), answeredFrom(r, abs));
      fetchModel(t.model);
    }).catch(() => { /* a tour that cannot be read: main.js's read says why */ });
  }
}

// Measure (js/measure-ui.js), downloaded beside main.js where the address opens a model or a
// drawing: main.js shows neither before Measure is here (its measureReady), and asked for by main.js
// alone it came after main.js had run, a wait on every such start (live profile 2026-12-13). The
// same module main.js imports, run once; a failure is main.js's to say. (With the one module of its
// graph the first download does not hold, asked for at once: found by measure-ui.js's own import,
// it was a second round trip after it.)
if ((src || tour || lists.length) && !poster) for (const m of [import('./measure-ui.js'), import('./measure-geom.js')]) m.catch(() => {});

// WebGPU's renderer (js/renderer-webgpu.js), asked for here where the browser has WebGPU and the
// address does not force WebGL: main.js tries WebGPU first, and found by its import the renderer
// came one round trip after main.js had run (live profile 2026-12-13, on a GPU). Its own imports are
// in the first download; a failure is main.js's to say.
if (globalThis.navigator?.gpu && !/^webgl/.test(params.get('backend') || '')) import('./renderer-webgpu.js').catch(() => {});
