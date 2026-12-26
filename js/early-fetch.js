// What the page fetches before main.js runs (js/early.js), handed on to main.js: the ?list= read,
// and the download of the model the address names. Each is taken once -- by the first fetch of the
// same URL (loadUrl), or by the read of the same lists (readLists) -- and a load that never comes for
// it leaves it alone. On a slow link the model's download started only after every module had
// arrived and the GPU had started (a 1.9 MB model at 20 s of a 3G page): started here, it runs
// alongside them.
// No imports: this module is in the small graph js/early.js runs from, and in main.js's.

const early = new Map(); // url -> Promise<Response>
let lists = null; // { key, result: Promise<{ entries, errors }> }

// Start fetching url now (no-op when it is already on its way); init: fetch's own
export function startEarly(url, init) {
  if (early.has(url)) return;
  const p = fetch(url, init);
  p.catch(() => { /* its taker reports a failure; one never taken is no one's */ });
  early.set(url, p);
}

// Start fetching url now and read it here too (a tour: the model it names is fetched from it before
// main.js runs): what is returned is this module's own answer, and main.js takes a copy of it (made
// before this module's read, so both have the whole body). Null when url is already on its way.
export function shareEarly(url) {
  if (early.has(url)) return null;
  const p = fetch(url);
  const copy = p.then((r) => r.clone());
  p.catch(() => { /* as startEarly's */ });
  copy.catch(() => {});
  early.set(url, copy);
  return p;
}

// Whether a download of url was started early and not yet taken
export const hasEarly = (url) => early.has(url);

// A fetch of url: the one started early, once, else a fetch now. (The early one has no signal of the
// caller's: a Cancel or a newer load ends it by cancelling its body's reader, as the caller's own
// read loop does when its load is stale.)
export function earlyFetch(url, init) {
  const p = early.get(url);
  if (!p) return fetch(url, init);
  early.delete(url);
  return p;
}

// Every early download not taken by now let go -- its body cancelled, which ends it: called when the
// page's start from its address is over (main.js startFromUrl), by which time each load the address
// names has taken its own. One the visitor's own file took the place of went on downloading for no
// one (r53 Q3). Says how many it let go.
export function releaseEarly() {
  const left = [...early.values()];
  early.clear();
  for (const p of left) p.then((r) => r.body?.cancel().catch(() => {}), () => {});
  return left.length;
}

// The lists read early, kept for the read of the same lists (in order)
export function setEarlyLists(urls, result) { lists = { key: urls.join('\n'), result }; }
export function earlyLists(urls) {
  if (!lists || lists.key !== urls.join('\n')) return null;
  const { result } = lists;
  lists = null;
  return result;
}
