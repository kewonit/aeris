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

import { bearingDeg, distanceNm, localXYNm, normalizeDeg } from "./geo";
import type { LngLat, ScopeRunway, ScopeTarget } from "./types";

export type ActivityKind = "arriving" | "departing" | "passing";

export type Activity = {
  kind: ActivityKind;
  /** The runway end it is lined up to land on ("22L"), else null. */
  runway: string | null;
  /** Nautical miles to that runway's threshold, else null. */
  toThresholdNm: number | null;
  /** The code of the other airport nearby it is landing at or leaving, when passing. */
  elsewhere?: string | null;
  /** On the ground: rolling out, taxiing or parked. */
  onGround?: boolean;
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

/** Another airport near the scope's, whose traffic is not the scope's own. */
export type NeighbourField = {
  /** "LGW", or its ident where it has no IATA code. */
  code: string;
  /** A major airport, with airline traffic of its own. */
  major: boolean;
  lng: number;
  lat: number;
  runwayEnds: readonly RunwayEnd[];
};

export type ActivityContext = {
  /** The scope's airport. */
  origin: LngLat;
  fieldElevationFt: number;
  runwayEnds: readonly RunwayEnd[];
  /** Optional. The other airports in view, which have arrivals and departures of their own. */
  neighbours?: readonly NeighbourField[];
  /** Optional. The field is a major airport, where private aircraft seldom go. */
  major?: boolean;
  /** Optional. What aircraft whose routes have been looked up are doing here. */
  known?: ReadonlyMap<string, ActivityKind>;
  /**
   * Optional sea-level pressure, hPa. Broadcast altitude assumes
   * 1013.25 hPa; near the ground the difference decides whether an
   * aircraft is on the glide path.
   */
  qnhHpa?: number | null;
};

/** Slower than this, a broadcast rate is level flight with noise. */
const CLIMB_FPM = 300;
/** Under this an arrival has slowed for its approach. */
const SLOW_KT = 220;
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

/*
 * Whose traffic is it? Round a big city several airports share the sky,
 * and an aircraft climbing past one may well have left another. Each major
 * airport is asked how well the aircraft fits its own arrivals and
 * departures: by how high it is for its distance, and by whether it is
 * heading to or from there. Tuned on 288 flights with published routes
 * round eight busy airports.
 */

/** Typical heights for each mile out: a climb is steeper than an approach. */
const DEPARTURE_FT_PER_NM = 450;
const ARRIVAL_FT_PER_NM = 300;
/** How far from typical is ordinary, as a natural log (a factor of about 1.6). */
const HEIGHT_SPREAD = 0.45;
/** Departures fan out, and arrivals may pass the field and turn back to it. */
const DEPARTURE_SPREAD_DEG = 60;
const ARRIVAL_SPREAD_DEG = 90;
/** What turning all the way round adds to the distance flown. */
const TURN_NM = 20;
/** A neighbour has to fit this much better before it takes the aircraft. */
const NEIGHBOUR_MARGIN = 0.5;
const NEIGHBOUR_REACH_NM = 60;

/* An aircraft at a smaller field nearby: a light one low over it, or anyone on its glide path. */
const SMALL_FIELD_NM = 6;
const SMALL_FIELD_FT = 3_000;
const SMALL_FIELD_PATH_FT = 500;

/** Lower than this for each mile past the first few, it is not going to or from here. */
const LOWEST_FT_PER_NM = 110;
const LOWEST_FROM_NM = 5;
/** Steeper than this no airliner climbs or comes down, once clear of the field. */
const STEEPEST_FT_PER_NM = 750;
const STEEPEST_FROM_FT = 4_000;

/** This near the airport and this low, an aircraft is on its runways; they are rarely all level. */
const ON_FIELD_NM = 4;
const GROUND_FT = 75;

/** 1 hPa of pressure is about this much height near the ground. */
const FT_PER_HPA = 27.3;

/** A new answer shows after holding this long; the first sighting shows at once. */
export const ACTIVITY_HOLD_MS = 8_000;
const FINAL_HOLD_MS = 4_000;
/** A new aircraft's first reports are its roughest, so it is not held to them. */
const NEW_MS = 6_000;
/** A missing target's memory is kept this long, so a gap does not reset it. */
const FORGET_MS = 60_000;

/** An operator's flight: its three letters, then a number. */
const OPERATOR_CALLSIGN = /^[A-Z]{3}\d/;
/** Private jets under an operator's callsign, which use the smaller airports. */
const PRIVATE_OPERATORS: ReadonlySet<string> = new Set(
  "CNS EJA EJM GAJ GPD JRE JTL LXJ NJE TWY VJA VJT WUP XOJ".split(" "),
);

/** An airline's flight, as far as its callsign says: not a private aircraft's. */
function isAirliner(callsign: string | null): boolean {
  const cs = callsign?.trim().toUpperCase() ?? "";
  return OPERATOR_CALLSIGN.test(cs) && !PRIVATE_OPERATORS.has(cs.slice(0, 3));
}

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
 * Arriving, departing or passing, from one look at the aircraft: climbing
 * or descending, pointed at the field or away, and how close and low it
 * is. Climbing means leaving and descending means landing; level flight
 * is told by direction, and near the field by speed, since an arrival on
 * its downwind leg has slowed down and a departure is speeding up.
 */
export function coarseKind(t: ScopeTarget, ctx: ActivityContext): ActivityKind {
  const height = heightAboveFieldFt(t, ctx);
  const rate = t.verticalRateFpm ?? 0;
  const local = t.distanceNm < LOCAL_NM;
  const track = t.trackDeg;
  const known = track !== null && Number.isFinite(track);
  const toward = known && angleDiff(track, normalizeDeg(t.bearingDeg + 180)) < 90;
  const low = height !== null && height < LOW_ALTITUDE_FT;

  if (rate > CLIMB_FPM) return !toward || t.distanceNm < CLOSE_NM ? "departing" : "passing";
  if (rate < -CLIMB_FPM) return toward || local || !known ? "arriving" : "passing";
  if (!known || !local || !low) return "passing";
  const slow = t.groundSpeedKt !== null && t.groundSpeedKt < SLOW_KT;
  return toward || slow ? "arriving" : "departing";
}

/** How badly an aircraft fits a field's own arrivals or departures; lower is better. */
function misfit(
  t: ScopeTarget,
  field: { lat: number; lng: number },
  heightFt: number,
  kind: Exclude<ActivityKind, "passing">,
): number {
  const nm = Math.max(1, distanceNm(field.lat, field.lng, t.lat, t.lng));
  let off = 0;
  if (t.trackDeg !== null && Number.isFinite(t.trackDeg) && nm >= 2) {
    const out = bearingDeg(field.lat, field.lng, t.lat, t.lng);
    off = angleDiff(t.trackDeg, kind === "departing" ? out : normalizeDeg(out + 180));
  }
  // Pointed the wrong way it still has a turn to fly, or has flown one.
  const path = nm + (off / 180) * TURN_NM;
  const typical = 500 + path * (kind === "departing" ? DEPARTURE_FT_PER_NM : ARRIVAL_FT_PER_NM);
  const steep = Math.log(Math.max(100, heightFt) / typical) / HEIGHT_SPREAD;
  const turned = off / (kind === "departing" ? DEPARTURE_SPREAD_DEG : ARRIVAL_SPREAD_DEG);
  return steep * steep + turned * turned;
}

/** The other airport this aircraft is more likely using than the scope's own, else null. */
export function neighbourFor(
  t: ScopeTarget,
  ctx: ActivityContext,
  kind: Exclude<ActivityKind, "passing">,
): NeighbourField | null {
  const height = heightAboveFieldFt(t, ctx);
  if (!ctx.neighbours?.length || height === null) return null;
  const airliner = isAirliner(t.callsign);
  let best: NeighbourField | null = null;
  let least = misfit(t, { lat: ctx.origin[1], lng: ctx.origin[0] }, height, kind) - NEIGHBOUR_MARGIN;
  for (const field of ctx.neighbours) {
    const nm = distanceNm(field.lat, field.lng, t.lat, t.lng);
    if (nm > NEIGHBOUR_REACH_NM) continue;
    const final = kind === "arriving" ? finalFor(t, ctx, field.runwayEnds) : null;
    if (!field.major) {
      const onPath = final && Math.abs(height - GLIDE_FT_PER_NM * final.toThresholdNm) < SMALL_FIELD_PATH_FT;
      const overhead = !airliner && nm < SMALL_FIELD_NM && nm < t.distanceNm && height < SMALL_FIELD_FT;
      if (nm < SMALL_FIELD_NM && (onPath || overhead)) return field;
      continue;
    }
    if (final) return field;
    const cost = misfit(t, field, height, kind);
    if (cost >= least) continue;
    best = field;
    least = cost;
  }
  return best;
}

/** At a height nothing on its way to or from the field would have this far out. */
function wrongHeight(t: ScopeTarget, ctx: ActivityContext): boolean {
  const height = heightAboveFieldFt(t, ctx);
  if (height === null) return false;
  return (
    height < (t.distanceNm - LOWEST_FROM_NM) * LOWEST_FT_PER_NM ||
    height > t.distanceNm * STEEPEST_FT_PER_NM + STEEPEST_FROM_FT
  );
}

/** Low and close enough to have nowhere else to be going or coming from. */
function overField(t: ScopeTarget, ctx: ActivityContext): boolean {
  const height = heightAboveFieldFt(t, ctx);
  return t.distanceNm < SMALL_FIELD_NM && height !== null && height < SMALL_FIELD_FT;
}

/**
 * On the ground, by its own word (the feed gives exactly zero), or by its
 * height over the field: a jet rolling out may go on reporting itself
 * airborne for a while. That needs the day's pressure, without which a
 * jet hundreds of feet up can read as zero.
 */
function onGround(t: ScopeTarget, ctx: ActivityContext): boolean {
  if (t.altitudeFt === 0) return true;
  if (!ctx.qnhHpa || t.distanceNm > ON_FIELD_NM || (t.verticalRateFpm ?? 0) > CLIMB_FPM) return false;
  const height = heightAboveFieldFt(t, ctx);
  return height !== null && height < GROUND_FT;
}

/** What a flight between two airports is doing at this one; null for one that does both, or an end not known. */
export function kindForRoute(
  here: string,
  origin: string | null | undefined,
  destination: string | null | undefined,
): ActivityKind | null {
  if (!origin || !destination || origin === destination) return null;
  if (destination === here) return "arriving";
  return origin === here ? "departing" : "passing";
}

/** One look at one aircraft, with no memory. */
export function classifyActivity(t: ScopeTarget, ctx: ActivityContext): Activity {
  const final = finalFor(t, ctx);
  if (final) return { kind: "arriving", runway: final.runway, toThresholdNm: final.toThresholdNm };
  const passing: Activity = { kind: "passing", runway: null, toThresholdNm: null };
  const known = ctx.known?.get(t.id);
  if (known) return { ...passing, kind: known };
  const kind = coarseKind(t, ctx);
  if (kind === "passing" || (ctx.major && !isAirliner(t.callsign) && !overField(t, ctx))) return passing;
  const elsewhere = neighbourFor(t, ctx, kind);
  if (elsewhere) return { ...passing, elsewhere: elsewhere.code };
  return wrongHeight(t, ctx) ? passing : { kind, runway: null, toThresholdNm: null };
}

type Memory = {
  kind: ActivityKind;
  /** The neighbour it was last seen using, while passing. */
  elsewhere: string | null;
  /** A different answer waiting to be believed, and since when. */
  pendingKind: ActivityKind | null;
  pendingKindMs: number;
  runway: string | null;
  /** A different runway answer (null is "none") waiting, and since when; null when nothing waits. */
  pendingRunway: string | null;
  pendingRunwaySince: number | null;
  firstMs: number;
  seenMs: number;
};

export type ActivityState = { memory: Map<string, Memory> };

export function createActivityState(): ActivityState {
  return { memory: new Map() };
}

/**
 * Every target's activity at this sweep. A new aircraft's answers show at
 * once; after its first few seconds a different one has to hold (8 s for
 * the kind, 4 s for a runway) so a turn or a noisy rate does not flip its
 * colour.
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
        elsewhere: now.elsewhere ?? null,
        pendingKind: null,
        pendingKindMs: 0,
        runway: now.runway,
        pendingRunway: null,
        pendingRunwaySince: null,
        firstMs: atMs,
        seenMs: atMs,
      };
      state.memory.set(t.id, m);
    } else {
      m.seenMs = atMs;
      // Its route, or being lined up with a runway, is firm enough to show at once.
      const firm = now.runway !== null || ctx.known?.has(t.id) || atMs - m.firstMs < NEW_MS;
      if (now.kind === m.kind || firm) {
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
    if (now.kind === m.kind) m.elsewhere = now.elsewhere ?? null;
    const onShownRunway = m.runway !== null && m.runway === now.runway;
    out.set(t.id, {
      kind: m.kind,
      runway: m.kind === "arriving" ? m.runway : null,
      toThresholdNm: m.kind === "arriving" && onShownRunway ? now.toThresholdNm : null,
      elsewhere: m.kind === "passing" ? m.elsewhere : null,
      onGround: onGround(t, ctx),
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
