// cad.place's Worker script, run for /vendor/* only (wrangler.jsonc assets.run_worker_first);
// every other request is served as a static asset without it. A request for X.wasm from a
// browser that accepts br is answered with the stored X.wasm.br (build-site.sh --serve writes
// it: brotli 11), sent as it is stored. Cloudflare compresses a static asset itself at a lower
// level (the converter: 3,925,269 bytes for this 2,800,863), and an assets-only site cannot send
// a precompressed file: _headers' Content-Encoding is dropped and the stored bytes compressed
// again (measured 2026-12-13). Anything else -- no br, no .br beside the file, not GET or HEAD --
// is the static asset as before.
//
// _headers is not applied to a response made here, so the ones it sets that matter for a .wasm
// are set here too (nosniff; COOP / COEP govern documents, not a same-origin subresource).

const brOk = (req) => /(^|[\s,])br(\s*(;|,|$))/i.test(req.headers.get('accept-encoding') || '');

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname.endsWith('.wasm') && brOk(req)) {
      const res = await env.ASSETS.fetch(new Request(new URL(url.pathname + '.br' + url.search, url), req));
      if (res.ok || res.status === 304) {
        const h = new Headers(res.headers);
        h.set('Content-Type', 'application/wasm');
        h.set('Content-Encoding', 'br');
        h.set('Vary', 'Accept-Encoding');
        h.set('X-Content-Type-Options', 'nosniff');
        // (the stored length is the compressed one; the browser reads the decoded bytes)
        h.delete('Content-Length');
        const body = res.status === 304 || req.method === 'HEAD' ? null : res.body;
        return new Response(body, { status: res.status, headers: h, encodeBody: 'manual' });
      }
    }
    return env.ASSETS.fetch(req);
  },
};
