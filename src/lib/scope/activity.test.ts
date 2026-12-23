import assert from "node:assert/strict";
import test from "node:test";

import {
  ACTIVITY_HOLD_MS,
  classifyActivity,
  coarseKind,
  countActivities,
  createActivityState,
  finalFor,
  heightAboveFieldFt,
  kindForRoute,
  landingQueue,
  minutesToRun,
  runwayEnds,
  updateActivities,
  type ActivityContext,
  type NeighbourField,
  type RunwayEnd,
} from "./activity";
import { bearingDeg, distanceNm } from "./geo";
import type { LngLat, ScopeRunway, ScopeTarget } from "./types";

const ORIGIN: LngLat = [-73.7789, 40.6398];
const COS0 = Math.cos((ORIGIN[1] * Math.PI) / 180);

const lngAt = (x: number) => ORIGIN[0] + x / (60 * COS0);
const latAt = (y: number) => ORIGIN[1] + y / 60;

/** A runway landing due north ("36") whose threshold is the field itself, and its reciprocal. */
const NORTH: RunwayEnd = { ident: "36", lng: lngAt(0), lat: latAt(0), headingDeg: 0 };
const SOUTH: RunwayEnd = { ident: "18", lng: lngAt(0), lat: latAt(1.5), headingDeg: 180 };
const CTX: ActivityContext = { origin: ORIGIN, fieldElevationFt: 0, runwayEnds: [NORTH, SOUTH] };

/** A target `x` nm east and `y` nm north of the field. */
function at(id: string, x: number, y: number, over: Partial<ScopeTarget> = {}): ScopeTarget {
  const lng = lngAt(x);
  const lat = latAt(y);
  return {
    id,
    callsign: id.toUpperCase(),
    registration: null,
    lng,
    lat,
    altitudeFt: 11_000,
    verticalRateFpm: 0,
    trend: 0,
    groundSpeedKt: 250,
    trackDeg: 0,
    squawk: "1234",
    typeCode: "B738",
    wake: "M",
    emergency: null,
    ident: false,
    vfr: false,
    selectedAltFt: null,
    source: "adsb",
    status: "tracked",
    positionAgeMs: 1_000,
    filtered: false,
    distanceNm: distanceNm(ORIGIN[1], ORIGIN[0], lat, lng),
    bearingDeg: bearingDeg(ORIGIN[1], ORIGIN[0], lat, lng),
    history: [],
    ...over,
  };
}

/** On the 3° path to runway 36, `nm` out. */
const onFinal = (id: string, nm: number, over: Partial<ScopeTarget> = {}) =>
  at(id, 0, -nm, { altitudeFt: 318 * nm, verticalRateFpm: -700, groundSpeedKt: 140, trackDeg: 0, ...over });

test("runwayEnds gives each runway both of its landing directions", () => {
  const runway: ScopeRunway = {
    airport: "KJFK",
    le: "04L",
    he: "22R",
    leLat: 40.62,
    leLng: -73.78,
    heLat: 40.65,
    heLng: -73.76,
    lengthNm: 2,
    headingDeg: 31,
    quality: 0,
  };
  assert.deepEqual(runwayEnds([runway]), [
    { ident: "04L", lng: -73.78, lat: 40.62, headingDeg: 31 },
    { ident: "22R", lng: -73.76, lat: 40.65, headingDeg: 211 },
  ]);
  assert.deepEqual(runwayEnds([{ ...runway, headingDeg: Number.NaN }]), []);
});

test("height above the field takes off the elevation and the day's pressure", () => {
  const t = at("a", 0, -5, { altitudeFt: 2_000 });
  assert.equal(heightAboveFieldFt(t, { ...CTX, fieldElevationFt: 500 }), 1_500);
  // 1023.25 hPa is 10 hPa of high pressure: the aircraft is about 273 ft higher than it reports.
  assert.equal(Math.round(heightAboveFieldFt(t, { ...CTX, qnhHpa: 1023.25 }) ?? 0), 2_273);
  assert.equal(heightAboveFieldFt(at("b", 0, 0, { altitudeFt: null }), CTX), null);
});

test("an aircraft on the glide path is lined up with the runway it points at", () => {
  const final = finalFor(onFinal("a", 6), CTX);
  assert.equal(final?.runway, "36");
  assert.equal(Math.abs((final?.toThresholdNm ?? 0) - 6) < 1e-6, true);
  const activity = classifyActivity(onFinal("a", 6), CTX);
  assert.equal(activity.kind, "arriving");
  assert.equal(activity.runway, "36");
});

test("level at the intercept altitude, below the path, still counts as lined up", () => {
  const t = at("a", 0, -10, { altitudeFt: 2_000, verticalRateFpm: 0, groundSpeedKt: 180, trackDeg: 0 });
  assert.equal(finalFor(t, CTX)?.runway, "36");
});

test("not lined up: off to the side, crossing, too high, climbing, fast or past the threshold", () => {
  assert.equal(finalFor(at("side", 1.5, -6, { altitudeFt: 1_900, groundSpeedKt: 140 }), CTX), null);
  assert.equal(finalFor(onFinal("cross", 6, { trackDeg: 90 }), CTX), null);
  assert.equal(finalFor(onFinal("high", 6, { altitudeFt: 6_000 }), CTX), null);
  assert.equal(finalFor(onFinal("climb", 3, { verticalRateFpm: 1_500 }), CTX), null);
  assert.equal(finalFor(onFinal("fast", 6, { groundSpeedKt: 320 }), CTX), null);
  assert.equal(finalFor(at("past", 0, 1, { altitudeFt: 300, groundSpeedKt: 140, trackDeg: 0 }), CTX), null);
  assert.equal(finalFor(onFinal("coast", 6, { status: "coast" }), CTX), null);
});

test("with parallel runways the nearer centreline wins", () => {
  const left: RunwayEnd = { ident: "36L", lng: lngAt(-0.25), lat: latAt(0), headingDeg: 0 };
  const right: RunwayEnd = { ident: "36R", lng: lngAt(0.25), lat: latAt(0), headingDeg: 0 };
  const ctx = { ...CTX, runwayEnds: [left, right] };
  assert.equal(finalFor(at("a", 0.2, -8, { altitudeFt: 2_500, groundSpeedKt: 150 }), ctx)?.runway, "36R");
  assert.equal(finalFor(at("b", -0.2, -8, { altitudeFt: 2_500, groundSpeedKt: 150 }), ctx)?.runway, "36L");
});

test("pointed at the field and descending is arriving; pointed away and climbing is departing", () => {
  const inbound = at("in", 20, 0, { trackDeg: 270, altitudeFt: 8_000, verticalRateFpm: -1_200 });
  const outbound = at("out", 8, 0, { trackDeg: 90, altitudeFt: 5_000, verticalRateFpm: 2_000 });
  assert.equal(coarseKind(inbound, CTX), "arriving");
  assert.equal(coarseKind(outbound, CTX), "departing");
});

test("a cruiser overhead is passing over, whichever way it points", () => {
  assert.equal(coarseKind(at("a", 10, 0, { trackDeg: 270, altitudeFt: 36_000 }), CTX), "passing");
  assert.equal(coarseKind(at("b", 10, 0, { trackDeg: 90, altitudeFt: 36_000 }), CTX), "passing");
  // Descending toward the field, but far too high to land from here.
  const high = at("c", 6, 0, { trackDeg: 270, altitudeFt: 30_000, verticalRateFpm: -1_500 });
  assert.equal(classifyActivity(high, CTX).kind, "passing");
  // Climbing away, but higher than any climb from this field would have reached.
  const above = at("d", 5, 0, { trackDeg: 90, altitudeFt: 30_000, verticalRateFpm: 800 });
  assert.equal(classifyActivity(above, CTX).kind, "passing");
});

test("with no track, the vertical rate alone decides", () => {
  assert.equal(coarseKind(at("a", 10, 0, { trackDeg: null, altitudeFt: 4_000, verticalRateFpm: -800 }), CTX), "arriving");
  assert.equal(coarseKind(at("b", 5, 0, { trackDeg: null, altitudeFt: 4_000, verticalRateFpm: 1_500 }), CTX), "departing");
  assert.equal(coarseKind(at("c", 10, 0, { trackDeg: null, altitudeFt: 4_000 }), CTX), "passing");
});

/** Another airport `x` nm east, with one runway landing north. */
const neighbour = (code: string, x: number, major = true): NeighbourField => ({
  code,
  major,
  lng: lngAt(x),
  lat: latAt(0),
  runwayEnds: [{ ident: "36", lng: lngAt(x), lat: latAt(0), headingDeg: 0 }],
});

test("lined up with a neighbour's runway is not arriving here", () => {
  const t = at("a", 12, -6, { altitudeFt: 1_900, verticalRateFpm: -700, groundSpeedKt: 140, trackDeg: 0 });
  assert.equal(classifyActivity(t, { ...CTX, runwayEnds: [] }).kind, "arriving");
  const seen = classifyActivity(t, { ...CTX, runwayEnds: [], neighbours: [neighbour("LGA", 12)] });
  assert.equal(seen.kind, "passing");
  assert.equal(seen.elsewhere, "LGA");
});

test("a climb belongs to the major airport it fits: low over a neighbour, it left the neighbour", () => {
  const ctx = { ...CTX, neighbours: [neighbour("LGA", -12)] };
  // 3 nm beyond the neighbour and still low: it cannot have come from here.
  const theirs = at("a", -15, 0, { trackDeg: 270, altitudeFt: 1_800, verticalRateFpm: 2_000 });
  assert.equal(classifyActivity(theirs, ctx).elsewhere, "LGA");
  // The same place, as high as a climb from here would be.
  const ours = at("b", -15, 0, { trackDeg: 270, altitudeFt: 7_500, verticalRateFpm: 2_000 });
  assert.equal(classifyActivity(ours, ctx).kind, "departing");
});

test("a small field nearby keeps its own light aircraft, but never takes an airliner passing it", () => {
  const ctx = { ...CTX, neighbours: [neighbour("FRG", 12, false)] };
  const over = { trackDeg: 270, altitudeFt: 2_500, verticalRateFpm: -500, groundSpeedKt: 160 };
  assert.equal(classifyActivity(at("n", 12, 2, { ...over, callsign: "N123AB" }), ctx).elsewhere, "FRG");
  assert.equal(classifyActivity(at("d", 12, 2, { ...over, callsign: "DAL123" }), ctx).kind, "arriving");
});

test("at a major airport a private jet counts only once it is really using it", () => {
  const major = { ...CTX, major: true };
  const inbound = { trackDeg: 270, altitudeFt: 8_000, verticalRateFpm: -1_200 };
  assert.equal(classifyActivity(at("a", 20, 0, { ...inbound, callsign: "DAL123" }), major).kind, "arriving");
  for (const callsign of ["EJA589", "N123AB", null]) {
    assert.equal(classifyActivity(at("b", 20, 0, { ...inbound, callsign }), major).kind, "passing", `${callsign}`);
    assert.equal(classifyActivity(at("b", 20, 0, { ...inbound, callsign }), CTX).kind, "arriving", `${callsign}`);
  }
  // Lined up with a runway, it is landing here whoever it is.
  assert.equal(classifyActivity(onFinal("c", 6, { callsign: "EJA589" }), major).runway, "36");
});

test("a published route settles what the picture alone cannot", () => {
  const t = at("a", 20, 0, { trackDeg: 270, altitudeFt: 8_000, verticalRateFpm: -1_200 });
  assert.equal(classifyActivity(t, CTX).kind, "arriving");
  assert.equal(classifyActivity(t, { ...CTX, known: new Map([["a", "passing" as const]]) }).kind, "passing");

  assert.equal(kindForRoute("JFK", "ATL", "JFK"), "arriving");
  assert.equal(kindForRoute("JFK", "JFK", "ATL"), "departing");
  assert.equal(kindForRoute("JFK", "BOS", "LGA"), "passing");
  // A round trip, or a route with an end missing, settles nothing.
  assert.equal(kindForRoute("JFK", "JFK", "JFK"), null);
  assert.equal(kindForRoute("JFK", null, "JFK"), null);
});

test("the first answer shows at once and, once settled, a new one has to hold", () => {
  const state = createActivityState();
  const inbound = at("a", 20, 0, { trackDeg: 270, altitudeFt: 8_000, verticalRateFpm: -1_200 });
  // The same aircraft levels off and turns away for a moment.
  const wobble = { ...inbound, trackDeg: 90, verticalRateFpm: 0 };

  assert.equal(updateActivities(state, [inbound], CTX, 1_000).get("a")?.kind, "arriving");
  assert.equal(updateActivities(state, [inbound], CTX, 9_000).get("a")?.kind, "arriving");
  assert.equal(updateActivities(state, [wobble], CTX, 10_000).get("a")?.kind, "arriving");
  assert.equal(updateActivities(state, [wobble], CTX, 10_000 + ACTIVITY_HOLD_MS - 1).get("a")?.kind, "arriving");
  assert.equal(updateActivities(state, [wobble], CTX, 10_000 + ACTIVITY_HOLD_MS).get("a")?.kind, "departing");
});

test("a new aircraft's rough first reports are corrected at once", () => {
  const state = createActivityState();
  const unsure = at("a", 20, 0, { trackDeg: null, altitudeFt: 8_000, verticalRateFpm: null });
  const inbound = { ...unsure, trackDeg: 270, verticalRateFpm: -1_200 };
  assert.equal(updateActivities(state, [unsure], CTX, 1_000).get("a")?.kind, "passing");
  assert.equal(updateActivities(state, [inbound], CTX, 3_000).get("a")?.kind, "arriving");
});

test("a jet rolling out is on the ground before it says so, once the day's pressure is known", () => {
  const seen = (over: Partial<ScopeTarget>, qnhHpa: number | null = 1023.25) =>
    updateActivities(createActivityState(), [at("a", 0, 0.5, { groundSpeedKt: 100, ...over })], { ...CTX, qnhHpa }, 0)
      .get("a")?.onGround;
  // 10 hPa of high pressure: the runway reads about -273 ft.
  assert.equal(seen({ altitudeFt: -250 }), true);
  // Reading zero, it is really 273 ft up; unless the feed itself said "ground", which is exactly zero.
  assert.equal(seen({ altitudeFt: 25 }), false);
  assert.equal(seen({ altitudeFt: 0 }), true);
  // Just lifted off, or no pressure to go by.
  assert.equal(seen({ altitudeFt: -225, verticalRateFpm: 1_500 }), false);
  assert.equal(seen({ altitudeFt: -250 }, null), false);
});

test("a wobble that ends before the hold changes nothing", () => {
  const state = createActivityState();
  const inbound = at("a", 20, 0, { trackDeg: 270, altitudeFt: 8_000, verticalRateFpm: -1_200 });
  const wobble = { ...inbound, trackDeg: 90, verticalRateFpm: 0 };
  updateActivities(state, [inbound], CTX, 1_000);
  updateActivities(state, [wobble], CTX, 10_000);
  updateActivities(state, [inbound], CTX, 13_000);
  // The earlier wobble's clock does not carry over to a later one.
  assert.equal(updateActivities(state, [wobble], CTX, 10_000 + ACTIVITY_HOLD_MS).get("a")?.kind, "arriving");
});

test("a runway is named once the aircraft has held its centreline for a few seconds", () => {
  const state = createActivityState();
  const turning = at("a", 3, -8, { trackDeg: 290, altitudeFt: 2_500, verticalRateFpm: -500, groundSpeedKt: 180 });
  assert.equal(updateActivities(state, [turning], CTX, 1_000).get("a")?.runway, null);
  assert.equal(updateActivities(state, [onFinal("a", 7)], CTX, 2_000).get("a")?.runway, null);
  const settled = updateActivities(state, [onFinal("a", 6.8)], CTX, 6_000).get("a");
  assert.equal(settled?.runway, "36");
  assert.equal(settled?.toThresholdNm !== null && Math.abs((settled?.toThresholdNm ?? 0) - 6.8) < 0.05, true);
});

test("an aircraft first seen on final is named at once", () => {
  const state = createActivityState();
  assert.equal(updateActivities(state, [onFinal("a", 4)], CTX, 1_000).get("a")?.runway, "36");
});

test("memory of an aircraft that has gone is dropped after a minute", () => {
  const state = createActivityState();
  updateActivities(state, [onFinal("a", 4)], CTX, 1_000);
  updateActivities(state, [], CTX, 30_000);
  assert.equal(state.memory.has("a"), true);
  updateActivities(state, [], CTX, 62_000);
  assert.equal(state.memory.has("a"), false);
});

test("the landing queue orders each runway's arrivals, nearest first", () => {
  const state = createActivityState();
  const targets = [onFinal("far", 9), onFinal("near", 3), onFinal("mid", 6), at("over", 10, 10, { altitudeFt: 36_000 })];
  const activities = updateActivities(state, targets, CTX, 1_000);
  const queue = landingQueue(targets, activities);
  assert.deepEqual(queue.get("near"), { runway: "36", place: 1, of: 3, minutes: 1 });
  assert.deepEqual(queue.get("mid"), { runway: "36", place: 2, of: 3, minutes: 3 });
  assert.deepEqual(queue.get("far"), { runway: "36", place: 3, of: 3, minutes: 4 });
  assert.equal(queue.has("over"), false);
});

test("minutes to run are whole, at least one, and unknown without a usable speed", () => {
  assert.equal(minutesToRun(7, 140), 3);
  assert.equal(minutesToRun(0.4, 140), 1);
  assert.equal(minutesToRun(7, null), null);
  assert.equal(minutesToRun(7, 10), null);
});

test("counts add up to every target", () => {
  const state = createActivityState();
  const targets = [
    onFinal("a", 5),
    at("b", 8, 0, { trackDeg: 90, altitudeFt: 5_000, verticalRateFpm: 2_000 }),
    at("c", 10, 10, { altitudeFt: 36_000 }),
    at("d", -12, 4, { altitudeFt: 38_000 }),
  ];
  const activities = updateActivities(state, targets, CTX, 1_000);
  assert.deepEqual(countActivities(targets, activities), { arriving: 1, departing: 1, passing: 2 });
});
