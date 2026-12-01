import type { TrailSample } from "../types";

/**
 * The path an aircraft flies through its reports, shared by the aircraft
 * and its trail so the two can never part.
 *
 * Between two reports the path is a cubic Hermite curve: it leaves each
 * report along the reported track at the reported ground speed, so speed
 * and direction carry on smoothly through every report rather than
 * kinking or surging there, and a turn is drawn as the arc it was. A
 * segment depends on its two reports alone, so a new report never moves
 * any part of the path already flown.
 *
 * Past the newest report the aircraft flies on as a real one would: in a
 * coordinated turn that eases out, holding its climb, landing and braking
 * if it reaches the ground, never turning faster than its speed allows.
 */

const METERS_PER_DEGREE = 111_320;
const RADIANS = Math.PI / 180;
const KNOTS_PER_MPS = 1.943_844;

/** Slower than this, a reported track says little about the way ahead. */
const TRACK_TRUST_MIN_SPEED_MPS = 5;
/** A track further than this off the way the aircraft went is stale. */
const TRACK_TRUST_MAX_OFF_COS = Math.cos(60 * RADIANS);
/**
 * Each end of a segment leaves at the reported speed, held within these
 * shares of the straight distance so a noisy speed cannot loop the curve
 * or bunch it up.
 */
const TANGENT_MIN_SHARE = 0.75;
const TANGENT_MAX_SHARE = 1.33;
/**
 * Closer than this, or slower than this at both ends, the aircraft is all
 * but standing still: it moves in a straight line and keeps pointing the
 * way it last moved, rather than turning with the scatter of positions. A
 * hovering helicopter's positions scatter by metres each report.
 */
const STILL_METERS = 3;
const STILL_SPEED_MPS = 3;
const HOVER_SPEED_MPS = 5;
/**
 * Heights this close are one level, stepped only by altitude coding (25 ft
 * at best): the segment eases between them rather than bobbing to a climb.
 */
const LEVEL_METERS = 15;

/**
 * Dead reckoning stops this long after the newest report, holding still.
 * The feed drops an aircraft 60 s after its last position, and it is drawn
 * up to 15 s behind, so an aircraft still listed is always flying on.
 */
export const MAX_EXTRAPOLATION_MS = 90_000;
const EXTRAPOLATION_STEP_S = 0.5;
/** A turn flown on past the newest report eases out over about this long. */
const TURN_FADE_S = 10;
/** A climb or descent flown on holds this long, then levels off... */
const CLIMB_HOLD_S = 15;
/** ...at this vertical deceleration, gentler than any autopilot capture. */
const LEVEL_OFF_MPS2 = 0.5;
/** Descending below this, the aircraft is landing and does not level off. */
const LANDING_BELOW_METERS = 600;
/** A landed aircraft brakes at about an airliner's rate... */
const ROLLOUT_DECELERATION_MPS2 = 1.3;
/** ...to taxiing speed. */
const TAXI_SPEED_MPS = 8;
/** An aircraft on the ground with no newer report rolls to a stop. */
const GROUND_DECELERATION_MPS2 = 1.5;
/** Slower than this an aircraft is standing still and keeps its heading. */
const STANDING_SPEED_MPS = 0.5;

/**
 * Trail vertices along a curved segment are at most this far apart; at an
 * airliner's tightest turn radius a chord this long strays under 2 m from
 * the arc.
 */
const CURVE_STEP_METERS = 250;
const MAX_CURVE_STEPS = 16;
/** A segment whose ends both run within this of its chord is straight. */
const STRAIGHT_COS = Math.cos(1 * RADIANS);
/** A height curve bending further than this from straight gets vertices. */
const HEIGHT_BEND_METERS = 5;

/**
 * The fastest a civil aircraft turns at a ground speed, in degrees per
 * second: 30° of bank, a margin over the 25° airliners use, so a cruising
 * airliner turns at no more than about 1.4°/s and an approaching one about
 * 4.5°/s; light aircraft and helicopters at no more than 6°/s.
 */
export function maxTurnRateDegS(speedMps: number): number {
  const knots = Math.max(speedMps, 0) * KNOTS_PER_MPS;
  return Math.min(6, 630 / Math.max(knots, 1));
}

/** Where an aircraft is on its path at a moment, and how it is moving. */
export type PathState = {
  lng: number;
  lat: number;
  /** Barometric altitude in metres, or null when none is known. */
  alt: number | null;
  /** Direction of travel in degrees, or null while standing still. */
  heading: number | null;
  /** Ground speed in metres per second. */
  speed: number;
  /** Climb rate in metres per second. */
  climb: number;
  /** Degrees per second, positive turning right. */
  turnRate: number;
  onGround: boolean;
  /** True past the newest report or before the first, where it is guessed. */
  extrapolating: boolean;
};

export function createPathState(): PathState {
  return {
    lng: 0,
    lat: 0,
    alt: null,
    heading: null,
    speed: 0,
    climb: 0,
    turnRate: 0,
    onGround: false,
    extrapolating: false,
  };
}

function finite(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function wrapDegrees(degrees: number): number {
  return ((degrees % 360) + 360) % 360;
}

/** The signed turn from `a` to `b` degrees, the short way round. */
function angleDelta(a: number, b: number): number {
  return ((((b - a) % 360) + 540) % 360) - 180;
}

/** The signed change in longitude from `a` to `b`, the short way round. */
const lngDelta = angleDelta;

function wrapLng(lng: number): number {
  return lng >= -180 && lng <= 180
    ? lng
    : ((((lng + 180) % 360) + 360) % 360) - 180;
}

function metersPerLng(lat: number): number {
  return METERS_PER_DEGREE * Math.max(Math.cos(lat * RADIANS), 1e-6);
}

// ── Segments ────────────────────────────────────────────────────────────

type Segment = {
  a: TrailSample;
  b: TrailSample;
  /** All but standing still, so the move says nothing of its heading. */
  still: boolean;
  /** Seconds from a to b. */
  seconds: number;
  /** Metres per degree of longitude at a, the segment's own frame. */
  kx: number;
  /** b, in metres east and north of a. */
  bx: number;
  by: number;
  /** Tangents at a and b, in metres over the segment. */
  m0x: number;
  m0y: number;
  m1x: number;
  m1y: number;
  /** Heights at a and b, and their tangents in metres over the segment. */
  alt0: number | null;
  alt1: number | null;
  r0: number;
  r1: number;
};

/** A reusable segment, so placing traffic allocates nothing per frame. */
const scratchSegment: Segment = {
  a: null as unknown as TrailSample,
  b: null as unknown as TrailSample,
  still: false,
  seconds: 1,
  kx: METERS_PER_DEGREE,
  bx: 0,
  by: 0,
  m0x: 0,
  m0y: 0,
  m1x: 0,
  m1y: 0,
  alt0: null,
  alt1: null,
  r0: 0,
  r1: 0,
};

/**
 * Which way an end of a segment leaves: along its reported track, unless
 * that is missing, too slow to mean anything, or far off the way the
 * aircraft actually went; then along `fallback`, or the chord.
 */
function endDirection(
  sample: TrailSample,
  cx: number,
  cy: number,
  fallback: [number, number] | null,
): [number, number] {
  const track = sample.track;
  if (
    finite(track) &&
    !(finite(sample.speed) && sample.speed < TRACK_TRUST_MIN_SPEED_MPS)
  ) {
    const dx = Math.sin(track * RADIANS);
    const dy = Math.cos(track * RADIANS);
    if (dx * cx + dy * cy >= TRACK_TRUST_MAX_OFF_COS) return [dx, dy];
  }
  if (fallback && fallback[0] * cx + fallback[1] * cy >= TRACK_TRUST_MAX_OFF_COS) {
    return fallback;
  }
  return [cx, cy];
}

/**
 * For a sample with no track, the direction from the sample before it to
 * the one after, as a Catmull-Rom curve would leave it; null at an end.
 */
function neighbourDirection(
  before: TrailSample | undefined,
  after: TrailSample | undefined,
  sample: TrailSample,
): [number, number] | null {
  if (!before || !after || finite(sample.track)) return null;
  const k = metersPerLng(sample.lat);
  const x = lngDelta(before.lng, after.lng) * k;
  const y = (after.lat - before.lat) * METERS_PER_DEGREE;
  const length = Math.hypot(x, y);
  return length > 0 ? [x / length, y / length] : null;
}

function tangentLength(sample: TrailSample, chord: number, seconds: number) {
  // An aircraft reported all but standing still arrives there stopping.
  if (finite(sample.speed) && sample.speed < STILL_SPEED_MPS) {
    return Math.min(TANGENT_MAX_SHARE * chord, sample.speed * seconds);
  }
  const reported = finite(sample.speed) ? sample.speed * seconds : chord;
  return Math.min(
    TANGENT_MAX_SHARE * chord,
    Math.max(TANGENT_MIN_SHARE * chord, reported),
  );
}

/**
 * The height's tangent at an end, from its reported climb, kept to the
 * segment's own rise so the curve never overshoots either height
 * (Fritsch and Carlson's condition). Level segments get flat ends.
 */
function heightTangents(segment: Segment): void {
  const { a, b, alt0, alt1, seconds } = segment;
  segment.r0 = 0;
  segment.r1 = 0;
  if (alt0 === null || alt1 === null) return;
  const rise = alt1 - alt0;
  if (Math.abs(rise) < LEVEL_METERS) return;
  const secant = rise / seconds;
  let m0 = finite(a.climb) ? a.climb : secant;
  let m1 = finite(b.climb) ? b.climb : secant;
  if (Math.sign(m0) !== Math.sign(secant)) m0 = 0;
  if (Math.sign(m1) !== Math.sign(secant)) m1 = 0;
  const alpha = m0 / secant;
  const beta = m1 / secant;
  const reach = alpha * alpha + beta * beta;
  if (reach > 9) {
    const tau = 3 / Math.sqrt(reach);
    m0 = tau * alpha * secant;
    m1 = tau * beta * secant;
  }
  segment.r0 = m0 * seconds;
  segment.r1 = m1 * seconds;
}

/** The segment from samples[index] to samples[index + 1]. */
function segmentOf(
  samples: readonly TrailSample[],
  index: number,
  out: Segment,
): Segment {
  const a = samples[index];
  const b = samples[index + 1];
  out.a = a;
  out.b = b;
  out.seconds = Math.max((b.t - a.t) / 1_000, 1e-3);
  out.kx = metersPerLng(a.lat);
  out.bx = lngDelta(a.lng, b.lng) * out.kx;
  out.by = (b.lat - a.lat) * METERS_PER_DEGREE;
  out.alt0 = finite(a.alt) ? a.alt : finite(b.alt) ? b.alt : null;
  out.alt1 = finite(b.alt) ? b.alt : out.alt0;

  const chord = Math.hypot(out.bx, out.by);
  const stillSpeed =
    a.onGround && b.onGround ? STILL_SPEED_MPS : HOVER_SPEED_MPS;
  const still =
    chord < STILL_METERS ||
    (finite(a.speed) &&
      finite(b.speed) &&
      a.speed < stillSpeed &&
      b.speed < stillSpeed);
  out.still = still;
  if (still) {
    // Equal tangents along the chord make the cubic a straight line.
    out.m0x = out.m1x = out.bx;
    out.m0y = out.m1y = out.by;
  } else {
    const cx = out.bx / chord;
    const cy = out.by / chord;
    const [d0x, d0y] = endDirection(
      a,
      cx,
      cy,
      neighbourDirection(samples[index - 1], b, a),
    );
    const [d1x, d1y] = endDirection(
      b,
      cx,
      cy,
      neighbourDirection(a, samples[index + 2], b),
    );
    const l0 = tangentLength(a, chord, out.seconds);
    const l1 = tangentLength(b, chord, out.seconds);
    out.m0x = d0x * l0;
    out.m0y = d0y * l0;
    out.m1x = d1x * l1;
    out.m1y = d1y * l1;
  }
  heightTangents(out);
  return out;
}

/** The segment at `u` (0 at a, 1 at b), written into `out`. */
function evaluateSegment(segment: Segment, u: number, out: PathState): void {
  const u2 = u * u;
  const u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1;
  const h10 = u3 - 2 * u2 + u;
  const h01 = -2 * u3 + 3 * u2;
  const h11 = u3 - u2;
  const d00 = 6 * u2 - 6 * u;
  const d10 = 3 * u2 - 4 * u + 1;
  const d01 = -6 * u2 + 6 * u;
  const d11 = 3 * u2 - 2 * u;
  // a's own position is the origin, so its second-derivative term drops.
  const a10 = 6 * u - 4;
  const a01 = -12 * u + 6;
  const a11 = 6 * u - 2;
  const { a, seconds: s, bx, by, m0x, m0y, m1x, m1y } = segment;

  const x = h10 * m0x + h01 * bx + h11 * m1x;
  const y = h10 * m0y + h01 * by + h11 * m1y;
  const vx = (d10 * m0x + d01 * bx + d11 * m1x) / s;
  const vy = (d10 * m0y + d01 * by + d11 * m1y) / s;
  const ax = (a10 * m0x + a01 * bx + a11 * m1x) / (s * s);
  const ay = (a10 * m0y + a01 * by + a11 * m1y) / (s * s);

  out.lng = wrapLng(a.lng + x / segment.kx);
  out.lat = a.lat + y / METERS_PER_DEGREE;
  const speed = Math.hypot(vx, vy);
  const moving = speed >= STANDING_SPEED_MPS && !segment.still;
  out.speed = speed;
  out.heading = moving ? wrapDegrees(Math.atan2(vx, vy) / RADIANS) : null;
  out.turnRate = moving ? ((vy * ax - vx * ay) / (speed * speed)) / RADIANS : 0;

  const { alt0, alt1, r0, r1 } = segment;
  if (alt0 === null || alt1 === null) {
    out.alt = null;
    out.climb = 0;
  } else {
    out.alt = Math.max(0, h00 * alt0 + h10 * r0 + h01 * alt1 + h11 * r1);
    out.climb = (d00 * alt0 + d10 * r0 + d01 * alt1 + d11 * r1) / s;
  }
  const b = segment.b;
  out.onGround =
    a.onGround && b.onGround
      ? true
      : a.onGround || b.onGround
        ? out.alt !== null && out.alt <= 0.5
        : false;
  if (out.onGround) out.climb = 0;
  out.extrapolating = false;
}

/** Index of the last sample at or before `t`; -1 before the first. */
function sampleIndexAt(samples: readonly TrailSample[], t: number): number {
  let low = 0;
  let high = samples.length - 1;
  if (t < samples[0].t) return -1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (samples[middle].t <= t) low = middle;
    else high = middle - 1;
  }
  return low;
}

// ── Flying on past the reports ──────────────────────────────────────────

type Start = {
  lng: number;
  lat: number;
  alt: number | null;
  heading: number | null;
  speed: number;
  climb: number;
  turnRate: number;
  onGround: boolean;
};

const scratchStart: Start = {
  lng: 0,
  lat: 0,
  alt: null,
  heading: null,
  speed: 0,
  climb: 0,
  turnRate: 0,
  onGround: false,
};

/**
 * Where an aircraft is `seconds` after `start`: in a turn that eases out,
 * its climb held and then levelled off, touching down and braking if it
 * descends to the ground. A negative time runs straight back along its
 * heading, for an aircraft drawn before its first report.
 */
function flyOn(start: Start, seconds: number, out: PathState): void {
  out.extrapolating = true;
  const kx = metersPerLng(start.lat);
  if (seconds < 0 || start.heading === null) {
    const back = start.heading === null ? 0 : Math.max(seconds, -90);
    const radians = (start.heading ?? 0) * RADIANS;
    const distance = start.speed * back;
    out.lng = wrapLng(start.lng + (distance * Math.sin(radians)) / kx);
    out.lat = start.lat + (distance * Math.cos(radians)) / METERS_PER_DEGREE;
    out.alt =
      start.alt === null ? null : Math.max(0, start.alt + start.climb * back);
    out.heading = start.heading;
    out.speed = start.speed;
    out.climb = start.onGround ? 0 : start.climb;
    out.turnRate = 0;
    out.onGround = start.onGround;
    return;
  }

  const duration = Math.min(seconds, MAX_EXTRAPOLATION_MS / 1_000);
  const landing =
    !start.onGround &&
    start.alt !== null &&
    start.climb < 0 &&
    start.alt < LANDING_BELOW_METERS;
  const turn0 = start.onGround
    ? 0
    : Math.max(
        -maxTurnRateDegS(start.speed),
        Math.min(maxTurnRateDegS(start.speed), start.turnRate),
      );

  let east = 0;
  let north = 0;
  let heading: number = start.heading;
  let speed = start.speed;
  let alt = start.alt;
  let climb = start.onGround ? 0 : start.climb;
  let onGround = start.onGround;
  let turnRate = turn0;

  for (let t = 0; t < duration - 1e-9; t += EXTRAPOLATION_STEP_S) {
    const step = Math.min(EXTRAPOLATION_STEP_S, duration - t);
    const middle = t + step / 2;
    turnRate = onGround ? 0 : turn0 * Math.exp(-middle / TURN_FADE_S);
    const midHeading = heading + turnRate * (step / 2);
    heading = heading + turnRate * step;

    if (onGround) {
      // Taxiing traffic rolls to a stop; a landing brakes to taxi speed.
      speed = start.onGround
        ? Math.max(0, speed - GROUND_DECELERATION_MPS2 * step)
        : Math.max(
            Math.min(TAXI_SPEED_MPS, start.speed),
            speed - ROLLOUT_DECELERATION_MPS2 * step,
          );
    }
    const radians = midHeading * RADIANS;
    east += speed * step * Math.sin(radians);
    north += speed * step * Math.cos(radians);

    if (!onGround && alt !== null) {
      if (!landing && middle > CLIMB_HOLD_S) {
        const eased = Math.max(0, Math.abs(climb) - LEVEL_OFF_MPS2 * step);
        climb = Math.sign(climb) * eased;
      }
      alt += climb * step;
      if (alt <= 0) {
        alt = 0;
        climb = 0;
        onGround = true;
      }
    }
  }

  out.lng = wrapLng(start.lng + east / kx);
  out.lat = start.lat + north / METERS_PER_DEGREE;
  out.alt = alt;
  out.heading = wrapDegrees(heading);
  out.speed = speed;
  out.climb = onGround ? 0 : climb;
  out.turnRate = onGround ? 0 : turnRate;
  out.onGround = onGround;
}

/** How fast the track changed from one report to the next, in °/s. */
function reportedTurnRate(before: TrailSample, last: TrailSample): number {
  if (!finite(before.track) || !finite(last.track)) return 0;
  const seconds = (last.t - before.t) / 1_000;
  if (!(seconds >= 1 && seconds <= 30)) return 0;
  return angleDelta(before.track, last.track) / seconds;
}

/** The state an aircraft leaves its newest report in, to fly on from. */
function endState(samples: readonly TrailSample[], out: Start): Start {
  const last = samples[samples.length - 1];
  out.lng = last.lng;
  out.lat = last.lat;
  out.alt = finite(last.alt) ? last.alt : null;
  out.onGround = last.onGround;
  if (samples.length >= 2) {
    // Leave the path exactly as its last segment ends, so the aircraft
    // carries straight on rather than turning there.
    const segment = segmentOf(samples, samples.length - 2, scratchSegment);
    const state = scratchState;
    evaluateSegment(segment, 1, state);
    out.heading = state.heading;
    // Standing still, it stays where it is rather than drifting on.
    out.speed = segment.still ? 0 : state.speed;
    out.climb = last.onGround ? 0 : state.climb;
    out.turnRate = reportedTurnRate(samples[samples.length - 2], last);
    if (out.alt === null) out.alt = state.alt;
  } else {
    out.heading = finite(last.track) ? wrapDegrees(last.track) : null;
    out.speed = finite(last.speed) ? Math.max(0, last.speed) : 0;
    out.climb = last.onGround || !finite(last.climb) ? 0 : last.climb;
    out.turnRate = 0;
  }
  if (out.speed < STANDING_SPEED_MPS) out.heading = null;
  return out;
}

/** The state an aircraft reaches its first report in, to run back from. */
function firstState(samples: readonly TrailSample[], out: Start): Start {
  const first = samples[0];
  out.lng = first.lng;
  out.lat = first.lat;
  out.alt = finite(first.alt) ? first.alt : null;
  out.onGround = first.onGround;
  out.turnRate = 0;
  if (samples.length >= 2) {
    const segment = segmentOf(samples, 0, scratchSegment);
    const state = scratchState;
    evaluateSegment(segment, 0, state);
    out.heading = state.heading;
    out.speed = segment.still ? 0 : state.speed;
    out.climb = first.onGround ? 0 : state.climb;
    if (out.alt === null) out.alt = state.alt;
  } else {
    out.heading = finite(first.track) ? wrapDegrees(first.track) : null;
    out.speed = finite(first.speed) ? Math.max(0, first.speed) : 0;
    out.climb = first.onGround || !finite(first.climb) ? 0 : first.climb;
  }
  if (out.speed < STANDING_SPEED_MPS) out.heading = null;
  return out;
}

const scratchState = createPathState();

/**
 * Where an aircraft is on the path through `samples` (time-ordered, one
 * continuous part) at time `t`, in the samples' own clock: on the curve
 * between two reports, flying on past the newest, or running in along its
 * track before the first.
 */
export function pathStateAt(
  samples: readonly TrailSample[],
  t: number,
  out: PathState = createPathState(),
): PathState | null {
  if (samples.length === 0 || !Number.isFinite(t)) return null;
  const last = samples.length - 1;
  if (t >= samples[last].t) {
    flyOn(endState(samples, scratchStart), (t - samples[last].t) / 1_000, out);
    return out;
  }
  const index = sampleIndexAt(samples, t);
  if (index < 0) {
    flyOn(firstState(samples, scratchStart), (t - samples[0].t) / 1_000, out);
    return out;
  }
  const segment = segmentOf(samples, index, scratchSegment);
  evaluateSegment(segment, (t - segment.a.t) / 1_000 / segment.seconds, out);
  return out;
}

/**
 * Where a sample's aircraft is `ms` later, flying straight on at its
 * reported speed and track; where it was, when it reports neither.
 */
export function flyStraight(
  sample: TrailSample,
  ms: number,
): { lng: number; lat: number } {
  if (sample.onGround || !finite(sample.speed) || !finite(sample.track)) {
    return { lng: sample.lng, lat: sample.lat };
  }
  const distance = sample.speed * (ms / 1_000);
  const radians = sample.track * RADIANS;
  return {
    lng: wrapLng(
      sample.lng + (distance * Math.sin(radians)) / metersPerLng(sample.lat),
    ),
    lat: sample.lat + (distance * Math.cos(radians)) / METERS_PER_DEGREE,
  };
}

/** A point along the path, for drawing it. */
export type PathVertex = {
  lng: number;
  lat: number;
  alt: number | null;
  t: number;
};

/**
 * The points between samples[index] and samples[index + 1] that draw the
 * curve the aircraft flies there, excluding both ends: none on a straight
 * stretch, and one every 250 m or so through a turn.
 */
export function segmentVertices(
  samples: readonly TrailSample[],
  index: number,
  push: (vertex: PathVertex) => void,
): void {
  const segment = segmentOf(samples, index, scratchSegment);
  const { bx, by, m0x, m0y, m1x, m1y } = segment;
  const chord = Math.hypot(bx, by);
  if (chord < STILL_METERS) return;
  const cos0 = (m0x * bx + m0y * by) / (Math.hypot(m0x, m0y) * chord || 1);
  const cos1 = (m1x * bx + m1y * by) / (Math.hypot(m1x, m1y) * chord || 1);
  // A height curve strays from a straight line by under about 0.15 of how
  // far its end tangents differ from the rise; only a visible bend counts.
  const rise = (segment.alt1 ?? 0) - (segment.alt0 ?? 0);
  const curvedHeight =
    (Math.abs(segment.r0 - rise) + Math.abs(segment.r1 - rise)) * 0.15 >
    HEIGHT_BEND_METERS;
  if (cos0 >= STRAIGHT_COS && cos1 >= STRAIGHT_COS && !curvedHeight) return;

  const steps = Math.min(
    MAX_CURVE_STEPS,
    Math.max(2, Math.ceil(chord / CURVE_STEP_METERS)),
  );
  const state = scratchState;
  const span = segment.b.t - segment.a.t;
  for (let step = 1; step < steps; step += 1) {
    const u = step / steps;
    evaluateSegment(segment, u, state);
    push({
      lng: state.lng,
      lat: state.lat,
      alt: state.alt,
      t: segment.a.t + span * u,
    });
  }
}
