import type * as maplibregl from "maplibre-gl";
import { mapViewport, paddedCenterPoint, screenPointAt } from "./map-camera";
import { normalizeBearing } from "./flight-interpolation";
import { cameraHeightMeters } from "./altitude-projection";

export const DEFAULT_ZOOM = 9.2;
export const DEFAULT_PITCH = 49;
export const DEFAULT_BEARING = 27.4;
/** Leaving first person eases out to the overview over as long as entering. */
export const FPV_EXIT_DURATION_MS = 1_100;

const MAX_MERCATOR_LATITUDE = 85.051129;
/** Drawn heights above this share of the camera's height cannot be framed. */
const FRAMABLE_CAMERA_SHARE = 0.95;

/**
 * Where the map goes when first person view ends, however it ends: the
 * default overview, centred on the aircraft. The open card's position is
 * the aircraft's latest; without a card, where the camera last saw it is.
 */
export function fpvExitCamera({
  panelCoordinates,
  cockpit,
  padding,
  reduceMotion,
}: {
  panelCoordinates: [number, number] | null;
  cockpit: [number, number];
  padding: maplibregl.PaddingOptions;
  reduceMotion: boolean;
}): maplibregl.EaseToOptions {
  return {
    center: panelCoordinates ?? cockpit,
    zoom: DEFAULT_ZOOM,
    pitch: DEFAULT_PITCH,
    bearing: DEFAULT_BEARING,
    padding,
    duration: reduceMotion ? 0 : FPV_EXIT_DURATION_MS,
    essential: true,
  };
}

export function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

export function normalizeLng(lng: number): number {
  return ((lng + 540) % 360) - 180;
}

/**
 * Whether an aircraft drawn at this height can be framed by moving the map.
 * At or near the camera's own height the projection flips, so recentring on
 * it would send the map somewhere wrong.
 */
export function isWellBelowCamera(
  elevationMeters: number,
  cameraHeightMeters: number,
): boolean {
  return elevationMeters < FRAMABLE_CAMERA_SHARE * cameraHeightMeters;
}


/**
 * The camera looks down at the aircraft by this much, and its pitch leaves
 * the aircraft a few degrees below the centre of the view, so the way ahead
 * fills most of it.
 */
const FOLLOW_LOOK_DOWN_DEG = 25;
export const FPV_FOLLOW_PITCH = 68;
/** The camera never comes closer than this, so the aircraft stays a model... */
const MIN_FOLLOW_METERS = 300;
/** ...nor further than this, so the ground stays readable from cruise. */
const MAX_FOLLOW_METERS = 4_000;
/** The follow distance grows by this much per metre of height. */
const FOLLOW_PER_HEIGHT = 0.25;
const METERS_PER_DEGREE = 111_320;

/**
 * How far behind the aircraft the camera follows, from the height it is
 * drawn at: close on an approach, where the runway and buildings matter,
 * further back at cruise, where the landscape does.
 */
export function fpvFollowDistanceMeters(drawnHeightMeters: number): number {
  const height = Number.isFinite(drawnHeightMeters)
    ? Math.max(0, drawnHeightMeters)
    : 0;
  return Math.min(
    MAX_FOLLOW_METERS,
    MIN_FOLLOW_METERS + FOLLOW_PER_HEIGHT * height,
  );
}

/** The aircraft the camera follows: where it is drawn, and its track. */
/**
 * How wide the followed aircraft is drawn, in pixels. At the follow pose it
 * is `basePx`. Zoomed in by hand, the camera comes nearer and it grows, like
 * everything else on the map, instead of staying one size while the ground
 * swells around it; zoomed out it shrinks, down to a quarter.
 */
export function fpvFollowedFootprintPx(
  basePx: number,
  drawn: { lng: number; lat: number; elevation: number },
  camera: { lng: number; lat: number; altitude: number },
): number {
  const cosLat = Math.cos((drawn.lat * Math.PI) / 180);
  const east =
    normalizeLng(camera.lng - drawn.lng) * METERS_PER_DEGREE * cosLat;
  const north = (camera.lat - drawn.lat) * METERS_PER_DEGREE;
  const distance = Math.hypot(east, north, camera.altitude - drawn.elevation);
  if (!(distance > 0)) return basePx;
  const share = fpvFollowDistanceMeters(drawn.elevation) / distance;
  return basePx * Math.min(4, Math.max(0.25, share));
}

/**
 * How fast the nearest ground in view crosses the screen, in pixels a
 * second, as the camera flies over it at `speedMps`. The nearest ground is
 * at the bottom edge of the view, half the field of view below the
 * camera's pitch; above the horizon there is none, and the speed is zero.
 */
export function fpvGroundPixelsPerSecond(view: {
  cameraAltitude: number;
  pitch: number;
  fovDegrees: number;
  heightPx: number;
  speedMps: number;
}): number {
  const halfFov = (view.fovDegrees / 2) * (Math.PI / 180);
  const belowNadir = Math.cos((view.pitch * Math.PI) / 180 - halfFov);
  if (!(belowNadir > 0) || !(view.cameraAltitude > 0)) return 0;
  const slantMeters = view.cameraAltitude / belowNadir;
  const focalPx = (0.5 * view.heightPx) / Math.tan(halfFov);
  return (view.speedMps * focalPx) / slantMeters;
}

export type FpvFollowTarget = {
  lng: number;
  lat: number;
  /** Metres above the map. */
  elevation: number;
  /** Degrees, or null until a track is reported. */
  track: number | null;
};

/**
 * The camera behind and above the aircraft, looking along its track. It sits
 * back along the track and up from the aircraft by the follow distance, at
 * the look-down angle, so the aircraft is always framed the same way for
 * its height. MapLibre turns the camera's own position into the map's
 * centre and zoom; at this pitch the ground is always in front of it.
 *
 * @param fallbackBearing Used until the aircraft reports a track.
 */
export function fpvFollowCamera(
  map: maplibregl.Map,
  target: FpvFollowTarget,
  fallbackBearing: number,
): maplibregl.CameraOptions | null {
  if (
    !Number.isFinite(target.lng) ||
    !Number.isFinite(target.lat) ||
    Math.abs(target.lat) > 90
  ) {
    return null;
  }

  const bearing = normalizeBearing(
    target.track !== null && Number.isFinite(target.track)
      ? target.track
      : fallbackBearing,
  );
  const elevation = Number.isFinite(target.elevation)
    ? Math.max(0, target.elevation)
    : 0;
  const distance = fpvFollowDistanceMeters(elevation);
  const lookDown = (FOLLOW_LOOK_DOWN_DEG * Math.PI) / 180;
  const back = distance * Math.cos(lookDown);
  const up = distance * Math.sin(lookDown);
  const radians = (bearing * Math.PI) / 180;
  const cosLat = Math.max(Math.cos((target.lat * Math.PI) / 180), 1e-6);
  const lng =
    target.lng - (back * Math.sin(radians)) / (METERS_PER_DEGREE * cosLat);
  const lat = target.lat - (back * Math.cos(radians)) / METERS_PER_DEGREE;
  const latitude = Math.max(
    -MAX_MERCATOR_LATITUDE,
    Math.min(MAX_MERCATOR_LATITUDE, lat),
  );

  try {
    return map.calculateCameraOptionsFromCameraLngLatAltRotation(
      [normalizeLng(lng), latitude],
      elevation + up,
      bearing,
      FPV_FOLLOW_PITCH,
      0,
    );
  } catch {
    return null;
  }
}

/**
 * How far from the map's visual centre (the middle of the padded view) a
 * point `elevationMeters` above (lng, lat) is drawn, in pixels.
 *
 * MapLibre's own projection is ground-level only, so this goes through the
 * viewport deck.gl draws the aircraft with (see map-camera.ts).
 */
export function projectLngLatElevationPixelDelta(
  map: maplibregl.Map,
  lng: number,
  lat: number,
  elevationMeters: number,
): { dx: number; dy: number } | null {
  try {
    const viewport = mapViewport(map);
    const point = screenPointAt(viewport, lng, lat, elevationMeters);
    if (!point) return null;
    const center = paddedCenterPoint(viewport, map.getPadding());
    return { dx: point.x - center.x, dy: point.y - center.y };
  } catch {
    return null;
  }
}

/**
 * The map centre that draws the ground point (lng, lat) `offset` pixels from
 * the middle of the padded view.
 */
export function centerLngLatForScreenOffset(
  map: maplibregl.Map,
  lng: number,
  lat: number,
  offset: [number, number],
): [number, number] | null {
  try {
    const viewport = mapViewport(map);
    const center = paddedCenterPoint(viewport, map.getPadding());
    const moved = viewport.panByPosition(
      [lng, lat],
      [center.x + offset[0], center.y + offset[1]],
    );
    const result: [number, number] = [moved.longitude!, moved.latitude!];
    return result.every(Number.isFinite) ? result : null;
  } catch {
    return null;
  }
}

/**
 * The map centre that puts a point drawn `elevationMeters` above (lng, lat)
 * in the middle of the view once `padding` applies. It is worked out on a
 * copy of the camera, so one ease can go straight there; easing to the
 * ground point first and correcting for the height after made the camera
 * pull one way and then back. The point must be well below the camera (see
 * isWellBelowCamera).
 */
export function centerForDrawnPoint(
  map: maplibregl.Map,
  lng: number,
  lat: number,
  elevationMeters: number,
  padding: maplibregl.PaddingOptions,
  zoom: number = map.getZoom(),
): [number, number] | null {
  try {
    let center: [number, number] = [lng, lat];
    // The map's scale changes a little with latitude, so settle it in a few
    // passes.
    for (let pass = 0; pass < 3; pass += 1) {
      const viewport = mapViewport(map, { zoom, center, padding });
      const middle = paddedCenterPoint(viewport, padding);
      const drawn = screenPointAt(viewport, lng, lat, elevationMeters);
      if (!drawn) return null;
      if (
        Math.abs(drawn.x - middle.x) < 0.5 &&
        Math.abs(drawn.y - middle.y) < 0.5
      ) {
        break;
      }
      // What the middle shows at the point's own height, and so how far to
      // move for it to show the point instead.
      const seen = viewport.unproject([middle.x, middle.y], {
        targetZ: elevationMeters,
      });
      const from = viewport.projectFlat([seen[0], seen[1]]);
      const to = viewport.projectFlat([lng, lat]);
      const at = viewport.projectFlat(center);
      center = viewport.unprojectFlat([
        at[0] + to[0] - from[0],
        at[1] + to[1] - from[1],
      ]) as [number, number];
    }
    return center.every(Number.isFinite) ? center : null;
  } catch {
    return null;
  }
}

export function setMapInteractionsEnabled(
  map: maplibregl.Map,
  enabled: boolean,
): void {
  if (enabled) {
    map.dragPan.enable();
    map.dragRotate.enable();
    map.scrollZoom.enable();
    map.touchZoomRotate.enable();
    map.doubleClickZoom.enable();
    map.keyboard.enable();
    return;
  }

  map.dragPan.disable();
  map.dragRotate.disable();
  map.scrollZoom.disable();
  map.touchZoomRotate.disable();
  map.doubleClickZoom.disable();
  map.keyboard.disable();
}

/**
 * Turns the wheel and pinch zoom around the middle of the view, or around
 * the pointer. MapLibre ignores options given to a wheel zoom that is
 * already on, so it is turned off first.
 */
export function setZoomAnchor(
  map: Pick<maplibregl.Map, "scrollZoom" | "touchZoomRotate">,
  anchor: "center" | "pointer",
): void {
  const options = anchor === "center" ? { around: "center" as const } : false;
  for (const handler of [map.scrollZoom, map.touchZoomRotate]) {
    handler.disable();
    handler.enable(options);
  }
}

/**
 * The camera stays at least this many times an aircraft's drawn height
 * above the ground, so a high aircraft is seen from above, not beside.
 */
const CAMERA_HEADROOM = 2.5;

/**
 * The closest zoom, no closer than the city view, at which the camera
 * stays well above an aircraft drawn `elevationMeters` up, seen at `pitch`.
 * A phone's short screen puts the camera lower, so it frames from further
 * out than a desktop does.
 */
export function framingZoom(
  map: maplibregl.Map,
  latitude: number,
  elevationMeters: number,
  pitch: number = map.getPitch(),
): number {
  const zoom = map.getZoom();
  const height = cameraHeightMeters(
    zoom,
    latitude,
    map.getCanvas().clientHeight,
    pitch,
  );
  const needed = elevationMeters * CAMERA_HEADROOM;
  if (!(height > 0) || needed <= 0) return DEFAULT_ZOOM;
  return Math.min(DEFAULT_ZOOM, zoom - Math.log2(needed / height));
}

/**
 * While an aircraft is followed, the camera stays this many times its drawn
 * height above the ground: near enough to look closely, and never down at
 * its height, where nothing can keep it in view.
 */
const FOLLOW_CAMERA_HEADROOM = 1.25;

/** The closest zoom at which a followed aircraft can be kept in view. */
export function closestFollowZoom(
  map: maplibregl.Map,
  latitude: number,
  elevationMeters: number,
): number {
  const zoom = map.getZoom();
  const height = cameraHeightMeters(
    zoom,
    latitude,
    map.getCanvas().clientHeight,
    map.getPitch(),
  );
  const needed = elevationMeters * FOLLOW_CAMERA_HEADROOM;
  if (!(height > 0) || !(needed > 0)) return Infinity;
  return zoom - Math.log2(needed / height);
}
