// A STEP file's text in slices, each ending at a record's end (";"), so a scan never holds the
// whole file as one string: past ~512 MB a browser cannot make that string, and the load failed
// before the converter saw the file. The STEP scanners all read through this: the part metadata
// (js/step-meta.js), the declared unit (js/source-units.js) and the conversion forecast
// (js/step-features.js).
//
// The last two need a few records out of a file of them, and take those from one pass over its
// bytes (stepScan), no text made of the rest.
//
// Pure ES module, no DOM.

export const STEP_SLICE = 4 << 20;

const codes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const FACE_BOUND = codes('FACE_BOUND'), FACE_OUTER_BOUND = codes('FACE_OUTER_BOUND');
const ADVANCED_FACE = codes('ADVANCED_FACE'), B_SPLINE_SURFACE = codes('B_SPLINE_SURFACE');
const NIT = codes('NIT'), HAPE = codes('HAPE');
const isAt = (u8, i, word) => {
  for (let k = 0; k < word.length; k++) if (u8[i + k] !== word[k]) return false;
  return true;
};
// (the same over line breaks: a writer may wrap a record inside a word)
const isAtWrapped = (u8, i, word) => {
  for (let k = 0; k < word.length; i++) {
    if (u8[i] === 13 || u8[i] === 10) continue;
    if (u8[i] !== word[k++]) return false;
  }
  return true;
};
// what a regex's \s is in a byte read as latin1
const isSpace = (c) => c === 32 || (c >= 9 && c <= 13) || c === 160;

// A STEP file's bytes read once: how many "#n=", FACE_BOUND / FACE_OUTER_BOUND and
// B_SPLINE_SURFACE it has, and the records (the text between two ";") that may be an
// ADVANCED_FACE or may name a unit or a shape representation: faces(fn) and units(fn) call
// fn(text) with each, for their readers to test. Null for a file that is not ISO-10303-21 text.
export function stepScan(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dec = new TextDecoder('latin1');
  if (!/ISO-10303-21/.test(dec.decode(u8.subarray(0, 64)))) return null;
  let entities = 0, bounds = 0, bsplines = 0;
  const faceAt = [], unitAt = []; // start, end of each record
  const n = u8.length;
  let from = 0, face = false, unit = false;
  const end = (i) => {
    // (a run past two slices with no ";" is no record: no text is made of it)
    if ((face || unit) && i - from <= 2 * STEP_SLICE) {
      if (face) faceAt.push(from, i);
      if (unit) unitAt.push(from, i);
    }
    from = i + 1;
    face = unit = false;
  };
  for (let i = 0; i < n; i++) {
    const c = u8[i];
    if (c < 59 || c > 85) continue; // (most of a file: digits, ",", ".", "#", "(", ")")
    if (c === 59) end(i); // ;
    else if (c === 61) { // =
      let j = i - 1;
      while (j >= 0 && isSpace(u8[j])) j--;
      const d = j;
      while (j >= 0 && u8[j] >= 48 && u8[j] <= 57) j--;
      if (j < d && j >= 0 && u8[j] === 35) entities++;
      j = i + 1;
      while (j < n && isSpace(u8[j])) j++;
      if (u8[j] === 70) { // F
        const w = isAt(u8, j, FACE_BOUND) ? FACE_BOUND : isAt(u8, j, FACE_OUTER_BOUND) ? FACE_OUTER_BOUND : null;
        if (w) {
          j += w.length;
          while (j < n && isSpace(u8[j])) j++;
          if (u8[j] === 40) bounds++;
        }
      } else if (u8[j] === 65 && !face) face = isAt(u8, j, ADVANCED_FACE); // A
    } else if (c === 66) { if (isAt(u8, i, B_SPLINE_SURFACE)) bsplines++; } // B
    else if (c === 85) unit ||= isAtWrapped(u8, i + 1, NIT); // U
    else if (c === 83) unit ||= isAtWrapped(u8, i + 1, HAPE); // S
  }
  end(n);
  const each = (at) => (fn) => { for (let k = 0; k < at.length; k += 2) fn(dec.decode(u8.subarray(at[k], at[k + 1]))); };
  return { entities, bounds, bsplines, faces: each(faceAt), units: each(unitAt) };
}

// The bytes OpenCascade is given: a UTF-8 byte-order mark first is dropped (it refuses one,
// "unexpected QUID, expecting STEP"). The page (main.js) and stp2mesh.mjs both convert through it.
export const withoutBom = (u8) => (u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf ? u8.subarray(3) : u8);

// u8 (Uint8Array) -> fn(text) once per slice, line breaks kept. The text after a slice's last
// ";" (a record cut by the slice) is carried into the next. A carry longer than a slice holds
// no ";" at all, so it is not records: it is dropped, not carried on (carried, a 600 MB file
// with no ";" re-copied an ever-longer string and failed with the engine's "Invalid string
// length"). A record cut that way costs only what the scan would have read from it.
export function forEachStepSlice(u8, fn) {
  const dec = new TextDecoder('latin1');
  let carry = '';
  for (let at = 0; at < u8.byteLength; at += STEP_SLICE) {
    const last = at + STEP_SLICE >= u8.byteLength;
    const text = carry + dec.decode(u8.subarray(at, Math.min(u8.byteLength, at + STEP_SLICE)));
    const cut = last ? text.length : text.lastIndexOf(';') + 1;
    fn(text.slice(0, cut));
    carry = text.slice(cut);
    if (carry.length > STEP_SLICE) carry = '';
  }
}
