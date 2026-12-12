// The parts list (README "Assembly checks"): the bodies grouped into kinds of part, each kind
// once with its count. Two bodies are one kind on the rule js/scene.js copiesOf uses for "all N":
// the same name, the same triangle count, and the same size in any axis order, within the
// tolerance it allows for float positions far from the origin.
//
// Pure ES module, no DOM.

// meshes: the header's meshes ({ name, idxCount, bbox }); ids: the 1-based body ids to list, in
// the order to list them; opts.bbox: the model's box (for the tolerance); opts.facts: { volume,
// area, closed } per body (0-based), or null; opts.label(id): a body's display name.
// Returns [{ name, ids, count, size: [x, y, z], volume, area, closed }], the kinds in the order
// their first body comes in ids; volume and area are one part's (the kind's first body),
// volume null for a body that is not closed or with no facts.
export function partsList(meshes, ids, opts = {}) {
  const bbox = opts.bbox || null, facts = opts.facts || null;
  const label = opts.label || ((id) => meshes[id - 1].name || `body ${id}`);
  const ext = bbox ? Math.max(...[0, 1, 2].map((k) => bbox.max[k] - bbox.min[k])) : 0;
  const dims = (m) => (m.bbox ? [0, 1, 2].map((k) => m.bbox.max[k] - m.bbox.min[k]) : null);
  const far = (m) => (m.bbox ? Math.max(...[0, 1, 2].flatMap((k) => [Math.abs(m.bbox.min[k]), Math.abs(m.bbox.max[k])])) : 0);
  // (bodies bucketed by name and triangle count first: a pass over each bucket, not every pair of a
  // model's bodies)
  const buckets = new Map();
  const kinds = [];
  for (const id of ids) {
    const m = meshes[id - 1];
    const key = `${m.name}\u0000${m.idxCount}`;
    let list = buckets.get(key);
    if (!list) buckets.set(key, (list = []));
    const d = dims(m), s = d && d.slice().sort((a, b) => a - b);
    let kind = null;
    for (const k of list) {
      if (!s !== !k.sorted) continue;
      if (!s) { kind = k; break; }
      const tol = Math.max(1e-3, 2e-6 * Math.max(ext, k.far, far(m)));
      if (s.every((v, j) => Math.abs(v - k.sorted[j]) <= tol)) { kind = k; break; }
    }
    if (!kind) {
      const i = id - 1, closed = !!(facts && facts.closed[i]);
      kind = {
        name: label(id).replace(/ #\d+$/, ''), ids: [], count: 0, size: d, sorted: s, far: far(m),
        volume: facts && closed ? facts.volume[i] || 0 : null, area: facts ? facts.area[i] || 0 : null, closed,
      };
      list.push(kind);
      kinds.push(kind);
    }
    kind.ids.push(id);
    kind.count++;
  }
  return kinds.map(({ sorted, far: _f, ...k }) => k);
}

// The list as rows of cells for a spreadsheet: a head row, then a row a kind. num(v) formats a
// length, vol(v) a volume and mass(g) a mass, each in the display unit (null: no column);
// partNo(kind): its STEP part number and description, or ''.
export function partsRows(kinds, { unit, volUnit, num, vol, mass = null, partNo = () => '' }) {
  const head = ['#', 'part', 'qty', `size X (${unit})`, `size Y (${unit})`, `size Z (${unit})`, `volume each (${volUnit})`];
  if (mass) head.push('mass each');
  head.push('part number');
  const rows = kinds.map((k, n) => {
    const r = [n + 1, k.name, k.count, ...(k.size ? k.size.map(num) : ['', '', '']), k.volume === null ? '' : vol(k.volume)];
    if (mass) r.push(k.volume === null ? '' : mass(k.volume));
    r.push(partNo(k));
    return r;
  });
  return [head, ...rows];
}
