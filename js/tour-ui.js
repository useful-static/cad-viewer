// A tour in the page: its steps shown and flown to, played and paused, left with the
// visitor's own view given back; and the tour maker's side of it (a step captured from the view, a
// tour previewed, its pictures and its video). Moved out of main.js unchanged, loaded beside it by
// js/early.js where the address plays a tour, else by main.js's tourTool when a tour is first read
// or made: a first view without a tour never runs it. main.js keeps a function of each name exported
// here and hands over what this needs of it by init().

import { t } from './lang.js';
import { hexToRgb, rgbToHex } from './palettes.js';
import { ortho } from './mat4.js';
import { fitDistance, turnAbout } from './camera.js';
import { EASE, poseAt } from './tour-path.js';
import { orientUp } from './orient.js';
import { namesFor, tourNames, tourSlug } from './tour.js';
import { roundCamera, roundFraction, roundNotePoint } from './view-link.js';
import { rgb } from './styles.js';

// main.js's, as it hands them over: none is reassigned there (the page's state is on app)
let
  app, $, camQ, tourParts, syncTreeChecks, recolour, setStyle, pushState, updateButtons,
  viewChanged, quietly, setExplode, syncExplodeSphere, syncExplodeRow, reducedMotion, tell, told,
  hoverEn, markScrolls, setExplodeMode, stepPose, topOfBox, drawnBox, announce, tellReady,
  currentView, walkMark, select, setPaint, showHoles, syncBodies, applyView, sectionTOf,
  currentStyle, startTourIn, gpuSync, renderPicture, downloadBlob, saveBase, frameState;
export function init(ctx) {
  ({
    app, $, camQ, tourParts, syncTreeChecks, recolour, setStyle, pushState, updateButtons,
    viewChanged, quietly, setExplode, syncExplodeSphere, syncExplodeRow, reducedMotion, tell, told,
    hoverEn, markScrolls, setExplodeMode, stepPose, topOfBox, drawnBox, announce, tellReady,
    currentView, walkMark, select, setPaint, showHoles, syncBodies, applyView, sectionTOf,
    currentStyle, startTourIn, gpuSync, renderPicture, downloadBlob, saveBase, frameState
  } = ctx);
}
// what the last capture had to change, for the tour maker ('' none)
export const captureNoteNow = () => captureNote;

// (each step's own bars, the tallest kept: R131-1; measured again on a new shape: R154-3)
export function tourFloor(tour) {
  let floor = 0;
  const sets = new Set(tour.steps.map((s) => [s.explode ? 'xpopt' : '', s.section && s.section.axis !== 'off' ? 'secopt' : ''].filter(Boolean).join(' ')));
  for (const set of sets) {
    if (!set) continue;
    // (the set's bars alone: one still shown for Measure counted too -- R155-4)
    const o = $('optbar'), bars = [...o.children], on = set.split(' ').map($), was = [o.hidden, ...bars.map((b) => b.hidden)];
    o.style.visibility = 'hidden'; o.hidden = false; for (const b of bars) b.hidden = !on.includes(b);
    floor = Math.max(floor, o.offsetHeight);
    o.hidden = was[0]; bars.forEach((b, i) => { b.hidden = was[i + 1]; }); o.style.visibility = '';
  }
  $('stage').style.setProperty('--tour-floor', `${floor}px`);
}

// the camera still where the tour's step left it (landed, untouched; q and -q one turn: R94-1)
export function atStepPose() {
  const c = app.cam, t = app.tour, L = t && !app.tourFlying && t.landed;
  if (!L) return false;
  const tol = L.dist * 1e-6, q = camQ(c);
  return Math.abs(c.dist - L.dist) <= tol && c.target.every((v, k) => Math.abs(v - L.target[k]) <= tol)
    && Math.abs(L.q.reduce((s, v, k) => s + v * q[k], 0)) >= 1 - 1e-9;
}

// The grey a step's dim: "grey" draws the parts it is not about in
const TOUR_GREY = [0.62, 0.64, 0.67];

// A step's emphasis (colours, the rest dimmed, visibility, style, section, callouts), applied to the
// visitor's own pre-tour state, never stacked; its colours never saved; Explode moved by flyTo.
export function applyStepState(s) {
  const base = app.tour.base;
  const n = app.header.meshes.length;
  const ids = (names) => (names ? tourParts(names).ids : []);
  // ("show": "all": nothing hidden, whatever the page hid)
  let hidden = s.show === 'all' ? new Set() : new Set(base.hidden);
  if (s.isolate) {
    const keep = new Set(ids(s.isolate));
    hidden = new Set();
    for (let id = 1; id <= n; id++) if (!keep.has(id)) hidden.add(id);
  }
  for (const id of ids(s.hide)) hidden.add(id);
  if (Array.isArray(s.show)) for (const id of ids(s.show)) hidden.delete(id);
  // what the step is about: the parts it colours, else the parts it frames
  const subject = new Set(s.colour ? ids(Object.keys(s.colour)) : Array.isArray(s.frame) ? ids(s.frame) : []);
  const overrides = new Map(base.clean ? [] : base.overrides);
  for (const [name, hex] of Object.entries(s.colour || {})) for (const id of tourParts([name]).ids) overrides.set(id - 1, hexToRgb(hex));
  app.tourGhost = false;
  // (what the dim alone did, so the tour maker records the step and not its dimming: captureStep)
  const dimmed = { grey: new Set(), hidden: new Set() };
  if (subject.size && s.dim !== 'none') {
    for (let id = 1; id <= n; id++) {
      if (subject.has(id)) { hidden.delete(id); continue; }
      if (s.dim === 'grey') { overrides.set(id - 1, TOUR_GREY); dimmed.grey.add(id); } else if (!hidden.has(id)) { hidden.add(id); dimmed.hidden.add(id); }
    }
    app.tourGhost = s.dim === 'ghost';
  }
  app.tour.dimmed = dimmed;
  app.hidden = hidden;
  syncTreeChecks();
  const same = overrides.size === app.overrides.size && [...overrides].every(([k, v]) => app.overrides.get(k)?.every((x, j) => x === v[j]));
  if (!same) { app.overrides = overrides; recolour(); }
  setStyle(s.style || base.view.style, false);
  // (a step's t is a fraction of the tour's own model, the scene's first: sectionBox)
  if (s.section) Object.assign(app.section, s.section, { of: 'first', held: null }, s.section.axis !== 'off' ? { last: s.section.axis } : {});
  else Object.assign(app.section, { of: null }, base.view.section);
  // (a step's own callouts are pinned by showTourStep, where the parts will be)
  // (the visitor's own notes shown as the page's while the tour plays: they
  // do not open Measure's bar over it; leaving gives them back as theirs)
  if (app.measure && !s.callouts) app.measure.setNotes((base.clean ? [] : base.view.notes || []).map((n) => ({ ...n, own: false })));
  pushState();
  updateButtons();
  viewChanged();
}

function cancelFlight() {
  if (app.tourRaf) cancelAnimationFrame(app.tourRaf);
  app.tourRaf = 0; app.tourFlying = false;
}

// Fly the camera to `to` over `secs` (eased), and Explode to `explodeTo`
// (0-1; 0 puts the parts back); a visitor's drag, wheel or key on the view
// during the flight takes over (the flight stops where it is)
function flyTo(to, ortho, secs, ease, explodeTo = 0, done = null) {
  cancelFlight();
  const x = app.explode;
  const ex0 = x.on && x.for === app.header ? x.t : 0;
  const ex1 = app.renderer ? explodeTo : 0;
  if (ex1 > 0 && !x.on) { x.t = 0; quietly(() => setExplode(true)); }
  const explodeAt = (e) => {
    if (!x.on || ex0 === ex1) return;
    x.t = ex0 + (ex1 - ex0) * e;
    syncExplodeSphere();
    syncExplodeRow();
  };
  const c = app.cam;
  const from = { target: c.target.slice(), dist: c.dist, q: camQ(c) };
  // (a cut: reduced motion, or a tour's pictures being taken)
  const ms = reducedMotion() || app.tour?.cut ? 0 : secs * 1000;
  const t0 = performance.now();
  const input0 = app.lastInput;
  const settle = () => {
    // the zoom's floor follows what is framed (as applyView sets it)
    const box = $('stage');
    c.viewRadius = Math.min(app.sphere.radius, c.dist / fitDistance(1, c.fov, box.clientWidth / Math.max(1, box.clientHeight)));
    app.stageAspect = box.clientWidth / Math.max(1, box.clientHeight);
  };
  const frame = (now) => {
    if (app.lastInput !== input0) { // the visitor took the camera: a playing tour pauses
      app.tourRaf = 0; app.tourFlying = false; explodeAt(1); if (ex1 === 0 && x.on) quietly(() => setExplode(false)); settle();
      setTourPlaying(false);
      return;
    }
    const t = ms ? Math.min(1, (now - t0) / ms) : 1;
    const e = (EASE[ease] || EASE.inOut)(t);
    explodeAt(e);
    if (t >= 1 && ex1 === 0 && x.on) quietly(() => setExplode(false));
    if (!to) { // no camera of its own: the explode alone
      viewChanged();
      if (t < 1) app.tourRaf = requestAnimationFrame(frame); else { app.tourRaf = 0; app.tourFlying = false; if (done) done(); }
      return;
    }
    // (landing exactly on the step's pose, not -q: R94-1)
    const p = t >= 1 ? { target: to.target.slice(), dist: to.dist, q: to.q.slice() } : poseAt(from, to, e);
    c.target = p.target; c.dist = p.dist; c.q = p.q;
    // projection changes at the midpoint (it cannot be blended)
    if (!!c.ortho !== ortho && t >= 0.5) { c.ortho = ortho; updateButtons(); }
    viewChanged();
    if (t < 1) app.tourRaf = requestAnimationFrame(frame);
    else { app.tourRaf = 0; app.tourFlying = false; settle(); if (done) done(); }
  };
  // (a flight, apart from a step's hold, which also runs on tourRaf: R93-1)
  app.tourFlying = true;
  app.tourRaf = requestAnimationFrame(frame);
}

// A playing tour's hold: `hold` seconds turning `orbit` degrees (not with reduced motion), then the
// next step; the visitor's input pauses it
function holdStep() {
  const t = app.tour;
  if (!t || !t.playing) return;
  cancelFlight();
  const s = t.tour.steps[t.i];
  const t0 = performance.now();
  let last = t0;
  const input0 = app.lastInput;
  const up = orientUp(app.cam.orient);
  const rate = reducedMotion() ? 0 : ((s.orbit || 0) * Math.PI) / 180 / Math.max(0.001, s.hold);
  const frame = (now) => {
    if (app.tour !== t || !t.playing) { app.tourRaf = 0; return; }
    if (app.lastInput !== input0) { app.tourRaf = 0; setTourPlaying(false); return; }
    if (rate) { turnAbout(app.cam, up, (rate * (now - last)) / 1000); viewChanged(); }
    last = now;
    if (now - t0 >= s.hold * 1000) {
      app.tourRaf = 0;
      if (t.i < t.tour.steps.length - 1) showTourStep(t.i + 1);
      else if (t.tour.loop && !t.recording && t.i > 0) showTourStep(0); // (a video plays it once; one step does not loop: R84-1)
      else setTourPlaying(false);
      return;
    }
    app.tourRaf = requestAnimationFrame(frame);
  };
  app.tourRaf = requestAnimationFrame(frame);
}

// Play / Pause: playing, each step holds and then the next flies in; paused,
// the tour waits for ◀ ▶. Play resumes from the view as it is.
export function setTourPlaying(on) {
  const t = app.tour;
  if (!t) return;
  t.playing = on;
  const b = $('tourplay');
  b.setAttribute('aria-pressed', String(on));
  b.setAttribute('aria-label', on ? 'Pause the tour' : 'Play the tour');
  b.title = on ? 'Pause (Space)' : 'Play: each step in turn (Space)';
  b.classList.toggle('playing', on);
  // (a flight under way goes on, and holds when it lands; a hold stops itself)
  if (on && !app.tourRaf) {
    // at the end of a tour that does not loop, Play starts it again
    if (t.i === t.tour.steps.length - 1 && !t.tour.loop && t.ended) { t.ended = false; showTourStep(0); } else holdStep();
  }
  if (!on && t.i === t.tour.steps.length - 1) t.ended = true;
}

// A tour step's missing parts, told -- but not at the tour's start, which told them all (r46 A4 .. r49 Q2)
function tellStepMissing(t) {
  if (app.tourMissing.length && !t.startedNow) tell(`not in this model: ${[...new Set(app.tourMissing)].join(', ')}`, 4000);
}

function markStarted(t, told) {
  if (!told) return;
  t.startedNow = true;
  setTimeout(() => { t.startedNow = false; }, 0);
}

// a step's title on the card, a picture and a video (R87-5, R88-2, R88-3)
const stepTitle = (tour, i) => { const s = tour.steps[i]; return s.title || (i === 0 ? tour.title : '') || (s.text || tour.steps.length > 1 ? '' : 'Step 1'); };

export function showTourStep(i) {
  const t = app.tour;
  const n = t.tour.steps.length;
  t.i = Math.max(0, Math.min(n - 1, i));
  const s = t.tour.steps[t.i];
  // (a step's "not in this model" ends with it: it stayed over the next -- R130-7)
  const was = hoverEn();
  if (was.startsWith('not in this model')) tell(was, 1, '');
  $('tourtitle').textContent = stepTitle(t.tour, t.i);
  $('tourtitle').hidden = !$('tourtitle').textContent;
  const cb = $('tourbody'), had = document.activeElement === cb, ring = had && cb.matches(':focus-visible');
  cb.textContent = s.text;
  cb.hidden = !s.text;
  cb.scrollTop = 0; // (each caption from its start: R81-2)
  markScrolls(cb);
  $('tourcount').textContent = `${t.i + 1} / ${n}`;
  $('tourcard').classList.toggle('one', n === 1);
  $('tourprev').disabled = t.i === 0;
  $('tournext').disabled = t.i === n - 1;
  // (a focused caption that no longer scrolls hands the focus on, ringed after a key: R81-5, R82-2, R82-3)
  if (had && !(cb.scrollHeight > cb.clientHeight)) $(t.i === n - 1 ? 'tourprev' : 'tournext').focus({ focusVisible: ring || !!app.stepKey });
  app.tourMissing = [];
  // the emphasis first (a dim that hides parts changes what "all" frames),
  // then the camera; the card is already filled: its height is what the
  // frame keeps clear
  applyStepState(s);
  // a frame where the parts will be: framed at the step's explode, flown
  // there from the explode they are at now
  const x = app.explode;
  const ex1 = app.renderer ? s.explode ?? 0 : 0;
  if (ex1 > 0 && !(x.on && x.for === app.header)) { x.t = 0; quietly(() => setExplode(true)); }
  // the way the step explodes, as it was recorded (as a view link sets it)
  if (ex1 > 0 && x.on && s.explodeAlong && x.mode !== s.explodeAlong) setExplodeMode(s.explodeAlong);
  const exNow = x.t;
  if (x.on) x.t = ex1;
  const to = stepPose(s);
  t.landed = to ? to.pose : null; // (where the step leaves the camera: R92-3)
  // callouts at the top of their parts as they will be drawn (exploded too)
  if (app.measure && s.callouts) {
    app.measure.setNotes(s.callouts.map((c) => ({ p: c.at || topOfBox(drawnBox(tourParts([c.part]).ids)), text: c.text })).filter((c) => c.p));
  }
  if (x.on) x.t = exNow;
  flyTo(to ? to.pose : null, to ? to.ortho : !!app.cam.ortho, s.transition, s.ease, ex1, holdStep);
  // (not right after the tour's start, which told every part it lacks: r46 A4, r47 A7)
  tellStepMissing(t);
  // (a step with no text read without a trailing space: r49 Q7)
  // (one step: no count said, as none is shown -- R84-4)
  const head = [n > 1 ? `Step ${t.i + 1} of ${n}` : '', $('tourtitle').textContent].filter(Boolean).join(': ');
  announce(head ? `${head}.${s.text ? ` ${s.text}` : ''}` : s.text || '');
}

// only: a step id (?step=<id>, a v2 tour): that step alone, held, with no
// card (the page around the viewer says what it shows). A tour without it
// leaves the model as it is; returns whether the tour started.
export function startTour(tour, url, only = null, at = 0) {
  if (!app.header) return false;
  if (!app.inMaker) app.watched = null;
  // (the whole tour, kept beside a ?step= one-step copy: the maker edits the whole)
  const full = tour;
  if (only) {
    const s = tour.steps.find((x) => x.id === only);
    if (!s) {
      tellReady(`the tour has no step "${only}"`);
      return false;
    }
    tour = { ...tour, steps: [s], mode: 'static', loop: false };
  }
  // (one tour in place of another, as from File: what the visitor had
  // before the first, not the first tour's step)
  const prev = app.tour;
  endTour(false);
  // (the card above the tour's Explode and Section bars throughout: R44-3, R130-2)
  tourFloor(tour);
  const saved = prev ? prev.saved : currentView();
  // what the visitor had: each step is applied to it, and leaving puts it back
  // (styleChoice: the visitor's own, not a step's; leaving puts it back)
  const base = prev ? prev.base : { view: saved, hidden: [...app.hidden], overrides: new Map(app.overrides), faceOverrides: app.faceOverrides, styleChoice: app.styleChoice,
    explode: { on: app.explode.on && app.explode.for === app.header, t: app.explode.t, mode: app.explode.mode, mine: app.explode.for === app.header }, walk: !!app.walk,
    // (the maker's steps played over the file's own colours and no notes, as the saved tour opens: the
    // author's showed on every step without its own -- R155-3)
    clean: !!app.inMaker };
  app.tour = { tour, full, url, i: 0, saved, base, playing: false };
  // (in place of another tour: the visitor's orientation, unless this one sets its own)
  if (prev && saved.cam && saved.cam.orient && saved.cam.orient !== app.cam.orient) {
    app.cam.orient = saved.cam.orient;
    updateButtons();
  }
  // Walk off while it plays; leaving puts it back
  if (app.walk) walkMark(false);
  // nothing selected while it plays (a selection greys the rest); leaving puts it back
  if (app.selected.size) select([], false);
  app.hover = 0;
  // Paint, Measure and the hole table set aside while it plays (R66-1)
  if (!prev) base.paint = app.paintFaces;
  if (app.paintFaces) setPaint(false);
  if (app.faceOverrides.size) { app.faceOverrides = new Map(); recolour(); }
  if (!prev) {
    base.measured = app.measure ? app.measure.setAside() : null;
    base.measureOn = !!(app.measure && app.measure.on);
    if (base.measureOn) app.measure.setOn(false);
    base.holesFor = app.holesFor;
    if (app.holesFor && app.measure) showHoles(null);
  }
  // the tour's orientation while it plays (leaving puts the visitor's back)
  if (tour.orient && tour.orient !== app.cam.orient) {
    app.cam.orient = tour.orient;
    updateButtons();
  }
  $('tourcard').hidden = !!only;
  // an animated tour plays from the start; a static one waits for ▶
  setTourPlaying(tour.mode === 'animated');
  $('stage').classList.add('touring');
  // the names it uses that this model lacks, once (a tour outlives a model update)
  const missing = tourParts(tourNames(tour)).missing;
  if (missing.length) tellReady(`the tour names parts this model lacks: ${missing.join(', ')}`);
  markStarted(app.tour, missing.length > 0);
  showTourStep(at < tour.steps.length ? at : 0); // (a tour given back opens at its step alone: R77-2)
  return true;
}

// Explode as the visitor had it before a tour: on or off, AND its amount and direction (a tour's
// step left them where it put them: Explode off, then on, read "exploded 0 %" and moved nothing,
// or moved the parts along the step's axis)
function restoreExplode(bx) {
  const x = app.explode;
  if (!bx.on) setExplode(false);
  x.t = bx.t;
  if (bx.mine && bx.mode && x.mode !== bx.mode) setExplodeMode(bx.mode);
  else if (!bx.mine) { x.for = null; x.dirs = null; x.mode = bx.mode; } // (the default direction, chosen when next turned on)
  if (bx.on) { if (x.on) { syncBodies(true); syncExplodeSphere(); syncExplodeRow(); viewChanged(); } else setExplode(true); }
}

// Leave the tour: the card goes and the view the visitor had comes back
export function endTour(restore = true) {
  if (!app.tour) return;
  cancelFlight();
  app.lastInput = performance.now(); // (the turntable waits after a tour, as after any input: R85-6)
  const { saved, base } = app.tour;
  const wasPreview = app.tour === app.previewing;
  app.tour = null;
  app.tourGhost = false;
  // (a step's "not in this model" ends with the tour too: it stayed after "tour closed" -- R146-6)
  if (hoverEn().startsWith('not in this model')) tell(hoverEn(), 1, '');
  $('tourcard').hidden = true;
  $('stage').classList.remove('touring');
  if (restore && saved && app.header) {
    app.overrides = base.overrides;
    if (base.faceOverrides) app.faceOverrides = base.faceOverrides;
    recolour();
    quietly(() => restoreExplode(base.explode)); // (the tour's own explode undone unsaid: R146-5)
    applyView(saved); // camera, style, section, hidden and selected parts, notes
    if (app.measure) app.measure.putBack(base.measured);
    if (base.measureOn && app.measure && !app.measure.on) app.measure.setOn(true);
    else if (base.paint && !app.paintFaces && !app.measure?.on) setPaint(true);
    if (base.holesFor && app.measure) showHoles(base.holesFor);
    // Walk as the visitor had it: back on, or off if they turned it on in the
    // tour (its eye was placed for a step, not for the view put back)
    if (!!app.walk !== base.walk) walkMark(base.walk);
    updateButtons();
    viewChanged();
  }
  // the visitor's own style and Explode back, however the tour ends
  app.styleChoice = base.styleChoice;
  if (!restore) { app.explode.t = base.explode.t; app.explode.mode = base.explode.mode; }
  // (a preview ended from its card, the maker still open: the focus back to Preview, not File or none
  // -- R120-2)
  if (wasPreview && app.recorder?.isOpen() && !$('touredit').contains(document.activeElement)) $('teplay').focus();
  // (an embed has no File to take it: the focus fell to the page -- R130-6)
  else if (app.embed && (document.activeElement === document.body || $('tourcard').contains(document.activeElement))) $('view').focus?.();
  announce('tour closed');
}

// The view as a tour step (js/tour-recorder.js): camera, colours, hidden, explode, section, style,
// notes; parts named by namesFor. captureNote: what the capture had to change ('' none)
let captureNote = '';

export function captureStep({ camera = 'exact' } = {}) {
  captureNote = '';
  if (!app.header) return null;
  const c = app.cam;
  const n = app.header.meshes.length;
  tourParts([]); // (the name index for this model)
  const names = (ids) => namesFor(ids, app.header, app.tourIdx, app.partLabels);
  // (rounded as a link rounds it: roundCamera, the one rule)
  const rc = roundCamera({ target: c.target, dist: c.dist, q: camQ(c) });
  const q = rc.q;
  const s = {};
  if (camera === 'frame') {
    if (!app.selected.size) return null;
    s.frame = names([...app.selected]);
    s.from = q;
    s.margin = 1.3;
    s.ortho = !!c.ortho; // (the projection it was taken in: a framed step carries no camera)
  } else {
    s.view = { cam: { target: rc.target, dist: rc.dist, q, ortho: !!c.ortho } };
  }
  // with a tour shown, the step's dim is the dim field's, not recorded as colours or hides
  const dim = app.tour && app.tour.dimmed;
  const overrides = new Map(app.overrides);
  let hiddenNow = app.hidden;
  if (dim) {
    for (const id of dim.grey) {
      const own = !app.tour.base.clean && app.tour.base.overrides.get(id - 1);
      if (own) overrides.set(id - 1, own); else overrides.delete(id - 1);
    }
    hiddenNow = new Set([...app.hidden].filter((id) => !dim.hidden.has(id)));
  }
  const byHex = new Map();
  for (const [i, rgb] of overrides) {
    const h = rgbToHex(rgb);
    if (!byHex.has(h)) byHex.set(h, []);
    byHex.get(h).push(i + 1);
  }
  if (byHex.size) {
    s.colour = {};
    for (const [h, ids] of byHex) for (const nm of names(ids)) s.colour[nm] = h;
  }
  // (every field written, "nothing" too: one left out means "keep the page's")
  if (hiddenNow.size) {
    if (hiddenNow.size > n / 2) {
      const shown = [];
      for (let id = 1; id <= n; id++) if (!hiddenNow.has(id)) shown.push(id);
      s.isolate = names(shown);
    } else s.hide = names([...hiddenNow]);
  } else s.show = 'all';
  if (app.explode.on && app.explode.for === app.header && app.explode.t > 0) {
    s.explode = roundFraction(app.explode.t); // (as a link keeps it: js/view-link.js)
    if (app.explode.mode) s.explodeAlong = app.explode.mode;
  }
  // (t of the tour's own model, the scene's first, as a step plays it: sectionBox)
  s.section = app.section.axis !== 'off' ? { axis: app.section.axis, t: roundFraction(sectionTOf('first')), flip: !!app.section.flip } : { axis: 'off' };
  // (a cut past the tour's own model -- through an added one only -- is kept at that model's edge,
  // which the tour maker says: it moved there unsaid, r129 L1)
  const raw = app.section.axis !== 'off' ? sectionTOf('first', false) : 0.5;
  captureNote = raw < -1e-9 || raw > 1 + 1e-9 ? `its cut is past ${app.scene && app.scene[0] ? app.scene[0].name : 'the model'}, the tour's own model: kept at its edge` : '';
  s.style = currentStyle().id;
  // (the visitor's own notes: a model list's are the page's, shown again whatever the tour says)
  const notes = app.measure ? app.measure.notes().filter((nt) => nt.own) : [];
  // (and, with a tour shown, the shown step's own callouts, as it names them: they are on the
  // view, as the tour's notes, so the visitor-only filter above left them out)
  const shownStep = app.tour && app.tour.tour.steps[app.tour.i];
  // (each point by the one rounding: the shown step's too, scaled by a reading's unit)
  const shown = (shownStep && shownStep.callouts ? shownStep.callouts : []).map((c) => (c.at ? { ...c, at: roundNotePoint(c.at) } : c));
  const callouts = [...shown, ...notes.map((nt) => ({ text: nt.text, at: roundNotePoint(nt.p) }))];
  if (callouts.length) s.callouts = callouts;
  return s;
}

// A step's caption painted into a picture or a video frame, as the card
// shows it: bottom left, title over text, wrapped to the card's width
function paintCaption(ctx, w, h, scale, title, text) {
  if (!title && !text) return;
  const pad = 12 * scale, maxW = Math.min(440 * scale, w - 24 * scale);
  const font = (px, bold) => `${bold ? '600 ' : ''}${px * scale}px system-ui, sans-serif`;
  const wrap = (s, f) => {
    ctx.font = f;
    const lines = [];
    for (const para of s.split('\n')) {
      let line = '';
      for (const word of para.split(' ')) {
        const next = line ? `${line} ${word}` : word;
        if (ctx.measureText(next).width > maxW - 2 * pad && line) { lines.push(line); line = word; } else line = next;
      }
      lines.push(line);
    }
    return lines;
  };
  const tl = title ? wrap(title, font(15, true)) : [];
  const xl = text ? wrap(text, font(13)) : [];
  const lh1 = 20 * scale, lh2 = 18 * scale;
  const boxW = Math.min(maxW, 2 * pad + Math.max(...[...tl.map((l) => { ctx.font = font(15, true); return ctx.measureText(l).width; }),
    ...xl.map((l) => { ctx.font = font(13); return ctx.measureText(l).width; })]));
  const boxH = 2 * pad + tl.length * lh1 + xl.length * lh2;
  const x = 12 * scale, y = h - 12 * scale - boxH;
  ctx.save();
  ctx.fillStyle = 'rgba(37,42,50,.94)';
  ctx.strokeStyle = '#343b46';
  ctx.lineWidth = scale;
  ctx.beginPath();
  ctx.roundRect(x, y, boxW, boxH, 10 * scale);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#d8dde5';
  ctx.textBaseline = 'top';
  let yy = y + pad;
  ctx.font = font(15, true);
  for (const l of tl) { ctx.fillText(l, x + pad, yy); yy += lh1; }
  ctx.font = font(13);
  for (const l of xl) { ctx.fillText(l, x + pad, yy); yy += lh2; }
  ctx.restore();
}

const slugOf = tourSlug;

const nextFrame = () => new Promise((ok) => requestAnimationFrame(() => ok()));

// A tour as pictures, each step at twice the view's size with its caption, zipped. -> how many
// the maker's tour (Show, Preview, an export); its close gives back the watched one (R74-2, R76-1)
export function makerTour(tour, at = 0) {
  const t = app.tour;
  if (t && t !== app.previewing) app.watched = { t: t.full || t.tour, u: t.url, i: t.i, p: t.playing, h: app.header, o: t.full && t.tour !== t.full ? t.tour.steps[0].id : null };
  endTour(); app.inMaker = true;
  startTourIn(tour, null, null, at); // (scaled to the reading: js/tour.js tourAt)
  app.inMaker = false;
  return (app.previewing = app.tour);
}

export async function tourPictures(tour, base = null) {
  if (!makerTour(tour)) return 0;
  setTourPlaying(false);
  app.tour.cut = true;
  // (the tour ended meanwhile: the pictures stop there, those taken kept -- r117 M1)
  const t = app.tour;
  const files = [];
  try {
    for (let i = 0; i < tour.steps.length; i++) {
      if (app.tour !== t) break;
      showTourStep(i);
      for (let k = 0; k < 100 && app.tourRaf; k++) await nextFrame();
      await gpuSync().catch(() => {});
      await nextFrame();
      await nextFrame();
      if (app.tour !== t) break;
      // (the tour's pictures keep their own settings, not Save picture's)
      const pic = await renderPicture({ scale: (globalThis.devicePixelRatio || 1) > 2 ? 4 : 2, bg: 'view', sel: false });
      if (!pic || app.tour !== t) break;
      const s = tour.steps[i];
      paintCaption(pic.canvas.getContext('2d'), pic.canvas.width, pic.canvas.height, pic.scale, stepTitle(tour, i), s.text);
      const png = await new Promise((ok) => pic.canvas.toBlob(ok, 'image/png'));
      files.push([`${String(i + 1).padStart(2, '0')}-${slugOf(stepTitle(tour, i) || `step ${i + 1}`)}.png`, new Uint8Array(await png.arrayBuffer())]);
    }
  } finally {
    // (its own tour only: one the visitor started meanwhile is theirs to leave -- r118 L2)
    if (app.tour === t) endTour();
  }
  if (!files.length) return 0;
  const { zip } = await import('./export-mesh.js');
  downloadBlob(new Blob([await zip(files)], { type: 'application/zip' }), `${base ?? (tour.title ? slugOf(tour.title) : saveBase(app.sourceName))}-pictures.zip`); // (the maker's one name for its files: R156-9)
  return files.length;
}

// A tour as a WebM video: played once from the start, notes and captions drawn in, recorded by
// MediaRecorder; the visitor's input stops it. -> its size in bytes, or why it could not be made
export async function tourVideo(tour, base = null) {
  const types = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  const mime = window.MediaRecorder && types.find((t) => MediaRecorder.isTypeSupported(t));
  if (!mime || !HTMLCanvasElement.prototype.captureStream) return 'this browser cannot record video';
  if (!makerTour(tour)) return 'no model';
  const t = app.tour;
  t.recording = true;
  const r = app.renderer, box = $('stage');
  const out = document.createElement('canvas');
  out.width = r.canvas.width;
  out.height = r.canvas.height;
  const ctx = out.getContext('2d');
  const rec = new MediaRecorder(out.captureStream(30), { mimeType: mime, videoBitsPerSecond: 8e6 });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const stopped = new Promise((ok) => { rec.onstop = ok; });
  let raf = 0;
  const draw = () => {
    // (rendered and copied in one task: a WebGL canvas keeps no frame to copy later)
    r.render(frameState());
    ctx.drawImage(r.canvas, 0, 0, out.width, out.height);
    const scale = out.width / Math.max(1, box.clientWidth);
    app.measure.paint(ctx, scale, !!currentStyle().paper || !!app.lightBg);
    const s = app.tour === t ? t.tour.steps[t.i] : null;
    if (s) paintCaption(ctx, out.width, out.height, scale, stepTitle(t.tour, t.i), s.text);
    raf = requestAnimationFrame(draw);
  };
  rec.start(250);
  const t0 = performance.now();
  draw();
  showTourStep(0);
  setTourPlaying(true);
  // until it has played through (or the visitor stopped it), and never past
  // the tour's own length with room to spare (a stalled play must not record
  // forever)
  const limit = performance.now() + 1000 * (10 + 1.5 * tour.steps.reduce((s, x) => s + x.transition + x.hold, 0));
  while (app.tour === t && t.playing && performance.now() < limit) await new Promise((ok) => setTimeout(ok, 100));
  cancelAnimationFrame(raf);
  rec.stop();
  const ms = performance.now() - t0;
  await stopped;
  if (app.tour === t) endTour(); // (its own only, as tourPictures: r118 L2)
  let blob = new Blob(chunks, { type: 'video/webm' });
  if (!blob.size) return 'the recording came out empty';
  // (its length written in, so a player shows it and can scrub: R156-5)
  try {
    const { withDuration } = await import('./webm-duration.js'), n = 1 << 16;
    blob = new Blob([withDuration(new Uint8Array(await blob.slice(0, n).arrayBuffer()), ms), blob.slice(n)], { type: 'video/webm' });
  } catch { /* the recording as it came */ }
  downloadBlob(blob, `${base ?? (tour.title ? slugOf(tour.title) : saveBase(app.sourceName))}.webm`);
  return blob.size;
}
