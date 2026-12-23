/*
 * Predicted proximity between pairs of aircraft (the scope's "CA"), after
 * the EUROCONTROL STCA reference design (GUID-159 Part III): a coarse
 * filter, a straight-line prediction and a current-proximity test,
 * confirmed over several independent cycles.
 *
 * Public ADS-B carries no cleared levels, flight rules or controller
 * intent, so false alarms on ordinary flights are the main risk. Every
 * threshold sits at the tight end of the published ranges, pairs that
 * routinely fly close (formations, parallel finals, traffic low over the
 * field, VFR) are left out, and a climb or descent stops at the altitude
 * the crew selected. It is a prediction from geometry, never a judgement
 * that separation was lost.
 */

import type { LngLat, ScopeAlert, ScopePresetId, ScopeTarget } from "./types";

export type Cpa = {
  /** Seconds to closest approach; 0 when diverging or not moving apart or together. */
  tS: number;
  /** Horizontal distance at closest approach, nm. */
  distNm: number;
  /** Vertical distance at closest approach, ft (absolute); NaN when an altitude is unknown. */
  vertFt: number;
  /** Horizontal distance now, nm. */
  nowNm: number;
  /** Moving apart: the closest approach is now. */
  diverging: boolean;
};

export type StcaContext = {
  preset: ScopePresetId;
  /** The scope's airport: centre of the local plane and of the approach corridors. */
  origin: LngLat;
  fieldElevationFt: number;
  /** True headings of the airport's runways; reciprocals are implied. */
  runwayHeadings: readonly number[];
  /**
   * Optional. Below the transition altitude a selected altitude is set on
   * QNH while the broadcast altitude is pressure altitude; with the local
   * QNH the level-off point is moved into the same reference.
   */
  pressure?: { qnhHpa: number; transitionAltFt: number } | null;
};

/** Why a pair is never tested, in the order the checks run. */
export type StcaSuppression = "ineligible" | "low" | "vfr" | "formation" | "final" | "diverging";

type PairState = {
  a: string;
  b: string;
  /** The cycle the hit bits were last shifted to. */
  cycle: number;
  /** Linear-prediction hits, newest in bit 0 (five cycles kept). */
  lin: number;
  /** Current-proximity hits, newest in bit 0 (three cycles kept). */
  prox: number;
  lastHit: number;
  alerting: boolean;
  firstAtMs: number;
};

export type StcaState = {
  cycle: number | null;
  alerts: ScopeAlert[];
  pairs: Map<string, PairState>;
};

export function createStcaState(): StcaState {
  return { cycle: null, alerts: [], pairs: new Map() };
}

const DEG = Math.PI / 180;

/** Evaluate once per five seconds, so successive cycles see independent polls. */
export const STCA_CYCLE_MS = 5_000;
const STEP_S = 5;
const MAX_ALERTS = 8;
/** Forget a quiet pair after 60 s. */
const FORGET_CYCLES = 12;

type Params = {
  linearNm: number;
  lookAheadS: number;
  warningS: number;
  proximityNm: number;
  divergingNm: number;
};

// GUID-159 Part III tables 4-13, tight end.
const TERMINAL_PARAMS: Params = { linearNm: 2.0, lookAheadS: 80, warningS: 50, proximityNm: 2.0, divergingNm: 1.25 };
const PARAMS: Record<ScopePresetId, Params> = {
  // Off by default in the plain view; switched on, it judges as a terminal scope.
  plain: TERMINAL_PARAMS,
  terminal: TERMINAL_PARAMS,
  enroute: { linearNm: 2.5, lookAheadS: 80, warningS: 55, proximityNm: 2.5, divergingNm: 2.0 },
};
const LINEAR_FT = 500;
/** Above FL410 the vertical minimum doubles; the region starts at 41,300 ft for Mode C wobble. */
const LINEAR_FT_HIGH = 1_500;
const HIGH_FT = 41_300;
const PROXIMITY_FT = 500;

const COARSE_NM = 8;
const COARSE_S = 120;
const COARSE_FT = 1_000;
const COARSE_FT_HIGH = 2_000;

const LINEAR_HITS = 3; // of the last 5 cycles
const PROXIMITY_HITS = 3; // of the last 5
/** Opening faster than this, a pair is parting, not in conflict; slower is noise. */
const OPENING_KT = 10;
const CLEAR_MASK = 0b111; // 3 clean cycles in a row clear an alert

const FAST_DIVERGING_KT = 150;
const FAST_DIVERGING_FPM = 750;
const FAST_DIVERGING_FT = 500;

const MAX_AGE_MS = 10_000;
const MIN_GS_KT = 50;
/** Broadcast rates this small are level flight with noise. */
const LEVEL_FPM = 200;
const LOW_AGL_FT = 2_000;

const FORMATION_NM = 1.0;
const FORMATION_TRACK_DEG = 15;
const FORMATION_GS_KT = 30;
const FORMATION_FT = 500;

const FINAL_HALF_WIDTH_NM = 2.5;
const FINAL_LENGTH_NM = 30;
const FINAL_ABOVE_PATH_FT = 1_500;
/** A 3 degree glide path climbs 318 ft per nm. */
const GLIDE_FT_PER_NM = 318;
const FIELD_RADIUS_NM = 30;
const FIELD_CEILING_FT = 6_000;
const FIELD_TRACK_DEG = 20;

/* ── Closest point of approach ─────────────────────────────────────────── */

/**
 * Straight-line closest approach of b to a, in a flat plane about
 * `origin` (x = Δlng·cos(lat0)·60, y = Δlat·60 nm).
 */
export function cpa(a: ScopeTarget, b: ScopeTarget, origin: LngLat): Cpa {
  const cos0 = Math.cos(origin[1] * DEG);
  const rx = wrapLng(b.lng - a.lng) * cos0 * 60;
  const ry = (b.lat - a.lat) * 60;
  const wx = vx(b) - vx(a);
  const wy = vy(b) - vy(a);
  const ww = wx * wx + wy * wy;
  let t = 0;
  let diverging = false;
  if (ww >= 1e-6) {
    t = -(rx * wx + ry * wy) / ww;
    if (t < 0) {
      t = 0;
      diverging = true;
    }
  }
  let vertFt = Number.NaN;
  if (a.altitudeFt !== null && b.altitudeFt !== null) {
    const rate = (b.verticalRateFpm ?? 0) - (a.verticalRateFpm ?? 0);
    vertFt = Math.abs(b.altitudeFt - a.altitudeFt + rate * 60 * t);
  }
  return {
    tS: t * 3600,
    distNm: Math.hypot(rx + wx * t, ry + wy * t),
    vertFt,
    nowNm: Math.hypot(rx, ry),
    diverging,
  };
}

/* ── Tracks: one target, prepared once per cycle ───────────────────────── */

type Track = {
  t: ScopeTarget;
  /** nm east and north of the origin. */
  x: number;
  y: number;
  /** kt east and north. */
  vx: number;
  vy: number;
  gs: number;
  trk: number;
  z: number;
  /** Broadcast rate, ft/min. */
  vz: number;
  /** The rate used to predict, with level-flight noise removed. */
  vzLevel: number;
  /** Selected altitude in the broadcast altitude's reference. */
  sel: number | null;
  /** Bit i: inside approach corridor i. */
  corridors: number;
  /** No runways known: inside the field's fallback volume. */
  nearField: boolean;
};

type Axis = { ux: number; uy: number };

function corridorAxes(headings: readonly number[]): Axis[] {
  const seen = new Set<number>();
  const axes: Axis[] = [];
  for (const h of headings) {
    if (!Number.isFinite(h)) continue;
    // A heading and its reciprocal share one centreline.
    const k = Math.round(((h % 180) + 180) % 180);
    if (seen.has(k % 180) || axes.length >= 30) continue;
    seen.add(k % 180);
    axes.push({ ux: Math.sin(h * DEG), uy: Math.cos(h * DEG) });
  }
  return axes;
}

function toTrack(t: ScopeTarget, ctx: StcaContext, cos0: number, axes: readonly Axis[]): Track | null {
  const z = t.altitudeFt;
  const gs = t.groundSpeedKt;
  const trk = t.trackDeg;
  if (z === null || gs === null || trk === null) return null;
  if (!Number.isFinite(z) || !Number.isFinite(gs) || !Number.isFinite(trk)) return null;
  if (t.status === "new" || t.status === "coast") return null;
  if (t.positionAgeMs > MAX_AGE_MS || gs < MIN_GS_KT) return null;
  // MLAT and TIS-B positions jitter too much to predict from.
  if (t.source !== "adsb" || t.filtered) return null;

  const x = wrapLng(t.lng - ctx.origin[0]) * cos0 * 60;
  const y = (t.lat - ctx.origin[1]) * 60;
  const vz = t.verticalRateFpm ?? 0;
  const elevation = fieldElevation(ctx);

  let corridors = 0;
  for (let i = 0; i < axes.length; i++) {
    const { ux, uy } = axes[i];
    const along = Math.abs(x * ux + y * uy);
    const cross = Math.abs(x * uy - y * ux);
    const ceiling = elevation + FINAL_ABOVE_PATH_FT + GLIDE_FT_PER_NM * along;
    if (along <= FINAL_LENGTH_NM && cross <= FINAL_HALF_WIDTH_NM && z < ceiling) corridors |= 1 << i;
  }
  const nearField =
    axes.length === 0 && Math.hypot(x, y) <= FIELD_RADIUS_NM && z < elevation + FIELD_CEILING_FT;

  return {
    t,
    x,
    y,
    vx: gs * Math.sin(trk * DEG),
    vy: gs * Math.cos(trk * DEG),
    gs,
    trk,
    z,
    vz,
    vzLevel: Math.abs(vz) < LEVEL_FPM ? 0 : vz,
    sel: selectedRef(t, ctx),
    corridors,
    nearField,
  };
}

function fieldElevation(ctx: StcaContext): number {
  return Number.isFinite(ctx.fieldElevationFt) ? ctx.fieldElevationFt : 0;
}

/** The selected altitude in pressure-altitude terms, when a QNH is known. */
function selectedRef(t: ScopeTarget, ctx: StcaContext): number | null {
  const sel = t.selectedAltFt;
  if (sel === null || !Number.isFinite(sel)) return null;
  const p = ctx.pressure;
  if (p && Number.isFinite(p.qnhHpa) && p.qnhHpa > 0 && sel < p.transitionAltFt) {
    return sel + 145_366.45 * (1 - Math.pow(p.qnhHpa / 1013.25, 0.190284));
  }
  return sel;
}

/** Altitude `s` seconds ahead, levelling off at the selected altitude when it lies ahead. */
function altitudeAt(z: number, vz: number, sel: number | null, s: number): number {
  const free = z + (vz * s) / 60;
  if (sel === null) return free;
  if (vz > 0 && sel >= z) return Math.min(free, sel);
  if (vz < 0 && sel <= z) return Math.max(free, sel);
  return free;
}

/* ── Suppression ───────────────────────────────────────────────────────── */

/** The first reason a pair is never tested, or null when it is. */
export function suppression(a: ScopeTarget, b: ScopeTarget, ctx: StcaContext): StcaSuppression | null {
  const cos0 = Math.cos(ctx.origin[1] * DEG);
  const axes = corridorAxes(ctx.runwayHeadings);
  const A = toTrack(a, ctx, cos0, axes);
  const B = toTrack(b, ctx, cos0, axes);
  if (!A || !B) return "ineligible";
  const floor = fieldElevation(ctx) + LOW_AGL_FT;
  if (A.z < floor || B.z < floor) return "low";
  if (a.vfr || b.vfr) return "vfr";
  const [rx, ry] = relative(A, B);
  return pairSuppression(A, B, rx, ry, PARAMS[ctx.preset]);
}

function pairSuppression(
  A: Track,
  B: Track,
  rx: number,
  ry: number,
  p: Params,
): "formation" | "final" | "diverging" | null {
  const range = Math.hypot(rx, ry);
  const dz = B.z - A.z;
  const dTrack = angleDiff(A.trk, B.trk);
  if (
    range < FORMATION_NM &&
    dTrack <= FORMATION_TRACK_DEG &&
    Math.abs(A.gs - B.gs) <= FORMATION_GS_KT &&
    Math.abs(dz) <= FORMATION_FT
  ) {
    return "formation";
  }
  if ((A.corridors & B.corridors) !== 0) return "final";
  if (A.nearField && B.nearField && dTrack <= FIELD_TRACK_DEG) return "final";

  const wx = B.vx - A.vx;
  const wy = B.vy - A.vy;
  if (range > 1e-9 && (rx * wx + ry * wy) / range >= FAST_DIVERGING_KT && range >= p.divergingNm) {
    return "diverging";
  }
  if (Math.abs(dz) >= FAST_DIVERGING_FT && Math.sign(dz) * (B.vz - A.vz) >= FAST_DIVERGING_FPM) {
    return "diverging";
  }
  return null;
}

/* ── Fine filters ──────────────────────────────────────────────────────── */

/**
 * Seconds until the pair is inside both the horizontal and the vertical
 * threshold at once, within the look-ahead, or null. The horizontal
 * window is solved exactly; the vertical is stepped through it because a
 * level-off bends the path.
 */
function violationTime(A: Track, B: Track, rx: number, ry: number, S: number, V: number, lookS: number): number | null {
  const wx = B.vx - A.vx;
  const wy = B.vy - A.vy;
  const a = wx * wx + wy * wy;
  const b = 2 * (rx * wx + ry * wy);
  const c = rx * rx + ry * ry - S * S;
  let tIn: number;
  let tOut: number;
  if (a < 1e-6) {
    if (c >= 0) return null;
    tIn = 0;
    tOut = Number.POSITIVE_INFINITY;
  } else {
    const disc = b * b - 4 * a * c;
    if (disc < 0) return null;
    const sq = Math.sqrt(disc);
    tIn = ((-b - sq) / (2 * a)) * 3600;
    tOut = ((-b + sq) / (2 * a)) * 3600;
  }
  const from = Math.max(0, tIn);
  const to = Math.min(lookS, tOut);
  if (from > to) return null;

  let prev = Number.NaN;
  for (let s = from; ; s += STEP_S) {
    const t = Math.min(s, to);
    const dz = altitudeAt(B.z, B.vzLevel, B.sel, t) - altitudeAt(A.z, A.vzLevel, A.sel, t);
    // A sign change between steps means the paths crossed inside the step.
    if (Math.abs(dz) < V || dz * prev < 0) return t;
    prev = dz;
    if (t >= to) return null;
  }
}

/* ── The cycle ─────────────────────────────────────────────────────────── */

type Hit = { tov: number | null; prox: boolean };

/**
 * Runs one STCA cycle when the five-second cycle has turned over, and
 * returns the confirmed alerts (at most eight, soonest closest approach
 * first). Between cycles it returns the previous array unchanged.
 */
export function detectConflicts(
  state: StcaState,
  targets: readonly ScopeTarget[],
  ctx: StcaContext,
  nowMs: number,
): ScopeAlert[] {
  const cycle = Math.floor(nowMs / STCA_CYCLE_MS);
  if (cycle === state.cycle) return state.alerts;
  // Time ran backwards (a new picture): old hit histories mean nothing.
  if (state.cycle !== null && cycle < state.cycle) state.pairs.clear();
  state.cycle = cycle;

  const p = PARAMS[ctx.preset];
  const enroute = ctx.preset === "enroute";
  const cos0 = Math.cos(ctx.origin[1] * DEG);
  const axes = corridorAxes(ctx.runwayHeadings);
  const floor = fieldElevation(ctx) + LOW_AGL_FT;

  const tracks: Track[] = [];
  let gsMax = 0;
  for (const t of targets) {
    const track = toTrack(t, ctx, cos0, axes);
    if (!track || track.z < floor || t.vfr) continue;
    tracks.push(track);
    if (track.gs > gsMax) gsMax = track.gs;
  }
  tracks.sort((a, b) => a.x - b.x);

  const hits = new Map<string, Hit>();
  const diverged = new Set<string>();
  for (let i = 0; i < tracks.length; i++) {
    const A = tracks[i];
    const reach = COARSE_NM + ((A.gs + gsMax) * COARSE_S) / 3600;
    for (let j = i + 1; j < tracks.length; j++) {
      const B = tracks[j];
      if (B.x - A.x > reach) break;

      // Coarse filter: could they meet within two minutes?
      const dz = B.z - A.z;
      const high = enroute && A.z > HIGH_FT && B.z > HIGH_FT;
      const coarseFt = (high ? COARSE_FT_HIGH : COARSE_FT) + ((Math.abs(A.vz) + Math.abs(B.vz)) * COARSE_S) / 60;
      if (Math.abs(dz) > coarseFt) continue;
      const cx = B.x - A.x;
      const cy = B.y - A.y;
      const range = Math.hypot(cx, cy);
      const closing = range > 1e-9 ? Math.max(0, -(cx * (B.vx - A.vx) + cy * (B.vy - A.vy)) / range) : 0;
      if (range > COARSE_NM + (closing * COARSE_S) / 3600) continue;

      const [rx, ry] = relative(A, B);
      const key = pairKey(A.t.id, B.t.id);
      const reason = pairSuppression(A, B, rx, ry, p);
      if (reason) {
        if (reason === "diverging") diverged.add(key);
        continue;
      }
      // Slower parting never starts an alert either (two departures on
      // splayed headings); one already up ends after three clean cycles.
      if (range > 1e-9 && (cx * (B.vx - A.vx) + cy * (B.vy - A.vy)) / range > OPENING_KT) continue;
      const tov = violationTime(A, B, rx, ry, p.linearNm, high ? LINEAR_FT_HIGH : LINEAR_FT, p.lookAheadS);
      const prox = Math.hypot(rx, ry) < p.proximityNm && Math.abs(dz) < PROXIMITY_FT;
      if (tov !== null || prox) hits.set(key, { tov, prox });
    }
  }

  for (const [key, hit] of hits) {
    let s = state.pairs.get(key);
    if (!s) {
      const [a, b] = key.split("|");
      s = { a, b, cycle, lin: 0, prox: 0, lastHit: cycle, alerting: false, firstAtMs: nowMs };
      state.pairs.set(key, s);
    } else {
      age(s, cycle);
    }
    if (hit.tov !== null) s.lin |= 1;
    if (hit.prox) s.prox |= 1;
    s.lastHit = cycle;
  }

  for (const [key, s] of state.pairs) {
    if (s.cycle !== cycle) age(s, cycle);
    const hit = hits.get(key);
    if (s.alerting) {
      // Fast diverging ends an alert at once; otherwise three clean cycles do.
      if (diverged.has(key) || ((s.lin | s.prox) & CLEAR_MASK) === 0) s.alerting = false;
    } else if (hit) {
      const linear = hit.tov !== null && hit.tov <= p.warningS && bitCount(s.lin) >= LINEAR_HITS;
      const near = hit.prox && bitCount(s.prox) >= PROXIMITY_HITS;
      if (linear || near) {
        s.alerting = true;
        s.firstAtMs = nowMs;
      }
    }
    if (!s.alerting && cycle - s.lastHit >= FORGET_CYCLES) state.pairs.delete(key);
  }

  state.alerts = buildAlerts(state, targets, ctx);
  return state.alerts;
}

function buildAlerts(state: StcaState, targets: readonly ScopeTarget[], ctx: StcaContext): ScopeAlert[] {
  const live: PairState[] = [];
  for (const s of state.pairs.values()) if (s.alerting) live.push(s);
  if (live.length === 0) return [];

  const byId = new Map<string, ScopeTarget>();
  for (const t of targets) byId.set(t.id, t);
  const alerts: ScopeAlert[] = [];
  for (const s of live) {
    const a = byId.get(s.a);
    const b = byId.get(s.b);
    // A target gone from the picture keeps its pair's history but draws nothing.
    if (!a || !b || a.altitudeFt === null || b.altitudeFt === null) continue;
    const c = cpa(a, b, [a.lng, (a.lat + b.lat) / 2]);
    const za = altitudeAt(a.altitudeFt, levelRate(a), selectedRef(a, ctx), c.tS);
    const zb = altitudeAt(b.altitudeFt, levelRate(b), selectedRef(b, ctx), c.tS);
    alerts.push({
      id: `${s.a}|${s.b}`,
      kind: "ca",
      a: s.a,
      b: s.b,
      cpaNm: c.distNm,
      cpaS: c.tS,
      vertAtCpaFt: Math.abs(zb - za),
      nowNm: c.nowNm,
      nowVertFt: Math.abs(b.altitudeFt - a.altitudeFt),
      firstAtMs: s.firstAtMs,
    });
  }
  alerts.sort((x, y) => x.cpaS - y.cpaS || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  return alerts.slice(0, MAX_ALERTS);
}

/* ── Small helpers ─────────────────────────────────────────────────────── */

/** b relative to a in nm, flat about the pair's mid-latitude. */
function relative(A: Track, B: Track): [number, number] {
  const cosMid = Math.cos(((A.t.lat + B.t.lat) / 2) * DEG);
  return [wrapLng(B.t.lng - A.t.lng) * cosMid * 60, (B.t.lat - A.t.lat) * 60];
}

function age(s: PairState, cycle: number): void {
  const n = cycle - s.cycle;
  if (n > 0) {
    s.lin = n >= 5 ? 0 : (s.lin << n) & 0b11111;
    s.prox = n >= 5 ? 0 : (s.prox << n) & 0b11111;
  }
  s.cycle = cycle;
}

function bitCount(n: number): number {
  let c = 0;
  for (let m = n; m; m &= m - 1) c++;
  return c;
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function levelRate(t: ScopeTarget): number {
  const vz = t.verticalRateFpm ?? 0;
  return Math.abs(vz) < LEVEL_FPM ? 0 : vz;
}

function vx(t: ScopeTarget): number {
  return t.groundSpeedKt === null || t.trackDeg === null ? 0 : t.groundSpeedKt * Math.sin(t.trackDeg * DEG);
}

function vy(t: ScopeTarget): number {
  return t.groundSpeedKt === null || t.trackDeg === null ? 0 : t.groundSpeedKt * Math.cos(t.trackDeg * DEG);
}

function wrapLng(d: number): number {
  return d - 360 * Math.round(d / 360);
}

function angleDiff(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}
