import type { FlightState } from "@/lib/opensky";

/**
 * The moment traffic is drawn at, in the providers' own clock.
 *
 * Reports arrive every few seconds, each already some seconds old. Drawn
 * "now", every aircraft would be guessed past its newest report and pulled
 * back with each poll. Drawn a little behind instead, by about a poll plus
 * the usual age of a report, almost every aircraft is between two reports
 * it has, and flies the path between them exactly.
 *
 * How far behind adapts to the feed, and changes by slewing: the drawn
 * moment runs at most 2% fast or slow, never jumps, and never runs back,
 * so no aircraft visibly changes speed when it does.
 */

/** Drawn this far behind until the feed has shown how late it runs. */
export const DEFAULT_PLAYBACK_DELAY_MS = 8_000;
export const MIN_PLAYBACK_DELAY_MS = 4_000;
export const MAX_PLAYBACK_DELAY_MS = 15_000;
/** Kept on top of the usual lateness, for a poll that runs a little late. */
const DELAY_MARGIN_MS = 500;
/** The share of reports the delay leaves time for. */
const DELAY_PERCENTILE = 0.85;
/** Recent report ages kept to judge the delay by. */
const AGE_HISTORY = 600;
/** Too few ages to judge the delay by yet. */
const MIN_AGES = 20;
/** Polls whose quickest answer sets the providers' clock. */
const OFFSET_HISTORY = 12;
/** The drawn moment runs at most this much fast or slow while it slews... */
export const MAX_SLEW = 0.02;
/** ...gathering and losing that pace over a couple of seconds... */
const SLEW_CHANGE_PER_S = 0.01;
/** ...and aiming to close the gap over about this long. */
const SLEW_CLOSE_MS = 10_000;
/** Further off than this, as after a long sleep, the drawn moment resets. */
const RESET_MS = 30_000;
/** A report older than this when its successor came says nothing. */
const MAX_AGE_MS = 60_000;

export type PlaybackClock = {
  /** Local time less providers' time, from each recent poll's quickest. */
  offsets: number[];
  /** How old each aircraft's newest report was when its next one came. */
  ages: number[];
  /** Each aircraft's newest report time, in the providers' clock. */
  newest: Map<string, number>;
  /** The delay the drawn moment is slewing towards. */
  targetDelayMs: number;
  /** The drawn moment, and the local time it was worked out at. */
  renderTime: number | null;
  renderAt: number;
  /** How much faster than real time the drawn moment runs, while slewing. */
  slew: number;
};

export function createPlaybackClock(): PlaybackClock {
  return {
    offsets: [],
    ages: [],
    newest: new Map(),
    targetDelayMs: DEFAULT_PLAYBACK_DELAY_MS,
    renderTime: null,
    renderAt: 0,
    slew: 0,
  };
}

function percentile(values: number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];
}

/**
 * Local time, for observePoll and playbackTime alike. Both must be given
 * this clock: `performance.now()` stands still while some computers sleep
 * and `Date.now()` does not, so with one given each, traffic would be drawn
 * as far behind as the computer had slept.
 */
export function playbackLocalTime(frameTime: number): number {
  return performance.timeOrigin + frameTime;
}

/** Local time less the providers' time, or null before any poll. */
export function clockOffsetMs(clock: PlaybackClock): number | null {
  return clock.offsets.length ? Math.min(...clock.offsets) : null;
}

/**
 * Takes in a poll that arrived at local time `receivedAt`: how far the
 * providers' clock runs from ours, and how stale each aircraft's newest
 * report had grown by the time this one replaced it.
 */
export function observePoll(
  clock: PlaybackClock,
  flights: FlightState[],
  receivedAt: number,
): void {
  let quickest = Infinity;
  for (const flight of flights) {
    const response = flight.provenance?.responseTime;
    if (response != null && Number.isFinite(response)) {
      quickest = Math.min(quickest, receivedAt - response);
    }
  }
  if (Number.isFinite(quickest)) {
    clock.offsets.push(quickest);
    if (clock.offsets.length > OFFSET_HISTORY) clock.offsets.shift();
  }
  const offset = clockOffsetMs(clock);
  if (offset === null) return;
  const providerNow = receivedAt - offset;

  const seen = new Set<string>();
  for (const flight of flights) {
    const observed = flight.provenance?.observationTime;
    if (observed == null || !Number.isFinite(observed)) continue;
    seen.add(flight.icao24);
    const before = clock.newest.get(flight.icao24);
    if (before !== undefined && observed <= before) continue;
    if (before !== undefined) {
      const age = providerNow - before;
      if (age > 0 && age < MAX_AGE_MS) clock.ages.push(age);
    }
    clock.newest.set(flight.icao24, observed);
  }
  for (const icao24 of clock.newest.keys()) {
    if (!seen.has(icao24)) clock.newest.delete(icao24);
  }
  if (clock.ages.length > AGE_HISTORY) {
    clock.ages.splice(0, clock.ages.length - AGE_HISTORY);
  }
  if (clock.ages.length >= MIN_AGES) {
    clock.targetDelayMs = Math.min(
      MAX_PLAYBACK_DELAY_MS,
      Math.max(
        MIN_PLAYBACK_DELAY_MS,
        percentile(clock.ages, DELAY_PERCENTILE) + DELAY_MARGIN_MS,
      ),
    );
  }
}

/**
 * The moment traffic is drawn at, local time `now`, in the providers'
 * clock. It advances with `now`, slewing at most 2% towards the target
 * delay, and eases into and out of that, so it never jumps, runs back, or
 * visibly changes the speed of anything drawn.
 *
 * It sets off with the first poll. Until then the providers' clock is not
 * known, and ours can be minutes out, which would take as long to slew off.
 */
export function playbackTime(clock: PlaybackClock, now: number): number {
  const offset = clockOffsetMs(clock);
  if (offset === null) return now - clock.targetDelayMs;
  const target = now - offset - clock.targetDelayMs;
  if (clock.renderTime === null) {
    clock.renderTime = target;
    clock.renderAt = now;
    return target;
  }
  const elapsed = Math.max(0, now - clock.renderAt);
  const natural = clock.renderTime + elapsed;
  const behind = target - natural;
  let next: number;
  if (Math.abs(behind) > RESET_MS) {
    next = Math.max(target, clock.renderTime);
    clock.slew = 0;
  } else {
    const wanted = Math.max(
      -MAX_SLEW,
      Math.min(MAX_SLEW, behind / SLEW_CLOSE_MS),
    );
    const change = SLEW_CHANGE_PER_S * (elapsed / 1_000);
    clock.slew += Math.max(-change, Math.min(change, wanted - clock.slew));
    next = natural + clock.slew * elapsed;
  }
  clock.renderTime = next;
  clock.renderAt = now;
  return next;
}
