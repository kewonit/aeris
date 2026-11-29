import type { FlightState } from "@/lib/opensky";
import type { Snapshot } from "./flight-layer-constants";
import { angleDelta, lerpAngle, horizontalDistanceFromLngLat } from "./flight-math";

const MIN_DISPLAY_TRACK_DISTANCE_METERS = 15;
export const FLIGHT_RENDER_STALE_MS = 15_000;
/**
 * A poll can be late by this much and traffic still flies on along its
 * last move, so a slow answer never parks aircraft in mid air.
 */
export const MAX_FLIGHT_EXTRAPOLATION_MS = 12_000;
/** Aircraft on the ground turn often, so they glide on only this long. */
export const GROUND_EXTRAPOLATION_MS = 2_000;

/**
 * How far along its move from the previous snapshot to the current one
 * traffic is drawn, and whether it is still moving.
 *
 * A poll that arrives late leaves aircraft flying on along their last move,
 * at the same speed, for up to `maxExtrapolationMs`, rather than parked at
 * its end until the report lands. Reports are timed to when they arrive (see carryForward),
 * so the drawn traffic trails them by a poll and the next move carries on
 * from there at the same speed. While the page is inactive, traffic holds
 * at the current snapshot.
 */
export function getSafeInterpolationProgress(input: {
  elapsedMs: number;
  animDurationMs: number;
  pageActive: boolean;
  maxExtrapolationMs?: number;
}): { tPos: number; moving: boolean } {
  const elapsedMs = Number.isFinite(input.elapsedMs)
    ? Math.max(0, input.elapsedMs)
    : 0;
  const animDurationMs =
    Number.isFinite(input.animDurationMs) && input.animDurationMs > 0
      ? input.animDurationMs
      : 1;
  const maxExtrapolationMs = Math.max(
    0,
    input.maxExtrapolationMs ?? MAX_FLIGHT_EXTRAPOLATION_MS,
  );

  if (!input.pageActive) {
    return { tPos: 1, moving: false };
  }

  const end = 1 + maxExtrapolationMs / animDurationMs;
  const tPos = Math.min(elapsedMs / animDurationMs, end);
  return { tPos, moving: tPos < end };
}

export function normalizeBearing(bearing: number): number {
  return ((bearing % 360) + 360) % 360;
}

function bearingFromLngLat(
  previousPosition: { lng: number; lat: number },
  currentPosition: { lng: number; lat: number },
): number | null {
  // A degree of longitude shrinks with latitude, so scale it before taking
  // the angle. Without this a 125° track reads as 119° at 37° N.
  const midLatitude =
    ((previousPosition.lat + currentPosition.lat) / 2) * (Math.PI / 180);
  const dx =
    (((currentPosition.lng - previousPosition.lng + 540) % 360) - 180) *
    Math.cos(midLatitude);
  const dy = currentPosition.lat - previousPosition.lat;
  const distanceMeters = horizontalDistanceFromLngLat(
    previousPosition.lng,
    previousPosition.lat,
    currentPosition.lng,
    currentPosition.lat,
  );

  if (distanceMeters < MIN_DISPLAY_TRACK_DISTANCE_METERS) {
    return null;
  }

  return normalizeBearing((Math.atan2(dx, dy) * 180) / Math.PI);
}

export function resolveDisplayTrack(input: {
  reportedTrack?: number | null;
  /**
   * The track the nose holds to when there is no move to follow, standing
   * still or moving backwards: the eased one while reports are noise, so
   * one doesn't swing it (see isTrackNoisy). Defaults to the reported
   * track.
   */
  steadyTrack?: number | null;
  previousPosition?: { lng: number; lat: number } | null;
  currentPosition?: { lng: number; lat: number } | null;
}): number {
  const reportedTrack = Number.isFinite(input.reportedTrack)
    ? normalizeBearing(input.reportedTrack!)
    : null;
  const steadyTrack = Number.isFinite(input.steadyTrack)
    ? normalizeBearing(input.steadyTrack!)
    : reportedTrack;

  const motionTrack =
    input.previousPosition && input.currentPosition
      ? bearingFromLngLat(input.previousPosition, input.currentPosition)
      : null;

  if (motionTrack == null) {
    return steadyTrack ?? 0;
  }

  if (reportedTrack == null) {
    return motionTrack;
  }

  // The nose follows the drawn path, so it never crabs across it, but an
  // aircraft never flies backwards: a move more than a right angle off its
  // reported track is a correction, and the nose keeps to the track.
  if (Math.abs(angleDelta(reportedTrack, motionTrack)) > NOSE_FOLLOWS_MOVE_DEG) {
    return steadyTrack ?? reportedTrack;
  }

  return motionTrack;
}

/** A move this far off the reported track is a correction, not a course. */
const NOSE_FOLLOWS_MOVE_DEG = 90;
/** Airborne and at least this fast, an aircraft cannot move backwards. */
const BACKWARD_MOVE_MIN_SPEED_MPS = 30;
/** A move further than this off the reported track counts as backwards. */
const BACKWARD_MOVE_DEG = 120;

/**
 * Whether drawing a move from `from` to `to` would show a flying aircraft
 * going backwards, as a report carried forward too far and then corrected
 * would. Such a move is held instead, and the aircraft carries on from
 * where it is when the next report agrees with its track.
 */
export function isBackwardMove(
  from: { lng: number; lat: number },
  to: { lng: number; lat: number },
  flight: Pick<FlightState, "onGround" | "velocity" | "trueTrack">,
): boolean {
  if (
    flight.onGround ||
    flight.velocity == null ||
    !(flight.velocity >= BACKWARD_MOVE_MIN_SPEED_MPS) ||
    flight.trueTrack == null ||
    !Number.isFinite(flight.trueTrack)
  ) {
    return false;
  }
  const bearing = bearingFromLngLat(from, to);
  if (bearing == null) return false;
  return Math.abs(angleDelta(flight.trueTrack, bearing)) > BACKWARD_MOVE_DEG;
}

// ── Move timing ────────────────────────────────────────────────────────

/** How many recent poll intervals the move length is taken from. */
const MOVE_INTERVAL_HISTORY = 5;
/**
 * A poll this much sooner than usual was forced, by a change of area,
 * feed or view, or a reconnect. It is not a sign the feed got faster.
 */
const FORCED_POLL_SHARE = 0.6;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * How long the next move lasts, and the intervals to remember.
 *
 * Every aircraft is drawn a poll behind its reports, so each move must
 * last the usual interval between polls. A poll that arrives early, as a
 * forced one does, still starts a move that long: shortening it to the
 * early interval would squeeze a whole poll of flight into a second and
 * send aircraft racing ahead, then gliding back. Forced polls are also
 * kept out of the history, so a burst of them cannot drag the usual
 * interval down. The median shrugs off a single slow tick.
 *
 * Early polls that keep coming are the feed speeding up again, as after
 * a spell of slow answers: once a run of them adds up to a whole usual
 * interval, they join the history. A burst of forced polls comes within
 * a second or two and never does. `shortRun` carries that run from one
 * poll to the next.
 */
export function nextMoveDuration(
  intervals: number[],
  observedMs: number,
  limits: { minMs: number; maxMs: number },
  shortRun: number[] = [],
): { durationMs: number; intervals: number[]; shortRun: number[] } {
  const usual = intervals.length ? median(intervals) : null;
  const early = usual !== null && observedMs < usual * FORCED_POLL_SHARE;
  let next = intervals;
  let run: number[] = [];
  if (!early) {
    next = [...intervals, observedMs].slice(-MOVE_INTERVAL_HISTORY);
  } else {
    run = [...shortRun, observedMs];
    if (run.reduce((sum, ms) => sum + ms, 0) >= usual!) {
      next = [...intervals, ...run].slice(-MOVE_INTERVAL_HISTORY);
      run = [];
    }
  }
  const durationMs = Math.max(
    limits.minMs,
    Math.min(limits.maxMs, median(next)),
  );
  return { durationMs, intervals: next, shortRun: run };
}

// ── Heading ────────────────────────────────────────────────────────────

/**
 * When a report sets an aircraft on a new course, its nose turns onto the
 * new direction over about this long instead of snapping to it.
 */
export const HEADING_TURN_MS = 1_500;
/**
 * Slower than this in the air (m/s, about 10 kt), a track worked out from
 * the aircraft's speed over the ground is mostly noise.
 */
const NOISY_TRACK_MAX_SPEED_MPS = 5;

/**
 * Whether a flight's reported track is noise rather than its course: in
 * the air and hardly moving, as a hovering helicopter is. On the ground the
 * track is reported as such and holds when the aircraft stops.
 */
export function isTrackNoisy(
  flight: Pick<FlightState, "onGround" | "velocity">,
): boolean {
  if (flight.onGround) return false;
  return !(
    flight.velocity != null &&
    Number.isFinite(flight.velocity) &&
    flight.velocity >= NOISY_TRACK_MAX_SPEED_MPS
  );
}

function smoothStepUnit(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return clamped * clamped * (3 - 2 * clamped);
}

/**
 * Which way an aircraft points `elapsedMs` into its move from one snapshot
 * to the next. It points along the way it moves, so the nose never crabs
 * across the drawn path; at each new report it turns there from wherever
 * it was pointing, smoothly, rather than jumping.
 */
export function displayHeading(
  prev: Snapshot,
  curr: Snapshot,
  elapsedMs: number,
): number {
  // Checked against the track as reported: the eased one lags in a fast
  // turn, far enough that a move along the turn looked like flying
  // backwards and the nose was held sideways to it.
  const known = curr.trackKnown !== false;
  const reported = known ? (curr.reportedTrack ?? curr.track) : null;
  // With no move to follow, the nose holds the eased track only while the
  // reports are noise, as a hovering aircraft's are. Otherwise it takes
  // the report: after a real turn the eased track trails it for a minute.
  const course = resolveDisplayTrack({
    reportedTrack: reported,
    steadyTrack: known ? (curr.trackNoisy ? curr.track : reported) : null,
    previousPosition: prev,
    currentPosition: curr,
  });
  if (prev.heading === undefined) return course;
  return normalizeBearing(
    lerpAngle(prev.heading, course, smoothStepUnit(elapsedMs / HEADING_TURN_MS)),
  );
}

// ── Report timing ──────────────────────────────────────────────────────

/**
 * A report is carried forward at most this far. Some feeds answer with
 * positions 20 seconds old or more; flown on, they line up with the rest.
 */
export const MAX_REPORT_LEAD_MS = 30_000;
/** Recent polls kept per provider to find its quickest answer. */
const RECEIPT_HISTORY = 12;
const METERS_PER_DEGREE = 111_320;

/**
 * How long each provider's recent answers took to reach us, in ms, as our
 * clock less theirs. That holds both the network delay and any offset
 * between the clocks; only how far one answer lags the quickest counts, so
 * the offset cancels out.
 */
export type ReceiptDelays = Map<string, number[]>;

/** Notes when a poll's answer arrived, once for each provider in it. */
export function noteReceipt(
  delays: ReceiptDelays,
  flights: FlightState[],
  receivedAt: number,
): void {
  const seen = new Set<string>();
  for (const flight of flights) {
    const provenance = flight.provenance;
    if (!provenance || seen.has(provenance.positionProvider)) continue;
    seen.add(provenance.positionProvider);
    const recent = delays.get(provenance.positionProvider) ?? [];
    recent.push(receivedAt - provenance.responseTime);
    if (recent.length > RECEIPT_HISTORY) recent.shift();
    delays.set(provenance.positionProvider, recent);
  }
}

/**
 * How long before `receivedAt` a flight's reported position was true: its
 * age when the provider answered, plus however long that answer sat in a
 * cache before it reached us.
 *
 * @param maxLeadMs The most a report is carried forward. First person view
 *   passes no limit, so a stale report is placed when it was true, behind
 *   newer ones, rather than pulling the view back.
 */
export function reportLeadMs(
  flight: FlightState,
  receivedAt: number,
  delays: ReceiptDelays,
  maxLeadMs: number = MAX_REPORT_LEAD_MS,
): number {
  const provenance = flight.provenance;
  if (!provenance) return 0;
  const age =
    provenance.positionAgeSeconds !== null &&
    Number.isFinite(provenance.positionAgeSeconds)
      ? provenance.positionAgeSeconds * 1_000
      : 0;
  const recent = delays.get(provenance.positionProvider);
  const waited = recent?.length
    ? receivedAt - provenance.responseTime - Math.min(...recent)
    : 0;
  const lead = age + Math.max(0, waited);
  return Number.isFinite(lead) ? Math.min(maxLeadMs, Math.max(0, lead)) : 0;
}

/**
 * Where an aircraft is `leadMs` after its reported position, flying on
 * straight at its reported speed and climb; a negative lead gives where it
 * was that long before.
 *
 * Providers answer from caches and report positions of differing ages, so
 * two reports a poll apart can be 4 or 6 seconds of flight apart. Carried
 * forward to the moment each arrived, they are a poll's worth apart, and the
 * aircraft glides between them at its true speed instead of surging and
 * slowing with each report.
 */
export function carryForward(
  flight: FlightState,
  leadMs: number,
): { lng: number; lat: number; alt: number | null } | null {
  if (flight.longitude == null || flight.latitude == null) return null;
  const alt = Number.isFinite(flight.baroAltitude) ? flight.baroAltitude! : null;
  const seconds = leadMs / 1_000;
  const speed = flight.velocity;
  const track = flight.trueTrack;
  if (
    flight.onGround ||
    seconds === 0 ||
    !Number.isFinite(seconds) ||
    speed == null ||
    !Number.isFinite(speed) ||
    speed <= 0 ||
    track == null ||
    !Number.isFinite(track)
  ) {
    return { lng: flight.longitude, lat: flight.latitude, alt };
  }

  const radians = (track * Math.PI) / 180;
  const distance = speed * seconds;
  const cosLat = Math.max(Math.cos((flight.latitude * Math.PI) / 180), 1e-6);
  const climb = flight.verticalRate ?? flight.geomRate;
  return {
    lng: flight.longitude + (distance * Math.sin(radians)) / (METERS_PER_DEGREE * cosLat),
    lat: flight.latitude + (distance * Math.cos(radians)) / METERS_PER_DEGREE,
    alt:
      alt !== null && climb != null && Number.isFinite(climb)
        ? Math.max(0, alt + climb * seconds)
        : alt,
  };
}

// ── Discontinuities ────────────────────────────────────────────────────

/** A jump shorter than this is never treated as one. */
const JUMP_MIN_METERS = 3_000;
/** Speeds below this are rounded up when judging a jump. */
const JUMP_FLOOR_SPEED_MPS = 100;
/** How much faster than its speed a move must be to count as a jump. */
const JUMP_SPEED_FACTOR = 2.2;

/**
 * Whether getting from `from` to `to` in one move of `moveMs` is a jump no
 * aircraft could fly, as when a feed loses an aircraft and finds it again
 * kilometres on, or two feeds disagree. Such a move is not animated: the
 * aircraft starts again where it now is, rather than racing there.
 */
export function isDiscontinuity(
  from: { lng: number; lat: number },
  to: { lng: number; lat: number },
  moveMs: number,
  speedMps: number | null | undefined,
): boolean {
  const meters = horizontalDistanceFromLngLat(from.lng, from.lat, to.lng, to.lat);
  const seconds = Math.max(moveMs, 1_000) / 1_000;
  const speed =
    speedMps != null && Number.isFinite(speedMps) ? speedMps : 0;
  return (
    meters >
    Math.max(
      JUMP_MIN_METERS,
      JUMP_SPEED_FACTOR * Math.max(speed, JUMP_FLOOR_SPEED_MPS) * seconds,
    )
  );
}

// ── Flight Interpolation ───────────────────────────────────────────────

/** The signed change in longitude from `a` to `b`, the short way round. */
function lngDelta(a: number, b: number): number {
  return ((((b - a) % 360) + 540) % 360) - 180;
}

/** A longitude brought back between -180 and 180. */
function wrapLng(lng: number): number {
  return lng >= -180 && lng <= 180 ? lng : ((((lng + 180) % 360) + 360) % 360) - 180;
}

/**
 * The point `t` of the way from `prev` to `curr`, crossing the 180th
 * meridian the short way rather than all the way round the world.
 */
export function lerpSnapshot(
  prev: Snapshot,
  curr: Snapshot,
  t: number,
): { lng: number; lat: number; alt: number } {
  return {
    lng: wrapLng(prev.lng + lngDelta(prev.lng, curr.lng) * t),
    lat: prev.lat + (curr.lat - prev.lat) * t,
    alt: prev.alt + (curr.alt - prev.alt) * t,
  };
}

/** How far along its move an aircraft is drawn: on the ground, it stops sooner. */
function moveProgress(f: FlightState, tPos: number, animDuration: number): number {
  return f.onGround
    ? Math.min(tPos, 1 + GROUND_EXTRAPOLATION_MS / Math.max(animDuration, 1))
    : tPos;
}

export function computeInterpolatedFlights(
  currentFlights: FlightState[],
  prevSnapshots: Map<string, Snapshot>,
  currSnapshots: Map<string, Snapshot>,
  tPos: number,
  animDuration: number,
): FlightState[] {
  return currentFlights.map((f) => {
    if (f.longitude == null || f.latitude == null) return f;

    const curr = currSnapshots.get(f.icao24);
    if (!curr) return f;

    const prev = prevSnapshots.get(f.icao24);
    if (!prev) {
      return {
        ...f,
        longitude: curr.lng,
        latitude: curr.lat,
        baroAltitude: curr.alt,
        trueTrack: resolveDisplayTrack({
          reportedTrack: Number.isFinite(f.trueTrack)
            ? f.trueTrack!
            : curr.trackKnown === false
              ? null
              : curr.track,
        }),
      };
    }

    const at = lerpSnapshot(prev, curr, moveProgress(f, tPos, animDuration));
    return {
      ...f,
      longitude: at.lng,
      latitude: at.lat,
      baroAltitude: at.alt,
      trueTrack: displayHeading(prev, curr, tPos * animDuration),
    };
  });
}

/**
 * In-place position update for an existing interpolated array.
 *
 * Called on animation frames between data polls. Instead of creating new
 * FlightState objects with `{...f}`, this mutates the existing objects'
 * position fields directly. Combined with a stable array reference this
 * eliminates ~18K object allocations/sec and ~360K property copies/sec.
 *
 * `rawFlights` must be the SAME array that was used to create `out` via
 * `computeInterpolatedFlights` (i.e. `flightsRef.current` hasn't changed).
 * Elements where `out[i] === rawFlights[i]` are raw references (no
 * interpolation was needed) and are left untouched.
 */
export function updateInterpolatedInPlace(
  out: FlightState[],
  rawFlights: FlightState[],
  prevSnapshots: Map<string, Snapshot>,
  currSnapshots: Map<string, Snapshot>,
  tPos: number,
  animDuration: number,
): void {
  for (let i = 0; i < out.length; i++) {
    const o = out[i];
    const f = rawFlights[i];
    if (!o || !f) continue;

    // Skip raw references - these flights had no position or snapshot,
    // so computeInterpolatedFlights returned the raw object directly.
    // Mutating them would corrupt the source data.
    if (o === f) continue;

    const curr = currSnapshots.get(f.icao24);
    if (!curr) continue;

    const prev = prevSnapshots.get(f.icao24);
    if (!prev) {
      o.longitude = curr.lng;
      o.latitude = curr.lat;
      o.baroAltitude = curr.alt;
      o.trueTrack = resolveDisplayTrack({
        reportedTrack: Number.isFinite(f.trueTrack)
          ? f.trueTrack!
          : curr.trackKnown === false
            ? null
            : curr.track,
      });
      continue;
    }

    const at = lerpSnapshot(prev, curr, moveProgress(f, tPos, animDuration));
    o.longitude = at.lng;
    o.latitude = at.lat;
    o.baroAltitude = at.alt;
    o.trueTrack = displayHeading(prev, curr, tPos * animDuration);
  }
}
