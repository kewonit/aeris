import assert from "node:assert/strict";
import test from "node:test";

import type { Activity, QueuePlace } from "./activity";
import {
  EMERGENCY_PRIORITY,
  FORCED_PRIORITY,
  LINED_UP_PRIORITY,
  PASSING_PRIORITY,
  plainPriority,
  standing,
  STANDING_PRIORITY,
  STICKY_BONUS,
  type PlainPriorityInput,
} from "./declutter";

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

test("the bonus for a label already shown never lifts it into the band above, or over a live one", () => {
  assert.ok(
    priority({ activity: PASSING, ...BEST }) + STICKY_BONUS < priority({ activity: DEPARTING, distanceNm: 240 }),
  );
  assert.ok(
    priority({ activity: ARRIVING, distanceNm: 0, coasting: true }) + STICKY_BONUS <
      priority({ activity: ARRIVING, distanceNm: 240 }),
  );
});
