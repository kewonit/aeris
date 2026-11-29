import assert from "node:assert/strict";
import test from "node:test";

import { cameraLngLatAltitude } from "./map-camera";

// Measured from MapLibre 5's own camera (transform.getCameraLngLat and
// getCameraAltitude) on an 806 px tall map, before its camera went internal.
const MEASURED = [
  { center: [-122.379, 37.6213], zoom: 9.2, pitch: 0, bearing: 0, camera: [-122.379, 37.6213], altitude: 127_299.9 },
  { center: [-122.379, 37.6213], zoom: 9.2, pitch: 55, bearing: 30, camera: [-122.97099, 36.80472], altitude: 73_016.2 },
  { center: [-122.379, 37.6213], zoom: 5, pitch: 30, bearing: 30, camera: [-129.02024, 27.97294], altitude: 2_026_211.0 },
  // Asked for 85°; the map holds pitch at 80°.
  { center: [-122.379, 37.6213], zoom: 16, pitch: 80, bearing: 30, camera: [-122.38539, 37.61254], altitude: 198.4 },
] as const;

for (const view of MEASURED) {
  test(`the camera is where MapLibre put it (zoom ${view.zoom}, pitch ${view.pitch})`, () => {
    const map = {
      getCanvas: () => ({ clientWidth: 1_398, clientHeight: 806 }),
      getCenter: () => ({ lng: view.center[0], lat: view.center[1] }),
      getZoom: () => view.zoom,
      getPitch: () => view.pitch,
      getBearing: () => view.bearing,
      getPadding: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
      getVerticalFieldOfView: () => 36.86989764584402,
      getCenterElevation: () => 0,
    };
    const camera = cameraLngLatAltitude(map as never);
    assert.ok(Math.abs(camera.lng - view.camera[0]) < 1e-4, `${camera.lng}`);
    assert.ok(Math.abs(camera.lat - view.camera[1]) < 1e-4, `${camera.lat}`);
    assert.ok(Math.abs(camera.altitude - view.altitude) < 0.5, `${camera.altitude}`);
  });
}
