// cad.place's Worker script, run for /vendor/* only (wrangler.jsonc assets.run_worker_first);
// every other request is served as a static asset without it. A request for X.wasm, or for
// the converter's side tables X.bin, from a browser that accepts br is answered with the stored
// X.wasm.br / X.bin.br (build-site.sh --serve writes them: brotli 11), sent as stored. Cloudflare compresses a static asset itself at a lower
// level (the converter: 3,925,269 bytes for this 2,800,863), and an assets-only site cannot send
// a precompressed file: _headers' Content-Encoding is dropped and the stored bytes compressed
// again (measured 2026-12-13). Anything else -- no br, no .br beside the file, not GET or HEAD --
// is the static asset as before.
//
// _headers is not applied to a response made here, so the ones it sets that matter for a .wasm
// are set here too (nosniff; COOP / COEP govern documents, not a same-origin subresource).

const brOk = (req) => /(^|[\s,])br(\s*(;|,|$))/i.test(req.headers.get('accept-encoding') || '');
// the files stored with a .br beside them, and the type each is sent as
const BR_TYPES = new Map([['wasm', 'application/wasm'], ['bin', 'application/octet-stream']]);
const brType = (path) => BR_TYPES.get(/\.([a-z]+)$/.exec(path)?.[1]);

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const type = brType(url.pathname);
    if ((req.method === 'GET' || req.method === 'HEAD') && type && brOk(req)) {
      const res = await env.ASSETS.fetch(new Request(new URL(url.pathname + '.br' + url.search, url), req));
      if (res.ok || res.status === 304) {
        const h = new Headers(res.headers);
        h.set('Content-Type', type);
        h.set('Content-Encoding', 'br');
        h.set('Vary', 'Accept-Encoding');
        h.set('X-Content-Type-Options', 'nosniff');
        h.set('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
        // (the stored length is the compressed one; the browser reads the decoded bytes)
        h.delete('Content-Length');
        const body = res.status === 304 || req.method === 'HEAD' ? null : res.body;
        return new Response(body, { status: res.status, headers: h, encodeBody: 'manual' });
      }
    }
    return env.ASSETS.fetch(req);
  },
};
