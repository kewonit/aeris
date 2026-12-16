import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FlightStrip } from "@/components/scope/chrome/flight-strip";
import {
  formatPositionAge,
  formatRoute,
  formatVerticalSpeed,
  fpvHref,
  stripLines,
  stripName,
} from "./strip";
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

const ROUTE = { origin: "JFK", destination: "ATL" };

test("the strip reads callsign and operator, then identity, motion and route", () => {
  const strip = stripLines(target(), null, ROUTE, "terminal");
  assert.equal(strip.name, "DAL1234");
  assert.equal(strip.operator, "DELTA AIR LINES");
  assert.deepEqual(strip.identity, ["B739", "WTC M", "N801DZ", "SQ 4521"]);
  assert.deepEqual(strip.motion, ["ALT 045", "SEL 030", "GS 250", "VS -1200"]);
  assert.equal(strip.route, "JFK → ATL");
  assert.equal(strip.source, "ADS-B 2S");
});

test("the strip's altitude reads in hundreds of feet with leading zeros", () => {
  assert.equal(stripLines(target({ altitudeFt: 900 }), null, null, "terminal").motion[0], "ALT 009");
  assert.equal(stripLines(target({ altitudeFt: 37000 }), null, null, "terminal").motion[0], "ALT 370");
  assert.equal(stripLines(target({ altitudeFt: null }), null, null, "terminal").motion[0], "ALT XXX");
});

test("the selected altitude comes from the target and is never called assigned", () => {
  const terminal = stripLines(target({ selectedAltFt: 24000 }), null, null, "terminal");
  assert.ok(terminal.motion.includes("SEL 240"));
  const enroute = stripLines(target({ selectedAltFt: 24000 }), null, null, "enroute");
  assert.ok(enroute.motion.includes("SFL 240"));
  const none = stripLines(target({ selectedAltFt: null }), null, null, "terminal");
  assert.ok(!none.motion.some((m) => m.startsWith("SEL")));
  for (const strip of [terminal, enroute, none]) {
    assert.doesNotMatch(strip.lines.join(" "), /ASSIGNED|\bASG\b|\bCFL\b/);
  }
});

test("an aircraft with no callsign is named by registration, then address", () => {
  assert.equal(stripName(target({ callsign: null })), "N801DZ");
  assert.equal(stripName(target({ callsign: "  ", registration: null })), "A1B2C3");
  const strip = stripLines(target({ callsign: null }), null, null, "terminal");
  assert.equal(strip.name, "N801DZ");
  assert.equal(strip.operator, null);
  assert.ok(!strip.identity.includes("N801DZ"));
});

test("the route shows only what is known", () => {
  assert.equal(formatRoute({ origin: "JFK", destination: null }), "JFK →");
  assert.equal(formatRoute({ origin: null, destination: "atl" }), "→ ATL");
  assert.equal(formatRoute({ origin: null, destination: null }), null);
  assert.equal(formatRoute(null), null);
  const strip = stripLines(target(), null, null, "terminal");
  assert.equal(strip.lines[3], "ADS-B 2S");
});

test("vertical speed reads to the nearest hundred, or level under a hundred", () => {
  assert.equal(formatVerticalSpeed(-1210), "-1200");
  assert.equal(formatVerticalSpeed(780), "+800");
  assert.equal(formatVerticalSpeed(60), "LVL");
  assert.equal(formatVerticalSpeed(-99), "LVL");
  assert.equal(formatVerticalSpeed(null), null);
});

test("the position source and the report's age are stated", () => {
  assert.equal(formatPositionAge(target({ source: "mlat", positionAgeMs: 5400 })), "MLAT 5S");
  assert.equal(formatPositionAge(target({ source: null, positionAgeMs: 0 })), "AGE 0S");
});

test("the first-person link opens the aircraft on the airport's map", () => {
  assert.equal(fpvHref("JFK", "a1b2c3"), "/city/jfk?fpv=a1b2c3");
});

test("the flight strip renders on the server", () => {
  const html = renderToStaticMarkup(
    createElement(FlightStrip, {
      preset: "enroute",
      target: target(),
      flight: null,
      route: { origin: "JFK", destination: null },
      siteIata: "JFK",
      onClose: () => {},
    }),
  );
  assert.match(html, /DAL1234/);
  assert.match(html, /DELTA AIR LINES/);
  assert.match(html, /AFL 045/);
  assert.match(html, /SFL 030/);
  assert.match(html, /JFK →/);
  assert.match(html, /scope-strip-plaque/);
  // The plain line names the type from the table when the feed has no description.
  assert.match(html, /Boeing 737-900 · 4,500 feet/);
  assert.match(html, /href="\/city\/jfk\?fpv=a1b2c3"/);
  assert.match(html, /target="_blank"/);
});

test("a common type is named from the table, else from the feed's description", () => {
  assert.equal(stripLines(target({ typeCode: "A21N" }), null, null, "terminal").typeName, "Airbus A321neo");
  const described = { typeDescription: "PILATUS PC-24" } as Parameters<typeof stripLines>[1];
  assert.equal(stripLines(target({ typeCode: "PC24" }), described, null, "terminal").typeName, "PILATUS PC-24");
  assert.equal(stripLines(target({ typeCode: "ZZZZ" }), null, null, "terminal").typeName, null);
});
