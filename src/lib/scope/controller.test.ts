import assert from "node:assert/strict";
import test from "node:test";

import type { Activity } from "./activity";
import { controllerAlerts, controllerTargets } from "./controller";
import type { ScopeAlert, ScopeTarget } from "./types";

function target(id: string, over: Partial<ScopeTarget> = {}): ScopeTarget {
  return {
    id,
    callsign: id.toUpperCase(),
    registration: null,
    lng: -73.8,
    lat: 40.6,
    altitudeFt: 4_000,
    verticalRateFpm: 0,
    trend: 0,
    groundSpeedKt: 250,
    trackDeg: 90,
    squawk: "4521",
    typeCode: "A320",
    wake: "M",
    emergency: null,
    ident: false,
    vfr: false,
    selectedAltFt: null,
    source: "adsb",
    status: "tracked",
    positionAgeMs: 0,
    filtered: false,
    distanceNm: 12,
    bearingDeg: 45,
    history: [],
    ...over,
  };
}

function doing(kind: Activity["kind"], onGround = false): Activity {
  return { kind, runway: null, toThresholdNm: null, onGround };
}

const TERMINAL = { preset: "terminal", selectedId: null, qnhHpa: null } as const;

test("aircraft on the ground are left out, except the one picked", () => {
  const targets = [target("parked"), target("flying")];
  const activities = new Map([
    ["parked", doing("arriving", true)],
    ["flying", doing("arriving")],
  ]);
  const ids = (selectedId: string | null) =>
    controllerTargets(targets, activities, { ...TERMINAL, selectedId }).map((t) => t.id);
  assert.deepEqual(ids(null), ["flying"]);
  assert.deepEqual(ids("parked"), ["parked", "flying"]);
});

test("the altitude filter hides other people's traffic, never the airport's own or an emergency", () => {
  const high = { filtered: true, altitudeFt: 24_000 };
  const targets = [
    target("own", high),
    target("over", high),
    target("mayday", { ...high, emergency: "emergency" }),
    target("medic", { ...high, emergency: "medical" }),
  ];
  const activities = new Map([
    ["own", doing("arriving")],
    ["over", doing("passing")],
  ]);
  const shown = controllerTargets(targets, activities, TERMINAL);
  assert.deepEqual(
    shown.map((t) => [t.id, t.filtered]),
    [
      ["own", false],
      ["over", true],
      ["mayday", false],
      ["medic", true],
    ],
  );
  // What needs no change is passed through as it is.
  assert.equal(shown[1], targets[1]);
});

test("a terminal scope corrects altitude for pressure below 18,000 ft", () => {
  // At 1030 hPa an aircraft on a sea-level runway broadcasts about -450 ft.
  const targets = [target("final", { altitudeFt: -450 }), target("jet", { altitudeFt: 19_000 }), target("mute", { altitudeFt: null })];
  const heights = (preset: "terminal" | "enroute", qnhHpa: number | null) =>
    controllerTargets(targets, new Map(), { preset, selectedId: null, qnhHpa }).map((t) => t.altitudeFt);
  const [final, jet, mute] = heights("terminal", 1030);
  assert.ok(final !== null && Math.abs(final) < 10, `${final}`);
  assert.equal(jet, 19_000);
  assert.equal(mute, null);
  // En route works in flight levels, and with no report there is nothing to correct by.
  assert.deepEqual(heights("enroute", 1030), [-450, 19_000, null]);
  assert.deepEqual(heights("terminal", null), [-450, 19_000, null]);
  assert.deepEqual(heights("terminal", 0), [-450, 19_000, null]);
});

test("only conflicts that involve the airport's own traffic in the air are alerted", () => {
  const alert = (a: string, b: string): ScopeAlert => ({
    id: `${a}|${b}`,
    kind: "ca",
    a,
    b,
    cpaNm: 0.5,
    cpaS: 30,
    vertAtCpaFt: 200,
    nowNm: 2,
    nowVertFt: 400,
    firstAtMs: 0,
  });
  const activities = new Map([
    ["own", doing("arriving")],
    ["leaving", doing("departing")],
    ["parked", doing("arriving", true)],
    ["cub", doing("passing")],
  ]);
  const alerts = [alert("own", "cub"), alert("cub", "leaving"), alert("cub", "glider"), alert("cub", "parked")];
  assert.deepEqual(
    controllerAlerts(alerts, activities).map((a) => a.id),
    ["own|cub", "cub|leaving"],
  );
});
