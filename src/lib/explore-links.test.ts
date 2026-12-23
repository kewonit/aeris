import assert from "node:assert/strict";
import test from "node:test";

import { atcTowers, findAtcTower } from "./atc-towers";
import { CITIES } from "./cities";
import { exploreLinks } from "./explore-links";
import { findScopeAirport } from "./scope/airport";

test("the links open on the airport on the map, whatever its case", () => {
  const { scope, radio } = exploreLinks("jfk");
  assert.equal(scope.href, "/scope/jfk");
  assert.match(scope.description, /JFK/);
  assert.equal(radio.href, "/atc/jfk");
  assert.match(radio.description, /JFK/);
});

test("somewhere that is not an airport, or has no radio, gets each page's front door", () => {
  for (const iata of ["", "  ", "K1", "12A", "LONDON"]) {
    const { scope, radio } = exploreLinks(iata);
    assert.equal(scope.href, "/scope", iata);
    assert.equal(radio.href, "/atc", iata);
  }
  // An airport with a scope but no radio.
  const quiet = CITIES.find((c) => /^[A-Z]{3}$/.test(c.iata) && !findAtcTower(c.iata));
  assert.ok(quiet, "a city with no tower");
  assert.equal(exploreLinks(quiet.iata).scope.href, `/scope/${quiet.iata.toLowerCase()}`);
  assert.equal(exploreLinks(quiet.iata).radio.href, "/atc");
});

test("no link leads to a page that does not exist", () => {
  const codes = new Set([...CITIES.map((c) => c.iata), ...atcTowers().airports.map((a) => a.iata)]);
  for (const iata of codes) {
    const { scope, radio } = exploreLinks(iata);
    if (scope.href !== "/scope") assert.ok(findScopeAirport(iata), `scope ${iata}`);
    if (radio.href !== "/atc") assert.ok(findAtcTower(iata), `radio ${iata}`);
  }
});
