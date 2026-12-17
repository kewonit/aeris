import assert from "node:assert/strict";
import test from "node:test";
import type { RouteAirport } from "@/lib/route-lookup";
import {
  EMERGENCY_REASSURANCE,
  climbLine,
  controllerRows,
  emergencyLines,
  feetFigure,
  heightFraction,
  knotsFigure,
  panelCallsign,
  panelName,
  panelRoute,
  routeWords,
  typeLine,
} from "./panel";
import type { ScopeTarget } from "./types";

function target(overrides: Partial<ScopeTarget> = {}): ScopeTarget {
  return {
    id: "a1b2c3",
    callsign: "DAL1234",
    registration: "N801DZ",
    lng: -73.7,
    lat: 40.7,
    altitudeFt: 4500,
    verticalRateFpm: -1210,
    trend: -1,
    groundSpeedKt: 250.4,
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
    positionAgeMs: 2200,
    filtered: false,
    distanceNm: 12,
    bearingDeg: 45,
    history: [],
    ...overrides,
  };
}

function airport(iata: string, municipality: string, name = `${municipality} Airport`): RouteAirport {
  return { iata, icao: `K${iata}`, name, municipality, countryIso: "US", latitude: 40, longitude: -73 };
}

const JFK = airport("JFK", "New York");
const ATL = airport("ATL", "Atlanta");
const SDQ = airport("SDQ", "Santo Domingo");

test("the panel names a flight as a passenger would, with the airline in full", () => {
  assert.equal(panelName(target({ callsign: "JBU309" })), "JetBlue 309");
  // Too long for a label on the glass, but the panel has the room.
  assert.equal(panelName(target({ callsign: "SAS1234" })), "Scandinavian Airlines 1234");
  assert.equal(panelName(target({ callsign: "N123AB", registration: "N123AB" })), "N123AB");
  assert.equal(panelName(target({ callsign: null })), "N801DZ");
  assert.equal(panelName(target({ callsign: null, registration: null })), "Aircraft A1B2C3");
});

test("the broadcast callsign is shown only when it is not what the aircraft is called", () => {
  assert.equal(panelCallsign(target({ callsign: "JBU309" })), "JBU309");
  assert.equal(panelCallsign(target({ callsign: " baw117 " })), "BAW117");
  assert.equal(panelCallsign(target({ callsign: "N123AB" })), null);
  assert.equal(panelCallsign(target({ callsign: "EZY12AB" })), null);
  assert.equal(panelCallsign(target({ callsign: null })), null);
});

test("the type line names the type, then its size in everyday words", () => {
  assert.equal(typeLine("Airbus A320", target({ wake: "M" })), "Airbus A320, airliner");
  assert.equal(typeLine("Boeing 777-300ER", target({ wake: "H" })), "Boeing 777-300ER, wide-body");
  assert.equal(typeLine(null, target({ wake: "L" })), "Small plane");
  assert.equal(typeLine("  ", target({ wake: null, rotorcraft: true })), "Helicopter");
  assert.equal(typeLine("Cessna 172", target({ wake: null })), "Cessna 172");
  assert.equal(typeLine(null, target({ wake: null })), null);
});

test("the route's mark sits by this airport's end, never at a made-up point along it", () => {
  assert.equal(panelRoute(JFK, SDQ, "JFK", "departing")?.markAt, "start");
  assert.equal(panelRoute(SDQ, JFK, "jfk", "arriving")?.markAt, "end");
  assert.equal(panelRoute(ATL, SDQ, "JFK", "passing")?.markAt, "middle");
  assert.equal(panelRoute(ATL, SDQ, "JFK", null)?.markAt, "middle");
  // There and back again: what it is doing decides.
  assert.equal(panelRoute(JFK, JFK, "JFK", "departing")?.markAt, "start");
  assert.equal(panelRoute(JFK, JFK, "JFK", "arriving")?.markAt, "end");
  assert.equal(panelRoute(JFK, JFK, "JFK", "passing")?.markAt, "middle");
});

test("each end of the route carries its city, its code and whether it is here", () => {
  const route = panelRoute(JFK, ATL, "JFK", "departing");
  assert.deepEqual(route?.from, { city: "New York", code: "JFK", here: true });
  assert.deepEqual(route?.to, { city: "Atlanta", code: "ATL", here: false });
  // A nameless municipality falls back to this airport's city, else the airport's name.
  const nameless = { ...JFK, municipality: "" };
  assert.equal(panelRoute(nameless, null, "JFK", null, "New York City")?.from?.city, "New York City");
  assert.equal(panelRoute({ ...ATL, municipality: "" }, null, "JFK", null)?.from?.city, "Atlanta Airport");
  // No IATA code: the ICAO one.
  assert.equal(panelRoute({ ...ATL, iata: "" }, null, "JFK", null)?.from?.code, "KATL");
});

test("a route with neither end known is no route", () => {
  assert.equal(panelRoute(null, null, "JFK", "arriving"), null);
  const half = panelRoute(JFK, null, "JFK", "departing");
  assert.equal(half?.to, null);
  assert.equal(half?.markAt, "start");
});

test("the route reads as one sentence for a screen reader", () => {
  assert.equal(
    routeWords(panelRoute(JFK, ATL, "JFK", "departing")!),
    "From New York (JFK), this airport, to Atlanta (ATL).",
  );
  assert.equal(
    routeWords(panelRoute(SDQ, JFK, "JFK", "arriving")!),
    "From Santo Domingo (SDQ) to New York (JFK), this airport.",
  );
  assert.equal(routeWords(panelRoute(JFK, null, "JFK", null)!), "From New York (JFK), this airport. Destination not known.");
  assert.equal(routeWords(panelRoute(null, ATL, "JFK", null)!), "To Atlanta (ATL). Origin not known.");
});

test("height sits on a scale from sea level to 40,000 ft, clamped at both ends", () => {
  assert.equal(heightFraction(20_000), 0.5);
  assert.equal(heightFraction(0), 0);
  assert.equal(heightFraction(-200), 0);
  assert.equal(heightFraction(45_000), 1);
  assert.equal(heightFraction(null), null);
  assert.equal(heightFraction(Number.NaN), null);
});

test("figures round as the label on the glass rounds them", () => {
  assert.equal(feetFigure(11_040), "11,000");
  assert.equal(feetFigure(10_960), "11,000");
  assert.equal(feetFigure(-60), "0");
  assert.equal(feetFigure(null), null);
  assert.equal(knotsFigure(372.4), "370");
  assert.equal(knotsFigure(1_004), "1,000");
  assert.equal(knotsFigure(undefined), null);
});

test("climbing and descending follow the trend arrow, with the rate to the hundred", () => {
  assert.deepEqual(climbLine(1, 1_290), { verb: "Climbing", rate: "1,300" });
  assert.deepEqual(climbLine(-1, -720), { verb: "Descending", rate: "700" });
  assert.deepEqual(climbLine(1, null), { verb: "Climbing", rate: null });
  assert.deepEqual(climbLine(-1, -30), { verb: "Descending", rate: null });
  assert.equal(climbLine(0, 1_500), null);
});

test("an emergency is told calmly, only once shown, and never for a hijack code", () => {
  const emergency = target({ emergency: "emergency", squawk: "7700" });
  assert.deepEqual(emergencyLines(emergency, true), {
    what: "This crew has asked controllers for priority.",
    reassurance: EMERGENCY_REASSURANCE,
  });
  assert.equal(emergencyLines(emergency, false), null);
  assert.equal(emergencyLines(target({ emergency: "hijack", squawk: "7500" }), true), null);
  assert.equal(emergencyLines(target(), true), null);
});

test("the controller's rows are the strip's own", () => {
  assert.deepEqual(controllerRows(target(), null), [
    ["DAL1234"],
    ["B739", "WTC M", "N801DZ", "SQ 4521"],
    ["ALT 045", "SEL 030", "GS 250", "VS -1200"],
    ["ADS-B 2S"],
  ]);
  const bare = controllerRows(target({ callsign: null, registration: null, typeCode: null, wake: null, squawk: null }), null);
  assert.deepEqual(bare[0], ["A1B2C3"]);
  assert.ok(bare.every((row) => row.length > 0));
});

test("no panel string uses a middle dot", () => {
  const strings = [
    routeWords(panelRoute(JFK, ATL, "JFK", "departing")!),
    typeLine("Airbus A320", target()),
    EMERGENCY_REASSURANCE,
    ...controllerRows(target(), null).flat(),
  ];
  for (const s of strings) assert.doesNotMatch(s ?? "", /·/);
});
