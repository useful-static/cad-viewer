// Offline install (feature review item 24) and second visits: the viewer's own files -- the page,
// its scripts, the converter -- kept so it opens with no network, and installs as an app
// (manifest.webmanifest). Models and model lists are never cached here (a visitor's files are
// theirs, and a site's lists change): only the app.
//
// A deployed build is CACHE FIRST: the deploy's build-site.sh --serve
// writes a hash of every file it serves into BUILD, so a new deploy is a new sw.js, which the
// browser finds on its next visit and installs whole beside the old one. The app's files then come
// from that build's cache with no request: a second visit made one revalidation per file, 52 of
// them. A page keeps the build it opened with to its end (pinned below) -- never one module of each
// -- and is told when a newer one is in ("updated: reload", main.js); the visit after a deploy is
// the old build's, its next one the new. The converter (vendor/) is network first in a cache of its
// own that a new build keeps. A checkout's copy (BUILD 'dev', the mesh's and the tests') stays
// NETWORK FIRST: every file fresh from the server, the cache only when the network does not answer.

// The page and every module it can load, kept at install: with the shell alone, a visitor offline
// after one visit got the page and not js/main.js -- a dead page. (The converter, vendor/, is kept
// once fetched: a STEP file opens offline after one has been converted online, but one that needs
// the converter's side tables, kept only once a file has needed them.) APP_JS is every
// file in js/ (tests/test-sw.mjs holds the two to each other)
const APP_JS = ['ar.js', 'assembly-ui.js', 'bom.js', 'boot-check.js', 'box-tree.js', 'cadmesh.js', 'camera.js', 'check-page.js', 'clearance-worker.js', 'clearance.js', 'cli-args.js', 'codepages.js', 'companions.js', 'compare.js', 'converter-choice.js', 'cors-hosts.js', 'crc32.js', 'datum.js',
  'drawing-svg.js', 'dwg.js', 'dxf-ui.js', 'dxf-view.js', 'dxf.js', 'early-fetch.js', 'early.js', 'edges-worker.js', 'edges.js', 'export-formats.js', 'export-mesh.js', 'face-order.js', 'formats.js',
  'i18n.js', 'import-progress.js', 'lang.js', 'list-check.js', 'list-kit.js', 'list-page.js', 'main.js', 'mass-props.js', 'mat4.js', 'measure-geom.js', 'measure-ui.js', 'mesh-cache.js', 'mesh-formats.js',
  'model-list.js', 'open-url.js', 'orient.js', 'overlaps-worker.js', 'overlaps.js', 'palettes.js', 'pmi-ui.js', 'prefs.js', 'print-check-worker.js', 'print-check.js', 'raycast.js', 'read-file.js', 'read-worker.js', 'selftest.js', 'renderer-webgl.js',
  'renderer-webgpu.js', 'same-place.js', 'scene.js', 'snap-worker.js', 'solid.js', 'source-units.js', 'srgb.js', 'step-features.js', 'step-meta.js', 'step-pmi.js', 'step-text.js', 'step-worker.js',
  'styles.js', 'tour-link.js', 'tour-path.js', 'tour-recorder.js', 'tour-sight.js', 'tour.js', 'tri-distance.js', 'units.js', 'usdz.js', 'vec3.js', 'view-aids.js', 'view-link.js', 'webm-duration.js', 'xml-walk.js', 'zip-dir.js'];
// (and the family's shared files the pages load from the root -- the theme and the site switcher:
// without theme.js kept, the page offline stopped at main.js's first use of Theme, a dead page)
const SHELL = ['./', 'index.html', 'check.html', 'list.html', 'favicon.svg', 'manifest.webmanifest', 'theme.js', 'theme.css', 'switcher.js', 'switcher.css',
  ...APP_JS.map((f) => `js/${f}`)];
// The deployed build, written by build-site.sh --serve; 'dev' in a checkout (network first)
const BUILD = 'dev';
const CACHE_FIRST = BUILD !== 'dev';
// the cache's name follows the build and the list (a client keeps an old cache until the name
// changes: written by hand, a new list under the old name left the new files out)
const CACHE = `cadv-app-${BUILD}-${[...SHELL.join('\n')].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7).toString(36)}`;
// the converter's, kept across builds (12 MB, fetched once: a new build of the page did not change it)
const VENDOR = 'cadv-vendor';
// which build each open page began with: client id -> its cache's name, kept in a cache of its own
// (a worker is stopped and started at will, and an in-memory map went with it)
const PINS = 'cadv-pins';
const pinKey = (id) => new URL(`__pin/${encodeURIComponent(id)}`, self.location.href).href;
const pinned = new Map(); // (the same, held while this worker runs: one lookup per page, not per file)
// (a pin is "<cache name> <ms>": the time it was made)
const pinCache = (text) => text.split(' ')[0];
async function pinOf(id) {
  if (!id) return null;
  if (!pinned.has(id)) {
    const r = await (await caches.open(PINS)).match(pinKey(id));
    pinned.set(id, r ? pinCache(await r.text()) : null);
  }
  return pinned.get(id);
}
async function pin(id, cache) {
  if (!id) return;
  pinned.set(id, cache);
  await (await caches.open(PINS)).put(pinKey(id), new Response(`${cache} ${Date.now()}`));
}
// every build cache no open page began with, but this one, deleted; the pins of closed pages too.
// (a page's pin is made while its navigation is answered, before the browser lists the page among
// the clients: a pin under a minute old is kept unlisted -- dropped at once, it left the page
// unpinned, and the next deploy gave it the new build's modules, measured in Chromium 2026-12-13)
async function prune() {
  const live = new Set((await self.clients.matchAll({ includeUncontrolled: true, type: 'all' })).map((c) => c.id));
  const pins = await caches.open(PINS);
  const keep = new Set([CACHE, VENDOR, PINS]);
  for (const req of await pins.keys()) {
    const id = decodeURIComponent(new URL(req.url).pathname.split('/__pin/')[1] || '');
    const [cache, at] = (await (await pins.match(req)).text()).split(' ');
    if (live.has(id) || Date.now() - Number(at) < 60e3) keep.add(cache);
    else { await pins.delete(req); pinned.delete(id); }
  }
  await Promise.all((await caches.keys()).filter((k) => k.startsWith('cadv-') && !keep.has(k)).map((k) => caches.delete(k)));
}

// A response as kept: the same, but never marked redirected. The host answers index.html with a
// redirect to ./ (and check.html to check); kept as it came, that copy answered the next visit's
// page, which a browser refuses for a navigation -- every second visit to cad.place failed to open
// (live 2026-12-13, rolled back). Network first served it only offline; cache first, always.
async function kept(res) {
  return res.redirected ? new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers }) : res;
}
async function keep(cache, key, res) {
  await (await caches.open(cache)).put(key, await kept(res));
}

self.addEventListener('install', (e) => {
  // (fetched past the browser's own cache, so the build kept is the one the server has now; all
  // kept, or the install fails and the build before stays, as addAll's)
  // (the page asked for once, as ./, where the host sends index.html; kept as index.html, the name
  // the fetch below looks it up by: asked for by both names it came twice, 42.5 KB of a first visit)
  e.waitUntil(Promise.all(SHELL.filter((u) => u !== './').map(async (u) => {
    const res = await fetch(new Request(u === 'index.html' ? './' : u, { cache: 'no-cache' }));
    if (!res.ok) throw new TypeError(`${u}: ${res.status}`);
    return [u, await kept(res)];
  })).then(async (got) => {
    const c = await caches.open(CACHE);
    for (const [u, res] of got) await c.put(u, res);
    // (best-effort: precache converter VERSION when present so even the first warm STEP visit
    // after install avoids a network round-trip; absent in a checkout without fetch-deps.sh)
    if (CACHE_FIRST) {
      try {
        const v = await fetch(new Request('vendor/occt-import-js/VERSION', { cache: 'no-cache' }));
        if (v.ok) await c.put('vendor/occt-import-js/VERSION', await kept(v));
      } catch {}
    }
  }).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  // (an open page that began on the build before keeps it: prune leaves its cache)
  e.waitUntil(prune().then(() => self.clients.claim()));
});

// the app's own files, by path under this directory
const scope = new URL('./', self.location.href).pathname;
function isApp(url) {
  if (url.origin !== self.location.origin || !url.pathname.startsWith(scope)) return false;
  const p = url.pathname.slice(scope.length);
  // (the shell's own names: SHELL, the one list -- './' is the empty path here)
  return SHELL.includes(p || './') || /^js\/[\w.-]+\.js$/.test(p) || /^vendor\//.test(p) || /^i18n\/[\w-]+\.json$/.test(p);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (!isApp(url)) return; // models, lists, everything else: the network alone
  e.respondWith((async () => {
    // (a page under any query -- ?src=, ?list= are read by the page -- kept under its bare path:
    // check.html?list= missed its kept copy; the scope's own path is index.html)
    const p = url.pathname.slice(scope.length);
    const key = p === '' ? new Request(new URL('index.html', self.location.href)) : p.endsWith('.html') ? new Request(new URL(p, self.location.href)) : req;
    // (vendor/occt-import-js/VERSION is hashed into BUILD by build-site.sh --serve, so a build's
    // own cache holds its exact converter version with zero network round-trip on warm STEP opens)
    const vendor = p.startsWith('vendor/') && p !== 'vendor/occt-import-js/VERSION';
    // network first: a checkout's every file, and a build's converter
    if (!CACHE_FIRST || vendor) {
      const into = vendor ? VENDOR : CACHE;
      try {
        const res = await fetch(req);
        // (the copy kept before the worker may stop: put, unawaited, could be lost -- the 12 MB
        // converter then not there offline after one conversion online)
        if (res.ok) e.waitUntil(keep(into, key, res.clone()));
        return res;
      } catch (err) {
        const hit = await caches.match(key);
        if (hit) return hit;
        throw err;
      }
    }
    // cache first: a page from this build, pinned to it; a page's files from the build it began on,
    // and a worker it starts pinned to that build too (its own files then the page's build's)
    const nav = req.mode === 'navigate';
    const mine = (!nav && (await pinOf(e.clientId))) || CACHE;
    if (nav) e.waitUntil(pin(e.resultingClientId, CACHE).then(prune));
    else if (e.resultingClientId) e.waitUntil(pin(e.resultingClientId, mine));
    const hit = await (await caches.open(mine)).match(key);
    if (hit) return hit;
    // (not kept -- a language's strings, or a cache the browser cleared): fetched, and kept only in
    // this build's own cache, never put into an older build's under its name
    const res = await fetch(req);
    if (res.ok && mine === CACHE) e.waitUntil(keep(CACHE, key, res.clone()));
    return res;
  })());
});
// build 886f2906e4f7: the app's files, hashed by export-public.py (a deploy that changes them changes this file)
