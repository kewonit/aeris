import { newestPart } from "@/components/map/flight-interpolation";
import type { FlightState } from "@/lib/opensky-types";
import {
  createPathState,
  pathStateAt,
  type PathState,
} from "@/lib/trails/geometry/flight-path";
import { sampleFromFlight } from "@/lib/trails/geometry/trail-parts";
import type { TrailSample, TrailTrack } from "@/lib/trails/types";

import { emergencyKind, nextTrend } from "./format";
import { bearingDeg, distanceNm } from "./geo";
import type {
  LngLat,
  ScopePresetId,
  ScopeSettings,
  ScopeTarget,
  TargetStatus,
  VerticalTrend,
} from "./types";
import { wakeCategory } from "./wake";

/*
 * The scope's targets. A real scope moves every target once per update,
 * all to the same instant, then holds them until the next. So does this
 * one: on each sweep instant every aircraft is placed on its own reported
 * path (the same path the main map flies it along), and its numbers are
 * read from one real report, never blended between two.
 *
 * Terminal sweeps every second, like a STARS fusion display fed by
 * ADS-B, and so does the plain view; en route every 5 s, inside the 8 s
 * EUROCONTROL allows for 5 NM separation. A target with no report for
 * 15 s coasts; at 30 s it goes.
 */

export const SWEEP_MS: Record<ScopePresetId, number> = {
  plain: 1_000,
  terminal: 1_000,
  enroute: 5_000,
};

/** No report for this long: the target coasts (CST). */
export const COAST_AFTER_MS = 15_000;
/** No report for this long: the target is dropped. */
export const DROP_AFTER_MS = 30_000;

/** History dots are reports at least this far apart... */
export const HISTORY_SPACING_MS = 4_000;
/** ...and no older than this per dot asked for. */
export const HISTORY_MAX_AGE_PER_DOT_MS = 12_000;

/** Selected altitudes outside this are noise, not a selection. */
const MAX_SELECTED_ALT_FT = 60_000;

/** ADS-B emitter category A7, rotorcraft, in this repo's numbering (A1–A7 → 2–8). */
const ROTORCRAFT_CATEGORY = 8;
/** An ICAO Doc 8643 description for a helicopter: H, engine count, engine type (H2T). */
const HELICOPTER_DESCRIPTION = /^H[1-8C][PTJE]$/;

const FT_PER_M = 1 / 0.3048;
const KT_PER_MPS = 1 / 0.514444;
const FPM_PER_MPS = 1 / 0.00508;

/* ── Sweep clock ─────────────────────────────────────────────────────── */

export type SweepState = { index: number; atMs: number };

/**
 * The sweep the playback clock is in. It fires once each time the clock
 * enters a new period (several missed periods fire once), never for a
 * clock that runs back, and afresh when the period changes.
 */
export function advanceSweep(
  prev: SweepState | null,
  playbackMs: number,
  periodMs: number,
): { state: SweepState; fired: boolean } {
  if (!Number.isFinite(playbackMs) || !(periodMs > 0)) {
    return { state: prev ?? { index: -1, atMs: -1 }, fired: false };
  }
  const index = Math.floor(playbackMs / periodMs);
  const state = { index, atMs: index * periodMs };
  // A sweep state always sits on its period's grid; off it, the period
  // has changed since.
  if (!prev || prev.atMs !== prev.index * periodMs) {
    return { state, fired: true };
  }
  if (index > prev.index) return { state, fired: true };
  return { state: prev, fired: false };
}

/* ── Track table ─────────────────────────────────────────────────────── */

type TrackEntry = {
  /** The newest report from the feed. */
  flight: FlightState;
  /** That report alone, as a path, for an aircraft the trails lack. */
  own: readonly TrailSample[];
  /** The newest report's time, on the providers' clock. */
  lastSeenMs: number;
  trend: VerticalTrend;
};

export type TrackTable = {
  readonly tracks: Map<string, TrackEntry>;
  /** Where pathStateAt writes, so placing targets allocates nothing. */
  readonly scratch: PathState;
};

export function createTrackTable(): TrackTable {
  return { tracks: new Map(), scratch: createPathState() };
}

function trackId(icao24: string): string {
  return icao24.trim().toLowerCase();
}

/**
 * Takes in a poll. Aircraft are added or updated, never removed: an
 * aircraft missing from one poll coasts and ages out in buildTargets. An
 * older report never replaces a newer one.
 */
export function ingestPoll(
  table: TrackTable,
  flights: readonly FlightState[],
): void {
  for (const flight of flights) {
    const sample = sampleFromFlight(flight);
    if (!sample) continue;
    const id = trackId(flight.icao24);
    const entry = table.tracks.get(id);
    if (entry && sample.t < entry.lastSeenMs) continue;
    table.tracks.set(id, {
      flight,
      own: [sample],
      lastSeenMs: sample.t,
      trend: entry?.trend ?? 0,
    });
  }
}

/** Index of the last sample at or before `t`; -1 before the first. */
function indexAtOrBefore(samples: readonly TrailSample[], t: number): number {
  let low = 0;
  let high = samples.length - 1;
  if (samples.length === 0 || t < samples[0].t) return -1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (samples[middle].t <= t) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * Reported positions behind a target, newest first: from the newest
 * report at or before `tMs`, each at least 4 s older than the last kept,
 * no older than 12 s per dot asked for. Never past the start of the part,
 * or past a sample that follows an unwatched gap, so history never
 * bridges a stretch nobody saw.
 */
export function historyDots(
  part: readonly TrailSample[],
  tMs: number,
  count: number,
): LngLat[] {
  const dots: LngLat[] = [];
  if (!(count > 0)) return dots;
  const maxAgeMs = count * HISTORY_MAX_AGE_PER_DOT_MS;
  let lastKept = Number.POSITIVE_INFINITY;
  for (let index = indexAtOrBefore(part, tMs); index >= 0; index -= 1) {
    const sample = part[index];
    if (tMs - sample.t > maxAgeMs) break;
    if (lastKept - sample.t >= HISTORY_SPACING_MS) {
      dots.push([sample.lng, sample.lat]);
      lastKept = sample.t;
      if (dots.length >= count) break;
    }
    if (sample.afterGap) break;
  }
  return dots;
}

/* ── Targets ─────────────────────────────────────────────────────────── */

/** The numbers of one real report, in the scope's units. */
type Reading = {
  altitudeFt: number | null;
  verticalRateFpm: number | null;
  groundSpeedKt: number | null;
  trackDeg: number | null;
  onGround: boolean;
};

function finiteOrNull(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) ? value : null;
}

function scaled(value: number | null, factor: number): number | null {
  return value === null ? null : value * factor;
}

function readFlight(flight: FlightState): Reading {
  return {
    altitudeFt: scaled(finiteOrNull(flight.baroAltitude), FT_PER_M),
    verticalRateFpm: scaled(
      finiteOrNull(flight.verticalRate) ?? finiteOrNull(flight.geomRate),
      FPM_PER_MPS,
    ),
    groundSpeedKt: scaled(finiteOrNull(flight.velocity), KT_PER_MPS),
    trackDeg: finiteOrNull(flight.trueTrack),
    onGround: flight.onGround,
  };
}

function readSample(sample: TrailSample): Reading {
  return {
    altitudeFt: scaled(finiteOrNull(sample.alt), FT_PER_M),
    verticalRateFpm: scaled(finiteOrNull(sample.climb), FPM_PER_MPS),
    groundSpeedKt: scaled(finiteOrNull(sample.speed), KT_PER_MPS),
    trackDeg: finiteOrNull(sample.track),
    onGround: sample.onGround,
  };
}

function selectedAltitude(flight: FlightState): number | null {
  for (const value of [flight.navAltitudeMcp, flight.navAltitudeFms]) {
    if (value != null && value > 0 && value <= MAX_SELECTED_ALT_FT) return value;
  }
  return null;
}

function text(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * A helicopter by its broadcast emitter category, or by a type
 * description in ICAO's short form. Feeds that describe the type by name
 * ("ROBINSON R-44") never match the short form, so names that merely
 * start with H are not taken for one.
 */
function isRotorcraft(flight: FlightState): boolean {
  if (flight.category === ROTORCRAFT_CATEGORY) return true;
  const description = text(flight.typeDescription)?.toUpperCase();
  return description !== undefined && HELICOPTER_DESCRIPTION.test(description);
}

/**
 * The path a target is placed on: its trail's newest part, unless that
 * ended so long before the newest report that the two are different
 * stretches of flight; then the report alone.
 */
function pathFor(
  entry: TrackEntry,
  trail: TrailTrack | undefined,
): readonly TrailSample[] {
  const part = newestPart(trail);
  if (!part) return entry.own;
  return entry.lastSeenMs - part[part.length - 1].t > DROP_AFTER_MS
    ? entry.own
    : part;
}

/**
 * Every target at the sweep instant `tMs`, in id order. Aircraft on the
 * ground and beyond `maxRangeNm` are left out; those outside the altitude
 * filter come back marked `filtered`. Aircraft with no report for 30 s
 * are dropped from the table.
 */
export function buildTargets(
  table: TrackTable,
  trails: ReadonlyMap<string, TrailTrack>,
  tMs: number,
  ctx: { centre: LngLat; settings: ScopeSettings; maxRangeNm: number },
): ScopeTarget[] {
  const targets: ScopeTarget[] = [];
  if (!Number.isFinite(tMs)) return targets;
  const [centreLng, centreLat] = ctx.centre;
  const { altFilter, history } = ctx.settings;
  // In id order, whatever order the feed lists them in.
  const entries = [...table.tracks].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );

  for (const [id, entry] of entries) {
    const { flight } = entry;
    const part = pathFor(entry, trails.get(id));
    const first = part[0];

    let lng: number;
    let lat: number;
    let status: TargetStatus;
    let positionAgeMs: number;
    let reading: Reading;
    let pathOnGround: boolean;

    if (tMs < first.t) {
      // Seen only after the sweep instant: held at its first report, not
      // run back along its track to where it might have been.
      lng = first.lng;
      lat = first.lat;
      pathOnGround = first.onGround;
      status = "new";
      positionAgeMs = 0;
      reading =
        entry.lastSeenMs === first.t ? readFlight(flight) : readSample(first);
    } else {
      const state = pathStateAt(part, tMs, table.scratch);
      if (!state) continue;
      lng = state.lng;
      lat = state.lat;
      pathOnGround = state.onGround;
      const index = indexAtOrBefore(part, tMs);
      const sample = part[index];
      // The newest report at or before the sweep: the feed's own when it
      // is that, else the trail's sample.
      const fromFlight =
        entry.lastSeenMs <= tMs && entry.lastSeenMs >= sample.t;
      reading = fromFlight ? readFlight(flight) : readSample(sample);
      positionAgeMs = tMs - (fromFlight ? entry.lastSeenMs : sample.t);
      status = index < part.length - 1 ? "tracked" : "extrapolated";
      if (positionAgeMs > DROP_AFTER_MS) {
        // Gone, unless a later report shows it was only a gap.
        const later =
          entry.lastSeenMs > tMs || part[part.length - 1].t > tMs;
        if (!later) table.tracks.delete(id);
        continue;
      }
      if (positionAgeMs > COAST_AFTER_MS) status = "coast";
    }

    entry.trend = nextTrend(entry.trend, reading.verticalRateFpm);
    // The path counts zero as the ground; an aircraft reporting itself
    // airborne below the standard datum (a high-pressure day) is not landed.
    const belowDatum = reading.altitudeFt !== null && reading.altitudeFt < 0;
    if (reading.onGround || (pathOnGround && !belowDatum)) continue;

    const distance = distanceNm(centreLat, centreLng, lat, lng);
    if (!(distance <= ctx.maxRangeNm)) continue;

    const altitudeHundreds =
      reading.altitudeFt === null ? null : Math.round(reading.altitudeFt / 100);
    // A low limit of 0 is the floor of the scale: on a high-pressure day
    // short-final traffic reads below zero and still shows.
    const filtered =
      altitudeHundreds !== null &&
      ((altFilter.lo > 0 && altitudeHundreds < altFilter.lo) || altitudeHundreds > altFilter.hi);

    const squawk = text(flight.squawk);
    const typeCode = text(flight.typeCode)?.toUpperCase() ?? null;
    targets.push({
      id,
      callsign: text(flight.callsign),
      registration: text(flight.registration),
      lng,
      lat,
      altitudeFt: reading.altitudeFt,
      verticalRateFpm: reading.verticalRateFpm,
      trend: entry.trend,
      groundSpeedKt: reading.groundSpeedKt,
      trackDeg: reading.trackDeg,
      squawk,
      typeCode,
      wake: wakeCategory(typeCode, flight.category),
      emergency: emergencyKind(squawk, flight.emergencyStatus),
      ident: flight.spiFlag === true,
      vfr: squawk === "1200" || squawk === "7000",
      rotorcraft: isRotorcraft(flight),
      selectedAltFt: selectedAltitude(flight),
      source: flight.positionSource ?? null,
      status,
      positionAgeMs,
      filtered,
      distanceNm: distance,
      bearingDeg: bearingDeg(centreLat, centreLng, lat, lng),
      history: status === "new" ? [] : historyDots(part, tMs, history),
    });
  }
  return targets;
}
