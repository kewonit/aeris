import assert from "node:assert/strict";
import test from "node:test";

import { WebMercatorViewport } from "@deck.gl/core";

import {
  aircraftElevationMeters,
  cameraHeightMeters,
  projectDisplayedAltitudeMeters,
} from "./altitude-projection";

test("presentation draws every height twice as high, realistic as it is", () => {
  assert.equal(projectDisplayedAltitudeMeters(500, "presentation"), 1_000);
  assert.equal(projectDisplayedAltitudeMeters(11_000, "presentation"), 22_000);
  assert.equal(projectDisplayedAltitudeMeters(2_000, "realistic"), 2_000);
});

test("one stretch at every height keeps a climb's shape, only steeper", () => {
  // A 3° approach drawn in presentation reads as about 6°, at any height.
  for (const start of [300, 3_000, 9_000]) {
    const run = 10_000;
    const drop = run * Math.tan((3 * Math.PI) / 180);
    const drawnDrop =
      projectDisplayedAltitudeMeters(start + drop, "presentation") -
      projectDisplayedAltitudeMeters(start, "presentation");
    const angle = (Math.atan(drawnDrop / run) * 180) / Math.PI;
    assert.ok(Math.abs(angle - 5.99) < 0.05, `${angle}° from ${start} m`);
  }
});

test("an aircraft comes down onto the map, with no floor to drop from", () => {
  assert.equal(projectDisplayedAltitudeMeters(10, "presentation"), 20);
  assert.equal(projectDisplayedAltitudeMeters(0, "presentation"), 0);
  assert.equal(projectDisplayedAltitudeMeters(-50, "presentation"), 0);
});

test("drawn heights come from altitude alone, as at the default view", () => {
  assert.equal(aircraftElevationMeters(11_000, "presentation"), 22_000);
  assert.equal(aircraftElevationMeters(2_000, "realistic"), 2_000);
  assert.equal(aircraftElevationMeters(null, "presentation"), 0);
});

test("the camera height matches deck's camera", () => {
  for (const [zoom, pitch, height] of [
    [9.2, 49, 900],
    [11, 50, 600],
    [13, 0, 900],
  ]) {
    const viewport = new WebMercatorViewport({
      width: 800,
      height,
      longitude: -122.4,
      latitude: 37.6,
      zoom,
      pitch,
    });
    const expected =
      viewport.cameraPosition[2] / viewport.distanceScales.unitsPerMeter[2];
    const actual = cameraHeightMeters(zoom, 37.6, height, pitch);
    assert.ok(Math.abs(actual / expected - 1) < 0.01);
  }
});
