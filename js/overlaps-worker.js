// The overlap check (js/overlaps.js) off the page thread, as Clearance's (js/clearance-worker.js):
// the page sends COPIES of the model's position, index and normal arrays and the bodies to check;
// the result comes back as findOverlaps() returns it.

import { findOverlaps } from './overlaps.js';

postMessage({ started: true });

onmessage = (ev) => {
  const { position, index, normal, bodies } = ev.data;
  try {
    const t0 = performance.now();
    const r = findOverlaps(position, index, normal, bodies);
    postMessage({ ok: true, result: r, ms: performance.now() - t0 });
  } catch (e) {
    postMessage({ ok: false, error: String(e && e.message ? e.message : e) });
  }
};
