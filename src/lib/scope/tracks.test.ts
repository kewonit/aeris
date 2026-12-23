import assert from "node:assert/strict";
import test from "node:test";

import type { FlightState } from "@/lib/opensky-types";
import { createPathState, pathStateAt } from "@/lib/trails/geometry/flight-path";
import type { TrailSample, TrailTrack } from "@/lib/trails/types";

import {
  advanceSweep,
  buildTargets,
  createTrackTable,
  historyDots,
  ingestPoll,
  SWEEP_MS,
  type TrackTable,
} from "./tracks";
import type { LngLat, ScopeSettings, ScopeTarget } from "./types";

const T0 = 1_780_000_000_000;
const CENTRE: LngLat = [-73.78, 40.64];
const LAT = 40.7;
const KNOT = 0.514444;
/** Degrees of longitude per second flying east at 250 kt, at LAT. */
const LNG_PER_S = (250 * KNOT) / (111_320 * Math.cos((LAT * Math.PI) / 180));

const SETTINGS: ScopeSettings = {
  range: 40,
  ringSpacing: 5,
  maps: {
    geo: true,
    rwy: true,
    fix: true,
    nav: true,
    awy: true,
    airspace: false,
    labels: true,
  },
  wx: false,
  brite: { map: 60, data: 100, wx: 30 },
  history: 5,
  ptl: 0,
  leaderDir: "auto",
  leaderLen: 2,
  charSize: 1,
  listSize: 1,
  altFilter: { lo: 0, hi: 999 },
  jRing: 0,
  conflictAlert: true,
};

/** A report from an aircraft flying east at 250 kt, `s` seconds after T0. */
function flight(s: number, over: Partial<FlightState> = {}): FlightState {
  const t = T0 + s * 1_000;
  return {
    icao24: "a1b2c3",
    callsign: "UAL899  ",
    registrationCountry: null,
    longitude: -73.9 + s * LNG_PER_S,
    latitude: LAT,
    baroAltitude: 3_000,
    onGround: false,
    velocity: 250 * KNOT,
    trueTrack: 90,
    verticalRate: 0,
    geoAltitude: null,
    squawk: "4521",
    spiFlag: false,
    positionSource: "adsb",
    category: 4,
    typeCode: "B738",
    provenance: {
      responseTime: t,
      observationTime: t,
      positionAgeSeconds: 0,
      contributingSources: ["test"],
      positionProvider: "test",
    },
    ...over,
  };
}

/** The trail sample the same report makes. */
function sample(s: number, over: Partial<TrailSample> = {}): TrailSample {
  return {
    t: T0 + s * 1_000,
    lng: -73.9 + s * LNG_PER_S,
    lat: LAT,
    alt: 3_000,
    onGround: false,
    speed: 250 * KNOT,
    track: 90,
    climb: 0,
    ...over,
  };
}

function trails(
  parts: TrailSample[][],
  icao24 = "a1b2c3",
): Map<string, TrailTrack> {
  return new Map([[icao24, { icao24, parts, revision: 1, hasHistory: false }]]);
}

function build(
  table: TrackTable,
  s: number,
  {
    tracks = new Map<string, TrailTrack>(),
    settings = SETTINGS,
    maxRangeNm = 60,
  }: {
    tracks?: Map<string, TrailTrack>;
    settings?: ScopeSettings;
    maxRangeNm?: number;
  } = {},
): ScopeTarget[] {
  return buildTargets(table, tracks, T0 + s * 1_000, {
    centre: CENTRE,
    settings,
    maxRangeNm,
  });
}

function tableWith(...flights: FlightState[]): TrackTable {
  const table = createTrackTable();
  ingestPoll(table, flights);
  return table;
}

test("a sweep fires once per period and never runs back", () => {
  assert.deepEqual(SWEEP_MS, { plain: 1_000, terminal: 1_000, enroute: 5_000 });
  let step = advanceSweep(null, 10_500, 1_000);
  assert.deepEqual(step, { state: { index: 10, atMs: 10_000 }, fired: true });
  step = advanceSweep(step.state, 10_900, 1_000);
  assert.equal(step.fired, false);
  step = advanceSweep(step.state, 11_000, 1_000);
  assert.deepEqual(step, { state: { index: 11, atMs: 11_000 }, fired: true });
  // The clock running back changes nothing.
  step = advanceSweep(step.state, 10_200, 1_000);
  assert.deepEqual(step, { state: { index: 11, atMs: 11_000 }, fired: false });
  // Several missed periods fire once, at the latest.
  step = advanceSweep(step.state, 14_700, 1_000);
  assert.deepEqual(step, { state: { index: 14, atMs: 14_000 }, fired: true });
  // A new period starts afresh on its own grid.
  step = advanceSweep(step.state, 14_700, 5_000);
  assert.deepEqual(step, { state: { index: 2, atMs: 10_000 }, fired: true });
  step = advanceSweep(step.state, 14_900, 5_000);
  assert.equal(step.fired, false);
  step = advanceSweep(step.state, 15_000, 5_000);
  assert.deepEqual(step, { state: { index: 3, atMs: 15_000 }, fired: true });
});

test("a target sits on the path between its two reports", () => {
  const part = [sample(0), sample(5)];
  const table = tableWith(flight(5));
  const [target] = build(table, 2.5, { tracks: trails([part]) });
  const expected = pathStateAt(part, T0 + 2_500, createPathState());
  assert.ok(expected);
  assert.equal(target.status, "tracked");
  assert.equal(target.lng, expected.lng);
  assert.equal(target.lat, expected.lat);
  assert.ok(target.lng > part[0].lng && target.lng < part[1].lng);
  assert.equal(target.positionAgeMs, 2_500);
});

test("a target's numbers come from one report, never between two", () => {
  const part = [
    sample(0, { alt: 3_000, climb: 5, speed: 240 * KNOT }),
    sample(5, { alt: 3_025, climb: 5, speed: 260 * KNOT }),
  ];
  const table = tableWith(
    flight(5, { baroAltitude: 3_025, verticalRate: 5, velocity: 260 * KNOT }),
  );
  const [between] = build(table, 4, { tracks: trails([part]) });
  assert.equal(between.altitudeFt, 3_000 / 0.3048);
  assert.ok(Math.abs((between.groundSpeedKt ?? 0) - 240) < 1e-6);
  const [after] = build(table, 6, { tracks: trails([part]) });
  assert.equal(after.altitudeFt, 3_025 / 0.3048);
  assert.ok(Math.abs((after.groundSpeedKt ?? 0) - 260) < 1e-6);
  assert.equal(after.status, "extrapolated");
});

test("a target seen once holds at its report", () => {
  const report = flight(0);
  const table = tableWith(report);
  const [early] = build(table, -2);
  assert.equal(early.status, "new");
  assert.equal(early.lng, report.longitude);
  assert.equal(early.lat, report.latitude);
  assert.equal(early.positionAgeMs, 0);
  assert.deepEqual(early.history, []);
  // Past it, the target flies on along its track.
  const [later] = build(table, 3);
  assert.equal(later.status, "extrapolated");
  assert.equal(later.positionAgeMs, 3_000);
  assert.ok(later.lng > (report.longitude ?? 0));
});

test("history dots are reported positions, newest first, 4 s apart", () => {
  const part = Array.from({ length: 11 }, (_, i) => sample(i * 3));
  const dots = historyDots(part, T0 + 30_500, 5);
  const expected = [30, 24, 18, 12, 6].map((s) => {
    const { lng, lat } = sample(s);
    return [lng, lat];
  });
  assert.deepEqual(dots, expected);
  // The same dots come with the target.
  const table = tableWith(flight(30));
  const [target] = build(table, 30.5, { tracks: trails([part]) });
  assert.deepEqual(target.history, expected);
  // None asked for, none given.
  assert.deepEqual(historyDots(part, T0 + 30_500, 0), []);
});

test("history stops at its age limit", () => {
  const part = [sample(0), sample(20), sample(40), sample(60)];
  // Three dots may reach back 36 s: the reports 0.5 and 20.5 s old.
  assert.equal(historyDots(part, T0 + 60_500, 3).length, 2);
});

test("history never crosses a gap", () => {
  const before = [sample(0), sample(5), sample(10)];
  const after = [sample(30), sample(35), sample(40)];
  assert.deepEqual(
    historyDots(after, T0 + 40_500, 10),
    [40, 35, 30].map((s) => [sample(s).lng, sample(s).lat]),
  );
  const table = tableWith(flight(40));
  const [target] = build(table, 40.5, { tracks: trails([before, after]) });
  assert.equal(target.history.length, 3);
  // Within one list, a sample after an unwatched stretch ends the history.
  const joined = [...before, { ...sample(30), afterGap: true }, sample(35)];
  assert.equal(historyDots(joined, T0 + 35_500, 10).length, 2);
});

test("a target coasts 15 s after its last report and drops at 30 s", () => {
  const table = tableWith(flight(0));
  assert.equal(build(table, 14)[0].status, "extrapolated");
  const [coasting] = build(table, 16);
  assert.equal(coasting.status, "coast");
  assert.equal(coasting.positionAgeMs, 16_000);
  assert.equal(build(table, 30)[0].status, "coast");
  assert.deepEqual(build(table, 31), []);
  // It has left the table, not just the picture.
  assert.deepEqual(build(table, 20), []);
  ingestPoll(table, [flight(32)]);
  assert.equal(build(table, 33).length, 1);
});

test("a coasting target keeps its last altitude", () => {
  const table = tableWith(flight(0, { baroAltitude: 3_000, verticalRate: 10 }));
  const [coasting] = build(table, 20);
  assert.equal(coasting.status, "coast");
  assert.equal(coasting.altitudeFt, 3_000 / 0.3048);
  assert.equal(coasting.trend, 1);
});

test("an aircraft on the ground is no target", () => {
  assert.deepEqual(build(tableWith(flight(0, { onGround: true })), 1), []);
});

test("a target outside the altitude filter is kept but filtered", () => {
  const settings = { ...SETTINGS, altFilter: { lo: 0, hi: 100 } };
  const at = (feet: number) =>
    build(tableWith(flight(0, { baroAltitude: feet * 0.3048 })), 1, { settings })[0];
  assert.equal(at(18_000).filtered, true);
  assert.equal(at(9_000).filtered, false);
  assert.equal(at(10_000).filtered, false);
  assert.equal(at(10_100).filtered, true);
});

test("below zero passes a low limit of zero, but not a raised one", () => {
  const at = (lo: number, feet: number) =>
    build(tableWith(flight(0, { baroAltitude: feet * 0.3048 })), 1, {
      settings: { ...SETTINGS, altFilter: { lo, hi: 100 } },
    })[0];
  // A 1030 hPa day: short final reads 200 ft below the standard datum.
  assert.equal(at(0, -200).filtered, false);
  assert.equal(at(5, -200).filtered, true);
  assert.equal(at(5, 400).filtered, true);
  assert.equal(at(5, 500).filtered, false);
});

test("a target beyond range is dropped", () => {
  const far = flight(0, { longitude: -71.5, latitude: 40.64 });
  assert.deepEqual(build(tableWith(far), 1), []);
  const [near] = build(tableWith(far), 1, { maxRangeNm: 150 });
  assert.ok(near.distanceNm > 100 && near.distanceNm < 110);
  assert.ok(Math.abs(near.bearingDeg - 90) < 1);
});

test("targets come out in one order whatever the feed's", () => {
  const ids = (order: string[]) =>
    build(
      tableWith(...order.map((icao24) => flight(0, { icao24 }))),
      1,
    ).map((t) => t.id);
  assert.deepEqual(ids(["c00003", "A00001", "b00002"]), ["a00001", "b00002", "c00003"]);
  assert.deepEqual(ids(["b00002", "c00003", "A00001"]), ["a00001", "b00002", "c00003"]);
});

test("an older report never replaces a newer one", () => {
  const table = createTrackTable();
  ingestPoll(table, [flight(5)]);
  ingestPoll(table, [flight(0)]);
  assert.equal(build(table, 6)[0].positionAgeMs, 1_000);
});

test("a trail that ended long before the newest report is not flown on", () => {
  // The trail's newest part ended a minute before this report: a
  // different stretch of flight, so the target holds at the report.
  const stale = [sample(-70), sample(-65), sample(-60)];
  const report = flight(0);
  const [target] = build(tableWith(report), -2, { tracks: trails([stale]) });
  assert.equal(target.status, "new");
  assert.equal(target.lng, report.longitude);
});

test("identity, intent and units come from the feed", () => {
  const table = tableWith(
    flight(0, {
      squawk: "1200",
      spiFlag: true,
      verticalRate: 5.08,
      navAltitudeMcp: null,
      navAltitudeFms: 24_000,
      typeCode: "a388",
      category: 6,
      registration: " N123 ",
    }),
  );
  const [target] = build(table, 1);
  assert.equal(target.id, "a1b2c3");
  assert.equal(target.callsign, "UAL899");
  assert.equal(target.registration, "N123");
  assert.equal(target.squawk, "1200");
  assert.equal(target.vfr, true);
  assert.equal(target.ident, true);
  assert.equal(target.selectedAltFt, 24_000);
  assert.equal(target.typeCode, "A388");
  assert.equal(target.wake, "J");
  assert.ok(Math.abs((target.verticalRateFpm ?? 0) - 1_000) < 1e-6);
  assert.ok(Math.abs((target.groundSpeedKt ?? 0) - 250) < 1e-6);
  assert.equal(target.trackDeg, 90);
  assert.equal(target.source, "adsb");

  const mcp = build(tableWith(flight(0, { navAltitudeMcp: 5_000, navAltitudeFms: 9_000 })), 1)[0];
  assert.equal(mcp.selectedAltFt, 5_000);
  const nonsense = build(tableWith(flight(0, { navAltitudeMcp: 0, navAltitudeFms: 65_000 })), 1)[0];
  assert.equal(nonsense.selectedAltFt, null);
  const emergency = build(tableWith(flight(0, { squawk: "7700" })), 1)[0];
  assert.equal(emergency.emergency, "emergency");
});

test("the plain view sweeps every second, like a terminal scope", () => {
  assert.equal(SWEEP_MS.plain, 1_000);
  assert.equal(SWEEP_MS.plain, SWEEP_MS.terminal);
});

test("a helicopter is known by its emitter category or ICAO description", () => {
  const rotorcraft = (over: Partial<FlightState>) => build(tableWith(flight(0, over)), 1)[0].rotorcraft;
  // A7, rotorcraft, is 8 here; A3, a large aircraft, is 4.
  assert.equal(rotorcraft({ category: 8, typeCode: "EC35" }), true);
  assert.equal(rotorcraft({ category: 8, typeCode: null }), true);
  assert.equal(rotorcraft({ category: 4 }), false);
  assert.equal(rotorcraft({ category: null, typeCode: null }), false);
  assert.equal(rotorcraft({ category: null, typeDescription: "H2T" }), true);
  assert.equal(rotorcraft({ category: 0, typeDescription: " h1p " }), true);
  // Names that only start with H are not helicopters.
  assert.equal(rotorcraft({ category: 3, typeDescription: "HAWKER 800" }), false);
  assert.equal(rotorcraft({ category: 3, typeDescription: "HONDA HA-420 HondaJet" }), false);
  assert.equal(rotorcraft({ category: 4, typeDescription: "L2J" }), false);
});

test("the trend arrow keeps its hysteresis from sweep to sweep", () => {
  const table = tableWith(flight(0, { verticalRate: 600 * 0.00508 }));
  assert.equal(build(table, 1)[0].trend, 1);
  ingestPoll(table, [flight(2, { verticalRate: 300 * 0.00508 })]);
  assert.equal(build(table, 3)[0].trend, 1);
  ingestPoll(table, [flight(4, { verticalRate: 100 * 0.00508 })]);
  assert.equal(build(table, 5)[0].trend, 0);
});
