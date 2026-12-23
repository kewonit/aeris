import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ScopeLists } from "@/components/scope/chrome/scope-lists";
import type { Activity } from "./activity";
import { arrivalList, coastList, LIST_ROWS } from "./lists";
import type { ScopeSweep, ScopeTarget } from "./types";

function target(id: string, over: Partial<ScopeTarget> = {}): ScopeTarget {
  return {
    id,
    callsign: id.toUpperCase(),
    registration: null,
    lng: 0,
    lat: 0,
    altitudeFt: 3_700,
    verticalRateFpm: 0,
    trend: 0,
    groundSpeedKt: 180,
    trackDeg: 0,
    squawk: "4521",
    typeCode: "A319",
    wake: "M",
    emergency: null,
    ident: false,
    vfr: false,
    selectedAltFt: null,
    source: "adsb",
    status: "tracked",
    positionAgeMs: 0,
    filtered: false,
    distanceNm: 10,
    bearingDeg: 0,
    history: [],
    ...over,
  };
}

const arriving = (toThresholdNm: number | null = null, onGround = false): Activity => ({
  kind: "arriving",
  runway: toThresholdNm === null ? null : "22L",
  toThresholdNm,
  onGround,
});

test("the tower list has arrivals only, next to land first, with their types", () => {
  const targets = [
    target("far1", { distanceNm: 40 }),
    target("jbu752", { typeCode: null }),
    target("aal506"),
    target("dal1", { distanceNm: 1 }),
    target("n1"),
  ];
  const activities = new Map<string, Activity>([
    ["far1", arriving()],
    ["jbu752", arriving(9)],
    ["aal506", arriving(4)],
    ["dal1", arriving(0, true)],
    ["n1", { kind: "passing", runway: null, toThresholdNm: null }],
  ]);
  const list = arrivalList(targets, activities);
  assert.deepEqual(
    list.rows.map((r) => r.text),
    ["AAL506  A319", "JBU752", "FAR1    A319"],
  );
  assert.equal(list.rows[0].label, "AAL506, A319, 4 nautical miles to run");
  assert.deepEqual(
    arrivalList(targets, activities, true).rows.map((r) => r.text),
    ["AAL506  A319  037", "JBU752        037", "FAR1    A319  037"],
  );
});

test("a long list shows its first rows and counts the rest", () => {
  const targets = Array.from({ length: 14 }, (_, i) => target(`dal${i}`, { distanceNm: i }));
  const list = arrivalList(targets, new Map(targets.map((t) => [t.id, arriving()])));
  assert.equal(list.rows.length, LIST_ROWS);
  assert.equal(list.total, 14);
});

test("the coast list has what has stopped reporting, unless it was filtered out", () => {
  const list = coastList([
    target("ual9", { status: "coast", positionAgeMs: 18_400 }),
    target("aal506", { status: "coast" }),
    target("over", { status: "coast", filtered: true }),
    target("live"),
  ]);
  assert.deepEqual(
    list.rows.map((r) => r.text),
    ["AAL506  037", "UAL9    037"],
  );
  assert.equal(list.rows[1].label, "UAL9, no reports for 18 seconds");
});

test("a US scope heads its lists even when empty; a European one has a sector window", () => {
  const sweep: ScopeSweep = {
    atMs: 0,
    lagMs: 0,
    targets: [target("aal506")],
    alerts: [],
    activities: new Map([["aal506", arriving(4)]]),
    queue: new Map(),
    heldEmergencies: new Set(),
  };
  const props = {
    airport: { iata: "JFK", icao: "KJFK" },
    settings: { listSize: 1 as const },
    selectedId: "aal506",
    onSelect: () => {},
  };
  const terminal = renderToStaticMarkup(createElement(ScopeLists, { ...props, preset: "terminal", sweep }));
  assert.match(terminal, />JFK TOWER</);
  assert.match(terminal, />COAST\/SUSPEND</);
  assert.match(terminal, /aria-pressed="true">AAL506  A319</);
  assert.match(renderToStaticMarkup(createElement(ScopeLists, { ...props, preset: "terminal", sweep: null })), />JFK TOWER</);
  const enroute = renderToStaticMarkup(createElement(ScopeLists, { ...props, preset: "enroute", sweep }));
  assert.match(enroute, />KJFK ARR</);
  assert.match(enroute, />AAL506  A319  037</);
  assert.doesNotMatch(enroute, /COAST/);
});
