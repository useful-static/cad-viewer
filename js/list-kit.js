// Pure functions for the model-list maker (list.html): turning pasted links and
// names into a cad.place models.json (object form, or array form when any key is
// integer-like), validating links and caps, inferring the list URL, and parsing
// an existing object list without silently dropping duplicate keys.

import { MAX_LIST_BYTES, MAX_LIST_ENTRIES } from './model-list.js';

const INT_KEY = /^(?:0|[1-9]\d*)$/;
const UNSUPPORTED_HOST = /(?:^|\.)(?:drive\.google\.com|dropbox\.com|dl\.dropboxusercontent\.com|1drv\.ms|onedrive\.live\.com)$/i;
const SIGNED_PARAM = /^(?:x-amz-signature|x-amz-credential|signature|sig|token|expires|googleaccessid|x-goog-signature)$/i;

// Default display name from a URL: its decoded last path segment.
export function defaultName(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const seg = u.pathname.split('/').filter(Boolean).pop() || u.hostname;
    try { return decodeURIComponent(seg); } catch { return seg; }
  } catch {
    const seg = String(rawUrl || '').split(/[?#]/)[0].split('/').filter(Boolean).pop();
    return seg || '';
  }
}

// Split pasted text into draft rows: "url", "url, name" or "url\tname".
export function parseDraftLines(text) {
  const rows = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    let url = line, name = '';
    const tab = line.indexOf('\t');
    if (tab >= 0) {
      url = line.slice(0, tab).trim();
      name = line.slice(tab + 1).trim();
    } else {
      const m = /^(\S+?),\s+(.+)$/.exec(line);
      if (m) { url = m[1].trim(); name = m[2].trim(); }
    }
    rows.push({ url, name: name || defaultName(url) });
  }
  return rows;
}

// Validate rows against cad.place list rules.
// -> { items: [{ errors: string[], warnings: string[] }], hosts: Map<origin, string[]>, errorCount, warningCount }
export function validateRows(rows) {
  const seenUrls = new Map();
  const seenNames = new Map();
  const hosts = new Map();
  const items = rows.map((r) => {
    const errors = [], warnings = [];
    const raw = String(r.url || '').trim();
    if (!raw) {
      errors.push('missing URL');
      return { errors, warnings };
    }
    let u;
    try { u = new URL(raw); } catch {
      errors.push('not a URL');
      return { errors, warnings };
    }
    if (u.protocol === 'http:') {
      errors.push('will not open from https://cad.place: use https');
    } else if (u.protocol !== 'https:') {
      errors.push('must be an https:// URL');
    }
    if (UNSUPPORTED_HOST.test(u.hostname) || (u.hostname === 'github.com' && /\/releases\/download\//.test(u.pathname))) {
      errors.push('not supported (share links and GitHub release downloads redirect without CORS)');
    }
    const norm = `${u.origin}${u.pathname}${u.search}`;
    if (seenUrls.has(norm)) errors.push(`duplicate link (same as row ${seenUrls.get(norm) + 1})`);
    else seenUrls.set(norm, seenUrls.size);
    const nm = String(r.name || '').trim();
    if (nm) {
      if (seenNames.has(nm)) warnings.push(`duplicate name (same as row ${seenNames.get(nm) + 1})`);
      else seenNames.set(nm, seenNames.size);
    }
    for (const k of u.searchParams.keys()) {
      if (SIGNED_PARAM.test(k)) { warnings.push('signed URL may expire'); break; }
    }
    if (u.protocol === 'https:' && !errors.length) {
      const list = hosts.get(u.origin) || [];
      list.push(u.pathname);
      hosts.set(u.origin, list);
    }
    return { errors, warnings };
  });
  return {
    items,
    hosts,
    errorCount: items.reduce((n, x) => n + (x.errors.length ? 1 : 0), 0),
    warningCount: items.reduce((n, x) => n + (x.warnings.length ? 1 : 0), 0),
  };
}

// Prefill where the list will live when every valid https link shares one origin:
// that host's longest common folder + "models.json". Empty string for 0 or >=2 hosts.
export function inferListUrl(rows) {
  let origin = null;
  let common = null;
  for (const r of rows) {
    let u;
    try { u = new URL(String(r.url || '').trim()); } catch { continue; }
    if (u.protocol !== 'https:') continue;
    if (origin === null) origin = u.origin;
    else if (origin !== u.origin) return '';
    const dirs = u.pathname.split('/').slice(1, -1);
    if (common === null) common = dirs;
    else {
      let i = 0;
      while (i < common.length && i < dirs.length && common[i] === dirs[i]) i++;
      common = common.slice(0, i);
    }
  }
  if (!origin) return '';
  const folder = common && common.length ? `/${common.join('/')}/` : '/';
  return `${origin}${folder}models.json`;
}

// Key written into models.json for absUrl relative to listUrl's folder.
// Links under listUrl's folder become relative (with "./" if the first segment
// contains ":", so URL parsing never mistakes it for a scheme); others stay absolute.
export function relativeKey(absUrl, listUrl) {
  let u;
  try { u = new URL(absUrl); } catch { return String(absUrl || '').trim(); }
  if (listUrl) {
    try {
      const lu = new URL(listUrl);
      if (lu.origin === u.origin) {
        const base = lu.pathname.slice(0, lu.pathname.lastIndexOf('/') + 1);
        if (u.pathname.startsWith(base) && u.pathname.length > base.length) {
          let rel = u.pathname.slice(base.length) + u.search + u.hash;
          const firstSeg = rel.split('/')[0];
          if (firstSeg.includes(':')) rel = `./${rel}`;
          return rel;
        }
      }
    } catch { /* fall through to absolute */ }
  }
  return u.href;
}

// Format rows into models.json text + size/count checks against cad.place caps.
export function formatModelList(rows, listUrl = '') {
  const pairs = [];
  for (const r of rows) {
    const raw = String(r.url || '').trim();
    if (!raw) continue;
    const key = relativeKey(raw, listUrl);
    const name = String(r.name || '').trim() || defaultName(raw) || key;
    const val = r.extra && typeof r.extra === 'object' ? { ...r.extra, name } : name;
    pairs.push([key, val]);
  }
  const useArray = pairs.some(([k]) => INT_KEY.test(k));
  const json = useArray
    ? JSON.stringify(pairs, null, 2) + '\n'
    : JSON.stringify(Object.fromEntries(pairs), null, 2) + '\n';
  const bytes = new TextEncoder().encode(json).length;
  return {
    json,
    useArray,
    count: pairs.length,
    bytes,
    overCount: pairs.length > MAX_LIST_ENTRIES,
    overBytes: bytes > MAX_LIST_BYTES,
  };
}

// Parse an existing list JSON (object or [file, val] array) and report any
// duplicate top-level keys in object form (which JSON.parse silently overwrites).
export function parseDuplicateAware(text, listUrl = '') {
  const s = String(text || '');
  const data = JSON.parse(s);
  const duplicates = [];
  if (Array.isArray(data)) {
    const rows = [];
    for (const item of data) {
      if (!Array.isArray(item) || item.length !== 2 || typeof item[0] !== 'string') {
        throw new Error('array list entries must be [file, name] pairs');
      }
      const [file, v] = item;
      const url = listUrl ? new URL(file, listUrl).href : file;
      const isObj = v && typeof v === 'object' && !Array.isArray(v);
      const name = isObj ? String(v.name || '') : String(v || '');
      const extra = isObj ? { ...v } : undefined;
      if (extra) delete extra.name;
      rows.push({ url, name: name || defaultName(url), ...(extra && Object.keys(extra).length ? { extra } : {}) });
    }
    return { rows, duplicates };
  }
  if (!data || typeof data !== 'object') {
    throw new Error('list must be a JSON object or array of [file, name] pairs');
  }
  // Scan top-level object keys to detect duplicates before Object.entries collapses them.
  const seen = new Set();
  let depth = 0, i = 0, expectKey = false;
  const n = s.length;
  while (i < n) {
    const ch = s[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue; }
    if (ch === '"') {
      let j = i + 1;
      while (j < n && s[j] !== '"') j += s[j] === '\\' ? 2 : 1;
      const rawStr = s.slice(i, j + 1);
      i = j + 1;
      if (depth === 1 && expectKey) {
        const k = JSON.parse(rawStr);
        if (seen.has(k)) duplicates.push(k);
        else seen.add(k);
        expectKey = false;
      }
      continue;
    }
    if (ch === '{') { depth++; if (depth === 1) expectKey = true; }
    else if (ch === '}') { depth--; }
    else if (ch === '[') { depth++; }
    else if (ch === ']') { depth--; }
    else if (ch === ',' && depth === 1) { expectKey = true; }
    i++;
  }
  const rows = Object.entries(data).map(([file, v]) => {
    const url = listUrl ? new URL(file, listUrl).href : file;
    const isObj = v && typeof v === 'object' && !Array.isArray(v);
    const name = isObj ? String(v.name || '') : String(v || '');
    const extra = isObj ? { ...v } : undefined;
    if (extra) delete extra.name;
    return { url, name: name || defaultName(url), ...(extra && Object.keys(extra).length ? { extra } : {}) };
  });
  return { rows, duplicates };
}
