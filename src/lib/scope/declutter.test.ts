import assert from "node:assert/strict";
import test from "node:test";

import type { Activity, QueuePlace } from "./activity";
import {
  assignTiers,
  EMERGENCY_PRIORITY,
  FORCED_PRIORITY,
  labelBudget,
  LINED_UP_PRIORITY,
  MAX_FULL_LABELS,
  MIN_FULL_LABELS,
  PASSING_PRIORITY,
  plainPriority,
  standing,
  STANDING_PRIORITY,
  type PlainPriorityInput,
  type TierCandidate,
} from "./declutter";
import type { PlainTier } from "./types";

const ARRIVING: Activity = { kind: "arriving", runway: null, toThresholdNm: null };
const DEPARTING: Activity = { kind: "departing", runway: null, toThresholdNm: null };
const PASSING: Activity = { kind: "passing", runway: null, toThresholdNm: null };
const linedUp = (runway: string, nm: number): Activity => ({ kind: "arriving", runway, toThresholdNm: nm });
const place = (runway: string, n: number): QueuePlace => ({ runway, place: n, of: 3, minutes: n * 2 });

/** A level overflight 20 nm out, unless told otherwise. */
function priority(over: Partial<PlainPriorityInput> = {}): number {
  return plainPriority({
    selected: false,
    hovered: false,
    emergencyShown: false,
    activity: PASSING,
    queue: undefined,
    distanceNm: 20,
    heightAboveFieldFt: 36_000,
    coasting: false,
    ...over,
  });
}

/** The best an aircraft can do in its band, and the worst. */
const BEST = { distanceNm: 0, coasting: false };
const WORST = { distanceNm: 240, coasting: true };

/** A fresh departure: close in and low. */
const FRESH = { activity: DEPARTING, heightAboveFieldFt: 2_000 };

test("a phone gets about six full labels and two short ones", () => {
  assert.deepEqual(labelBudget(375, 760), { full: 6, short: 2 });
});

test("a tablet gets more, and a desktop the cap, with a third as many short ones", () => {
  assert.deepEqual(labelBudget(768, 1024), { full: MAX_FULL_LABELS, short: 5 });
  assert.deepEqual(labelBudget(1280, 760), { full: MAX_FULL_LABELS, short: 5 });
  assert.deepEqual(labelBudget(640, 600), { full: 8, short: 3 });
});

test("the budget is clamped at both ends", () => {
  assert.equal(labelBudget(200, 300).full, MIN_FULL_LABELS);
  assert.equal(labelBudget(3840, 2160).full, MAX_FULL_LABELS);
});

test("there are never more short labels than full ones", () => {
  for (const [w, h] of [
    [200, 300],
    [375, 760],
    [640, 600],
    [1280, 760],
    [3840, 2160],
  ]) {
    const budget = labelBudget(w, h);
    assert.ok(budget.short < budget.full, `${w}×${h}`);
  }
});

test("a size that is not a size gets the minimum", () => {
  for (const [w, h] of [
    [0, 760],
    [375, 0],
    [-375, -760],
    [Number.NaN, 760],
    [Number.POSITIVE_INFINITY, 760],
  ]) {
    assert.deepEqual(
      labelBudget(w, h),
      { full: MIN_FULL_LABELS, short: Math.round(MIN_FULL_LABELS / 3) },
      `${w}×${h}`,
    );
  }
});

test("the picked aircraft outranks the hovered one", () => {
  assert.ok(priority({ selected: true, ...WORST }) > priority({ hovered: true, ...BEST }));
});

test("the hovered aircraft outranks a shown emergency", () => {
  assert.ok(priority({ hovered: true, ...WORST }) > priority({ emergencyShown: true, ...BEST }));
});

test("a shown emergency outranks the next to land", () => {
  assert.ok(
    priority({ emergencyShown: true, ...WORST }) >
      priority({ activity: linedUp("22L", 0.5), queue: place("22L", 1), ...BEST }),
  );
});

test("an arrival lined up to land outranks a fresh departure", () => {
  assert.ok(
    priority({ activity: linedUp("22L", 14), queue: place("22L", 6), ...WORST }) >
      priority({ ...FRESH, ...BEST }),
  );
});

test("a fresh departure outranks other arrivals", () => {
  assert.ok(
    priority({ ...FRESH, distanceNm: 10, coasting: true }) > priority({ activity: ARRIVING, ...BEST }),
  );
});

test("other arrivals outrank other departures", () => {
  assert.ok(priority({ activity: ARRIVING, ...WORST }) > priority({ activity: DEPARTING, ...BEST }));
});

test("other departures outrank aircraft passing over", () => {
  assert.ok(priority({ activity: DEPARTING, ...WORST }) > priority({ activity: PASSING, ...BEST }));
});

test("an aircraft standing on the ground ranks below any overflight", () => {
  const parked = { activity: PASSING, ...BEST, groundSpeedKt: 0, heightAboveFieldFt: 0 };
  assert.ok(priority(parked) < priority({ activity: PASSING, ...WORST }));
  assert.ok(priority({ ...parked, activity: DEPARTING }) < priority({ activity: PASSING, ...WORST }));
  assert.ok(priority(parked) >= STANDING_PRIORITY);
  // Nearer the field still ranks higher among them.
  assert.ok(priority({ ...parked, distanceNm: 2 }) > priority({ ...parked, distanceNm: 9 }));
});

test("standing is slower than 40 kt; a helicopter that slow must also be low", () => {
  assert.equal(standing({ groundSpeedKt: 39, heightAboveFieldFt: 2_000 }), true);
  assert.equal(standing({ groundSpeedKt: 40, heightAboveFieldFt: 0 }), false);
  assert.equal(standing({ groundSpeedKt: null, heightAboveFieldFt: 0 }), false);
  assert.equal(standing({ heightAboveFieldFt: 0 }), false);
  assert.equal(standing({ groundSpeedKt: Number.NaN, heightAboveFieldFt: 0 }), false);
  assert.equal(standing({ groundSpeedKt: 0, rotorcraft: true, heightAboveFieldFt: 100 }), true);
  // Hovering over the city: still worth naming.
  assert.equal(standing({ groundSpeedKt: 0, rotorcraft: true, heightAboveFieldFt: 1_500 }), false);
  assert.equal(standing({ groundSpeedKt: 0, rotorcraft: true, heightAboveFieldFt: null }), false);
});

test("a picked or hovered aircraft is named however still it stands", () => {
  const parked = { groundSpeedKt: 0, heightAboveFieldFt: 0 };
  assert.ok(priority({ ...parked, selected: true }) >= FORCED_PRIORITY);
  assert.ok(priority({ ...parked, hovered: true }) >= FORCED_PRIORITY);
});

test("an aircraft with no answer yet ranks as passing over", () => {
  assert.equal(priority({ activity: undefined }), priority({ activity: PASSING }));
});

test("a departure is fresh within 10 nm and below 6,000 ft above the field", () => {
  const departure = (distanceNm: number, heightAboveFieldFt: number | null) =>
    priority({ activity: DEPARTING, distanceNm, heightAboveFieldFt });
  const otherArrival = priority({ activity: ARRIVING, ...BEST });
  assert.ok(departure(10, 5_999) > otherArrival);
  assert.ok(departure(10.1, 5_999) < otherArrival);
  assert.ok(departure(10, 6_000) < otherArrival);
  assert.ok(departure(5, null) < otherArrival);
});

test("inside a band, nearer the field ranks higher", () => {
  for (const activity of [ARRIVING, DEPARTING, PASSING]) {
    assert.ok(priority({ activity, distanceNm: 5 }) > priority({ activity, distanceNm: 6 }), activity.kind);
  }
  assert.ok(priority({ ...FRESH, distanceNm: 2 }) > priority({ ...FRESH, distanceNm: 3 }));
  assert.ok(
    priority({ emergencyShown: true, distanceNm: 30 }) > priority({ emergencyShown: true, distanceNm: 31 }),
  );
});

test("each runway's next to land is named before any runway's second", () => {
  // The leader for 22L is further out than the second in line for 22R.
  assert.ok(
    priority({ activity: linedUp("22L", 9), queue: place("22L", 1) }) >
      priority({ activity: linedUp("22R", 3), queue: place("22R", 2) }),
  );
  // Same place in line: nearer the threshold first.
  assert.ok(
    priority({ activity: linedUp("22L", 4), queue: place("22L", 1) }) >
      priority({ activity: linedUp("22R", 5), queue: place("22R", 1) }),
  );
});

test("a coasting aircraft drops to the bottom of its band, still ordered by distance", () => {
  assert.ok(
    priority({ activity: ARRIVING, distanceNm: 200 }) >
      priority({ activity: ARRIVING, distanceNm: 1, coasting: true }),
  );
  assert.ok(
    priority({ activity: ARRIVING, distanceNm: 1, coasting: true }) >
      priority({ activity: ARRIVING, distanceNm: 2, coasting: true }),
  );
  assert.ok(priority({ activity: PASSING, coasting: true }) >= PASSING_PRIORITY);
});

test("picked, hovered and shown emergencies are forced; nothing else is", () => {
  assert.equal(FORCED_PRIORITY, EMERGENCY_PRIORITY);
  assert.ok(priority({ selected: true, ...WORST }) >= FORCED_PRIORITY);
  assert.ok(priority({ hovered: true, ...WORST }) >= FORCED_PRIORITY);
  assert.ok(priority({ emergencyShown: true, ...WORST }) >= FORCED_PRIORITY);
  const nextToLand = priority({ activity: linedUp("22L", 0), queue: place("22L", 1), ...BEST });
  assert.ok(nextToLand >= LINED_UP_PRIORITY && nextToLand < FORCED_PRIORITY);
});

/** A candidate `nm` from the field, passing over unless told otherwise. */
const candidate = (id: string, nm: number, kind: TierCandidate["kind"] = "passing"): TierCandidate => ({
  id,
  kind,
  priority: priority({ activity: { kind, runway: null, toThresholdNm: null }, distanceNm: nm }),
});
const forced = (id: string, nm = 50): TierCandidate => ({
  id,
  kind: "passing",
  priority: priority({ emergencyShown: true, distanceNm: nm }),
});
const tiersOf = (map: Map<string, PlainTier>) => Object.fromEntries(map);

test("full labels go first, then short ones, then marks alone", () => {
  const candidates = [
    candidate("e", 50),
    candidate("a", 10),
    candidate("d", 40),
    candidate("b", 20),
    candidate("c", 30),
  ];
  const tiers = assignTiers(candidates, { full: 2, short: 2 });
  assert.deepEqual(tiersOf(tiers), { a: "full", b: "full", c: "short", d: "short" });
});

test("forced labels count against the full budget", () => {
  const candidates = [forced("x"), candidate("a", 10), candidate("b", 20), candidate("c", 30)];
  const tiers = assignTiers(candidates, { full: 2, short: 1 });
  assert.deepEqual(tiersOf(tiers), { x: "full", a: "full", b: "short" });
});

test("forced labels are always full, even past the budget", () => {
  const candidates = [forced("x"), forced("y"), forced("z"), candidate("a", 1), candidate("b", 2)];
  const tiers = assignTiers(candidates, { full: 2, short: 1 });
  assert.deepEqual(tiersOf(tiers), { x: "full", y: "full", z: "full", a: "short" });
  assert.deepEqual(tiersOf(assignTiers([forced("x")], { full: 0, short: 0 })), { x: "full" });
});

test("a held full label stays over a slightly better newcomer", () => {
  const held = candidate("held", 10);
  const newcomer = candidate("new", 9);
  const budget = { full: 1, short: 0 };
  assert.deepEqual(tiersOf(assignTiers([held, newcomer], budget)), { new: "full" });
  const previous = new Map<string, PlainTier>([["held", "full"]]);
  assert.deepEqual(tiersOf(assignTiers([held, newcomer], budget, { previous })), { held: "full" });
});

test("a held short label stays over a slightly better newcomer", () => {
  const previous = new Map<string, PlainTier>([["held", "short"]]);
  const candidates = [candidate("held", 10), candidate("new", 9)];
  const tiers = assignTiers(candidates, { full: 0, short: 1 }, { previous });
  assert.deepEqual(tiersOf(tiers), { held: "short" });
});

test("a held full label outweighs a held short one", () => {
  const previous = new Map<string, PlainTier>([
    ["was-full", "full"],
    ["was-short", "short"],
  ]);
  const candidates = [candidate("was-full", 10), candidate("was-short", 9)];
  const tiers = assignTiers(candidates, { full: 1, short: 1 }, { previous });
  assert.deepEqual(tiersOf(tiers), { "was-full": "full", "was-short": "short" });
});

test("a held label gives way to a much better newcomer", () => {
  const previous = new Map<string, PlainTier>([["held", "full"]]);
  const candidates = [candidate("held", 30), candidate("new", 2)];
  const tiers = assignTiers(candidates, { full: 1, short: 0 }, { previous });
  assert.deepEqual(tiersOf(tiers), { new: "full" });
});

test("a held label never outranks a newcomer from the band above", () => {
  const previous = new Map<string, PlainTier>([["held", "full"]]);
  // The best overflight against the worst departure.
  const held: TierCandidate = {
    id: "held",
    kind: "passing",
    priority: priority({ activity: PASSING, ...BEST }),
  };
  const newcomer: TierCandidate = {
    id: "new",
    kind: "departing",
    priority: priority({ activity: DEPARTING, ...WORST }),
  };
  const tiers = assignTiers([held, newcomer], { full: 1, short: 0 }, { previous });
  assert.deepEqual(tiersOf(tiers), { new: "full" });
});

test("a filter leaves only that kind competing, and forced labels still show", () => {
  const candidates = [
    candidate("arr-far", 30, "arriving"),
    candidate("arr-near", 5, "arriving"),
    candidate("dep", 2, "departing"),
    candidate("pass", 1),
    forced("x"),
  ];
  const tiers = assignTiers(candidates, { full: 2, short: 2 }, { filter: "arriving" });
  assert.deepEqual(tiersOf(tiers), { x: "full", "arr-near": "full", "arr-far": "short" });
  assert.equal(assignTiers(candidates, { full: 2, short: 2 }, { filter: null }).size, 4);
});

test("ties break by id, whatever the order they arrive in", () => {
  const same = (id: string): TierCandidate => ({ id, kind: "passing", priority: 150 });
  const budget = { full: 1, short: 1 };
  const one = assignTiers([same("c"), same("a"), same("b")], budget);
  const two = assignTiers([same("b"), same("c"), same("a")], budget);
  assert.deepEqual([...one], [
    ["a", "full"],
    ["b", "short"],
  ]);
  assert.deepEqual([...two], [...one]);
});

test("a budget that is not a count gives no labels but the forced ones", () => {
  const tiers = assignTiers([forced("x"), candidate("a", 1)], { full: Number.NaN, short: -3 });
  assert.deepEqual(tiersOf(tiers), { x: "full" });
});
