// The print check (js/print-check.js) off the page thread, as Clearance's (js/clearance-worker.js): a
// ray a triangle held the page 1.6 s for a plate of 216,012. The page sends COPIES of the model's
// arrays; the result and its colours come back as printJob() returns them, the two arrays transferred.

import { printJob } from './print-check.js';

postMessage({ started: true });

onmessage = (ev) => {
  try {
    const t0 = performance.now();
    const result = printJob(ev.data);
    postMessage({ ok: true, result, ms: performance.now() - t0 }, [result.color.buffer, result.r.flags.buffer]);
  } catch (e) {
    postMessage({ ok: false, error: String(e && e.message ? e.message : e) });
  }
};
