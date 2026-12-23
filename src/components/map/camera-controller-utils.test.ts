import assert from "node:assert/strict";
import test from "node:test";

import { cameraHeightMeters } from "./altitude-projection";
import {
  centerForDrawnPoint,
  closestFollowZoom,
  DEFAULT_PITCH,
  DEFAULT_ZOOM,
  fpvExitCamera,
  fpvFollowCamera,
  fpvFollowDistanceMeters,
  fpvFollowedFootprintPx,
  fpvGroundPixelsPerSecond,
  FPV_FOLLOW_PITCH,
  centerLngLatForScreenOffset,
  isWellBelowCamera,
  projectLngLatElevationPixelDelta,
  setZoomAnchor,
} from "./camera-controller-utils";
import { mapViewport, paddedCenterPoint, screenPointAt } from "./map-camera";

test("the camera follows closer near the ground and further back at cruise", () => {
  assert.equal(fpvFollowDistanceMeters(0), 300);
  assert.equal(fpvFollowDistanceMeters(100), 325);
  assert.equal(fpvFollowDistanceMeters(11_000), 3_050);
  assert.equal(fpvFollowDistanceMeters(50_000), 4_000);
  assert.equal(fpvFollowDistanceMeters(Number.NaN), 300);
});

test("the follow camera sits behind the aircraft along its track, above it, looking along it", () => {
  let received:
    | {
        lng: number;
        lat: number;
        altitude: number;
        bearing: number;
        pitch: number;
      }
    | undefined;
  const map = {
    calculateCameraOptionsFromCameraLngLatAltRotation: (
      position: [number, number],
      altitude: number,
      bearing: number,
      pitch: number,
    ) => {
      received = {
        lng: position[0],
        lat: position[1],
        altitude,
        bearing,
        pitch,
      };
      return { center: position, zoom: 12, bearing, pitch };
    },
  };

  // Flying due east at 1,000 m: the camera is 550 m back at 25° down.
  const options = fpvFollowCamera(
    map as never,
    { lng: 10, lat: 0, elevation: 1_000, track: 90 },
    0,
  );
  assert.ok(options && received);
  const back = 550 * Math.cos((25 * Math.PI) / 180);
  const up = 550 * Math.sin((25 * Math.PI) / 180);
  assert.ok(Math.abs(received.lng - (10 - back / 111_320)) < 1e-9);
  assert.ok(Math.abs(received.lat) < 1e-9);
  assert.ok(Math.abs(received.altitude - (1_000 + up)) < 1e-9);
  assert.equal(received.bearing, 90);
  assert.equal(received.pitch, FPV_FOLLOW_PITCH);
});

test("the follow camera falls back to the last bearing and rejects unusable positions", () => {
  let bearingReceived = -1;
  let calculationCount = 0;
  const map = {
    calculateCameraOptionsFromCameraLngLatAltRotation: (
      _position: unknown,
      _altitude: number,
      bearing: number,
      pitch: number,
    ) => {
      calculationCount += 1;
      bearingReceived = bearing;
      return { center: [0, 0], zoom: 10, bearing, pitch };
    },
  };

  const target = { lng: 12, lat: 48, elevation: 500, track: null };
  assert.ok(fpvFollowCamera(map as never, target, -170));
  assert.equal(bearingReceived, 190);
  const east = { elevation: 500, track: 90 };
  assert.equal(
    fpvFollowCamera(map as never, { ...east, lng: Number.NaN, lat: 48 }, 0),
    null,
  );
  assert.equal(
    fpvFollowCamera(map as never, { ...east, lng: 12, lat: 91 }, 0),
    null,
  );
  assert.equal(calculationCount, 1);
});

test("an aircraft drawn up at the camera's height is not framed", () => {
  assert.equal(isWellBelowCamera(5_000, 10_000), true);
  assert.equal(isWellBelowCamera(9_600, 10_000), false);
  assert.equal(isWellBelowCamera(14_000, 10_000), false);
});

test("leaving the cockpit eases out to an overview centred on the aircraft", () => {
  const padding = { top: 0, right: 0, bottom: 0, left: 440 };
  const withCard = fpvExitCamera({
    panelCoordinates: [-87.9, 41.98],
    cockpit: [-87.6, 41.9],
    padding,
    reduceMotion: false,
  });
  assert.deepEqual(withCard.center, [-87.9, 41.98]);
  assert.equal(withCard.zoom, DEFAULT_ZOOM);
  assert.equal(withCard.pitch, DEFAULT_PITCH);
  assert.equal(withCard.padding, padding);
  assert.ok((withCard.duration ?? 0) > 0);

  const withoutCard = fpvExitCamera({
    panelCoordinates: null,
    cockpit: [-87.6, 41.9],
    padding,
    reduceMotion: true,
  });
  assert.deepEqual(withoutCard.center, [-87.6, 41.9]);
  assert.equal(withoutCard.duration, 0);
});

test("the followed aircraft grows as the camera comes nearer, like the ground", () => {
  const drawn = { lng: 0, lat: 0, elevation: 1_000 };
  // At the follow pose, 550 m behind and above: the base size.
  const d = fpvFollowDistanceMeters(1_000);
  const back = (d * Math.cos((25 * Math.PI) / 180)) / 111_320;
  const atPose = {
    lng: 0,
    lat: -back,
    altitude: 1_000 + d * Math.sin((25 * Math.PI) / 180),
  };
  assert.ok(Math.abs(fpvFollowedFootprintPx(100, drawn, atPose) - 100) < 0.01);
  // Zoomed in to half the distance it is drawn twice as wide...
  const nearer = { lng: 0, lat: -back / 2, altitude: 1_000 + (d * Math.sin((25 * Math.PI) / 180)) / 2 };
  assert.ok(Math.abs(fpvFollowedFootprintPx(100, drawn, nearer) - 200) < 0.01);
  // ...and far away it stops shrinking at a quarter.
  assert.equal(fpvFollowedFootprintPx(100, drawn, { lng: 1, lat: 0, altitude: 50_000 }), 25);
});

test("the ground streams past on final and crawls at cruise", () => {
  const view = { pitch: 68, fovDegrees: 36.87, heightPx: 806 };
  const onFinal = fpvGroundPixelsPerSecond({
    ...view,
    cameraAltitude: 300,
    speedMps: 70,
  });
  const atCruise = fpvGroundPixelsPerSecond({
    ...view,
    cameraAltitude: 11_000,
    speedMps: 250,
  });
  assert.ok(onFinal > 150 && onFinal < 250, `${onFinal}`);
  assert.ok(atCruise > 10 && atCruise < 25, `${atCruise}`);
  // With the whole view above the horizon there is no ground to go by.
  assert.equal(
    fpvGroundPixelsPerSecond({
      ...view,
      pitch: 110,
      cameraAltitude: 300,
      speedMps: 70,
    }),
    0,
  );
});

/** A map with only the public getters the camera helpers read. */
function stubMap(view: {
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing?: number;
  padding?: { top?: number; right?: number; bottom?: number; left?: number };
}) {
  const padding = { top: 0, right: 0, bottom: 0, left: 0, ...view.padding };
  return {
    getCanvas: () => ({ clientWidth: 1_400, clientHeight: 800 }),
    getCenter: () => ({ lng: view.center[0], lat: view.center[1] }),
    getZoom: () => view.zoom,
    getPitch: () => view.pitch,
    getBearing: () => view.bearing ?? 0,
    getPadding: () => padding,
    getVerticalFieldOfView: () => 36.86989764584402,
    getCenterElevation: () => 0,
  };
}

test("the map's centre is drawn in the middle of the padded view", () => {
  const map = stubMap({ center: [-122.4, 37.8], zoom: 10, pitch: 50, padding: { left: 300 } });
  const ground = projectLngLatElevationPixelDelta(map as never, -122.4, 37.8, 0);
  assert.ok(ground && Math.abs(ground.dx) < 0.01 && Math.abs(ground.dy) < 0.01, JSON.stringify(ground));
  // Raised above the centre with the camera tilted, it is drawn higher up.
  const raised = projectLngLatElevationPixelDelta(map as never, -122.4, 37.8, 3_000);
  assert.ok(raised && Math.abs(raised.dx) < 0.01 && raised.dy < -10, JSON.stringify(raised));
  // Straight down, a raised point stays over its ground point.
  const flat = stubMap({ center: [-122.4, 37.8], zoom: 10, pitch: 0, padding: { left: 300 } });
  const above = projectLngLatElevationPixelDelta(flat as never, -122.4, 37.8, 3_000);
  assert.ok(above && Math.abs(above.dx) < 0.01 && Math.abs(above.dy) < 0.01, JSON.stringify(above));
});

test("a centre can be found that draws a ground point where it is asked to", () => {
  const map = stubMap({ center: [-122.5, 37.5], zoom: 9, pitch: 45, bearing: 30, padding: { left: 440 } });
  const center = centerLngLatForScreenOffset(map as never, -122.3, 37.7, [40, -25]);
  assert.ok(center);
  const viewport = mapViewport(map as never, { center });
  const drawn = screenPointAt(viewport, -122.3, 37.7, 0)!;
  const middle = paddedCenterPoint(viewport, map.getPadding());
  assert.ok(Math.abs(drawn.x - (middle.x + 40)) < 0.5, `${drawn.x}`);
  assert.ok(Math.abs(drawn.y - (middle.y - 25)) < 0.5, `${drawn.y}`);
});

test("the camera goes straight to an aircraft as drawn, with the panel's padding", () => {
  const map = stubMap({ center: [-122.5, 37.5], zoom: 9, pitch: 50 });
  const padding = { top: 0, right: 0, bottom: 0, left: 448 };
  const center = centerForDrawnPoint(map as never, -122.4, 37.6, 3_000, padding);
  assert.ok(center);
  // There, the raised aircraft is in the middle of the padded view.
  const viewport = mapViewport(map as never, { center, padding });
  const drawn = screenPointAt(viewport, -122.4, 37.6, 3_000)!;
  const middle = paddedCenterPoint(viewport, padding);
  assert.ok(Math.abs(drawn.x - middle.x) < 0.5 && Math.abs(drawn.y - middle.y) < 0.5, JSON.stringify({ drawn, middle }));
  // Drawn above its ground point, so the centre sits north of it.
  assert.ok(center[1] > 37.6);
  // Worked out on a copy: the map's own camera is untouched.
  assert.deepEqual(map.getCenter(), { lng: -122.5, lat: 37.5 });
});

/** A zoom handler as MapLibre's: one already on ignores new options. */
function zoomHandler() {
  let enabled = true;
  let around: "center" | "pointer" = "pointer";
  return {
    enable(options?: { around?: "center" } | boolean) {
      if (enabled) return;
      enabled = true;
      around =
        typeof options === "object" && options.around === "center"
          ? "center"
          : "pointer";
    },
    disable() {
      enabled = false;
    },
    state: () => ({ enabled, around }),
  };
}

test("zoom turns around the followed aircraft, and the pointer again after", () => {
  const scrollZoom = zoomHandler();
  const touchZoomRotate = zoomHandler();
  const map = { scrollZoom, touchZoomRotate } as unknown as Parameters<
    typeof setZoomAnchor
  >[0];
  for (const anchor of ["center", "pointer"] as const) {
    setZoomAnchor(map, anchor);
    for (const handler of [scrollZoom, touchZoomRotate]) {
      assert.deepEqual(handler.state(), { enabled: true, around: anchor });
    }
  }
});

test("a high aircraft is centred exactly, however near the camera", () => {
  const padding = { top: 0, right: 0, bottom: 0, left: 300 };
  for (const pitch of [0, 49, 70, 80]) {
    const map = stubMap({ center: [0, 51], zoom: 10, pitch, bearing: 27, padding });
    const height = cameraHeightMeters(10, 51, 800, pitch);
    for (const share of [0.2, 0.6, 0.9]) {
      const elevation = share * height;
      const center = centerForDrawnPoint(map as never, 0, 51, elevation, padding);
      assert.ok(center);
      const viewport = mapViewport(map as never, { center });
      const drawn = screenPointAt(viewport, 0, 51, elevation)!;
      const middle = paddedCenterPoint(viewport, padding);
      assert.ok(
        Math.hypot(drawn.x - middle.x, drawn.y - middle.y) < 1,
        `pitch ${pitch}, ${share} of the camera's height`,
      );
    }
  }
});

test("following stops zooming in while the camera is still above the aircraft", () => {
  const elevation = 23_000;
  for (const pitch of [0, 49, 80]) {
    for (const zoom of [8, 12]) {
      const map = stubMap({ center: [0, 51], zoom, pitch });
      const closest = closestFollowZoom(map as never, 51, elevation);
      const height = cameraHeightMeters(closest, 51, 800, pitch);
      assert.ok(Math.abs(elevation / height - 0.8) < 1e-9);
      assert.ok(isWellBelowCamera(elevation, height));
    }
  }
  const low = stubMap({ center: [0, 51], zoom: 12, pitch: 49 });
  assert.equal(closestFollowZoom(low as never, 51, 0), Infinity);
});
