import { haversineDistanceRad, snapLngToReference } from "@/lib/geo";

import type { LngLat } from "./types";

/*
 * Scope geometry on a spherical earth, in nautical miles and degrees true.
 * Arguments run lat, lng like a controller reads a position; returned
 * points are [lng, lat] like GeoJSON.
 */

export const EARTH_RADIUS_NM = 3440.065;

const DEG = Math.PI / 180;
/** Nautical miles in one degree of a great circle on this sphere. */
const NM_PER_DEG = EARTH_RADIUS_NM * DEG;
/** MapLibre's world is 512 px wide at zoom 0. */
/** MapLibre's tile size: the world is TILE_PX · 2^zoom pixels across. */
export const TILE_PX = 512;
/** Past this MapLibre's Mercator stops, and cos(lat) heads for zero. */
const MAX_MERCATOR_LAT = 85.051129;

export function nmToDegLat(nm: number): number {
  return nm / NM_PER_DEG;
}

export function nmToDegLng(nm: number, latDeg: number): number {
  const cos = Math.cos(clampLat(latDeg) * DEG);
  return nm / (NM_PER_DEG * cos);
}

/** Any angle folded into [0, 360). */
export function normalizeDeg(deg: number): number {
  const d = ((deg % 360) + 360) % 360;
  // A tiny negative angle comes back as exactly 360 in floating point.
  return d >= 360 ? 0 : d;
}

/** Great-circle distance. */
export function distanceNm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  return haversineDistanceRad(lng1, lat1, lng2, lat2) * EARTH_RADIUS_NM;
}

/** Initial great-circle bearing from the first point to the second, true. */
export function bearingDeg(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const p1 = lat1 * DEG;
  const p2 = lat2 * DEG;
  const dl = (lng2 - lng1) * DEG;
  const y = Math.sin(dl) * Math.cos(p2);
  const x =
    Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return normalizeDeg(Math.atan2(y, x) / DEG);
}

/**
 * The point a distance along a great circle from a start and bearing.
 * The longitude is left unwrapped (within 180° of the start), so a ring
 * drawn round an airport near the antimeridian stays one closed line.
 */
export function destinationPoint(
  lat: number,
  lng: number,
  bearing: number,
  distance: number,
): LngLat {
  const d = distance / EARTH_RADIUS_NM;
  const t = bearing * DEG;
  const p1 = lat * DEG;
  const sinP2 =
    Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(t);
  const p2 = Math.asin(Math.max(-1, Math.min(1, sinP2)));
  const dl = Math.atan2(
    Math.sin(t) * Math.sin(d) * Math.cos(p1),
    Math.cos(d) - Math.sin(p1) * sinP2,
  );
  return [lng + dl / DEG, p2 / DEG];
}

/** A closed circle of points a fixed distance from a centre: steps + 1 points, last equal to first. */
export function geodesicRing(
  lat: number,
  lng: number,
  radiusNm: number,
  steps = 180,
): LngLat[] {
  const n = Math.max(3, Math.round(steps));
  const ring: LngLat[] = [];
  for (let i = 0; i < n; i++) {
    ring.push(destinationPoint(lat, lng, (i * 360) / n, radiusNm));
  }
  ring.push(ring[0]);
  return ring;
}

/*
 * Range is the distance from the scope centre to the nearest screen edge,
 * so viewportPx is the smaller of width and height. At zoom z a Mercator
 * pixel spans 2πR·cos(lat) / (512·2^z) nautical miles.
 */

export function rangeNmToZoom(
  rangeNm: number,
  latDeg: number,
  viewportPx: number,
): number {
  return Math.log2(halfViewNm(latDeg, viewportPx) / Math.max(rangeNm, 1e-6));
}

export function zoomToRangeNm(
  zoom: number,
  latDeg: number,
  viewportPx: number,
): number {
  return halfViewNm(latDeg, viewportPx) / 2 ** zoom;
}

/** Range in nm that half the viewport covers at zoom 0. */
function halfViewNm(latDeg: number, viewportPx: number): number {
  const worldNm = 2 * Math.PI * EARTH_RADIUS_NM * Math.cos(clampLat(latDeg) * DEG);
  return ((Math.max(viewportPx, 1) / 2) * worldNm) / TILE_PX;
}

/**
 * East and north offsets in nm on a flat plane about the origin. Good to
 * a few tenths of a percent across a terminal scope, and cheap enough for
 * every pair of targets every sweep.
 */
export function localXYNm(origin: LngLat, p: LngLat): [x: number, y: number] {
  const dLng = snapLngToReference(p[0], origin[0]) - origin[0];
  return [dLng * Math.cos(origin[1] * DEG) * 60, (p[1] - origin[1]) * 60];
}

const COMPASS_POINTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;

/** The nearest of the eight compass points. */
export function compassPoint(deg: number): string {
  return COMPASS_POINTS[Math.round(normalizeDeg(deg) / 45) % 8];
}

function clampLat(latDeg: number): number {
  return Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, latDeg));
}
