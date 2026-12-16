import assert from "node:assert/strict";
import test from "node:test";
import {
  compassWords,
  describeAlert,
  describeEmergency,
  describeScope,
  describeTarget,
  plainSummary,
  spokenName,
} from "./describe";
import type { ScopeAlert, ScopeTarget } from "./types";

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
    "Airbus A321neo · 21,400 feet, descending · 427 knots · 34 miles north-west of JFK",
  );
  assert.equal(plainSummary({ ...t, trend: 0, groundSpeedKt: null }, "JFK"), "21,400 feet · 34 miles north-west of JFK");
});
