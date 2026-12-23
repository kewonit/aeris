import type { FlightState } from "@/lib/opensky";
import {
  createPathState,
  pathStateAt,
  type PathState,
} from "@/lib/trails/geometry/flight-path";
import { sampleFromFlight } from "@/lib/trails/geometry/trail-parts";
import type { TrailSample, TrailTrack } from "@/lib/trails/types";

import { angleDelta } from "./flight-math";

/**
 * Where traffic is drawn: each aircraft on the path through its reports
 * (see flight-path), at the moment the playback clock gives, so it moves
 * exactly as its reports say it flew, and its trail is the same path.
 */

/**
 * A tab left hidden this long has traffic fade back in on its return,
 * rather than glide in from where it was left.
 */
export const FLIGHT_RENDER_STALE_MS = 15_000;

const METERS_PER_DEGREE = 111_320;
/**
 * When a new report changes the path under an aircraft, as when it was
 * flown on past a late report, the difference fades out. It fades slowly
 * enough that the aircraft goes no more than this share faster or slower,
 * or off its path...
 */
const CORRECTION_SPEED_SHARE = 0.15;
/** ...over at least this long, and at most this long... */
const CORRECTION_MIN_MS = 2_000;
const CORRECTION_MAX_MS = 20_000;
/**
 * ...stretching to this share for a large difference. One that would need
 * more is too far to fly: the aircraft is placed afresh.
 */
const CORRECTION_MAX_SPEED_SHARE = 0.3;
/** Speeds below this are rounded up when timing a correction. */
const CORRECTION_FLOOR_SPEED_MPS = 30;
/** A difference this small is not worth a correction. */
const IGNORE_METERS = 0.5;
/** Further than this, the aircraft is placed afresh rather than flown there. */
const TELEPORT_ALTITUDE_METERS = 1_500;

export function normalizeBearing(bearing: number): number {
  return ((bearing % 360) + 360) % 360;
}

/**
 * The gap between where an aircraft is drawn and its path, which closes
 * smoothly: it starts with the aircraft's own position and velocity, so
 * the aircraft neither jumps nor lurches when its path changes under it,
 * and ends on the path, moving with it.
 */
type Correction = {
  /** Metres east, north and up from the path to the drawn aircraft... */
  east: number;
  north: number;
  alt: number;
  /** ...and how much faster it moves each way, in metres per second. */
  vEast: number;
  vNorth: number;
  vAlt: number;
  /** Degrees from the path's heading to the drawn one. */
  heading: number;
  /** The playback time it began, and how long it takes to close. */
  at: number;
  durationMs: number;
};

/**
 * A correction's share of its starting gap and of its starting velocity
 * gap still showing, and its pace, `time` into the playback: a cubic that
 * starts at the gap with the aircraft's velocity and ends at nothing,
 * standing still.
 */
type CorrectionNow = {
  east: number;
  north: number;
  alt: number;
  vEast: number;
  vNorth: number;
  vAlt: number;
  heading: number;
};

function correctionAt(
  correction: Correction | null,
  time: number,
  out: CorrectionNow,
): boolean {
  if (!correction) return false;
  const seconds = correction.durationMs / 1_000;
  const s = (time - correction.at) / correction.durationMs;
  if (!(s < 1)) return false;
  const u = Math.max(0, s);
  const u2 = u * u;
  const u3 = u2 * u;
  // Hermite basis: position gap fades by h00, velocity gap by h10.
  const h00 = 2 * u3 - 3 * u2 + 1;
  const h10 = (u3 - 2 * u2 + u) * seconds;
  const d00 = (6 * u2 - 6 * u) / seconds;
  const d10 = 3 * u2 - 4 * u + 1;
  out.east = h00 * correction.east + h10 * correction.vEast;
  out.north = h00 * correction.north + h10 * correction.vNorth;
  out.alt = h00 * correction.alt + h10 * correction.vAlt;
  out.vEast = d00 * correction.east + d10 * correction.vEast;
  out.vNorth = d00 * correction.north + d10 * correction.vNorth;
  out.vAlt = d00 * correction.alt + d10 * correction.vAlt;
  out.heading = h00 * correction.heading;
  return true;
}

function createCorrectionNow(): CorrectionNow {
  return { east: 0, north: 0, alt: 0, vEast: 0, vNorth: 0, vAlt: 0, heading: 0 };
}

/** A path state's velocity east, north and up, in metres per second. */
function velocityOf(state: PathState): [number, number, number] {
  if (state.heading === null) return [0, 0, state.climb];
  const radians = (state.heading * Math.PI) / 180;
  return [
    state.speed * Math.sin(radians),
    state.speed * Math.cos(radians),
    state.climb,
  ];
}

type AircraftMotion = {
  /** The samples the aircraft was last placed on. */
  part: readonly TrailSample[];
  correction: Correction | null;
  /** The last direction it moved in, held while it stands still. */
  heading: number | null;
  /** Where it is drawn, and how it moves there. */
  state: PathState;
};

function metersPerLng(lat: number): number {
  return METERS_PER_DEGREE * Math.max(Math.cos((lat * Math.PI) / 180), 1e-6);
}

const NO_SAMPLES: readonly TrailSample[] = [];
/** Each report's own one-sample path, kept while the report is current. */
const reportedParts = new WeakMap<FlightState, readonly TrailSample[]>();

/**
 * The path a report alone gives: back along its track before it and on
 * after it. The trail store takes in a report a moment after the map
 * does, so a new aircraft is drawn here until its trail has it, exactly
 * where the trail will put it.
 */
function reportedPart(flight: FlightState): readonly TrailSample[] {
  let part = reportedParts.get(flight);
  if (!part) {
    const sample = sampleFromFlight(flight);
    part = sample ? [sample] : NO_SAMPLES;
    reportedParts.set(flight, part);
  }
  return part;
}

/** The newest stretch of a trail, which the aircraft is flying. */
export function newestPart(
  track: TrailTrack | undefined,
): readonly TrailSample[] | null {
  const parts = track?.parts;
  const part = track?.flown ?? parts?.[parts.length - 1];
  return part && part.length > 0 ? part : null;
}

/** Where each aircraft is drawn, carried from frame to frame. */
export function createTrafficMotion() {
  const aircraft = new Map<string, AircraftMotion>();
  const before = createPathState();
  const after = createPathState();

  const held = createCorrectionNow();

  /**
   * The correction that keeps an aircraft where it is drawn, moving as it
   * was, when the path under it changes from `from` to `to`, at playback
   * time `time`; null when the change is too small to see, or too large to
   * fly, where the aircraft is simply placed afresh.
   */
  function correctionFor(
    motion: AircraftMotion,
    from: readonly TrailSample[],
    to: readonly TrailSample[],
    time: number,
  ): Correction | null {
    const was = pathStateAt(from, time, before);
    const now = pathStateAt(to, time, after);
    if (!was || !now) return null;
    const holding = correctionAt(motion.correction, time, held);
    const [wasEast, wasNorth, wasUp] = velocityOf(was);
    const [nowEast, nowNorth, nowUp] = velocityOf(now);
    const east =
      (((((was.lng - now.lng) % 360) + 540) % 360) - 180) *
        metersPerLng(now.lat) +
      (holding ? held.east : 0);
    const north =
      (was.lat - now.lat) * METERS_PER_DEGREE + (holding ? held.north : 0);
    const alt =
      (was.alt !== null && now.alt !== null ? was.alt - now.alt : 0) +
      (holding ? held.alt : 0);
    const heading =
      (was.heading !== null && now.heading !== null
        ? angleDelta(now.heading, was.heading)
        : 0) + (holding ? held.heading : 0);
    const vEast = wasEast - nowEast + (holding ? held.vEast : 0);
    const vNorth = wasNorth - nowNorth + (holding ? held.vNorth : 0);
    const vAlt = wasUp - nowUp + (holding ? held.vAlt : 0);
    const distance = Math.hypot(east, north);
    if (Math.abs(alt) > TELEPORT_ALTITUDE_METERS) return null;
    if (
      distance < IGNORE_METERS &&
      Math.abs(alt) < IGNORE_METERS &&
      Math.abs(heading) < 0.5 &&
      Math.hypot(vEast, vNorth) < 0.1
    ) {
      return null;
    }
    // The gap closes at about 1.5 times its average pace at most, so this
    // keeps that pace within a share of the aircraft's speed.
    const speed = Math.max(now.speed, CORRECTION_FLOOR_SPEED_MPS);
    const spread = Math.max(distance, Math.abs(alt));
    const durationMs =
      (1.5 * spread * 1_000) / (CORRECTION_SPEED_SHARE * speed);
    if (
      (1.5 * distance * 1_000) / CORRECTION_MAX_MS >
      CORRECTION_MAX_SPEED_SHARE * speed
    ) {
      return null;
    }
    return {
      east,
      north,
      alt,
      vEast,
      vNorth,
      vAlt,
      heading,
      at: time,
      durationMs: Math.min(
        CORRECTION_MAX_MS,
        Math.max(CORRECTION_MIN_MS, durationMs),
      ),
    };
  }

  /**
   * Places an aircraft on `part` at playback time `time` and returns where
   * it is drawn, or null when the part says nothing.
   */
  function place(
    icao24: string,
    part: readonly TrailSample[],
    time: number,
  ): PathState | null {
    let motion = aircraft.get(icao24);
    if (motion && motion.part !== part) {
      motion.correction = correctionFor(motion, motion.part, part, time);
      motion.part = part;
    }
    if (!motion) {
      motion = {
        part,
        correction: null,
        heading: null,
        state: createPathState(),
      };
      aircraft.set(icao24, motion);
    }

    const state = pathStateAt(part, time, motion.state);
    if (!state) return null;

    if (correctionAt(motion.correction, time, held)) {
      state.lng += held.east / metersPerLng(state.lat);
      state.lat += held.north / METERS_PER_DEGREE;
      if (state.alt !== null) {
        state.alt = Math.max(0, state.alt + held.alt);
        state.climb += held.vAlt;
      }
      if (state.heading !== null) {
        // The aircraft moves, and points, along its path plus the gap's
        // own closing velocity.
        const [east, north] = velocityOf(state);
        const vEast = east + held.vEast;
        const vNorth = north + held.vNorth;
        state.speed = Math.hypot(vEast, vNorth);
        state.heading = normalizeBearing(
          (Math.atan2(vEast, vNorth) * 180) / Math.PI,
        );
      }
    } else if (motion.correction) {
      motion.correction = null;
    }

    if (state.heading === null) state.heading = motion.heading;
    else motion.heading = state.heading;
    return state;
  }

  /** How an aircraft is drawn moving, as last placed. */
  function stateOf(icao24: string): PathState | null {
    return aircraft.get(icao24)?.state ?? null;
  }

  /** Forgets aircraft no longer reported. */
  function retain(icao24s: Set<string>): void {
    for (const icao24 of aircraft.keys()) {
      if (!icao24s.has(icao24)) aircraft.delete(icao24);
    }
  }

  return { place, stateOf, retain };
}

export type TrafficMotion = ReturnType<typeof createTrafficMotion>;

/**
 * Objects to draw each reported aircraft with, moved every frame by
 * placeTraffic. An aircraft without a position is passed through as it is.
 */
export function createDrawnFlights(reported: FlightState[]): FlightState[] {
  return reported.map((flight) =>
    flight.longitude == null || flight.latitude == null ? flight : { ...flight },
  );
}

/**
 * Moves each drawn aircraft to where it is at playback time `time` on its
 * trail's newest part, or, with no trail yet, on its report's own path.
 *
 * `drawn` must come from createDrawnFlights(`reported`); objects passed
 * through unchanged are never written to.
 */
export function placeTraffic(
  drawn: FlightState[],
  reported: FlightState[],
  tracks: Map<string, TrailTrack>,
  time: number,
  motion: TrafficMotion,
): void {
  for (let index = 0; index < drawn.length; index += 1) {
    const out = drawn[index];
    const flight = reported[index];
    if (!out || !flight || out === flight) continue;

    const part =
      newestPart(tracks.get(flight.icao24)) ?? reportedPart(flight);
    const state =
      part.length > 0 ? motion.place(flight.icao24, part, time) : null;
    if (!state) {
      out.longitude = flight.longitude;
      out.latitude = flight.latitude;
      out.baroAltitude = flight.baroAltitude;
      out.trueTrack = flight.trueTrack;
      out.onGround = flight.onGround;
      continue;
    }
    out.longitude = state.lng;
    out.latitude = state.lat;
    out.baroAltitude = state.alt ?? flight.baroAltitude;
    out.trueTrack = state.heading ?? flight.trueTrack;
    out.onGround = state.onGround;
  }
}
