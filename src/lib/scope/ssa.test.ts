import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AlertList } from "@/components/scope/chrome/alert-list";
import { Ssa } from "@/components/scope/chrome/ssa";
import {
  airportAltimeterLine,
  alertListRows,
  emergencyAlertId,
  enrouteSsaLines,
  formatAltimeterInHg,
  formatEnrouteClock,
  formatFilterLevel,
  formatMore,
  formatQnh,
  formatSsaClock,
  formatTargetCount,
  providerName,
  sourceLine,
  ssaLineText,
  terminalSsaLines,
  type SsaFeed,
  type SsaInput,
} from "./ssa";
import type { ScopeAirport, ScopeAlert, ScopeSettings, ScopeSweep, ScopeTarget } from "./types";

const OK_FEED: SsaFeed = {
  source: "adsb",
  loading: false,
  rateLimited: false,
  retryIn: 0,
  online: true,
  total: 212,
};

const SETTINGS: ScopeSettings = {
  range: 40,
  ringSpacing: 10,
  maps: { geo: true, rwy: true, fix: true, nav: true, awy: false, airspace: false, labels: true },
  wx: false,
  brite: { map: 60, data: 100, wx: 40 },
  history: 5,
  ptl: 1,
  leaderDir: "auto",
  leaderLen: 2,
  charSize: 1,
  listSize: 1,
  altFilter: { lo: 1, hi: 240 },
  jRing: 0,
  conflictAlert: true,
};

function target(overrides: Partial<ScopeTarget> = {}): ScopeTarget {
  return {
    id: "a1b2c3",
    callsign: "DAL123",
    registration: "N801DZ",
    lng: -73.7,
    lat: 40.7,
    altitudeFt: 4500,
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
    distanceNm: 12,
    bearingDeg: 45,
    history: [],
    ...overrides,
  };
}

function input(overrides: Partial<SsaInput> = {}): SsaInput {
  return {
    airport: { iata: "JFK", icao: "KJFK" },
    settings: SETTINGS,
    sweep: { lagMs: 8200, targets: [target(), target({ id: "b", filtered: true })] },
    feed: OK_FEED,
    altimeterHpa: 1013.25,
    nowMs: Date.UTC(2026, 11, 12, 15, 4, 5),
    ...overrides,
  };
}

test("the terminal clock reads hours and minutes, a slash, then seconds, in UTC", () => {
  assert.equal(formatSsaClock(Date.UTC(2026, 11, 12, 15, 4, 5)), "1504/05");
  assert.equal(formatSsaClock(Date.UTC(2026, 0, 1, 0, 0, 9)), "0000/09");
});

test("the en-route clock reads six digits in pairs, in UTC", () => {
  assert.equal(formatEnrouteClock(Date.UTC(2026, 11, 12, 16, 3, 19)), "16:03:19");
});

test("hectopascals read as inches to two places", () => {
  assert.equal(formatAltimeterInHg(1013.25), "29.92");
  assert.equal(formatAltimeterInHg(1000), "29.53");
  assert.equal(airportAltimeterLine("JFK", 1013.25), "JFK 29.92A");
});

test("QNH is cut to whole hectopascals, never rounded up", () => {
  assert.equal(formatQnh(1013.9), "Q1013");
  assert.equal(formatQnh(998.6), "Q0998");
});

test("a missing altimeter says so", () => {
  assert.equal(formatAltimeterInHg(null), null);
  assert.equal(airportAltimeterLine("JFK", null), "JFK ALTM NA");
  assert.equal(formatQnh(null), "Q----");
  assert.equal(formatQnh(Number.NaN), "Q----");
  const first = ssaLineText(terminalSsaLines(input({ altimeterHpa: null }))[0]);
  assert.equal(first, "1504/05");
});

test("the en-route count shows shown over total only when the filter hides some", () => {
  assert.equal(formatTargetCount(96, 143), "96/143");
  assert.equal(formatTargetCount(143, 143), "143");
  const all = enrouteSsaLines(input({ sweep: { lagMs: 0, targets: [target(), target({ id: "b" })] } }));
  assert.ok(all.some((line) => ssaLineText(line).endsWith("AIRCRAFT 2")));
  assert.ok(enrouteSsaLines(input()).some((line) => ssaLineText(line).endsWith("AIRCRAFT 1/2")));
});

test("the source line names the provider and says when it is limited or lost", () => {
  assert.equal(providerName("adsb"), "ADSB.LOL");
  assert.equal(providerName("airplanes"), "AIRPLANES.LIVE");
  assert.deepEqual(sourceLine(OK_FEED), { text: "SRC ADSB.LOL OK", tone: "list" });
  assert.deepEqual(sourceLine({ ...OK_FEED, source: null, loading: true }), { text: "SRC CONNECTING", tone: "list" });
  assert.deepEqual(sourceLine({ ...OK_FEED, rateLimited: true, retryIn: 15 }), {
    text: "SRC LIMITED 15",
    tone: "caution",
  });
  assert.deepEqual(sourceLine({ ...OK_FEED, source: "none" }), { text: "SRC LOST", tone: "alert" });
  assert.deepEqual(sourceLine({ ...OK_FEED, online: false }), { text: "SRC OFFLINE", tone: "alert" });
});

test("the terminal status area reads clock, feed, range, filters, altimeter and delay", () => {
  const lines = terminalSsaLines(input()).map(ssaLineText);
  assert.deepEqual(lines, [
    "1504/05 29.92",
    "ADSB.LOL FUSED",
    "40NM PTL: 1.0",
    "001 240 U  000 999 A",
    "JFK 29.92A",
    "DELAY 8S",
  ]);
  // A feed that is not answering says so, and stays when the area folds.
  const lost = terminalSsaLines(input({ feed: { ...OK_FEED, online: false } }))[1];
  assert.deepEqual(lost.segments, [{ text: "FEED OFFLINE", tone: "alert" }]);
  assert.equal(lost.keepShort, true);
});

test("conflict alert off is stated, and on says nothing", () => {
  const off = terminalSsaLines(input({ settings: { ...SETTINGS, conflictAlert: false } })).map(ssaLineText);
  assert.ok(off.includes("CA OFF"));
  assert.ok(!terminalSsaLines(input()).map(ssaLineText).includes("CA OFF"));
});

test("the en-route block leads with QNH and range, then source and level filter", () => {
  const lines = enrouteSsaLines(
    input({ airport: { iata: "LHR", icao: "EGLL" }, settings: { ...SETTINGS, range: 80, ringSpacing: 20, altFilter: { lo: 0, hi: 600 } } }),
  );
  assert.deepEqual(lines.map(ssaLineText), [
    "EGLL Q1013",
    "80NM RINGS 20 VECTOR 1",
    "SRC ADSB.LOL OK AIRCRAFT 1/2",
    "LVL 000-600",
    "DELAY 8S",
  ]);
  assert.deepEqual(
    lines.filter((l) => l.keepShort).map(ssaLineText),
    ["EGLL Q1013", "80NM RINGS 20 VECTOR 1"],
  );
});

test("filter levels below zero read as N and two digits", () => {
  assert.equal(formatFilterLevel(-5), "N05");
  assert.equal(formatFilterLevel(45), "045");
});

test("alert rows name each aircraft by callsign or address and line up their codes", () => {
  const a = target({ id: "aaa111", callsign: "DAL123" });
  const b = target({ id: "bbb222", callsign: null });
  const em = target({ id: "ccc333", callsign: "AAL12", squawk: "7700", emergency: "emergency" });
  const alert: ScopeAlert = {
    id: "aaa111|bbb222",
    kind: "ca",
    a: "aaa111",
    b: "bbb222",
    cpaNm: 0.8,
    cpaS: 45,
    vertAtCpaFt: 300,
    nowNm: 2.1,
    nowVertFt: 500,
    firstAtMs: 0,
  };
  const rows = alertListRows([alert], [a, b, em], "terminal");
  assert.equal(rows.length, 2);
  assert.match(rows[0].text, /^AAL12\s+7700 EM$/);
  assert.equal(rows[0].id, emergencyAlertId("ccc333", "emergency"));
  assert.match(rows[1].text, /^DAL123\*BBB222\s+CA$/);
  assert.equal(rows[0].text.length, rows[1].text.length);
  assert.equal(rows[1].targetId, "aaa111");
  assert.equal(formatMore(5, 8), "MORE: 5/8");
});

const AIRPORT: ScopeAirport = {
  iata: "JFK",
  icao: "KJFK",
  name: "John F Kennedy International Airport",
  city: "New York",
  country: "US",
  lat: 40.64,
  lng: -73.78,
  elevationFt: 13,
  runways: [],
  feeds: [],
  nearby: [],
};

test("the status area renders its lines on the server", () => {
  const sweep: ScopeSweep = {
    atMs: 0,
    lagMs: 8000,
    targets: [target()],
    alerts: [],
    activities: new Map(),
    queue: new Map(),
    heldEmergencies: new Set(),
  };
  const html = renderToStaticMarkup(
    createElement(Ssa, {
      preset: "terminal",
      airport: AIRPORT,
      settings: SETTINGS,
      sweep,
      feed: OK_FEED,
      altimeterHpa: 1013.25,
    }),
  );
  assert.match(html, /----\/-- 29\.92/);
  assert.match(html, /ADSB\.LOL FUSED/);
  assert.match(html, /JFK 29\.92A/);
  const enroute = renderToStaticMarkup(
    createElement(Ssa, {
      preset: "enroute",
      airport: AIRPORT,
      settings: SETTINGS,
      sweep: null,
      feed: OK_FEED,
      altimeterHpa: null,
    }),
  );
  assert.match(enroute, /--:--:--/);
  assert.match(enroute, /KJFK Q----/);
});

test("the alert list renders blinking rows, and empty only its heading on a US scope", () => {
  const em = target({ id: "ccc333", callsign: "AAL12", squawk: "7700", emergency: "emergency" });
  const props = {
    preset: "terminal" as const,
    alerts: [],
    targets: [em],
    acked: new Set<string>(),
    onSelect: () => {},
    onAck: () => {},
  };
  const html = renderToStaticMarkup(createElement(AlertList, props));
  assert.match(html, /LA\/CA\/MCI/);
  assert.match(html, /scope-blink/);
  assert.match(html, /AAL12/);
  const acked = renderToStaticMarkup(
    createElement(AlertList, { ...props, acked: new Set([emergencyAlertId("ccc333", "emergency")]) }),
  );
  assert.doesNotMatch(acked, /scope-blink/);
  const empty = renderToStaticMarkup(createElement(AlertList, { ...props, targets: [] }));
  assert.match(empty, /scope-alerts-empty/);
  assert.doesNotMatch(empty, /<button/);
  assert.equal(renderToStaticMarkup(createElement(AlertList, { ...props, preset: "enroute", targets: [] })), "");
});

test("the alert list shows five rows, then how many more wait", () => {
  const targets = Array.from({ length: 8 }, (_, i) =>
    target({ id: `t${i}`, callsign: `AAL${i}`, squawk: "7700", emergency: "emergency" }),
  );
  const html = renderToStaticMarkup(
    createElement(AlertList, {
      preset: "enroute",
      alerts: [],
      targets,
      acked: new Set<string>(),
      onSelect: () => {},
      onAck: () => {},
    }),
  );
  assert.match(html, /ALERTS/);
  assert.equal(html.match(/<button/g)?.length, 5);
  assert.match(html, /MORE: 5\/8/);
});
