import assert from "node:assert/strict";
import test from "node:test";

import {
  bearingDeg,
  compassPoint,
  destinationPoint,
  distanceNm,
  geodesicRing,
  localXYNm,
  nmToDegLat,
  nmToDegLng,
  normalizeDeg,
  rangeNmToZoom,
  zoomToRangeNm,
} from "./geo";

const JFK = { lat: 40.6413, lng: -73.7781 };
const LHR = { lat: 51.47, lng: -0.4543 };
const NADI = { lat: -17.7553, lng: 177.4434 };

function near(actual: number, expected: number, tolerance: number, message?: string) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${message ?? "value"}: ${actual} is not within ${tolerance} of ${expected}`,
  );
}

test("a ring sits at its stated radius on every bearing", () => {
  const ring = geodesicRing(JFK.lat, JFK.lng, 20);
  assert.equal(ring.length, 181);
  assert.deepEqual(ring[ring.length - 1], ring[0]);
  for (const [lng, lat] of ring) {
    near(distanceNm(JFK.lat, JFK.lng, lat, lng), 20, 1e-6, "radius");
  }
  for (let i = 0; i < 180; i++) {
    const [lng, lat] = ring[i];
    near(bearingDeg(JFK.lat, JFK.lng, lat, lng), i * 2, 1e-6, "bearing");
  }
});

test("a ring across the antimeridian stays continuous", () => {
  const ring = geodesicRing(NADI.lat, NADI.lng, 150, 90);
  assert.equal(ring.length, 91);
  assert.ok(ring.some(([lng]) => lng > 180), "the ring runs past 180 rather than wrapping");
  for (let i = 1; i < ring.length; i++) {
    assert.ok(Math.abs(ring[i][0] - ring[i - 1][0]) < 1, `no jump between points ${i - 1} and ${i}`);
  }
  for (const [lng, lat] of ring) near(distanceNm(NADI.lat, NADI.lng, lat, lng), 150, 1e-6);
});

test("range and zoom round-trip, and 60 nm at JFK on a 900 px screen is about zoom 7.9", () => {
  near(rangeNmToZoom(60, JFK.lat, 900), 7.91, 0.01, "zoom");
  for (const range of [5, 12.5, 60, 250]) {
    const zoom = rangeNmToZoom(range, JFK.lat, 730);
    near(zoomToRangeNm(zoom, JFK.lat, 730), range, 1e-9);
  }
  // Twice the range is one zoom level out.
  near(rangeNmToZoom(120, JFK.lat, 900), rangeNmToZoom(60, JFK.lat, 900) - 1, 1e-12);
});

test("the bearing from JFK to LHR starts north-east and its distance is about 2,990 nm", () => {
  near(bearingDeg(JFK.lat, JFK.lng, LHR.lat, LHR.lng), 51, 1, "bearing");
  near(distanceNm(JFK.lat, JFK.lng, LHR.lat, LHR.lng), 2990, 10, "distance");
  assert.equal(compassPoint(bearingDeg(JFK.lat, JFK.lng, LHR.lat, LHR.lng)), "NE");
});

test("destination point and bearing agree", () => {
  for (const brg of [0, 45, 133, 270, 359]) {
    for (const nm of [0.5, 25, 250]) {
      const [lng, lat] = destinationPoint(JFK.lat, JFK.lng, brg, nm);
      near(distanceNm(JFK.lat, JFK.lng, lat, lng), nm, 1e-6, "distance");
      near(bearingDeg(JFK.lat, JFK.lng, lat, lng), brg, 1e-6, "bearing");
    }
  }
});

test("a degree of latitude is about sixty miles, and a degree of longitude shrinks with latitude", () => {
  near(nmToDegLat(60), 1, 0.001);
  near(nmToDegLng(60, 0), 1, 0.001);
  near(nmToDegLng(60, 60), 2, 0.002);
});

test("angles fold into 0 to 360 and name the nearest compass point", () => {
  assert.equal(normalizeDeg(-90), 270);
  assert.equal(normalizeDeg(720), 0);
  assert.equal(normalizeDeg(-1e-15), 0);
  assert.equal(compassPoint(0), "N");
  assert.equal(compassPoint(350), "N");
  assert.equal(compassPoint(-100), "W");
  assert.equal(compassPoint(200), "S");
  assert.equal(compassPoint(315), "NW");
});

test("local offsets run east and north in miles, the short way round", () => {
  const [x, y] = localXYNm([JFK.lng, JFK.lat], destinationPoint(JFK.lat, JFK.lng, 90, 10));
  near(x, 10, 0.05);
  near(y, 0, 0.05);
  const [, north] = localXYNm([JFK.lng, JFK.lat], [JFK.lng, JFK.lat + 0.5]);
  near(north, 30, 1e-9);
  const [east] = localXYNm([179.9, 0], [-179.9, 0]);
  near(east, 12, 1e-6);
});
