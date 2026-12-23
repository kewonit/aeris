import type { FlightState, FlightTrack } from "@/lib/opensky";

import type { TrailSample, TrailTrack } from "../types";

/** A gap in reception longer than this is shown as a gap, not a line. */
export const MAX_PART_GAP_MS = 5 * 60_000;
/** Faster than any airliner, so a longer jump is a bad position. */
const MAX_PLAUSIBLE_SPEED_MPS = 450;
/** Allowance for position noise between samples close in time. */
const POSITION_NOISE_METERS = 1_500;
const METERS_PER_DEGREE = 111_320;
/** A detour this many times the direct distance is a sideways spike... */
const SPIKE_DETOUR_RATIO = 3;
/** ...once it strays this far off the direct line... */
const SPIKE_MIN_OFFSET_METERS = 60;
/** ...and the trail runs on within this angle once it is gone. */
const SPIKE_STRAIGHT_RAD = (30 * Math.PI) / 180;

/** Metres east and north from one sample to another. */
export function offsetMeters(
  from: Pick<TrailSample, "lng" | "lat">,
  to: Pick<TrailSample, "lng" | "lat">,
): [number, number] {
  let deltaLng = to.lng - from.lng;
  if (deltaLng > 180) deltaLng -= 360;
  if (deltaLng < -180) deltaLng += 360;
  const latitude = ((from.lat + to.lat) / 2) * (Math.PI / 180);
  return [
    deltaLng * METERS_PER_DEGREE * Math.cos(latitude),
    (to.lat - from.lat) * METERS_PER_DEGREE,
  ];
}

function sampleDistanceMeters(a: TrailSample, b: TrailSample): number {
  return Math.hypot(...offsetMeters(a, b));
}

/** The unsigned angle between two directions, in radians. */
export function angleBetween(
  [ax, ay]: [number, number],
  [bx, by]: [number, number],
): number {
  return Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
}

function isOnEarth(lng: number, lat: number): boolean {
  return (
    Number.isFinite(lng) &&
    Number.isFinite(lat) &&
    lng >= -180 &&
    lng <= 180 &&
    lat >= -90 &&
    lat <= 90
  );
}

/** Whether an aircraft could have flown from one sample to the next. */
export function isContinuous(
  previous: TrailSample,
  next: TrailSample,
): boolean {
  const elapsedMs = next.t - previous.t;
  if (!(elapsedMs > 0) || elapsedMs > MAX_PART_GAP_MS) {
    return false;
  }
  return (
    sampleDistanceMeters(previous, next) <=
    MAX_PLAUSIBLE_SPEED_MPS * (elapsedMs / 1000) + POSITION_NOISE_METERS
  );
}

/**
 * Whether a sample sticks out sideways from a line its neighbours agree
 * on: a long detour, well off the direct line, with the trail running
 * straight on without it. A genuine U-turn or hold leaves along a new
 * direction, so it is kept.
 */
function isSidewaysSpike(
  before: TrailSample | undefined,
  previous: TrailSample,
  sample: TrailSample,
  next: TrailSample,
): boolean {
  if (
    !before ||
    previous.afterGap ||
    !isContinuous(before, previous) ||
    !isContinuous(previous, next)
  ) {
    return false;
  }

  const arrival = offsetMeters(before, previous);
  const direct = offsetMeters(previous, next);
  const directMeters = Math.hypot(...direct);
  if (!(directMeters > 0) || !(Math.hypot(...arrival) > 0)) return false;
  const out = offsetMeters(previous, sample);
  const detour = Math.hypot(...out) + sampleDistanceMeters(sample, next);
  const offLine =
    Math.abs(out[0] * direct[1] - out[1] * direct[0]) / directMeters;
  return (
    detour > SPIKE_DETOUR_RATIO * directMeters &&
    offLine > SPIKE_MIN_OFFSET_METERS &&
    angleBetween(arrival, direct) < SPIKE_STRAIGHT_RAD
  );
}

/** Drops single samples that jump away and straight back. */
function dropPositionSpikes(samples: TrailSample[]): TrailSample[] {
  if (samples.length < 3) {
    return samples;
  }

  const kept = [samples[0]];
  for (let index = 1; index < samples.length - 1; index += 1) {
    const previous = kept[kept.length - 1];
    const sample = samples[index];
    const next = samples[index + 1];
    // Samples either side of an unwatched stretch are never compared, and
    // one that starts a new stretch is never dropped, or the break is lost.
    if (
      !sample.afterGap &&
      !next.afterGap &&
      ((!isContinuous(previous, sample) &&
        !isContinuous(sample, next) &&
        isContinuous(previous, next)) ||
        isSidewaysSpike(kept[kept.length - 2], previous, sample, next))
    ) {
      continue;
    }
    kept.push(sample);
  }
  kept.push(samples[samples.length - 1]);
  return kept;
}

/**
 * No aircraft changes height faster than this: about 12,000 ft a minute,
 * twice what a business jet climbs at...
 */
const MAX_CLIMB_MPS = 60;
/** ...unless it flies fast enough to climb steeply, at up to about 27°... */
const MAX_CLIMB_SPEED_SHARE = 0.5;
/** ...or reports climbing that hard at both ends, give or take. */
const REPORTED_CLIMB_MARGIN = 1.5;
/** Allowance for coarse and late readings, whatever the time between them. */
const ALTITUDE_NOISE_METERS = 100;
/**
 * The newest readings, each following from the one before, are believed
 * over older ones they don't follow from once there are this many: a third
 * as many as the older ones, so that a false run has to outlast a trail
 * long watched...
 */
const ESTABLISHED_SHARE = 1 / 3;
/** ...but never fewer than could agree by chance... */
const MIN_ESTABLISHED_READINGS = 4;
/** ...nor more than about a minute of them. */
const MAX_ESTABLISHED_READINGS = 12;

/** Whether an aircraft could have changed height by `rise` between samples. */
function canChangeHeight(
  from: TrailSample,
  to: TrailSample,
  rise: number,
): boolean {
  const fastest = Math.max(
    MAX_CLIMB_MPS,
    MAX_CLIMB_SPEED_SHARE * Math.max(from.speed ?? 0, to.speed ?? 0),
    REPORTED_CLIMB_MARGIN *
      Math.min(Math.abs(from.climb ?? 0), Math.abs(to.climb ?? 0)),
  );
  const seconds = Math.abs(to.t - from.t) / 1_000;
  return Math.abs(rise) <= ALTITUDE_NOISE_METERS + fastest * seconds;
}

/**
 * Clears the heights no aircraft could have flown between, in the airborne
 * samples `from` up to `to` of a part.
 *
 * A garbled transponder can report thousands of metres off for several
 * reports on end, and from its very first one, so a bad height cannot be
 * told by its neighbours alone. Kept instead is the longest chain of
 * readings an aircraft could have flown from each to the next, the one
 * reaching the newest reading on a tie.
 *
 * The part's newest readings, once established, are kept beside a longer
 * chain they don't follow from: which of the two is false can't be told
 * yet, but the aircraft must not be held at an old height. Returned then is
 * the index they start at, where no line may be drawn; otherwise null.
 */
function clearBadHeights(
  part: TrailSample[],
  altitudes: Array<number | null>,
  from: number,
  to: number,
): number | null {
  const reachable = (a: number, b: number) =>
    canChangeHeight(part[a], part[b], altitudes[b]! - altitudes[a]!);

  // Nearly every trail is flyable as it is, which one pass tells.
  const known: number[] = [];
  let flyable = true;
  for (let index = from; index < to; index += 1) {
    if (altitudes[index] == null) continue;
    if (known.length > 0 && !reachable(known[known.length - 1], index)) {
      flyable = false;
    }
    known.push(index);
  }
  if (flyable) return null;

  // The most readings a chain ending with each one can hold, and the
  // reading before it there: the nearest of those that serve as well.
  const length: number[] = [];
  const previous: number[] = [];
  let best = 0;
  for (let end = 0; end < known.length; end += 1) {
    length[end] = 1;
    previous[end] = -1;
    for (let before = end - 1; before >= 0; before -= 1) {
      if (
        length[before] >= length[end] &&
        reachable(known[before], known[end])
      ) {
        length[end] = length[before] + 1;
        previous[end] = before;
      }
    }
    if (length[end] >= length[best]) best = end;
  }

  const kept = new Set<number>();
  for (let end = best; end >= 0; end = previous[end]) kept.add(known[end]);

  let newest = known.length - 1;
  while (newest > 0 && reachable(known[newest - 1], known[newest])) newest -= 1;
  const needed = Math.min(
    MAX_ESTABLISHED_READINGS,
    Math.max(MIN_ESTABLISHED_READINGS, kept.size * ESTABLISHED_SHARE),
  );
  const established =
    to === part.length && best < newest && known.length - newest >= needed;
  if (established) {
    for (const index of known.slice(newest)) kept.add(index);
  }

  for (const index of known) {
    if (!kept.has(index)) altitudes[index] = null;
  }
  return established ? known[newest] : null;
}

/**
 * Fills unknown heights, from `from` up to `to`, evenly between the known
 * ones either side of them. Before the first known height and past the
 * last, that height is held.
 */
function fillHeights(
  part: TrailSample[],
  altitudes: Array<number | null>,
  from: number,
  to: number,
): void {
  let before = from - 1;
  for (let index = from; index <= to; index += 1) {
    const atEnd = index === to;
    if (!atEnd && altitudes[index] == null) continue;
    if (atEnd && before < from) return;
    for (let gap = before + 1; gap < index; gap += 1) {
      if (before < from) altitudes[gap] = altitudes[index];
      else if (atEnd) altitudes[gap] = altitudes[before];
      else {
        const share =
          (part[gap].t - part[before].t) / (part[index].t - part[before].t);
        altitudes[gap] =
          altitudes[before]! + (altitudes[index]! - altitudes[before]!) * share;
      }
    }
    before = index;
  }
}

/** A lone altitude this far from both neighbours, which agree, is a glitch. */
const ALTITUDE_GLITCH_METERS = 300;

/**
 * A part with impossible heights and lone altitude glitches removed, and
 * those and unknown heights filled from their neighbours, copying only the
 * samples that change. The aircraft and its trail both fly these heights,
 * so they stay together. It is cut in two where its newest readings are
 * believed though they don't follow from the rest.
 */
function cleanAltitudes(part: TrailSample[]): TrailSample[][] {
  const altitudes = part.map((sample) => sample.alt);
  let cut: number | null = null;
  // On the ground a sample's height is 0 wherever it is, not a reading, so
  // each stretch in the air is judged on its own.
  for (let index = 0; index < part.length; index += 1) {
    if (part[index].onGround) continue;
    const from = index;
    while (index < part.length && !part[index].onGround) index += 1;
    cut = clearBadHeights(part, altitudes, from, index);
  }
  if (cut !== null) fillHeights(part, altitudes, 0, cut);
  fillHeights(part, altitudes, cut ?? 0, part.length);
  for (let index = 1; index < altitudes.length - 1; index += 1) {
    const before = altitudes[index - 1];
    const value = altitudes[index];
    const after = altitudes[index + 1];
    if (before == null || value == null || after == null) continue;
    if (
      Math.abs(before - after) < ALTITUDE_GLITCH_METERS &&
      Math.abs(value - before) > ALTITUDE_GLITCH_METERS &&
      Math.abs(value - after) > ALTITUDE_GLITCH_METERS
    ) {
      altitudes[index] = (before + after) / 2;
    }
  }
  let changed = false;
  const cleaned = part.map((sample, index) => {
    if (sample.alt === altitudes[index]) return sample;
    changed = true;
    return { ...sample, alt: altitudes[index] };
  });
  const whole = changed ? cleaned : part;
  return cut === null ? [whole] : [whole.slice(0, cut), whole.slice(cut)];
}

/** No aircraft averages a climb or descent this fast next to the ground. */
const MAX_RUNWAY_CLIMB_MPS = 30;

/**
 * Cuts a part where it leaves or meets the ground at an airfield far above
 * sea level. The ground is drawn at 0 and heights in the air are measured
 * from the sea, so a line between them would be a cliff at the runway.
 *
 * A landing aircraft still has to get down it, in its last moments in the
 * air. `flown` is the path it does so on: everything since it last took off.
 */
function splitAtRaisedGround(part: TrailSample[]): {
  pieces: TrailSample[][];
  flown: TrailSample[];
} {
  const pieces: TrailSample[][] = [];
  let from = 0;
  let flownFrom = 0;
  for (let index = 1; index < part.length; index += 1) {
    const a = part[index - 1];
    const b = part[index];
    if (
      a.onGround !== b.onGround &&
      a.alt !== null &&
      b.alt !== null &&
      Math.abs(b.alt - a.alt) >
        ALTITUDE_NOISE_METERS + MAX_RUNWAY_CLIMB_MPS * ((b.t - a.t) / 1_000)
    ) {
      pieces.push(part.slice(from, index));
      from = index;
      if (a.onGround) flownFrom = index;
    }
  }
  if (from === 0) return { pieces: [part], flown: part };
  pieces.push(part.slice(from));
  return { pieces, flown: part.slice(flownFrom) };
}

/**
 * Splits time-ordered samples into the runs a line may be drawn through,
 * and gives the newest run as the aircraft flies it where that differs
 * (see TrailTrack).
 */
export function buildParts(
  samples: TrailSample[],
): Pick<TrailTrack, "parts" | "flown"> {
  const parts: TrailSample[][] = [];
  let flown: TrailSample[] = [];
  let part: TrailSample[] = [];
  const finish = () => {
    for (const piece of cleanAltitudes(part)) {
      const split = splitAtRaisedGround(piece);
      parts.push(...split.pieces);
      flown = split.flown;
    }
  };

  for (const sample of dropPositionSpikes(samples)) {
    const last = part[part.length - 1];
    if (last && (sample.afterGap || !isContinuous(last, sample))) {
      finish();
      part = [];
    }
    part.push(sample);
  }
  if (part.length > 0) finish();
  const newest = parts[parts.length - 1];
  return newest && flown.length > newest.length ? { parts, flown } : { parts };
}

/** Splits time-ordered samples into the runs a line may be drawn through. */
export function splitIntoParts(samples: TrailSample[]): TrailSample[][] {
  return buildParts(samples).parts;
}

/**
 * Joins fetched history and live samples by time: history up to the first
 * live sample, then the live samples, with history filling any stretch the
 * live samples missed. Joining by position instead folds the trail back on
 * itself wherever the two overlap.
 */
export function mergeHistoryAndLive(
  history: TrailSample[],
  live: TrailSample[],
): TrailSample[] {
  if (live.length === 0) return history;
  if (history.length === 0) return live;

  const older = history.filter((sample) => sample.t < live[0].t);
  const merged = blendHistoryHeights(older, null, live[0]);
  let next = older.length;
  for (const [index, sample] of live.entries()) {
    if (!sample.afterGap) {
      merged.push(sample);
      continue;
    }
    // History before the first live sample already covers a gap there.
    if (index === 0) {
      merged.push(merged.length > 0 ? { ...sample, afterGap: false } : sample);
      continue;
    }
    while (next < history.length && history[next].t <= live[index - 1].t) {
      next += 1;
    }
    const from = next;
    while (next < history.length && history[next].t < sample.t) next += 1;
    if (next > from) {
      merged.push(
        ...blendHistoryHeights(
          history.slice(from, next),
          live[index - 1],
          sample,
        ),
        { ...sample, afterGap: false },
      );
    } else {
      merged.push(sample);
    }
  }
  return merged;
}

/** History heights ease onto the live height they meet over this long. */
const HANDOVER_BLEND_MS = 2 * 60_000;
/**
 * Two sources disagree about a height by this much at most: OpenSky's is
 * rounded down to the thousand feet. More is a climb between the two, or a
 * bad reading, and history must not be bent to meet it.
 */
const MAX_HANDOVER_GAP_METERS = 350;

/**
 * Eases a stretch of history onto the live samples either side of it, so
 * the trail meets them at their height instead of stepping there. History
 * and live reports can disagree by hundreds of feet, which drawn heights
 * stretch into a cliff; positions already agree to within a sample.
 */
function blendHistoryHeights(
  stretch: TrailSample[],
  before: TrailSample | null,
  after: TrailSample | null,
): TrailSample[] {
  if (stretch.length === 0) return [];
  const first = stretch[0];
  const last = stretch[stretch.length - 1];
  const gapTo = (history: TrailSample, live: TrailSample | null) => {
    if (
      !live ||
      live.alt === null ||
      history.alt === null ||
      live.onGround ||
      history.onGround
    ) {
      return 0;
    }
    const gap = live.alt - history.alt;
    return Math.abs(gap) <= MAX_HANDOVER_GAP_METERS ? gap : 0;
  };
  const startGap = gapTo(first, before);
  const endGap = gapTo(last, after);
  if (startGap === 0 && endGap === 0) return [...stretch];

  // Between two live samples a short stretch shares itself between the two
  // ramps, so each end still lands exactly on its live height.
  const span = last.t - first.t;
  const window =
    startGap !== 0 && endGap !== 0
      ? Math.min(HANDOVER_BLEND_MS, span)
      : HANDOVER_BLEND_MS;
  return stretch.map((sample) => {
    if (sample.alt === null || sample.onGround) return sample;
    const offset =
      window > 0
        ? startGap * Math.max(0, 1 - (sample.t - first.t) / window) +
          endGap * Math.max(0, 1 - (last.t - sample.t) / window)
        : (startGap + endGap) / 2;
    return { ...sample, alt: Math.max(0, sample.alt + offset) };
  });
}

/** OpenSky's track endpoint rounds altitude down to the thousand feet. */
const ROUNDED_ALTITUDE_STEP_METERS = 304.8;
/** Fewer readings than this could be whole thousands by chance. */
const MIN_ROUNDED_READINGS = 5;

/**
 * Restores a smooth height profile to a track whose altitudes were rounded
 * down to whole thousands of feet, which would otherwise draw as stairs.
 * Between two runs of equal readings the aircraft crossed the higher run's
 * level, so that level is pinned midway between them and heights are
 * interpolated between such crossings; the ends sit mid-band. Tracks with
 * finer heights, and samples on the ground, are left as they are.
 */
export function smoothQuantizedAltitudes(samples: TrailSample[]): TrailSample[] {
  const airborne = samples.filter(
    (sample) => !sample.onGround && sample.alt !== null && sample.alt > 0,
  );
  const step = ROUNDED_ALTITUDE_STEP_METERS;
  const rounded =
    airborne.length >= MIN_ROUNDED_READINGS &&
    airborne.every((sample) => {
      const steps = sample.alt! / step;
      return Math.abs(steps - Math.round(steps)) * step < 1;
    });
  if (!rounded) return samples;

  const runs: { level: number; first: number; last: number }[] = [];
  for (const sample of airborne) {
    const run = runs[runs.length - 1];
    if (run && Math.abs(run.level - sample.alt!) < 1) run.last = sample.t;
    else runs.push({ level: sample.alt!, first: sample.t, last: sample.t });
  }
  const pins = [{ t: runs[0].first, alt: runs[0].level + step / 2 }];
  for (let index = 1; index < runs.length; index += 1) {
    pins.push({
      t: (runs[index - 1].last + runs[index].first) / 2,
      alt: Math.max(runs[index - 1].level, runs[index].level),
    });
  }
  const lastRun = runs[runs.length - 1];
  pins.push({ t: lastRun.last, alt: lastRun.level + step / 2 });

  let pin = 0;
  return samples.map((sample) => {
    if (sample.onGround || sample.alt === null || sample.alt <= 0) return sample;
    while (pin < pins.length - 2 && pins[pin + 1].t <= sample.t) pin += 1;
    const from = pins[pin];
    const to = pins[pin + 1];
    const share = to.t > from.t ? (sample.t - from.t) / (to.t - from.t) : 1;
    return {
      ...sample,
      alt: from.alt + (to.alt - from.alt) * Math.min(1, Math.max(0, share)),
    };
  });
}

/** Converts a provider track, whose times are Unix seconds, to samples. */
export function trackToSamples(track: FlightTrack): TrailSample[] {
  const samples: TrailSample[] = [];

  for (const waypoint of track.path) {
    const t = waypoint.time * 1000;
    if (
      waypoint.longitude == null ||
      waypoint.latitude == null ||
      !isOnEarth(waypoint.longitude, waypoint.latitude) ||
      !Number.isFinite(t)
    ) {
      continue;
    }

    samples.push({
      t,
      lng: waypoint.longitude,
      lat: waypoint.latitude,
      alt: waypoint.onGround
        ? 0
        : waypoint.baroAltitude != null &&
            Number.isFinite(waypoint.baroAltitude)
          ? waypoint.baroAltitude
          : null,
      onGround: waypoint.onGround,
      speed: finiteOrNull(waypoint.velocity),
      track: finiteOrNull(waypoint.trueTrack),
      climb: null,
    });
  }

  // Of two samples at the same moment, keep the one that knows its height.
  samples.sort(
    (left, right) =>
      left.t - right.t || Number(left.alt == null) - Number(right.alt == null),
  );
  return smoothQuantizedAltitudes(
    samples.filter(
      (sample, index) => index === 0 || sample.t !== samples[index - 1].t,
    ),
  );
}

/**
 * The flight's own observation time. Providers stamp this with their clock,
 * which can differ from the local one by minutes, so the local clock is
 * never mixed in.
 */
function observationTime(flight: FlightState): number | null {
  const observed = flight.provenance?.observationTime;
  if (observed != null && Number.isFinite(observed)) {
    return observed;
  }
  const responded = flight.provenance?.responseTime;
  return responded != null && Number.isFinite(responded) ? responded : null;
}

export function sampleFromFlight(flight: FlightState): TrailSample | null {
  const t = observationTime(flight);
  if (
    t == null ||
    flight.longitude == null ||
    flight.latitude == null ||
    !isOnEarth(flight.longitude, flight.latitude)
  ) {
    return null;
  }

  const speed = finiteOrNull(flight.velocity);
  return {
    t,
    lng: flight.longitude,
    lat: flight.latitude,
    alt: flight.onGround
      ? 0
      : flight.baroAltitude != null && Number.isFinite(flight.baroAltitude)
        ? flight.baroAltitude
        : null,
    onGround: flight.onGround,
    speed,
    track: finiteOrNull(flight.trueTrack),
    climb: flight.onGround
      ? 0
      : flyableClimb(flight.verticalRate, speed) ??
        flyableClimb(flight.geomRate, speed),
  };
}

/**
 * A reported climb rate, or null when it is missing or steeper than an
 * aircraft at this speed could fly. Rates are worked out from the heights,
 * so a transponder garbling those reports climbs of 40,000 ft a minute too.
 */
function flyableClimb(
  climb: number | null | undefined,
  speed: number | null,
): number | null {
  const known = finiteOrNull(climb);
  return known !== null && Math.abs(known) <= Math.max(MAX_CLIMB_MPS, speed ?? 0)
    ? known
    : null;
}

function finiteOrNull(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) ? value : null;
}
