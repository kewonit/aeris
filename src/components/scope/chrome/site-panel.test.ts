import assert from "node:assert/strict";
import test from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { Airport } from "@/lib/airports";
import type { ScopeAirport } from "@/lib/scope/types";
import {
  plainDistance,
  plainResultDetail,
  plainSearchState,
  plainSiteStatus,
  rankPlainResults,
  SitePanel,
  type SitePanelProps,
} from "./site-panel";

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
  feeds: [],
  nearby: [
    { iata: "LGA", icao: "KLGA", city: "New York", lat: 40.7772, lng: -73.8726, distanceNm: 9.4 },
    { iata: "BOS", icao: "KBOS", city: "Boston", lat: 42.3643, lng: -71.0052, distanceNm: 162.6 },
  ],
};

function props(overrides: Partial<SitePanelProps> = {}): SitePanelProps {
  return {
    airport: AIRPORT,
    featured: [
      { iata: "JFK", city: "New York" },
      { iata: "LHR", city: "London" },
    ],
    status: null,
    onPick: () => {},
    onClose: () => {},
    variant: "plain",
    ...overrides,
  };
}

const panel = (overrides: Partial<SitePanelProps> = {}) =>
  renderToStaticMarkup(createElement(SitePanel, props(overrides)));

function airport(iata: string, city: string, name: string, icao = `X${iata}`): Airport {
  return { iata, city, name, icao, country: "GB", lat: 0, lng: 0, elevation_ft: null };
}

/* ── Words ────────────────────────────────────────────────────────────── */

test("a nearby airport's distance reads in whole nautical miles", () => {
  assert.equal(plainDistance(9.4), "9 nmi away");
  assert.equal(plainDistance(162.6), "163 nmi away");
  assert.equal(plainDistance(1234), "1,234 nmi away");
});

test("a search result is told apart by its name and country", () => {
  assert.equal(
    plainResultDetail({ name: "London Heathrow Airport", city: "London", country: "GB" }),
    "London Heathrow Airport, UK",
  );
  assert.equal(
    plainResultDetail({ name: "London International Airport", city: "London", country: "CA" }),
    "London International Airport, Canada",
  );
  // The name is already the row's main line when there is no city.
  assert.equal(plainResultDetail({ name: "Somewhere Field", city: "", country: "US" }), "US");
  assert.equal(plainResultDetail({ name: "Somewhere Field", city: "", country: "" }), "");
});

test("the page's console answers are put into words", () => {
  assert.equal(plainSiteStatus(null, "London LHR"), null);
  assert.equal(plainSiteStatus("LOADING …", "London LHR"), "Loading London LHR…");
  assert.equal(plainSiteStatus("LOADING …", null), "Loading…");
  assert.equal(plainSiteStatus("NO SCOPE FOR THAT AIRPORT", "London LHR"), "There is no radar for that airport.");
  assert.equal(plainSiteStatus("LOAD FAILED", null), "Could not load that airport. Try again.");
});

test("the search says why it has no rows", () => {
  assert.equal(plainSearchState({ failed: true, ready: false, matches: 0 }), "Search failed. Try again.");
  assert.equal(plainSearchState({ failed: false, ready: false, matches: 0 }), "Searching…");
  assert.equal(plainSearchState({ failed: false, ready: true, matches: 0 }), "No airport matches that.");
  assert.equal(plainSearchState({ failed: false, ready: true, matches: 3 }), null);
});

test("results put a typed code first, then popular and nearby airports, then airliner airports", () => {
  const found = [
    airport("BQH", "London", "London Biggin Hill Airport"),
    airport("HAP", "Long Island", "Happy Bay Helipad"),
    airport("GSA", "Long Miau", "Long Pasia Airport"),
    airport("LHR", "London", "London Heathrow Airport"),
    airport("", "London", "London Heliport"),
    airport("LON", "London", "London All Airports"),
  ];
  const isRunway = (a: Airport) => !/heli/i.test(a.name);
  const ranked = rankPlainResults(found, "lon", new Set(["LHR", "JFK"]), isRunway, 4);
  assert.deepEqual(
    ranked.map((a) => a.iata),
    ["LON", "LHR", "BQH", "GSA"],
  );
});

/* ── The plain panel ──────────────────────────────────────────────────── */

test("the plain panel is a labelled search over the glass, in sentence case", () => {
  const html = panel();
  assert.match(html, /role="dialog" aria-labelledby="([^"]+)" data-scope-chrome=""/);
  const title = html.match(/aria-labelledby="([^"]+)"/)?.[1];
  assert.match(html, new RegExp(`<h2 id="${title}"[^>]*><label for="([^"]+)">Change airport</label></h2>`));
  const field = html.match(/<label for="([^"]+)">/)?.[1];
  assert.match(html, new RegExp(`<input id="${field}" type="search" placeholder="Search by city, airport or code"`));
  assert.match(html, /class="scope-plain-site bg-card font-sans text-foreground"/);
  assert.doesNotMatch(html, />[A-Z]{4,}[ <]/);
  assert.ok(!html.includes("·"));
});

test("nearby airports come first, by city and distance, then popular ones", () => {
  const html = panel();
  assert.ok(html.indexOf(">Nearby<") < html.indexOf(">Popular<"));
  assert.match(html, /href="\/scope\/lga" data-site-row=""/);
  assert.match(html, />New York<\/span><\/span><span class="scope-plain-site-code[^"]*">LGA<\/span>/);
  assert.match(html, />9 nmi away</);
  assert.match(html, />163 nmi away</);
  assert.match(html, /href="\/scope\/jfk" data-site-row="" aria-current="page"/);
  assert.match(html, />London<\/span><\/span><span class="scope-plain-site-code[^"]*">LHR</);
});

test("the page's answer shows in words under the field", () => {
  assert.match(
    panel({ status: "NO SCOPE FOR THAT AIRPORT" }),
    /role="status" class="scope-plain-site-status text-small" data-tone="error">There is no radar for that airport\.</,
  );
  assert.match(panel({ status: "LOADING …" }), /role="status" class="scope-plain-site-status text-small">Loading…</);
  assert.match(panel(), /role="status" class="scope-plain-site-status text-small"><\/p>/);
});

test("left to itself, the panel takes the scope's own look", () => {
  // Rendered away from a browser, the scope's settings are its defaults: the plain view.
  const html = renderToStaticMarkup(createElement(SitePanel, props({ variant: undefined })));
  assert.match(html, />Change airport</);
  assert.match(panel({ variant: "controller" }), />AIRPORT</);
});
