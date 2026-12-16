import assert from "node:assert/strict";
import test from "node:test";

import { ILLEGAL_TRACK, parsePreviewCommand } from "./preview";
import type { ScopeTarget } from "./types";

function target(id: string, extra: Partial<ScopeTarget> = {}): ScopeTarget {
  return {
    id,
    callsign: null,
    registration: null,
    lng: -73.78,
    lat: 40.64,
    altitudeFt: 5000,
    verticalRateFpm: 0,
    trend: 0,
    groundSpeedKt: 250,
    trackDeg: 90,
    squawk: null,
    typeCode: null,
    wake: null,
    emergency: null,
    ident: false,
    vfr: false,
    selectedAltFt: null,
    source: null,
    status: "tracked",
    positionAgeMs: 0,
    filtered: false,
    distanceNm: 10,
    bearingDeg: 0,
    history: [],
    ...extra,
  };
}

const TARGETS: readonly ScopeTarget[] = [
  target("a00001", { callsign: "DAL123", squawk: "4521", distanceNm: 12, registration: "N301DN" }),
  target("a00002", { callsign: "DAL1234", squawk: "4522", distanceNm: 5 }),
  target("a00003", { callsign: "UAL88 ", squawk: "1200", distanceNm: 30 }),
  target("a00004", { callsign: "N512SP", squawk: "1200", distanceNm: 8 }),
  target("400abc", { callsign: "BAW117", registration: "G-STBA", distanceNm: 60 }),
  target("a00006", { callsign: null, squawk: "7700", distanceNm: 40 }),
];

const none = { selectedId: null };

function select(text: string, selectedId: string | null = null) {
  return parsePreviewCommand(text, TARGETS, { selectedId });
}

test("a callsign typed in any case selects that aircraft", () => {
  assert.deepEqual(select("dal123"), { kind: "select", id: "a00001" });
  assert.deepEqual(select(" DAL123 "), { kind: "select", id: "a00001" });
  assert.deepEqual(select("ual88"), { kind: "select", id: "a00003" });
  assert.deepEqual(select("baw117"), { kind: "select", id: "400abc" });
});

test("the first letters of a callsign select the nearest match", () => {
  assert.deepEqual(select("DAL12"), { kind: "select", id: "a00002" });
  assert.deepEqual(select("BAW"), { kind: "select", id: "400abc" });
});

test("entering the same letters again steps to the next nearest match", () => {
  assert.deepEqual(select("DAL12", "a00002"), { kind: "select", id: "a00001" });
  assert.deepEqual(select("DAL12", "a00001"), { kind: "select", id: "a00002" });
  assert.deepEqual(select("DAL123", "a00001"), { kind: "select", id: "a00001" });
});

test("four octal digits select by squawk", () => {
  assert.deepEqual(select("7700"), { kind: "select", id: "a00006" });
  assert.deepEqual(select("4522"), { kind: "select", id: "a00002" });
  // Two VFR aircraft squawk 1200: the nearer to the airport comes first.
  assert.deepEqual(select("1200"), { kind: "select", id: "a00004" });
  assert.deepEqual(select("1200", "a00004"), { kind: "select", id: "a00003" });
  // 8 and 9 are no beacon digits.
  assert.deepEqual(select("1289"), { kind: "none", message: ILLEGAL_TRACK });
});

test("a single digit sets the leader direction and 5 returns it to automatic", () => {
  const leader = (text: string) => parsePreviewCommand(text, TARGETS, none);

  assert.deepEqual(leader("8"), { kind: "leader", dir: "N" });
  assert.deepEqual(leader("9"), { kind: "leader", dir: "NE" });
  assert.deepEqual(leader("6"), { kind: "leader", dir: "E" });
  assert.deepEqual(leader("3"), { kind: "leader", dir: "SE" });
  assert.deepEqual(leader("2"), { kind: "leader", dir: "S" });
  assert.deepEqual(leader("1"), { kind: "leader", dir: "SW" });
  assert.deepEqual(leader("4"), { kind: "leader", dir: "W" });
  assert.deepEqual(leader("7"), { kind: "leader", dir: "NW" });
  assert.deepEqual(leader("5"), { kind: "leader", dir: "auto" });
  assert.equal(leader("0").kind, "none");
});

test("a flight number finds the callsign it flies under", () => {
  assert.deepEqual(select("DL123"), { kind: "select", id: "a00001" });
  assert.deepEqual(select("ua88"), { kind: "select", id: "a00003" });
  assert.deepEqual(select("BA117"), { kind: "select", id: "400abc" });
});

test("a registration or an ICAO address selects the aircraft", () => {
  assert.deepEqual(select("GSTBA"), { kind: "select", id: "400abc" });
  assert.deepEqual(select("n301dn"), { kind: "select", id: "a00001" });
  assert.deepEqual(select("400ABC"), { kind: "select", id: "400abc" });
});

test("an entry that matches nothing answers NO MATCH", () => {
  assert.deepEqual(select("SWA9"), { kind: "none", message: "NO MATCH" });
  assert.deepEqual(parsePreviewCommand("DAL123", [], none), {
    kind: "none",
    message: "NO MATCH",
  });
});

test("an empty entry does nothing and says nothing", () => {
  assert.deepEqual(select(""), { kind: "none", message: "" });
  assert.deepEqual(select("   "), { kind: "none", message: "" });
});
