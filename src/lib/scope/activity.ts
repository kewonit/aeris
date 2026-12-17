/*
 * What each aircraft is doing, as a visitor would put it: arriving at the
 * scope's airport, departing from it, or passing over. A controller reads
 * this off position, height and track without being told; the plain view
 * draws it as colour.
 *
 * It is worked out from geometry alone. Public ADS-B carries no flight
 * plan, so each answer is an observation ("lined up with runway 22L"),
 * never a statement of intent, and a change has to hold for several
 * seconds before it shows.
 */

import { localXYNm, normalizeDeg } from "./geo";
import type { LngLat, ScopeRunway, ScopeTarget } from "./types";

export type ActivityKind = "arriving" | "departing" | "passing";

export type Activity = {
  kind: ActivityKind;
  /** The runway end it is lined up to land on ("22L"), else null. */
  runway: string | null;
  /** Nautical miles to that runway's threshold, else null. */
  toThresholdNm: number | null;
};

/** One landing direction of a runway: where it starts and which way it is flown. */
export type RunwayEnd = {
  ident: string;
  /** The threshold aircraft land on. */
  lng: number;
  lat: number;
  /** True heading flown when landing on this end. */
  headingDeg: number;
};

export type ActivityContext = {
  /** The scope's airport. */
  origin: LngLat;
  fieldElevationFt: number;
  runwayEnds: readonly RunwayEnd[];
  /**
   * Optional. Runway ends of the other airports in view: an aircraft lined
   * up with one of those is landing there, not here.
   */
  otherRunwayEnds?: readonly RunwayEnd[];
  /**
   * Optional sea-level pressure, hPa. Broadcast altitude assumes
   * 1013.25 hPa; near the ground the difference decides whether an
   * aircraft is on the glide path.
   */
  qnhHpa?: number | null;
};

/* The coarse test: the same reasoning as the airport board's classifier. */

/** Slower than this, a broadcast rate is level flight with noise. */
const LEVEL_FPM = 100;
/** A climb faster than this is more than a cruise step climb. */
const STRONG_CLIMB_FPM = 1_000;
/** Within this a hard climb may be a steep departure. */
const STEEP_DEPARTURE_NM = 15;
const LOW_ALTITUDE_FT = 10_000;
const CLOSE_NM = 15;
const LOCAL_NM = 25;

/* On final: lined up with a runway and low enough to be landing on it. */

const FINAL_LENGTH_NM = 15;
/** Half-width at the threshold, widening by 2° either side further out. */
const FINAL_HALF_WIDTH_NM = 0.25;
const FINAL_SPLAY = Math.tan((2 * Math.PI) / 180);
/** A crosswind crab, and a late turn onto the centreline. */
const FINAL_TRACK_DEG = 20;
/** A 3° glide path climbs 318 ft per nautical mile. */
const GLIDE_FT_PER_NM = 318;
const FINAL_ABOVE_PATH_FT = 1_200;
const FINAL_MAX_CLIMB_FPM = 300;
const FINAL_MAX_GS_KT = 260;
/** Past the threshold, rolling out or going around: no longer on final. */
const FINAL_PAST_THRESHOLD_NM = 0.3;

/** 1 hPa of pressure is about this much height near the ground. */
const FT_PER_HPA = 27.3;

/** A new answer shows after holding this long; the first sighting shows at once. */
export const ACTIVITY_HOLD_MS = 8_000;
const FINAL_HOLD_MS = 4_000;
/** A missing target's memory is kept this long, so a gap does not reset it. */
const FORGET_MS = 60_000;

const DEG = Math.PI / 180;

function angleDiff(a: number, b: number): number {
  return Math.abs(((a - b + 540) % 360) - 180);
}

/** Both landing directions of every runway whose ends are known. */
export function runwayEnds(runways: readonly ScopeRunway[]): RunwayEnd[] {
  const ends: RunwayEnd[] = [];
  for (const r of runways) {
    if (!Number.isFinite(r.headingDeg)) continue;
    if (![r.leLat, r.leLng, r.heLat, r.heLng].every(Number.isFinite)) continue;
    if (r.le) ends.push({ ident: r.le, lng: r.leLng, lat: r.leLat, headingDeg: normalizeDeg(r.headingDeg) });
    if (r.he) ends.push({ ident: r.he, lng: r.heLng, lat: r.heLat, headingDeg: normalizeDeg(r.headingDeg + 180) });
  }
  return ends;
}

/** Height above the field, with the day's pressure taken out when it is known. */
export function heightAboveFieldFt(t: ScopeTarget, ctx: ActivityContext): number | null {
  if (t.altitudeFt === null || !Number.isFinite(t.altitudeFt)) return null;
  const qnh = ctx.qnhHpa;
  const correction = qnh && Number.isFinite(qnh) && qnh > 850 && qnh < 1090 ? (qnh - 1013.25) * FT_PER_HPA : 0;
  return t.altitudeFt + correction - (Number.isFinite(ctx.fieldElevationFt) ? ctx.fieldElevationFt : 0);
}

/**
 * The runway end the aircraft is lined up to land on, and how far it has
 * to run. With parallel runways the nearer centreline wins.
 */
export function finalFor(
  t: ScopeTarget,
  ctx: ActivityContext,
  ends: readonly RunwayEnd[] = ctx.runwayEnds,
): { runway: string; toThresholdNm: number } | null {
  const track = t.trackDeg;
  if (track === null || !Number.isFinite(track)) return null;
  if (t.status === "coast") return null;
  const height = heightAboveFieldFt(t, ctx);
  if (height === null) return null;
  if (t.verticalRateFpm !== null && t.verticalRateFpm > FINAL_MAX_CLIMB_FPM) return null;
  if (t.groundSpeedKt !== null && t.groundSpeedKt > FINAL_MAX_GS_KT) return null;

  let best: { runway: string; toThresholdNm: number; cross: number } | null = null;
  for (const end of ends) {
    if (angleDiff(track, end.headingDeg) > FINAL_TRACK_DEG) continue;
    const [x, y] = localXYNm([end.lng, end.lat], [t.lng, t.lat]);
    const ux = Math.sin(end.headingDeg * DEG);
    const uy = Math.cos(end.headingDeg * DEG);
    // Distance still to fly to the threshold, and sideways from the centreline.
    const along = -(x * ux + y * uy);
    const cross = Math.abs(x * uy - y * ux);
    if (along < -FINAL_PAST_THRESHOLD_NM || along > FINAL_LENGTH_NM) continue;
    const run = Math.max(0, along);
    if (cross > FINAL_HALF_WIDTH_NM + run * FINAL_SPLAY) continue;
    if (height > GLIDE_FT_PER_NM * run + FINAL_ABOVE_PATH_FT) continue;
    if (!best || cross < best.cross) best = { runway: end.ident, toThresholdNm: run, cross };
  }
  return best ? { runway: best.runway, toThresholdNm: best.toThresholdNm } : null;
}

/**
 * Arriving, departing or passing over, from one look at the aircraft: is
 * it pointed at the field or away, climbing or descending, and could it
 * get down (or have got up) in the distance it has.
 */
export function coarseKind(t: ScopeTarget, ctx: ActivityContext): ActivityKind {
  const dist = t.distanceNm;
  const height = heightAboveFieldFt(t, ctx);
  const rate = t.verticalRateFpm;
  // Too high to get down at 1,000 ft every 1.5 nm: passing over, not arriving.
  const canDescendToLand = height === null || height <= (dist / 1.5) * 1_000 + 2_000;
  // Higher than a steep climb from the field would have reached: not a departure.
  const climbingHard = rate !== null && rate > STRONG_CLIMB_FPM && dist < STEEP_DEPARTURE_NM;
  const couldHaveDeparted =
    height === null || height <= (climbingHard ? dist * 1_500 + 3_000 : dist * 1_000 + 2_000);
  const descending = rate !== null && rate < -LEVEL_FPM;
  const climbing = rate !== null && rate > LEVEL_FPM;

  const track = t.trackDeg;
  if (track === null || !Number.isFinite(track)) {
    if (descending && canDescendToLand) return "arriving";
    if (climbing && couldHaveDeparted) return "departing";
    return "passing";
  }

  // The bearing from the field to the aircraft, turned round.
  const toward = angleDiff(track, normalizeDeg(t.bearingDeg + 180)) < 90;
  const low = height !== null && height < LOW_ALTITUDE_FT;
  const close = dist < CLOSE_NM;

  if (toward && descending && canDescendToLand) return "arriving";
  if (toward && low && close && canDescendToLand) return "arriving";
  if (toward && !climbing && close && canDescendToLand) return "arriving";

  if (!toward && climbing && couldHaveDeparted) return "departing";
  if (!toward && low && close && couldHaveDeparted) return "departing";
  if (climbing && close && couldHaveDeparted) return "departing";

  if (toward && dist < LOCAL_NM && canDescendToLand) return "arriving";
  if (!toward && dist < LOCAL_NM && couldHaveDeparted) return "departing";
  return "passing";
}

/** One look at one aircraft, with no memory. */
export function classifyActivity(t: ScopeTarget, ctx: ActivityContext): Activity {
  const final = finalFor(t, ctx);
  if (final) return { kind: "arriving", runway: final.runway, toThresholdNm: final.toThresholdNm };
  const kind = coarseKind(t, ctx);
  // Headed this way and descending, but lined up with a neighbour's runway.
  if (kind === "arriving" && ctx.otherRunwayEnds?.length && finalFor(t, ctx, ctx.otherRunwayEnds)) {
    return { kind: "passing", runway: null, toThresholdNm: null };
  }
  return { kind, runway: null, toThresholdNm: null };
}

type Memory = {
  kind: ActivityKind;
  /** A different answer waiting to be believed, and since when. */
  pendingKind: ActivityKind | null;
  pendingKindMs: number;
  runway: string | null;
  /** A different runway answer (null is "none") waiting, and since when; null when nothing waits. */
  pendingRunway: string | null;
  pendingRunwaySince: number | null;
  seenMs: number;
};

export type ActivityState = { memory: Map<string, Memory> };

export function createActivityState(): ActivityState {
  return { memory: new Map() };
}

/**
 * Every target's activity at this sweep. An aircraft's first answer shows
 * at once; after that a new one has to hold (8 s for the kind, 4 s for a
 * runway) so a turn or a noisy rate does not flip its colour.
 */
export function updateActivities(
  state: ActivityState,
  targets: readonly ScopeTarget[],
  ctx: ActivityContext,
  atMs: number,
): Map<string, Activity> {
  const out = new Map<string, Activity>();
  for (const t of targets) {
    const now = classifyActivity(t, ctx);
    let m = state.memory.get(t.id);
    if (!m) {
      m = {
        kind: now.kind,
        pendingKind: null,
        pendingKindMs: 0,
        runway: now.runway,
        pendingRunway: null,
        pendingRunwaySince: null,
        seenMs: atMs,
      };
      state.memory.set(t.id, m);
    } else {
      m.seenMs = atMs;
      // Lined up with a runway is the firmest evidence there is of arriving.
      if (now.kind === m.kind || now.runway !== null) {
        m.kind = now.kind;
        m.pendingKind = null;
      } else if (m.pendingKind !== now.kind) {
        m.pendingKind = now.kind;
        m.pendingKindMs = atMs;
      } else if (atMs - m.pendingKindMs >= ACTIVITY_HOLD_MS) {
        m.kind = now.kind;
        m.pendingKind = null;
      }

      if (now.runway === m.runway) {
        m.pendingRunwaySince = null;
      } else if (m.pendingRunwaySince === null || m.pendingRunway !== now.runway) {
        m.pendingRunway = now.runway;
        m.pendingRunwaySince = atMs;
      } else if (atMs - m.pendingRunwaySince >= FINAL_HOLD_MS) {
        m.runway = now.runway;
        m.pendingRunwaySince = null;
      }
    }
    const onShownRunway = m.runway !== null && m.runway === now.runway;
    out.set(t.id, {
      kind: m.kind,
      runway: m.kind === "arriving" ? m.runway : null,
      toThresholdNm: m.kind === "arriving" && onShownRunway ? now.toThresholdNm : null,
    });
  }
  for (const [id, m] of state.memory) {
    if (atMs - m.seenMs > FORGET_MS) state.memory.delete(id);
  }
  return out;
}

export type QueuePlace = {
  runway: string;
  /** 1 is next to land on this runway. */
  place: number;
  /** How many are lined up for it. */
  of: number;
  /** Whole minutes to the threshold at the present speed; null when unknown. */
  minutes: number | null;
};

/** Minutes to run `nm` at `kt`, to the nearest whole minute, at least 1. */
export function minutesToRun(nm: number, kt: number | null): number | null {
  if (kt === null || !Number.isFinite(kt) || kt < 40 || !Number.isFinite(nm)) return null;
  return Math.max(1, Math.round((nm / kt) * 60));
}

/**
 * Each runway's line of arrivals, nearest first. Only aircraft lined up
 * with a runway are in it: before that they are still being turned and
 * slowed, and the arithmetic means nothing.
 */
export function landingQueue(
  targets: readonly ScopeTarget[],
  activities: ReadonlyMap<string, Activity>,
): Map<string, QueuePlace> {
  const byRunway = new Map<string, { t: ScopeTarget; nm: number }[]>();
  for (const t of targets) {
    const a = activities.get(t.id);
    if (!a || a.runway === null || a.toThresholdNm === null) continue;
    const line = byRunway.get(a.runway) ?? [];
    line.push({ t, nm: a.toThresholdNm });
    byRunway.set(a.runway, line);
  }
  const places = new Map<string, QueuePlace>();
  for (const [runway, line] of byRunway) {
    line.sort((a, b) => a.nm - b.nm || (a.t.id < b.t.id ? -1 : 1));
    line.forEach(({ t, nm }, i) => {
      places.set(t.id, { runway, place: i + 1, of: line.length, minutes: minutesToRun(nm, t.groundSpeedKt) });
    });
  }
  return places;
}

export type ActivityCounts = Record<ActivityKind, number>;

export function countActivities(
  targets: readonly ScopeTarget[],
  activities: ReadonlyMap<string, Activity>,
): ActivityCounts {
  const counts: ActivityCounts = { arriving: 0, departing: 0, passing: 0 };
  for (const t of targets) counts[activities.get(t.id)?.kind ?? "passing"] += 1;
  return counts;
}
