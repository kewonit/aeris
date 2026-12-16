import assert from "node:assert/strict";
import test from "node:test";

import { atcTowers } from "@/lib/atc-towers";
import { findNearbyAtcFeeds } from "@/lib/atc-lookup";
import {
  buildScopeAirport,
  findScopeAirport,
  SCOPE_FEATURED,
  scopeFeatured,
} from "./airport";

function scope(code: string) {
  const airport = findScopeAirport(code);
  assert.ok(airport, code);
  return buildScopeAirport(airport);
}

test("an airport is found by its IATA code in any case, and by its ICAO code", () => {
  for (const code of ["jfk", "JFK", "JfK", "kjfk", "KJFK"]) {
    assert.equal(findScopeAirport(code)?.iata, "JFK", code);
  }
  assert.equal(findScopeAirport("egll")?.iata, "LHR");
  for (const code of ["", "jf", "kjfkx", "ZZZZ", "../x", "j k"]) {
    assert.equal(findScopeAirport(code), undefined, code);
  }
});

test("an airport's feeds list approach before tower before ground", () => {
  const types = scope("jfk").feeds.map((f) => f.type);
  assert.ok(types.indexOf("approach") < types.indexOf("tower"), types.join());
  assert.ok(types.indexOf("tower") < types.indexOf("ground"), types.join());

  for (const { iata } of atcTowers().airports) {
    const feeds = scope(iata).feeds;
    const kinds = feeds.map((f) => f.type);
    if (kinds.includes("tower")) {
      assert.ok(kinds.lastIndexOf("approach") < kinds.indexOf("tower"), iata);
    }
    if (kinds.includes("ground")) {
      assert.ok(kinds.lastIndexOf("tower") < kinds.indexOf("ground"), iata);
    }
    assert.ok(feeds.every((f) => f.from === null && f.distanceNm === 0), iata);
  }
});

test("an airport with no feeds borrows the nearest tower's, marked with where it comes from", () => {
  const lcy = scope("lcy");
  assert.ok(lcy.feeds.length > 0);
  assert.equal(lcy.feeds[0].from, "LHR");
  assert.equal(lcy.feeds[0].icao, "EGLL");
  assert.ok(lcy.feeds[0].distanceNm > 15 && lcy.feeds[0].distanceNm < 25);
  for (const feed of lcy.feeds) {
    assert.notEqual(feed.icao, lcy.icao);
    assert.ok(feed.from && feed.distanceNm > 0 && feed.distanceNm <= 30);
  }

  const oak = scope("oak");
  assert.equal(oak.feeds[0].from, findNearbyAtcFeeds(oak.lat, oak.lng, 30, 1)[0].iata);

  // Far from any feed: nothing to lend, and nothing pretends otherwise.
  assert.deepEqual(scope("stn").feeds, []);
});

test("the nearby airports are other ones within 60 nm, nearest first", () => {
  const jfk = scope("jfk");
  const codes = jfk.nearby.map((n) => n.iata);
  assert.ok(codes.includes("LGA") && codes.includes("EWR"), codes.join());
  assert.ok(!codes.includes("JFK"));
  assert.ok(jfk.nearby.length <= 8);
  for (let i = 1; i < jfk.nearby.length; i += 1) {
    assert.ok(jfk.nearby[i - 1].distanceNm <= jfk.nearby[i].distanceNm);
  }
  assert.ok(jfk.nearby.every((n) => n.distanceNm <= 60));
});

test("every featured scope exists and has live audio", () => {
  assert.equal(scopeFeatured().length, SCOPE_FEATURED.length);
  for (const iata of SCOPE_FEATURED) {
    const airport = scope(iata);
    assert.equal(airport.iata, iata);
    assert.ok(airport.runways.length > 0, iata);
    assert.ok(airport.feeds.some((f) => f.from === null), iata);
  }
  assert.deepEqual(scopeFeatured()[0], { iata: "JFK", city: "New York" });
});

test("the record a page ships stays under 8 KB", () => {
  const size = (code: string) => JSON.stringify(scope(code)).length;
  assert.ok(size("jfk") < 8192, `JFK ${size("jfk")}`);
  assert.ok(size("lhr") < 8192, `LHR ${size("lhr")}`);
  const largest = Math.max(...SCOPE_FEATURED.map(size));
  assert.ok(largest < 8192, `largest featured ${largest}`);
  // OSH carries the most feeds of any airport.
  for (const { iata } of atcTowers().airports) {
    assert.ok(size(iata) < 8192, `${iata} ${size(iata)}`);
  }
});
