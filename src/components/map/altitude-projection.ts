import type { AltitudeDisplayMode } from "@/lib/altitude-display-mode";

import { metersPerPixel } from "./aircraft-size";

/**
 * Presentation draws every height twice as high, so traffic separates
 * clearly by level. The stretch is the same at every height, so a climb or
 * descent keeps its true shape, only twice as steep: a 3° approach reads
 * as about 6°, and an aircraft lands on the map rather than dropping onto
 * it from a minimum height.
 */
const PRESENTATION_SCALE = 2;
/** The camera sits this many viewport heights from the centre of the map. */
const CAMERA_DISTANCE_VIEWPORT_HEIGHTS = 1.5;

export function projectDisplayedAltitudeMeters(
  altitude: number | null,
  mode: AltitudeDisplayMode = "presentation",
): number {
  if (altitude === null || !Number.isFinite(altitude)) return 0;
  const value = Math.max(0, altitude);
  return mode === "realistic" ? value : value * PRESENTATION_SCALE;
}

/** How high the camera is above the ground, in metres. */
export function cameraHeightMeters(
  zoom: number,
  latitude: number,
  viewportHeight: number,
  pitch: number,
): number {
  return (
    CAMERA_DISTANCE_VIEWPORT_HEIGHTS *
    viewportHeight *
    metersPerPixel(zoom, latitude) *
    Math.cos((pitch * Math.PI) / 180)
  );
}

/**
 * How high an aircraft, or its trail, is drawn, in metres. A trail rides at
 * its aircraft's own height so it runs level into the tail.
 */
export function aircraftElevationMeters(
  altitude: number | null,
  mode: AltitudeDisplayMode,
): number {
  return projectDisplayedAltitudeMeters(altitude, mode);
}
