/*
 * Which aircraft the plain view would rather name. A controller reads a
 * label beside every target; a visitor cannot read two hundred, and the
 * eye wants a handful of names with quiet marks around them.
 *
 * The order is what a visitor most wants named: the aircraft they chose,
 * then one in difficulty, then the arrivals lined up to land, fresh
 * departures, the rest of the local traffic, the overflights, and last
 * anything standing on the ground.
 */

import type { Activity, QueuePlace } from "./activity";

/*
 * Priority bands, highest first, a hundred apart. Every aircraft in a band
 * outranks every aircraft in the bands below it, however near or far.
 */
export const SELECTED_PRIORITY = 800;
export const HOVERED_PRIORITY = 700;
export const EMERGENCY_PRIORITY = 600;
export const LINED_UP_PRIORITY = 500;
export const FRESH_DEPARTURE_PRIORITY = 400;
export const ARRIVING_PRIORITY = 300;
export const DEPARTING_PRIORITY = 200;
export const PASSING_PRIORITY = 100;
export const STANDING_PRIORITY = 0;

/** At or above this a label is always shown. */
export const FORCED_PRIORITY = EMERGENCY_PRIORITY;

/*
 * Inside a band (100 wide), a coasting aircraft, with no report for 15 s,
 * sits in the bottom 10 and every other one between 20 and 90. The gaps
 * are wider than the bonus below, so a label held from the last sweep
 * never lifts a coasting aircraft over a live one, nor anything into the
 * band above.
 */
const COAST_SPAN = 10;
const LIVE_FLOOR = 20;
const LIVE_SPAN = 70;

/**
 * Added for ranking only to an aircraft already labelled, so a slightly
 * better newcomer does not take its label and a crowded picture does not
 * flicker.
 */
export const STICKY_BONUS = 8;

/**
 * Nearness halves by 10 nm and quarters by 30: a few miles matter most
 * close in, where the labels crowd.
 */
const NEAR_NM = 10;

/** Places in a runway's line told apart; further back they go by distance alone. */
const QUEUE_SLOTS = 8;

/** A departure this close and this low has just left, and is worth naming. */
const FRESH_DEPARTURE_NM = 10;
const FRESH_DEPARTURE_FT = 6_000;

/**
 * Slower than this an aeroplane is on the ground: "0 ft 0 kt" names
 * nothing a visitor is watching. A helicopter that slow may be hovering,
 * so it counts as standing only this close to the ground as well.
 */
const STANDING_KT = 40;
const STANDING_ROTOR_FT = 300;

/** 1 at the field, falling toward 0 far out. */
function nearness(nm: number): number {
  if (!Number.isFinite(nm)) return 0;
  return 1 / (1 + Math.max(0, nm) / NEAR_NM);
}

/**
 * Each runway's next to land comes first, then the second of each, and
 * so on, nearer the threshold first within a place: with two runways in
 * use, both leaders are named before either one's follower.
 */
function queueRank(queue: QueuePlace | undefined, toThresholdNm: number): number {
  const place = queue ? Math.min(Math.max(1, queue.place), QUEUE_SLOTS) : QUEUE_SLOTS;
  return (QUEUE_SLOTS - place + nearness(toThresholdNm)) / QUEUE_SLOTS;
}

export type PlainPriorityInput = {
  selected: boolean;
  hovered: boolean;
  /** Its emergency has held long enough to show (see emergency-hold.ts). */
  emergencyShown: boolean;
  activity: Activity | undefined;
  queue: QueuePlace | undefined;
  /** From the scope's airport. */
  distanceNm: number;
  heightAboveFieldFt: number | null;
  coasting: boolean;
  /** Absent: not known, and so not standing. */
  groundSpeedKt?: number | null;
  rotorcraft?: boolean;
};

/** Stopped or taxiing on the ground, as far as its speed and height say. */
export function standing(input: Pick<PlainPriorityInput, "groundSpeedKt" | "rotorcraft" | "heightAboveFieldFt">): boolean {
  const speed = input.groundSpeedKt;
  if (speed === null || speed === undefined || !Number.isFinite(speed) || speed >= STANDING_KT) return false;
  if (!input.rotorcraft) return true;
  const height = input.heightAboveFieldFt;
  return height !== null && height < STANDING_ROTOR_FT;
}

/** The band an aircraft belongs to, and how high in it (0 to 1). */
function band(input: PlainPriorityInput): { floor: number; rank: number } {
  const near = nearness(input.distanceNm);
  if (input.selected) return { floor: SELECTED_PRIORITY, rank: near };
  if (input.hovered) return { floor: HOVERED_PRIORITY, rank: near };
  if (input.emergencyShown) return { floor: EMERGENCY_PRIORITY, rank: near };
  if (standing(input)) return { floor: STANDING_PRIORITY, rank: near };

  // An aircraft with no answer yet is drawn as passing over, so it ranks as one.
  const activity = input.activity;
  const kind = activity?.kind ?? "passing";
  if (activity?.kind === "arriving" && activity.runway !== null) {
    return {
      floor: LINED_UP_PRIORITY,
      rank: queueRank(input.queue, activity.toThresholdNm ?? input.distanceNm),
    };
  }
  if (kind === "departing") {
    const height = input.heightAboveFieldFt;
    const fresh =
      input.distanceNm <= FRESH_DEPARTURE_NM && height !== null && height < FRESH_DEPARTURE_FT;
    return { floor: fresh ? FRESH_DEPARTURE_PRIORITY : DEPARTING_PRIORITY, rank: near };
  }
  if (kind === "arriving") return { floor: ARRIVING_PRIORITY, rank: near };
  return { floor: PASSING_PRIORITY, rank: near };
}

/** Higher wins. Bands are strict; distance, or place in the landing line, orders each band. */
export function plainPriority(input: PlainPriorityInput): number {
  const { floor, rank } = band(input);
  return input.coasting ? floor + COAST_SPAN * rank : floor + LIVE_FLOOR + LIVE_SPAN * rank;
}
