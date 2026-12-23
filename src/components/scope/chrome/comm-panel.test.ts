import assert from "node:assert/strict";
import test from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { UseAtcStreamReturn } from "@/hooks/use-atc-stream";
import { toAtcFeed } from "@/lib/scope/comm";
import type { ScopeAirport, ScopeFeed } from "@/lib/scope/types";
import { CommPanel, type CommPanelProps } from "./comm-panel";

const noop = () => {};

const APP: ScopeFeed = {
  id: "kjfk-app-final",
  name: "NY Approach (Final)",
  frequency: "128.125",
  type: "approach",
  mountPoint: "kjfk_app_final",
  icao: "KJFK",
  from: null,
  distanceNm: 0,
};

const TOWER: ScopeFeed = {
  ...APP,
  id: "kewr-twr",
  name: "Newark Tower",
  frequency: "118.300",
  type: "tower",
  mountPoint: "kewr_twr",
  icao: "KEWR",
  from: "EWR",
  distanceNm: 13,
};

const AIRPORT: ScopeAirport = {
  iata: "JFK",
  icao: "KJFK",
  name: "John F Kennedy International Airport",
  city: "New York",
  country: "US",
  lat: 40.6398,
  lng: -73.7789,
  elevationFt: 13,
  runways: [],
  feeds: [APP, TOWER],
  nearby: [{ iata: "EWR", icao: "KEWR", city: "Newark", lat: 40.6925, lng: -74.1687, distanceNm: 18 }],
};

function atc(overrides: Partial<UseAtcStreamReturn> = {}): UseAtcStreamReturn {
  return {
    feed: null,
    status: "idle",
    error: null,
    usingProxy: false,
    volume: 0.7,
    audioElement: null,
    play: noop,
    stop: noop,
    resume: noop,
    setVolume: noop,
    ...overrides,
  };
}

function panel(overrides: Partial<CommPanelProps> = {}): string {
  return renderToStaticMarkup(
    createElement(CommPanel, { airport: AIRPORT, atc: atc(), onClose: noop, variant: "plain", ...overrides }),
  );
}

/** A feed row's markup, by the kind of controller it names. */
function row(html: string, kind: string): string {
  const match = html.match(new RegExp(`<button type="button" aria-pressed="[a-z]+" aria-label="${kind},[^"]*".*?</button>`));
  assert.ok(match, `no ${kind} row`);
  return match[0];
}

test("the plain radio is headed by the airport, over the glass", () => {
  const html = panel();
  assert.match(html, /role="dialog" aria-labelledby="[^"]+" data-scope-chrome=""/);
  assert.match(html, /Live radio <span class="font-normal text-muted-foreground">New York JFK<\/span>/);
  assert.match(html, /aria-label="Close the radio"/);
  assert.ok(!html.includes("·"));
});

test("each feed is named by its controller, with its own name and frequency after", () => {
  const html = panel();
  const approach = row(html, "Approach");
  assert.match(approach, /aria-label="Approach, NY Approach \(Final\), 128\.125"/);
  assert.match(approach, /scope-plain-comm-detail text-label text-muted-foreground">NY Approach \(Final\), 128\.125</);
  const tower = row(html, "Tower");
  assert.match(tower, /aria-label="Tower, from Newark, Newark Tower, 118\.300"/);
  assert.match(tower, />Tower<span class="text-muted-foreground"> from Newark<\/span>/);
});

test("only the picked feed says what its controller does", () => {
  const html = panel();
  assert.match(row(html, "Approach"), /aria-pressed="true"/);
  assert.match(row(html, "Approach"), /Lines aircraft up to land\./);
  assert.match(row(html, "Tower"), /aria-pressed="false"/);
  assert.doesNotMatch(html, /Clears aircraft to land and take off\./);
});

test("off, there is one Listen button and the state in a word", () => {
  const html = panel();
  assert.match(html, /class="scope-plain-comm-listen text-small">.*?Listen<\/button>/);
  assert.match(html, /role="status" class="scope-plain-comm-state text-small" data-status="idle">Off</);
  assert.match(html, /<label for="([^"]+)"[^>]*>Volume<\/label>/);
  assert.match(html, /type="range" min="0" max="100" step="5" aria-valuetext="70%" value="70"/);
});

test("on air, the feed playing is marked and the button stops it", () => {
  const html = panel({ atc: atc({ feed: toAtcFeed(TOWER), status: "playing" }) });
  const tower = row(html, "Tower");
  assert.match(tower, /aria-pressed="true"/);
  assert.match(tower, /data-on-air=""/);
  assert.match(tower, /Clears aircraft to land and take off\./);
  assert.match(html, /data-on="" class="scope-plain-comm-listen text-small">.*?Stop<\/button>/);
  assert.match(html, /data-status="playing">Live</);
  assert.match(panel({ atc: atc({ feed: toAtcFeed(APP), status: "loading" }) }), /data-status="loading">Connecting…</);
  assert.match(panel({ atc: atc({ status: "blocked" }) }), /data-status="blocked">Press Listen to start</);
  assert.match(panel({ atc: atc({ status: "error" }) }), /data-status="error">No signal right now</);
});

test("the credit and the way to the full radio page are in words", () => {
  const html = panel();
  assert.match(html, />Audio from LiveATC\.net volunteers\. It can run behind the picture\.</);
  assert.match(html, /class="scope-plain-comm-link text-small" href="\/atc\/jfk">Open the radio page/);
});

test("an airport with no feed near it says so", () => {
  const html = panel({ airport: { ...AIRPORT, feeds: [] } });
  assert.match(html, />No live radio near this airport\.</);
  assert.doesNotMatch(html, /Listen/);
  assert.doesNotMatch(html, /LiveATC\.net volunteers/);
  assert.match(html, />Open the radio page/);
});

test("the controller's radio keeps its frequency list", () => {
  const html = panel({ variant: "controller" });
  assert.match(html, />RADIO JFK</);
  assert.match(html, />&gt; APP 128\.125 NY APPROACH \(FINAL\)</);
  assert.match(html, />LISTEN</);
  assert.match(html, />OFF</);
});
