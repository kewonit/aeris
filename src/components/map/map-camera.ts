import { WebMercatorViewport } from "@deck.gl/core";
import type * as maplibregl from "maplibre-gl";

/*
 * The map's camera, worked out from the map's public state.
 *
 * MapLibre 6 keeps its camera internal: there is no public way to project a
 * point above the ground, to ask where the camera is, or to try the camera
 * somewhere else without moving it. deck.gl draws the aircraft, and its
 * MapLibre overlay builds its camera from the same public state as below,
 * so a viewport made this way puts a point where deck draws it.
 */

/** MapLibre's Earth radius and tile size, for its camera altitude. */
const EARTH_RADIUS_METERS = 6_371_008.8;
const TILE_SIZE = 512;

type MapLike = Pick<
  maplibregl.Map,
  | "getCanvas"
  | "getCenter"
  | "getZoom"
  | "getPitch"
  | "getBearing"
  | "getPadding"
  | "getVerticalFieldOfView"
> & { getCenterElevation?: () => number };

export type ViewportOverrides = {
  /** A zoom to try instead of the map's. */
  zoom?: number;
  /** A centre to try instead of the map's, as [lng, lat]. */
  center?: [number, number];
  /** Padding to try instead of the map's. */
  padding?: maplibregl.PaddingOptions;
};

function fullPadding(padding: Partial<maplibregl.PaddingOptions> | undefined) {
  return {
    top: padding?.top ?? 0,
    bottom: padding?.bottom ?? 0,
    left: padding?.left ?? 0,
    right: padding?.right ?? 0,
  };
}

/** The map's camera as a deck.gl viewport, or one moved by `overrides`. */
export function mapViewport(
  map: MapLike,
  overrides: ViewportOverrides = {},
): WebMercatorViewport {
  const canvas = map.getCanvas();
  const center = overrides.center ?? [map.getCenter().lng, map.getCenter().lat];
  const elevation = map.getCenterElevation?.() ?? 0;
  return new WebMercatorViewport({
    width: canvas.clientWidth,
    height: canvas.clientHeight,
    longitude: ((center[0] + 540) % 360) - 180,
    latitude: center[1],
    zoom: overrides.zoom ?? map.getZoom(),
    pitch: map.getPitch(),
    bearing: map.getBearing(),
    fovy: map.getVerticalFieldOfView(),
    padding: fullPadding(overrides.padding ?? map.getPadding()),
    position: [0, 0, Number.isFinite(elevation) ? elevation : 0],
  });
}

/**
 * The middle of the view once padding applies: where the map's centre is
 * drawn.
 */
export function paddedCenterPoint(
  viewport: WebMercatorViewport,
  padding: Partial<maplibregl.PaddingOptions>,
): { x: number; y: number } {
  const p = fullPadding(padding);
  return {
    x: (viewport.width + p.left - p.right) / 2,
    y: (viewport.height + p.top - p.bottom) / 2,
  };
}

/** Where `elevationMeters` above (lng, lat) is drawn on screen, in pixels. */
export function screenPointAt(
  viewport: WebMercatorViewport,
  lng: number,
  lat: number,
  elevationMeters: number,
): { x: number; y: number } | null {
  const [x, y] = viewport.project([lng, lat, elevationMeters]);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

/**
 * Where the camera is: its ground position, and its height in meters as
 * MapLibre gives it (measured with the scale at the map's centre).
 */
export function cameraLngLatAltitude(map: MapLike): {
  lng: number;
  lat: number;
  altitude: number;
} {
  const viewport = mapViewport(map);
  const [lng, lat] = viewport.unprojectPosition(viewport.cameraPosition);

  const height = map.getCanvas().clientHeight;
  const halfFov = (map.getVerticalFieldOfView() / 2) * (Math.PI / 180);
  const cameraToCenterPx = (0.5 / Math.tan(halfFov)) * height;
  const worldSize = TILE_SIZE * 2 ** map.getZoom();
  const centerLat = (map.getCenter().lat * Math.PI) / 180;
  const pxPerMeter =
    worldSize / (2 * Math.PI * EARTH_RADIUS_METERS * Math.cos(centerLat));
  const pitch = (map.getPitch() * Math.PI) / 180;
  const altitude =
    (Math.cos(pitch) * cameraToCenterPx) / pxPerMeter +
    (map.getCenterElevation?.() ?? 0);

  return { lng, lat, altitude };
}
