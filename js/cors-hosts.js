// Generate cad.place-only CORS configuration snippets for common static hosts and
// object stores. The allowed origin is a parameter (list.html passes
// "https://cad.place"; tests pass a test origin). Never emits "*".

export const CORS_HOSTS = [
  { id: 'cloudflare', label: 'Cloudflare Pages / Workers static assets', filename: '_headers' },
  { id: 'netlify', label: 'Netlify', filename: '_headers' },
  { id: 'nginx', label: 'nginx', filename: 'cad-place-cors.conf' },
  { id: 'apache', label: 'Apache (.htaccess)', filename: '.htaccess' },
  { id: 'caddy', label: 'Caddy', filename: 'Caddyfile' },
  { id: 's3', label: 'Amazon S3', filename: 's3-cors.json' },
  { id: 'r2', label: 'Cloudflare R2', filename: 'r2-cors.json' },
  { id: 'gcs', label: 'Google Cloud Storage', filename: 'gcs-cors.json' },
  { id: 'vercel', label: 'Vercel', filename: 'vercel.json' },
  { id: 'github-pages', label: 'GitHub Pages / raw.githubusercontent.com', filename: null },
];

// Longest common directory prefix ("/models/") from a list of URL paths.
export function commonDir(paths) {
  if (!paths || !paths.length) return '/models/';
  let common = null;
  for (const p of paths) {
    const segs = String(p || '/').split('/').slice(1, -1);
    if (common === null) common = segs;
    else {
      let i = 0;
      while (i < common.length && i < segs.length && common[i] === segs[i]) i++;
      common = common.slice(0, i);
    }
  }
  return common && common.length ? `/${common.join('/')}/` : '/';
}

const SHARED_NOTE = 'No OPTIONS preflight handling is needed (cad.place sends simple GETs). A .gz file is best served as application/gzip without Content-Encoding so download progress matches its real size. Paste final URLs: a cross-origin redirect cannot pass a single-origin CORS header.';

export function corsConfig(hostId, origin, paths = ['/models/part.step']) {
  if (!origin || origin === '*') throw new Error('origin must be a single explicit origin, never *');
  const dir = commonDir(paths);
  const glob = `${dir}*`;
  switch (hostId) {
    case 'cloudflare':
    case 'netlify':
      return {
        filename: '_headers',
        text: `${glob}\n  Access-Control-Allow-Origin: ${origin}\n`,
        note: `Put this in _headers at your site root. Only ${origin} can read these files. ${SHARED_NOTE}`,
      };
    case 'nginx':
      return {
        filename: 'cad-place-cors.conf',
        text: `location ^~ ${dir} {\n    add_header Access-Control-Allow-Origin "${origin}" always;\n    # Repeat any server-level add_header directives here (nginx replaces them).\n}\n`,
        note: `Use ^~ so a regex location elsewhere (such as \\.gz$) cannot override this block. ${SHARED_NOTE}`,
      };
    case 'apache':
      return {
        filename: '.htaccess',
        text: `<FilesMatch "\\.(json|stp|step|igs|iges|brep|brp|cadmesh|stl|obj|mtl|ply|off|3mf|glb|gltf|bin|dxf|dwg|zip|gz|png|jpg|jpeg|webp)$">\n  Header always set Access-Control-Allow-Origin "${origin}"\n</FilesMatch>\n`,
        note: `Requires mod_headers and AllowOverride FileInfo. Put .htaccess in ${dir}. ${SHARED_NOTE}`,
      };
    case 'caddy':
      return {
        filename: 'Caddyfile',
        text: `header ${glob} Access-Control-Allow-Origin ${origin}\n`,
        note: `Add this inside your site block in Caddyfile. ${SHARED_NOTE}`,
      };
    case 's3':
      return {
        filename: 's3-cors.json',
        text: JSON.stringify([{ AllowedOrigins: [origin], AllowedMethods: ['GET'] }], null, 2) + '\n',
        note: `Paste into the S3 bucket CORS console (for AWS CLI wrap in {"CORSRules": [...]}). Behind CloudFront, key the cache policy on the Origin header. ${SHARED_NOTE}`,
      };
    case 'r2':
      return {
        filename: 'r2-cors.json',
        text: JSON.stringify([{ Allowed: { Origins: [origin], Methods: ['GET'] } }], null, 2) + '\n',
        note: `Apply in the R2 bucket CORS policy. Behind a custom CDN cache, key on Origin. ${SHARED_NOTE}`,
      };
    case 'gcs':
      return {
        filename: 'gcs-cors.json',
        text: JSON.stringify([{ origin: [origin], method: ['GET'], maxAgeSeconds: 3600 }], null, 2) + '\n',
        note: `Apply with: gcloud storage buckets update gs://<bucket> --cors-file=gcs-cors.json. Use public storage.googleapis.com URLs. ${SHARED_NOTE}`,
      };
    case 'vercel':
      return {
        filename: 'vercel.json',
        text: JSON.stringify({
          headers: [{ source: `${dir}:path*`, headers: [{ key: 'Access-Control-Allow-Origin', value: origin }] }],
        }, null, 2) + '\n',
        note: `Merge into vercel.json at your project root. ${SHARED_NOTE}`,
      };
    case 'github-pages':
      return {
        filename: null,
        text: '',
        note: `No configuration needed or possible: GitHub Pages and raw.githubusercontent.com always allow any origin on every file and cannot be restricted to ${origin} alone.`,
      };
    default:
      throw new Error(`unknown host kind: ${hostId}`);
  }
}
