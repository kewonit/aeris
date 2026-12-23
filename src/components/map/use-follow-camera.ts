"use client";

import type * as maplibregl from "maplibre-gl";
import { useEffect, useRef, type MutableRefObject } from "react";
import { cameraHeightMeters } from "./altitude-projection";
import {
  centerForDrawnPoint,
  closestFollowZoom,
  framingZoom,
  isWellBelowCamera,
  setZoomAnchor,
} from "./camera-controller-utils";
import type { FpvDrawnPosition } from "./flight-layer-constants";

/** Following from further out than this first brings the aircraft closer. */
const FOLLOW_MIN_ZOOM = 7.5;
const FOLLOW_ENTRY_MS = 900;
/** Below this, a move is too small to be worth a camera update. */
const MOVE_EPSILON_DEG = 1e-7;
const ZOOM_EPSILON = 0.005;
/** Too close by less than this, as while tilting, the zoom just keeps up. */
const ZOOM_STEP = 0.25;
/**
 * After something else has moved the camera, the follow glides back onto
 * the aircraft over this long, closing most of the gap every GLIDE_TAU_MS.
 */
const GLIDE_MS = 700;
const GLIDE_TAU_MS = 120;

/** Gestures that take the camera back from the follow. */
const PAN_EVENTS = ["dragstart"] as const;

/**
 * Where to put the map's center so the aircraft, drawn above its ground
 * position, sits in the middle of the view at `zoom`. Null with the camera
 * down near the aircraft's own height, where no center does.
 */
function centerForDrawn(
  map: maplibregl.Map,
  drawn: FpvDrawnPosition,
  zoom: number,
): [number, number] | null {
  if (drawn.elevation <= 0) return [drawn.lng, drawn.lat];
  const height = cameraHeightMeters(
    zoom,
    drawn.lat,
    map.getCanvas().clientHeight,
    map.getPitch(),
  );
  if (!isWellBelowCamera(drawn.elevation, height)) return null;
  return centerForDrawnPoint(
    map,
    drawn.lng,
    drawn.lat,
    drawn.elevation,
    map.getPadding(),
    zoom,
  );
}

/**
 * Keeps the followed aircraft in the middle of the map, frame by frame,
 * where it is drawn. The camera keeps the bearing and pitch the user chose:
 * zooming and turning the map are still the user's, and panning away ends
 * the follow. It can zoom in only while the camera stays above the
 * aircraft, which a high one keeps further out.
 */
export function useFollowCamera(
  map: maplibregl.Map | null,
  isLoaded: boolean,
  followIcao24: string | null,
  drawnRef: MutableRefObject<FpvDrawnPosition | null>,
  onFollowEnd: () => void,
) {
  const onEndRef = useRef(onFollowEnd);
  useEffect(() => {
    onEndRef.current = onFollowEnd;
  }, [onFollowEnd]);

  useEffect(() => {
    if (!map || !isLoaded || !followIcao24) return;

    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    const previousMaxZoom = map.getMaxZoom();
    // Zoom and pinch turn around the aircraft rather than the pointer.
    setZoomAnchor(map, "center");

    const onPan = (event: { originalEvent?: Event }) => {
      const original = event.originalEvent;
      if (!original) return;
      // A pinch moves its midpoint too, which MapLibre reports as a drag;
      // only a one-finger drag pans away.
      if (
        typeof TouchEvent !== "undefined" &&
        original instanceof TouchEvent &&
        original.touches.length > 1
      ) {
        return;
      }
      onEndRef.current();
    };
    for (const type of PAN_EVENTS) map.on(type, onPan);

    // The arrow keys pan the map too; with Shift they turn and tilt it,
    // which the follow keeps.
    const onMoveStart = (event: { originalEvent?: Event }) => {
      const original = event.originalEvent;
      if (
        original instanceof KeyboardEvent &&
        original.key.startsWith("Arrow") &&
        !original.shiftKey
      ) {
        onEndRef.current();
      }
    };
    map.on("movestart", onMoveStart);

    // Moving the camera stops MapLibre's gesture handlers, so while a finger
    // or the mouse is down the camera holds still; otherwise no drag could
    // ever start, and a pinch or a scroll would stutter.
    let pointerDown = false;
    const container = map.getCanvasContainer();
    const onDown = () => {
      pointerDown = true;
    };
    const onUp = () => {
      pointerDown = false;
    };
    container.addEventListener("pointerdown", onDown, { passive: true });
    window.addEventListener("pointerup", onUp, { passive: true });
    window.addEventListener("pointercancel", onUp, { passive: true });

    let frame: number | null = null;
    let last: [number, number] | null = null;
    let entered = false;
    // Set while something else holds the camera; the follow then glides
    // back from wherever that left it instead of jumping.
    let held = true;
    let glideStart = 0;
    // How far off that left it, in degrees, which is what glides away: the
    // aircraft and the camera's angle move on meanwhile, with no lag.
    let glideFrom: [number, number] | null = null;
    let lastTime = performance.now();

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const dt = Math.min(Math.max(now - lastTime, 0), 100);
      lastTime = now;
      const drawn = drawnRef.current;
      if (!drawn) return;
      // Let a card's own camera move, the way in, or a gesture finish first.
      if (pointerDown || map.isMoving()) {
        held = true;
        return;
      }

      if (!entered) {
        entered = true;
        const framing = framingZoom(map, drawn.lat, drawn.elevation);
        const zoom = map.getZoom();
        if (zoom > framing + 0.25 || zoom < Math.min(framing, FOLLOW_MIN_ZOOM)) {
          map.easeTo({
            center: [drawn.lng, drawn.lat],
            zoom: framing,
            duration: reduceMotion ? 0 : FOLLOW_ENTRY_MS,
            essential: false,
          });
          return;
        }
      }
      if (held) {
        held = false;
        glideStart = now;
        glideFrom = null;
        last = null;
      }

      // A climb, or tilting the map, can leave the camera too close; it
      // draws back out, and until then zooms in no further.
      const closest = Math.min(
        previousMaxZoom,
        closestFollowZoom(map, drawn.lat, drawn.elevation),
      );
      const zoomNow = map.getZoom();
      const tooClose = zoomNow > closest + ZOOM_EPSILON;
      const maxZoom = Math.max(closest, zoomNow);
      if (Math.abs(map.getMaxZoom() - maxZoom) > ZOOM_EPSILON) {
        map.setMaxZoom(maxZoom);
      }
      const excess = zoomNow - closest;
      const zoom = !tooClose
        ? zoomNow
        : reduceMotion || excess < ZOOM_STEP
          ? closest
          : closest + excess * Math.exp(-dt / GLIDE_TAU_MS);

      const target = centerForDrawn(map, drawn, zoom);
      if (!target) {
        if (tooClose) map.jumpTo({ zoom });
        held = true;
        return;
      }
      if (!reduceMotion && now - glideStart < GLIDE_MS) {
        const current = map.getCenter();
        glideFrom ??= [
          ((current.lng - target[0] + 540) % 360) - 180,
          current.lat - target[1],
        ];
        const share = Math.exp(-(now - glideStart) / GLIDE_TAU_MS);
        map.jumpTo({
          center: [
            target[0] + glideFrom[0] * share,
            target[1] + glideFrom[1] * share,
          ],
          zoom,
        });
        return;
      }

      if (
        !tooClose &&
        last &&
        Math.abs(last[0] - drawn.lng) < MOVE_EPSILON_DEG &&
        Math.abs(last[1] - drawn.lat) < MOVE_EPSILON_DEG
      ) {
        return;
      }
      last = [drawn.lng, drawn.lat];
      map.jumpTo({ center: target, zoom });
    };
    frame = requestAnimationFrame(tick);

    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      for (const type of PAN_EVENTS) map.off(type, onPan);
      map.off("movestart", onMoveStart);
      container.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setZoomAnchor(map, "pointer");
      map.setMaxZoom(previousMaxZoom);
    };
  }, [map, isLoaded, followIcao24, drawnRef]);
}
