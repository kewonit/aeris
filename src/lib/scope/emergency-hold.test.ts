import assert from "node:assert/strict";
import test from "node:test";

import { createEmergencyHold, EMERGENCY_HOLD_MS, heldEmergencies } from "./emergency-hold";
import type { EmergencyKind, ScopeTarget } from "./types";

/** An aircraft 10 nm out, squawking `emergency` (or nothing). */
function target(id: string, emergency: EmergencyKind | null): ScopeTarget {
  return {
    id,
    callsign: id.toUpperCase(),
    registration: null,
    lng: -73.7789,
    lat: 40.8,
    altitudeFt: 11_000,
    verticalRateFpm: 0,
    trend: 0,
    groundSpeedKt: 250,
    trackDeg: 0,
    squawk: emergency ? "7700" : "1234",
    typeCode: "B738",
    wake: "M",
    emergency,
    ident: false,
    vfr: false,
    selectedAltFt: null,
    source: "adsb",
    status: "tracked",
    positionAgeMs: 1_000,
    filtered: false,
    distanceNm: 10,
    bearingDeg: 0,
    history: [],
  };
}

test("an emergency is not shown before it has held for 30 s", () => {
  const state = createEmergencyHold();
  assert.equal(heldEmergencies(state, [target("a", "emergency")], 0).size, 0);
  assert.equal(heldEmergencies(state, [target("a", "emergency")], 15_000).size, 0);
  assert.equal(heldEmergencies(state, [target("a", "emergency")], EMERGENCY_HOLD_MS - 1).size, 0);
});

test("an emergency is shown once it has held for 30 s", () => {
  const state = createEmergencyHold();
  heldEmergencies(state, [target("a", "radio"), target("b", null)], 0);
  const held = heldEmergencies(state, [target("a", "radio"), target("b", null)], EMERGENCY_HOLD_MS);
  assert.deepEqual([...held], ["a"]);
});

test("a change of kind starts the clock again", () => {
  const state = createEmergencyHold();
  heldEmergencies(state, [target("a", "emergency")], 0);
  heldEmergencies(state, [target("a", "radio")], 20_000);
  assert.equal(heldEmergencies(state, [target("a", "radio")], EMERGENCY_HOLD_MS).size, 0);
  assert.equal(heldEmergencies(state, [target("a", "radio")], 20_000 + EMERGENCY_HOLD_MS).has("a"), true);
});

test("a hijack code is never shown, however long it holds", () => {
  const state = createEmergencyHold();
  for (let atMs = 0; atMs <= 5 * EMERGENCY_HOLD_MS; atMs += 5_000) {
    assert.equal(heldEmergencies(state, [target("a", "hijack")], atMs).size, 0, `at ${atMs} ms`);
  }
});

test("an emergency that clears is forgotten at once", () => {
  const state = createEmergencyHold();
  heldEmergencies(state, [target("a", "emergency")], 0);
  assert.equal(heldEmergencies(state, [target("a", "emergency")], 30_000).has("a"), true);
  assert.equal(heldEmergencies(state, [target("a", null)], 31_000).size, 0);
  // Back on the code a moment later: the half minute starts over.
  assert.equal(heldEmergencies(state, [target("a", "emergency")], 32_000).size, 0);
  assert.equal(heldEmergencies(state, [target("a", "emergency")], 32_000 + EMERGENCY_HOLD_MS).has("a"), true);
});

test("a short gap in reports keeps the clock running", () => {
  const state = createEmergencyHold();
  heldEmergencies(state, [target("a", "emergency")], 0);
  heldEmergencies(state, [], 10_000);
  heldEmergencies(state, [], 25_000);
  assert.equal(heldEmergencies(state, [target("a", "emergency")], EMERGENCY_HOLD_MS).has("a"), true);
});

test("an aircraft missing for over a minute is forgotten", () => {
  const state = createEmergencyHold();
  heldEmergencies(state, [target("a", "emergency")], 0);
  heldEmergencies(state, [], 61_000);
  assert.equal(state.memory.has("a"), false);
  assert.equal(heldEmergencies(state, [target("a", "emergency")], 70_000).size, 0);
  assert.equal(heldEmergencies(state, [target("a", "emergency")], 70_000 + EMERGENCY_HOLD_MS).has("a"), true);
});
