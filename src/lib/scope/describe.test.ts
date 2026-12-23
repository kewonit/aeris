import assert from "node:assert/strict";
import test from "node:test";
import type { Activity, QueuePlace } from "./activity";
import {
  colourWords,
  activitySentence,
  compassWords,
  countsWords,
  describeAlert,
  describeEmergency,
  describePlainScope,
  describeScope,
  describeTarget,
  emergencyPlainWords,
  knotsAsMph,
  nmiAsMiles,
  ordinal,
  plainSummary,
  sizeWords,
  spokenName,
} from "./describe";
import type { EmergencyKind, ScopeAlert, ScopeTarget } from "./types";

function target(overrides: Partial<ScopeTarget> = {}): ScopeTarget {
  return {
    id: "a1b2c3",
    callsign: "DAL1234",
    registration: "N801DZ",
    lng: -73.7,
    lat: 40.7,
    altitudeFt: 4520,
    verticalRateFpm: -1200,
    trend: -1,
    groundSpeedKt: 250,
    trackDeg: 90,
    squawk: "4521",
    typeCode: "B739",
    wake: "M",
    emergency: null,
    ident: false,
    vfr: false,
    selectedAltFt: 3000,
    source: "adsb",
    status: "tracked",
    positionAgeMs: 2000,
    filtered: false,
    distanceNm: 12.3,
    bearingDeg: 47,
    history: [],
    ...overrides,
  };
}

test("a selected aircraft is described in plain words", () => {
  assert.equal(
    describeTarget(target(), "JFK", "Boeing 737-900"),
    "Delta Air Lines 1234, Boeing 737-900, 4,500 feet descending, 250 knots, 12 miles north-east of JFK",
  );
  assert.equal(
    describeTarget(target({ trend: 1, altitudeFt: 12000, bearingDeg: 180, distanceNm: 1 }), "JFK"),
    "Delta Air Lines 1234, B739, 12,000 feet climbing, 250 knots, 1 mile south of JFK",
  );
});

test("an aircraft with no airline is called by its callsign, registration or address", () => {
  assert.equal(spokenName(target({ callsign: "N12345" })), "N12345");
  assert.equal(spokenName(target({ callsign: null })), "N801DZ");
  assert.equal(spokenName(target({ callsign: null, registration: null })), "aircraft A1B2C3");
});

test("an unknown altitude and an emergency are said", () => {
  const text = describeTarget(
    target({ altitudeFt: null, groundSpeedKt: null, squawk: "7700", emergency: "emergency", distanceNm: 0.4 }),
    "JFK",
  );
  assert.equal(text, "Delta Air Lines 1234, B739, altitude unknown, over JFK, squawking 7700, emergency");
  assert.equal(
    describeEmergency(target({ squawk: "7600", emergency: "radio" })),
    "Delta Air Lines 1234 squawking 7600, radio failure.",
  );
  assert.equal(describeEmergency(target()), null);
});

test("the scope is summed up as a count within range, with how to pick one", () => {
  assert.equal(
    describeScope(143, 40, "JFK"),
    "143 aircraft within 40 nautical miles of JFK. Type a callsign and press Enter to select one.",
  );
  assert.equal(describeScope(0, 12.5, "JFK"), "No aircraft within 12.5 nautical miles of JFK.");
});

test("the plain view sums the scope up by what the traffic is doing, with no word of typing", () => {
  assert.equal(
    describePlainScope({ arriving: 6, departing: 4, passing: 38 }, "JFK"),
    "48 aircraft on the radar around JFK: 6 landing, 4 leaving, 38 passing.",
  );
  assert.equal(
    describePlainScope({ arriving: 0, departing: 0, passing: 0 }, "JFK"),
    "No aircraft on the radar around JFK.",
  );
});

test("a conflict alert names both aircraft, the gap now and the closest predicted", () => {
  const alert: ScopeAlert = {
    id: "a1b2c3|d4e5f6",
    kind: "ca",
    a: "a1b2c3",
    b: "d4e5f6",
    cpaNm: 0.8,
    cpaS: 45,
    vertAtCpaFt: -310,
    nowNm: 2.14,
    nowVertFt: 500,
    firstAtMs: 0,
  };
  assert.equal(
    describeAlert(alert, [target()]),
    "Conflict alert: Delta Air Lines 1234 and aircraft D4E5F6, 2.1 miles apart. Closest 0.8 miles and 300 feet in 45 seconds.",
  );
});

test("bearings read as eight compass points", () => {
  assert.equal(compassWords(0), "north");
  assert.equal(compassWords(359), "north");
  assert.equal(compassWords(135), "south-east");
  assert.equal(compassWords(290), "west");
});

test("the strip's plain line gives type, altitude, speed and place without the name", () => {
  const t = target({ altitudeFt: 21_420, trend: -1, groundSpeedKt: 427, distanceNm: 34.2, bearingDeg: 315 });
  assert.equal(
    plainSummary(t, "JFK", "Airbus A321neo"),
    "Airbus A321neo, 21,400 feet, descending, 427 knots, 34 miles north-west of JFK",
  );
  assert.equal(plainSummary({ ...t, trend: 0, groundSpeedKt: null }, "JFK"), "21,400 feet, 34 miles north-west of JFK");
  assert.doesNotMatch(plainSummary(t, "JFK", "Airbus A321neo"), /·/);
});

const arriving = (runway: string | null = null): Activity => ({
  kind: "arriving",
  runway,
  toThresholdNm: runway ? 6 : null,
});
const departing: Activity = { kind: "departing", runway: null, toThresholdNm: null };
const passing: Activity = { kind: "passing", runway: null, toThresholdNm: null };
const queue = (place: number, minutes: number | null, runway = "22L"): QueuePlace => ({
  runway,
  place,
  of: Math.max(place, 3),
  minutes,
});

test("an arrival lined up with a runway says its place in the queue and how far out", () => {
  const t = target();
  assert.equal(
    activitySentence(t, arriving("22L"), queue(1, 2), "JFK"),
    "Lined up for runway 22L, next to land, about 2 minutes out.",
  );
  assert.equal(
    activitySentence(t, arriving("22L"), queue(3, 6), "JFK"),
    "Lined up for runway 22L, 3rd to land, about 6 minutes out.",
  );
  assert.equal(
    activitySentence(t, arriving("22L"), queue(1, 1), "JFK"),
    "Lined up for runway 22L, next to land, about 1 minute out.",
  );
  // Minutes unknown: left out.
  assert.equal(activitySentence(t, arriving("22L"), queue(2, null), "JFK"), "Lined up for runway 22L, 2nd to land.");
  // No place, or a place in another runway's queue: the runway alone.
  assert.equal(activitySentence(t, arriving("22L"), null, "JFK"), "Lined up for runway 22L.");
  assert.equal(activitySentence(t, arriving("22L"), queue(1, 2, "22R"), "JFK"), "Lined up for runway 22L.");
});

test("an arrival not yet lined up is heading in, from a distance and direction", () => {
  assert.equal(
    activitySentence(target({ distanceNm: 18.4, bearingDeg: 47 }), arriving(), null, "JFK"),
    "Heading in to JFK, 18 nautical miles to the north-east.",
  );
  assert.equal(
    activitySentence(target({ distanceNm: 1.2, bearingDeg: 270 }), arriving(), null, "JFK"),
    "Heading in to JFK, 1 nautical mile to the west.",
  );
  assert.equal(activitySentence(target({ distanceNm: 0.6 }), arriving(), null, "JFK"), "Heading in, over JFK.");
});

test("a departure is climbing away, or heading away when it is not climbing", () => {
  assert.equal(
    activitySentence(target({ trend: 1, distanceNm: 9, bearingDeg: 180 }), departing, null, "JFK"),
    "Climbing away from JFK, 9 nautical miles to the south.",
  );
  assert.equal(
    activitySentence(target({ trend: 0, distanceNm: 9, bearingDeg: 180 }), departing, null, "JFK"),
    "Heading away from JFK, 9 nautical miles to the south.",
  );
  assert.equal(
    activitySentence(target({ trend: -1, distanceNm: 12, bearingDeg: 90 }), departing, null, "LHR"),
    "Heading away from LHR, 12 nautical miles to the east.",
  );
  assert.equal(activitySentence(target({ trend: 1, distanceNm: 0.3 }), departing, null, "JFK"), "Climbing away, over JFK.");
});

test("an overflight is passing over, at its height when that is known", () => {
  const high = target({ altitudeFt: 36_020, trend: 0, distanceNm: 22, bearingDeg: 2 });
  assert.equal(
    activitySentence(high, passing, null, "JFK"),
    "Passing over at 36,000 feet, 22 nautical miles north of JFK.",
  );
  assert.equal(
    activitySentence({ ...high, altitudeFt: null }, passing, null, "JFK"),
    "Passing over, 22 nautical miles north of JFK.",
  );
  assert.equal(activitySentence({ ...high, distanceNm: 0.9 }, passing, null, "JFK"), "Passing over JFK at 36,000 feet.");
  assert.equal(activitySentence({ ...high, distanceNm: 0.9, altitudeFt: null }, passing, null, "JFK"), "Passing over JFK.");
});

test("an aircraft using another airport says which, never that it is passing over", () => {
  const near = target({ altitudeFt: 2_000, trend: -1, distanceNm: 10, bearingDeg: 0 });
  const lga = { ...passing, elsewhere: "LGA" };
  assert.equal(
    activitySentence(near, lga, null, "JFK"),
    "Flying to or from LGA, 10 nautical miles north of JFK.",
  );
  assert.match(describeTarget(near, "JFK", null, lga), /using LGA/);
});

test("an aircraft standing at the airport is on the ground, whatever else it seems to be doing", () => {
  const parked = target({ altitudeFt: 0, trend: 0, distanceNm: 0.6, bearingDeg: 0 });
  assert.equal(activitySentence(parked, { ...passing, onGround: true }, null, "JFK"), "On the ground at JFK.");
  const rolling = { kind: "arriving" as const, runway: "22L", toThresholdNm: 0, onGround: true };
  assert.equal(activitySentence(parked, rolling, null, "JFK"), "On the ground at JFK.");
  // On the ground at some other airport is not on the ground here.
  assert.doesNotMatch(activitySentence({ ...parked, distanceNm: 9 }, rolling, null, "JFK"), /ground/);
});

test("each colour is named in words, so nobody has to tell it by eye", () => {
  assert.match(colourWords("arriving"), /^Green .*landing/);
  assert.match(colourWords("departing"), /^Amber .*leaving/);
  assert.match(colourWords("passing"), /^Grey .*passing/);
});

test("without an activity the sentence says only where the aircraft is", () => {
  const t = target({ altitudeFt: 4_520, distanceNm: 12.3, bearingDeg: 47 });
  assert.equal(activitySentence(t, null, null, "JFK"), "At 4,500 feet, 12 nautical miles north-east of JFK.");
  assert.equal(activitySentence({ ...t, altitudeFt: null }, undefined, null, "JFK"), "12 nautical miles north-east of JFK.");
  assert.equal(activitySentence({ ...t, distanceNm: 0.2 }, null, null, "JFK"), "At 4,500 feet, over JFK.");
});

test("sentences observe, and never use a middle dot", () => {
  const cases: [Partial<ScopeTarget>, Activity | null, QueuePlace | null][] = [
    [{}, arriving("04R"), queue(4, 9, "04R")],
    [{}, arriving(), null],
    [{ trend: 1 }, departing, null],
    [{}, passing, null],
    [{ distanceNm: 0.1 }, null, null],
  ];
  for (const [over, activity, place] of cases) {
    const sentence = activitySentence(target(over), activity, place, "JFK");
    assert.match(sentence, /^[A-Z0-9].*\.$/, sentence);
    assert.doesNotMatch(sentence, /·|will|going to|because|intends|planned/i, sentence);
  }
});

test("ordinals read as people say them", () => {
  const read = [1, 2, 3, 4, 10, 11, 12, 13, 14, 21, 22, 23, 24, 101, 111, 112, 113, 121].map(ordinal);
  assert.deepEqual(read, [
    "1st", "2nd", "3rd", "4th", "10th", "11th", "12th", "13th", "14th",
    "21st", "22nd", "23rd", "24th", "101st", "111th", "112th", "113th", "121st",
  ]);
  const place = (n: number) => activitySentence(target(), arriving("22L"), queue(n, null), "JFK");
  assert.equal(place(1), "Lined up for runway 22L, next to land.");
  assert.equal(place(11), "Lined up for runway 22L, 11th to land.");
  assert.equal(place(12), "Lined up for runway 22L, 12th to land.");
  assert.equal(place(13), "Lined up for runway 22L, 13th to land.");
  assert.equal(place(21), "Lined up for runway 22L, 21st to land.");
});

test("the counts read as the top bar says them", () => {
  assert.equal(countsWords({ arriving: 6, departing: 4, passing: 48 }), "6 landing, 4 leaving, 48 passing");
  assert.equal(countsWords({ arriving: 0, departing: 0, passing: 1_204 }), "0 landing, 0 leaving, 1,204 passing");
});

test("an emergency is said calmly, and a hijack code not at all", () => {
  const said: Record<EmergencyKind, string | null> = {
    emergency: "This crew has asked controllers for priority.",
    radio: "This aircraft has signalled a radio problem.",
    minFuel: "This crew has told controllers it is low on fuel.",
    medical: "This crew has reported a medical situation on board.",
    lostLink: "This aircraft has signalled a lost control link.",
    hijack: null,
  };
  for (const [kind, words] of Object.entries(said) as [EmergencyKind, string | null][]) {
    assert.equal(emergencyPlainWords(kind), words, kind);
    if (words) assert.doesNotMatch(words, /7[0-9]{3}|squawk|emergency|hijack|!/i, kind);
  }
});

test("knots and nautical miles have one everyday equivalent each", () => {
  assert.equal(knotsAsMph(160), 185);
  assert.equal(knotsAsMph(250), 290);
  assert.equal(knotsAsMph(480), 550);
  assert.equal(knotsAsMph(0), 0);
  assert.equal(nmiAsMiles(1), 1.2);
  assert.equal(nmiAsMiles(5), 5.8);
  assert.equal(nmiAsMiles(8.6), 9.9);
  // From 10 miles on, whole miles.
  assert.equal(nmiAsMiles(8.69), 10);
  assert.equal(nmiAsMiles(10), 12);
  assert.equal(nmiAsMiles(40), 46);
});

test("an aircraft's size is put in everyday words", () => {
  assert.equal(sizeWords({ wake: "L" }), "small plane");
  assert.equal(sizeWords({ wake: "M" }), "airliner");
  assert.equal(sizeWords({ wake: "H" }), "wide-body");
  assert.equal(sizeWords({ wake: "J" }), "superjumbo");
  assert.equal(sizeWords({ wake: null }), null);
  assert.equal(sizeWords({ wake: "L", rotorcraft: true }), "helicopter");
  assert.equal(sizeWords({ wake: null, rotorcraft: true }), "helicopter");
  assert.equal(sizeWords({ wake: "M", rotorcraft: false }), "airliner");
});

test("the announcement says what the aircraft is doing, after its name", () => {
  const t = target();
  const without = describeTarget(t, "JFK", "Boeing 737-900");
  assert.equal(describeTarget(t, "JFK", "Boeing 737-900", null), without);
  assert.equal(describeTarget(t, "JFK", "Boeing 737-900", undefined), without);
  assert.equal(
    describeTarget(t, "JFK", "Boeing 737-900", arriving("22L")),
    "Delta Air Lines 1234, lined up for runway 22L, Boeing 737-900, 4,500 feet descending, 250 knots, 12 miles north-east of JFK",
  );
  assert.match(describeTarget(t, "JFK", null, arriving()), /^Delta Air Lines 1234, arriving, B739,/);
  assert.match(describeTarget(t, "JFK", null, departing), /^Delta Air Lines 1234, departing, B739,/);
  assert.match(describeTarget(t, "JFK", null, passing), /^Delta Air Lines 1234, passing, B739,/);
});
