import assert from "node:assert/strict";
import test from "node:test";

import { bearingDeg, destinationPoint, distanceNm, normalizeDeg } from "./geo";
import type { ScopeAirportRef, ScopeRunway, ScopeVideoMapData } from "./types";
import { EMPTY_VIDEO_MAP_DATA } from "./types";
import {
  buildAirways,
  buildExtendedCentrelines,
  buildRangeRings,
  buildRunways,
  buildScopePoints,
  scopePointsToGeoJson,
} from "./video-map";

function near(actual: number, expected: number, tolerance: number, message?: string) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${message ?? "value"}: ${actual} is not within ${tolerance} of ${expected}`,
  );
}

/** Bearing difference folded into [0, 180]. */
function angleBetween(a: number, b: number): number {
  const d = normalizeDeg(a - b);
  return d > 180 ? 360 - d : d;
}

/** A 2 nm runway at JFK, 04L/22R, heading 040 true from its le end. */
function runway(quality: ScopeRunway["quality"] = 0): ScopeRunway {
  const le = { lat: 40.6224, lng: -73.7856 };
  const [heLng, heLat] = destinationPoint(le.lat, le.lng, 40, 2);
  return {
    airport: "KJFK",
    le: "04L",
    he: "22R",
    leLat: le.lat,
    leLng: le.lng,
    heLat,
    heLng,
    lengthNm: 2,
    headingDeg: 40,
    quality,
  };
}

function airport(ident: string, iata: string | null, runways: ScopeRunway[] = []): ScopeAirportRef {
  return { ident, iata, lat: 40.7, lng: -73.8, size: 0, runways };
}

test("range rings sit at each spacing out to the limit, and no more than forty", () => {
  const rings = buildRangeRings({ lat: 40.64, lng: -73.78 }, 5, 20);
  assert.deepEqual(
    rings.features.map((f) => f.properties.nm),
    [5, 10, 15, 20],
  );
  assert.equal(rings.features[0].geometry.coordinates.length, 181);
  assert.equal(buildRangeRings({ lat: 0, lng: 0 }, 2, 250).features.length, 40);
  assert.equal(buildRangeRings({ lat: 0, lng: 0 }, 0, 250).features.length, 0);
});

test("centreline dashes alternate a mile on, a mile off from the threshold, away from the runway", () => {
  const rwy = runway();
  const lines = buildExtendedCentrelines([rwy]);
  const dashes = lines.features.filter((f) => f.properties.kind === "dash" && f.properties.runway === "KJFK-04L");
  assert.deepEqual(
    dashes.map((f) => f.properties.nm),
    [0, 2, 4, 6, 8, 10, 12, 14],
  );
  for (const dash of dashes) {
    const [[aLng, aLat], [bLng, bLat]] = dash.geometry.coordinates;
    const start = dash.properties.nm;
    near(distanceNm(rwy.leLat, rwy.leLng, aLat, aLng), start, 1e-6, "dash start");
    near(distanceNm(rwy.leLat, rwy.leLng, bLat, bLng), start + 1, 1e-6, "dash end");
    // Out past the 04L threshold is south-west, the reciprocal of the runway.
    near(angleBetween(bearingDeg(rwy.leLat, rwy.leLng, bLat, bLng), 220), 0, 0.01, "course");
    assert.ok(distanceNm(rwy.heLat, rwy.heLng, bLat, bLng) > rwy.lengthNm + start, "beyond the runway");
  }
  const other = lines.features.filter((f) => f.properties.kind === "dash" && f.properties.runway === "KJFK-22R");
  assert.equal(other.length, 8);
  // The great circle bends a little over the runway, so 22R's course is the
  // reciprocal of its own bearing down the runway, not exactly 040.
  const [, [endLng, endLat]] = other[0].geometry.coordinates;
  const course22R = bearingDeg(rwy.heLat, rwy.heLng, rwy.leLat, rwy.leLng) + 180;
  near(angleBetween(bearingDeg(rwy.heLat, rwy.heLng, endLat, endLng), course22R), 0, 1e-6, "22R course");
  near(angleBetween(course22R, 40), 0, 0.05, "22R roughly 040");
});

test("ticks cross the centreline at 5, 10 and 15 nm", () => {
  const rwy = runway(1);
  const ticks = buildExtendedCentrelines([rwy]).features.filter(
    (f) => f.properties.kind === "tick" && f.properties.runway === "KJFK-04L",
  );
  assert.deepEqual(
    ticks.map((f) => f.properties.nm),
    [5, 10, 15],
  );
  for (const tick of ticks) {
    const [[aLng, aLat], [bLng, bLat]] = tick.geometry.coordinates;
    near(distanceNm(aLat, aLng, bLat, bLng), 0.5, 1e-3, "tick length");
    const [cLng, cLat] = destinationPoint(rwy.leLat, rwy.leLng, 220, tick.properties.nm);
    // Both ends a quarter mile either side of the centreline point.
    near(distanceNm(cLat, cLng, aLat, aLng), 0.25, 1e-3, "left half");
    near(distanceNm(cLat, cLng, bLat, bLng), 0.25, 1e-3, "right half");
    const course = bearingDeg(cLat, cLng, rwy.leLat, rwy.leLng) + 180;
    near(angleBetween(bearingDeg(cLat, cLng, bLat, bLng), course), 90, 1e-6, "square to the course");
    near(angleBetween(bearingDeg(cLat, cLng, aLat, aLng), course), 90, 1e-6, "square both ways");
  }
});

test("a runway drawn from its number gets no centreline", () => {
  assert.equal(buildExtendedCentrelines([runway(2)]).features.length, 0);
});

test("the home airport's runways are marked home", () => {
  const jfk = airport("KJFK", "JFK", [runway()]);
  const lga = airport("KLGA", "LGA", [{ ...runway(), airport: "KLGA", le: "04", he: "22" }]);
  const nameless = airport("NY01", null, [{ ...runway(), airport: "NY01", le: "09", he: "27" }]);
  const lines = buildRunways([jfk, lga, nameless], { icao: "KJFK", iata: "JFK" });
  assert.deepEqual(
    lines.features.map((f) => [f.properties.id, f.properties.home]),
    [
      ["KJFK-04L/22R", true],
      ["KLGA-04/22", false],
      ["NY01-09/27", false],
    ],
  );
  const [[leLng, leLat]] = lines.features[0].geometry.coordinates;
  assert.deepEqual([leLng, leLat], [jfk.runways[0].leLng, jfk.runways[0].leLat]);

  // Matched by IATA when there is no ICAO code, in any case; blank codes match nothing.
  const byIata = buildRunways([jfk, nameless], { icao: "", iata: "jfk" });
  assert.deepEqual(
    byIata.features.map((f) => f.properties.home),
    [true, false],
  );
  const blank = buildRunways([nameless, airport("", "", [runway()])], { icao: "", iata: "" });
  assert.ok(blank.features.every((f) => !f.properties.home));
});

test("a long airway segment is densified", () => {
  const from = [-73.78, 40.64] as const;
  const [toLng, toLat] = destinationPoint(40.64, -73.78, 60, 200);
  const long = buildAirways([{ airway: "J80", high: true, from, to: [toLng, toLat] }], -73.78);
  const coords = long.features[0].geometry.coordinates;
  assert.ok(coords.length > 2, "extra points along the great circle");
  assert.deepEqual(coords[0], [from[0], from[1]]);
  assert.deepEqual(coords[coords.length - 1], [toLng, toLat]);
  for (let i = 1; i < coords.length; i++) {
    assert.ok(distanceNm(coords[i - 1][1], coords[i - 1][0], coords[i][1], coords[i][0]) <= 60);
  }
  assert.deepEqual(long.features[0].properties, { airway: "J80", high: true });

  const short = buildAirways([{ airway: "V16", high: false, from, to: [-73.5, 40.8] }], -73.78);
  assert.equal(short.features[0].geometry.coordinates.length, 2);
});

test("an airway over the antimeridian is drawn across it, not round the world", () => {
  const segs = buildAirways(
    [{ airway: "A1", high: true, from: [178, -17], to: [-176, -16] }],
    177.44,
  );
  const coords = segs.features[0].geometry.coordinates;
  assert.ok(coords.length > 2);
  assert.equal(coords[coords.length - 1][0], 184);
  for (let i = 1; i < coords.length; i++) {
    assert.ok(Math.abs(coords[i][0] - coords[i - 1][0]) < 3);
  }
});

test("scope points take their type in their id, and the scope's own airport is left out", () => {
  const data: ScopeVideoMapData = {
    ...EMPTY_VIDEO_MAP_DATA,
    navaids: [{ ident: "JFK", lat: 40.633, lng: -73.771, kind: "vordme" }],
    airports: [airport("KJFK", "JFK"), airport("KLGA", "LGA"), airport("NY01", null)],
    fixes: [
      { id: "MERIT", lat: 41.38, lng: -73.13, rnav: false, tier: 0 },
      { id: "ZALPO", lat: 40.5, lng: -73.9, rnav: true, tier: 2 },
      { id: "JFK", lat: 40.6, lng: -73.7, rnav: false, tier: 1 },
      { id: "MERIT", lat: 55, lng: -20, rnav: false, tier: 0 },
    ],
  };
  const points = buildScopePoints(data, { icao: "KJFK", iata: "JFK" });
  assert.deepEqual(
    points.map((p) => [p.id, p.kind, p.label, p.rank, p.tier]),
    [
      ["nav:JFK", "vordme", "JFK", 0, 0],
      ["apt:KLGA", "airport", "LGA", 1, 0],
      ["apt:NY01", "airport", "NY01", 1, 0],
      ["fix:MERIT", "fix", "MERIT", 2, 0],
      ["fix:ZALPO", "rnav", "ZALPO", 2, 2],
      ["fix:JFK", "fix", "JFK", 2, 1],
      ["fix:MERIT#2", "fix", "MERIT", 2, 0],
    ],
  );

  const geo = scopePointsToGeoJson(points);
  assert.equal(geo.features.length, points.length);
  assert.deepEqual(geo.features[0].geometry.coordinates, [-73.771, 40.633]);
  assert.deepEqual(geo.features[4].properties, {
    id: "fix:ZALPO",
    kind: "rnav",
    icon: "scope-rnav",
    tier: 2,
    rank: 2,
  });
});
