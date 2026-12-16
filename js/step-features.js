// What a STEP file holds, counted from its text before it is converted, for
// the conversion-time estimate (js/import-progress.js), from the one pass over
// its bytes (js/step-text.js stepScan); nothing is parsed into objects.
//
//   bytes      file size
//   entities   "#n=" records
//   faces      ADVANCED_FACE records
//   bounds     FACE_BOUND + FACE_OUTER_BOUND records (one per wire: a face's
//              outline and each of its holes)
//   bounds15   the sum over faces of (bounds per face)^1.5: meshing a face
//              grows about that fast with its holes (measured on generated
//              plates of 500 to 4000 holes)
//   bounds2    the sum over faces of (bounds per face)^2: shape healing does
//              work for each PAIR of a face's wires, so a face with thousands
//              of holes costs far more than its share of the bounds
//   bsplines   B_SPLINE_SURFACE records (curved faces, the costly ones to mesh)
//
// Not counted: the parts. Counting placed parts (the assembly tree expanded)
// came within 70 vs 75 of the converter's bodies, but did not improve the
// forecast of any step: the time is in the geometry, not the number of parts.
//
// A file that is not ISO-10303-21 text (IGES, BREP) gets bytes only.

import { stepScan } from './step-text.js';

// scan: the file's stepScan, when the caller has it already
export function stepFeatures(buf, scan = stepScan(buf)) {
  const f = { bytes: buf.byteLength, entities: 0, faces: 0, bounds: 0, bounds15: 0, bounds2: 0, bsplines: 0, step: false };
  if (!scan) return f;
  f.step = true;
  f.entities = scan.entities;
  f.bounds = scan.bounds;
  f.bsplines = scan.bsplines;
  // ADVANCED_FACE('name',(#b1,#b2,...),#surface,.T.): the bound list is the
  // first parenthesised list after the name. Read once per record, anchored at its start (a
  // regex over the whole slice ran to the next ')' from every match start: a 1 MB file, 56 s)
  const re = /^\s*#\d+\s*=\s*ADVANCED_FACE\s*\(\s*'(?:[^']|'')*'\s*,\s*\(([^)]*)\)/;
  scan.faces((rec) => {
    const m = re.exec(rec);
    if (!m) return;
    const k = m[1].split(',').length;
    f.faces++;
    f.bounds15 += k * Math.sqrt(k);
    f.bounds2 += k * k;
  });
  return f;
}
