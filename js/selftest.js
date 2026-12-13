// ?selftest=1: after loading, pick the canvas centre and grade the backend for a headless run
// (tests/browser-smoke.sh): ?race=, ?bench=N and ?gpubench=N as below. Loaded by main.js only for
// such a run, which publishes what this returns -- on success and on failure, this module's own
// failure to load included.

import { orbitBy } from './camera.js';

// ctx: main.js's { app, params, startLoad, loadUrl, gpuSync, fileName, meshLabel, viewChanged,
// resize, frameState } -> the line's object
export async function selftest({ app, params, startLoad, loadUrl, gpuSync, fileName, meshLabel, viewChanged, resize, frameState }) {
  // (the adapter: a software one -- SwiftShader, lavapipe -- explains a slow
  // frame before any profile does)
  const out = { status: app.status, backend: app.backend, adapter: app.renderer?.adapterInfo || app.renderer?.detail || null,
    attempts: app.attempts, error: app.error || null, gpuLosses: app.gpuLosses || 0 };
  try {
    // ?race=<url>: start a load of <url> (pick a slower one), then immediately
    // re-load ?src. The newer load must win, and the GPU must hold the model
    // the UI shows (review rounds 1-3: superseded loads raced the newer one).
    const race = params.get('race');
    if (race && app.status === 'ready') {
      const want = params.get('src');
      const first = startLoad(() => loadUrl(race));
      const second = startLoad(() => loadUrl(want));
      await Promise.all([first, second]);
      await gpuSync().catch(() => {});
      out.race = {
        shown: app.sourceName,
        wanted: fileName(want),
        gpuMatchesUi: app.renderer.drawn === app.mesh,
        status: app.status,
      };
      out.status = app.status;
    }
    if (app.status === 'ready') {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const c = app.renderer.canvas;
      const id = await app.pickAt(c.width >> 1, c.height >> 1);
      Object.assign(out, { stats: app.stats, frames: app.frameCount, pickId: id, pickName: id ? meshLabel(id) : null });
      // the edge list: from the file, or how long the worker took to build it
      const e = await app.baseMesh?.edgeInfo?.ready;
      out.edges = e ? { source: e.source, ms: e.ms, boundary: e.edges.length / 2,
        silhouettes: e.silhouettes ? e.silhouettes.length / 2 : 0, omitted: e.silhouettesOmitted,
        // (the file's edges kept while its facts failed: the edges reported, the facts' error beside)
        closed: e.facts ? e.facts.closed.filter(Boolean).length : null, ...(e.facts ? {} : { factsError: app.baseMesh?.edgeInfo?.error || 'none' }) }
        : { error: app.baseMesh?.edgeInfo?.error || 'none' };
      // ?bench=N: orbit one step a frame for N frames and report the intervals (vsync-bound)
      const n = Math.min(2000, Number(params.get('bench')) || 0);
      if (n > 0) {
        const f0 = app.frameCount;
        const ts = [];
        for (let i = 0; i < n; i++) {
          orbitBy(app.cam, -2.5, 0); // 0.02 rad a frame
          viewChanged();
          ts.push(await new Promise((r) => requestAnimationFrame(r)));
        }
        await new Promise((r) => requestAnimationFrame(r));
        const iv = ts.slice(1).map((t, i) => t - ts[i]).sort((a, b) => a - b);
        const q = (p) => +iv[Math.min(iv.length - 1, Math.floor(p * iv.length))].toFixed(2);
        const secs = (ts[ts.length - 1] - ts[0]) / 1000;
        out.bench = { steps: n, drawn: app.frameCount - f0, seconds: +secs.toFixed(2),
          fps: +((n - 1) / secs).toFixed(1), msP50: q(0.5), msP95: q(0.95), msMax: q(1 - 1e-9) };
      }
      // ?gpubench=N: N full redraws back to back in one task, then wait for the
      // GPU: ms per frame with no vsync cap, so it shows the headroom that
      // ?bench cannot (a GPU that keeps vsync always reads as the refresh rate).
      const g = Math.min(1000, Number(params.get('gpubench')) || 0);
      if (g > 0) {
        resize();
        app.renderer.render(frameState());
        await app.renderer.sync();
        const t0 = performance.now();
        for (let i = 0; i < g; i++) {
          orbitBy(app.cam, -2.5, 0);
          app.renderer.render(frameState());
        }
        await app.renderer.sync();
        const ms = performance.now() - t0;
        const c = app.renderer.canvas;
        out.gpubench = { frames: g, size: [c.width, c.height], msPerFrame: +(ms / g).toFixed(3),
          mtrisPerSec: +((app.stats.triangles * g) / ms / 1e3).toFixed(1) };
      }
    }
  } catch (e) {
    out.error = String(e.message || e);
  }
  return out;
}
