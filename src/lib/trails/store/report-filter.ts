import type { FlightState } from "@/lib/opensky";

import {
  angleBetween,
  isContinuous,
  MAX_PART_GAP_MS,
  offsetMeters,
} from "../geometry/trail-parts";
import type { TrailSample } from "../types";

/*
 * Which reports an aircraft's trail takes in. The aircraft is drawn from
 * its trail alone, so one false position let in would carry it kilometres
 * off, and a true one turned away would leave it there.
 *
 * A report that does not follow from the last one kept is held back until
 * the next. If that one follows from the trail, the odd one was false; if
 * it follows from the odd one, the two outvote what came before them. A
 * trail already established takes a third.
 */

/**
 * A sample this soon after the last one kept is skipped. Report times are
 * rounded to a tenth of a second or so and positions scatter by tens of
 * metres, which across a fraction of a second reads as a sudden change of
 * speed; the next report is only a poll away.
 */
const MIN_SAMPLE_SPACING_MS = 3_000;
/**
 * A report may lie this far from where the speeds and tracks put it, for
 * positions a second or so out of date...
 */
const POSITION_NOISE_METERS = 300;
/** ...or not sent by the aircraft itself, which can scatter much further... */
const ESTIMATED_POSITION_NOISE_METERS = 1_000;
/** ...and this share of the distance flown, for turns and changes of speed. */
const MOVE_TOLERANCE_SHARE = 0.25;
/**
 * Longer than this after the last report kept, the aircraft may have done
 * anything, and one report is enough.
 */
const DOUBT_MS = 20_000;
/** A step can be judged against the track of an aircraft this fast... */
const BACKWARD_CHECK_MIN_SPEED_MPS = 30;
/** ...and one this far off its track is behind it. */
const BACKWARD_RAD = (120 * Math.PI) / 180;
/** No aircraft lands faster than this, or without sinking first. */
const MAX_LANDING_SPEED_MPS = 110;
const LANDING_CLIMB_MPS = -1;
/** It levels out over the runway, so more than its last report is looked at. */
const APPROACH_SAMPLES = 4;
/** A trail this long is established. */
const ESTABLISHED_SAMPLES = 4;
/** The newest reports kept that later ones can still show to be false... */
const MAX_DISPROVED_REPORTS = 4;
/** ...if the trail before them is no older than this. */
const REJOIN_MS = 60_000;

/** How far off a report from this source may be, in metres. */
export function reportNoiseMeters(flight: FlightState): number {
  return flight.positionSource === "adsb" || flight.positionSource === null
    ? POSITION_NOISE_METERS
    : ESTIMATED_POSITION_NOISE_METERS;
}

/** Metres per second east and north, or null when not reported. */
function velocityOf(sample: TrailSample): [number, number] | null {
  if (sample.speed == null || sample.track == null) return null;
  const radians = (sample.track * Math.PI) / 180;
  return [
    sample.speed * Math.sin(radians),
    sample.speed * Math.cos(radians),
  ];
}

/**
 * Whether a position lies behind a fast airborne aircraft seconds after
 * the last one. No aircraft turns that far that quickly, so it is a stale
 * position, often relayed by another receiver.
 */
function isBehind(last: TrailSample, sample: TrailSample): boolean {
  const direction = velocityOf(sample);
  return (
    direction !== null &&
    !sample.onGround &&
    sample.speed! >= BACKWARD_CHECK_MIN_SPEED_MPS &&
    sample.t - last.t <= DOUBT_MS &&
    angleBetween(offsetMeters(last, sample), direction) > BACKWARD_RAD
  );
}

/**
 * Whether a ground report comes from an aircraft that was coming in to
 * land: slow, and sinking in one of its last reports, or not saying. It is
 * believed at once, or the aircraft would fly on past its touchdown.
 */
function isLanding(live: readonly TrailSample[], sample: TrailSample): boolean {
  const last = live[live.length - 1];
  return (
    sample.onGround &&
    isContinuous(last, sample) &&
    Math.max(last.speed ?? 0, sample.speed ?? 0) <= MAX_LANDING_SPEED_MPS &&
    live
      .slice(-APPROACH_SAMPLES)
      .some(({ climb }) => climb == null || climb <= LANDING_CLIMB_MPS)
  );
}

/**
 * Whether a report follows from an earlier one: the move between them is
 * about what their speeds and tracks say, or, for an aircraft reporting
 * those wrongly, what its move up to then was.
 */
function followsFrom(
  from: TrailSample,
  to: TrailSample,
  noiseMeters: number,
  before?: TrailSample,
): boolean {
  if (!isContinuous(from, to)) return false;
  // An aircraft in the air reported on the ground has landed, or its
  // transponder slipped once, which the next report tells.
  if (to.onGround) return from.onGround;
  if (from.onGround) return true;
  const start = velocityOf(from);
  const end = velocityOf(to);
  if (!start || !end) return true;

  const seconds = (to.t - from.t) / 1_000;
  const [east, north] = offsetMeters(from, to);
  const tolerance =
    noiseMeters +
    MOVE_TOLERANCE_SHARE * seconds * Math.max(from.speed!, to.speed!);
  const isNear = (vEast: number, vNorth: number) =>
    Math.hypot(east - vEast * seconds, north - vNorth * seconds) <= tolerance;
  if (
    !isBehind(from, to) &&
    isNear((start[0] + end[0]) / 2, (start[1] + end[1]) / 2)
  ) {
    return true;
  }
  if (!before || !isContinuous(before, from)) return false;
  const [wasEast, wasNorth] = offsetMeters(before, from);
  const wasSeconds = (from.t - before.t) / 1_000;
  return isNear(wasEast / wasSeconds, wasNorth / wasSeconds);
}

function isRepeat(last: TrailSample, sample: TrailSample): boolean {
  return (
    sample.t - last.t < MIN_SAMPLE_SPACING_MS ||
    (sample.lng === last.lng && sample.lat === last.lat)
  );
}

export type ReportVerdict = {
  /** How many of the samples kept so far still stand. */
  keep: number;
  /** Samples to add after them, oldest first. */
  add: TrailSample[];
  /** Reports held back until the next one settles them. */
  doubted: TrailSample[];
};

/** Decides what a new report does to an aircraft's samples. */
export function judgeReport(
  live: readonly TrailSample[],
  doubted: readonly TrailSample[],
  sample: TrailSample,
  noiseMeters: number,
): ReportVerdict {
  const count = live.length;
  const wait = (held: readonly TrailSample[]): ReportVerdict => ({
    keep: count,
    add: [],
    doubted: [...held],
  });
  const last = live[count - 1];
  if (!last) return { keep: 0, add: [sample], doubted: [] };
  if (isRepeat(last, sample)) return wait(doubted);

  const follows = (from: TrailSample, to: TrailSample, before?: TrailSample) =>
    followsFrom(from, to, noiseMeters, before);
  if (follows(last, sample, live[count - 2]) || isLanding(live, sample)) {
    return { keep: count, add: [sample], doubted: [] };
  }

  const held = doubted[doubted.length - 1];
  if (held && isRepeat(held, sample)) return wait(doubted);
  const agreeing =
    held && follows(held, sample, doubted[doubted.length - 2] ?? last)
      ? [...doubted, sample]
      : [sample];
  const elapsed = sample.t - last.t;
  const waited = elapsed > DOUBT_MS;
  // A landing breaks no trail, so the second ground report settles it.
  const needed =
    count >= ESTABLISHED_SAMPLES && !agreeing[0].onGround ? 3 : 2;
  if (agreeing.length < needed) {
    return waited && (isContinuous(last, sample) || elapsed > MAX_PART_GAP_MS)
      ? { keep: count, add: agreeing, doubted: [] }
      : wait(agreeing);
  }

  // These agree with each other and not with the last report kept. If
  // they carry on from the trail before it, what came between was false.
  const first = agreeing[0];
  for (
    let index = count - 2;
    index >= Math.max(0, count - 1 - MAX_DISPROVED_REPORTS);
    index -= 1
  ) {
    if (first.t - live[index].t > REJOIN_MS) break;
    if (follows(live[index], first, live[index - 1])) {
      return { keep: index + 1, add: agreeing, doubted: [] };
    }
  }
  if (waited) return { keep: count, add: agreeing, doubted: [] };
  // A lone first report has nothing behind it, so the two outvote it.
  if (count === 1) return { keep: 0, add: agreeing, doubted: [] };
  // Stale positions agree with each other too, and lie behind the aircraft.
  if (isBehind(last, first)) return wait(agreeing);
  return { keep: count, add: agreeing, doubted: [] };
}
