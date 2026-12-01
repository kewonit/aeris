"use client";

import type * as maplibregl from "maplibre-gl";
import { useEffect, useRef, type MutableRefObject } from "react";
import { useMap } from "./map";
import { cameraLngLatAltitude } from "./map-camera";
import {
  centerForDrawnPoint,
  centerLngLatForScreenOffset,
  DEFAULT_BEARING,
  DEFAULT_PITCH,
  DEFAULT_ZOOM,
  FPV_EXIT_DURATION_MS,
  fpvExitCamera,
  isWellBelowCamera,
  projectLngLatElevationPixelDelta,
  smoothstep,
} from "./camera-controller-utils";
import {
  aircraftElevationMeters,
  cameraHeightMeters,
} from "./altitude-projection";
import { useSettings } from "@/hooks/use-settings";
import type { City } from "@/lib/cities";
import type { FlightState } from "@/lib/opensky";
import type { AltitudeDisplayMode } from "@/lib/altitude-display-mode";
import type { FpvDrawnPosition, MoveCamera } from "./flight-layer-constants";
import { useFpvCamera } from "./use-fpv-camera";
import { useKeyboardCamera } from "./use-keyboard-camera";
import { useOrbitCamera } from "./use-orbit-camera";
import { useFollowCamera } from "./use-follow-camera";
import {
  coordinatesMatch,
  mapPanelMotionOptions,
  mapPanelPadding,
  panelVisualOffset,
  shouldCenterMapPanel,
  MAP_PANEL_TRANSITION_MS,
  type MapPanelCameraState,
} from "./panel-camera";

const CITY_FLY_MS = 2800;
const PANEL_VISUAL_EASE_MS = 320;
const PANEL_VISUAL_REFINEMENT_MS = 220;


/**
 * Returns the map center that puts the aircraft as drawn (lifted by its
 * altitude) where its ground position would be, or null when no correction
 * is needed or the aircraft is drawn too near the camera's height to frame.
 */
function drawnAircraftCenter(
  map: maplibregl.Map,
  panel: MapPanelCameraState,
  altitudeMode: AltitudeDisplayMode,
): [number, number] | null {
  const { coordinates, altitudeMeters } = panel;
  if (!coordinates || altitudeMeters == null) return null;
  const [lng, lat] = coordinates;

  const canvas = map.getCanvas();
  const elevationMeters = aircraftElevationMeters(altitudeMeters, altitudeMode);
  const cameraHeight = cameraHeightMeters(
    map.getZoom(),
    map.getCenter().lat,
    canvas.clientHeight,
    map.getPitch(),
  );
  if (!isWellBelowCamera(elevationMeters, cameraHeight)) return null;
  const elevated = projectLngLatElevationPixelDelta(map, lng, lat, elevationMeters);
  const ground = projectLngLatElevationPixelDelta(map, lng, lat, 0);
  if (!elevated || !ground) return null;

  const offset = panelVisualOffset(
    { dx: elevated.dx - ground.dx, dy: elevated.dy - ground.dy },
    canvas.clientWidth,
    canvas.clientHeight,
  );
  if (Math.abs(offset[0]) < 0.5 && Math.abs(offset[1]) < 0.5) return null;
  return centerLngLatForScreenOffset(map, lng, lat, offset);
}

/**
 * Where a flight's panel centres the map in one move: on the aircraft as
 * drawn, lifted by its altitude, with the panel's padding applied. Null
 * when the aircraft is drawn too near the camera's height to frame, or for
 * an airport, which sits on the ground.
 */
function drawnPanelTarget(
  map: maplibregl.Map,
  panel: MapPanelCameraState,
  altitudeMode: AltitudeDisplayMode,
  padding: maplibregl.PaddingOptions,
): [number, number] | null {
  const { coordinates, altitudeMeters } = panel;
  if (panel.kind !== "flight" || !coordinates || altitudeMeters == null) {
    return null;
  }
  const elevationMeters = aircraftElevationMeters(altitudeMeters, altitudeMode);
  const cameraHeight = cameraHeightMeters(
    map.getZoom(),
    coordinates[1],
    map.getCanvas().clientHeight,
    map.getPitch(),
  );
  if (!isWellBelowCamera(elevationMeters, cameraHeight)) return null;
  return centerForDrawnPoint(
    map,
    coordinates[0],
    coordinates[1],
    elevationMeters,
    padding,
  );
}

export function CameraController({
  city,
  followIcao24 = null,
  followDrawnRef,
  onFollowEnd,
  fpvIcao24 = null,
  fpvFlight = null,
  fpvDrawnRef,
  fpvCameraRef,
  panelCamera,
}: {
  city: City;
  /** The aircraft the camera keeps centred, if any. */
  followIcao24?: string | null;
  /** Where the followed aircraft is drawn each frame, from the flight layers. */
  followDrawnRef: MutableRefObject<FpvDrawnPosition | null>;
  /** Called when the user pans away from a followed aircraft. */
  onFollowEnd: () => void;
  /** The FPV selection. Stays set while a poll misses the aircraft. */
  fpvIcao24?: string | null;
  fpvFlight?: FlightState | null;
  /** Where the FPV aircraft is drawn each frame, from the flight layers. */
  fpvDrawnRef: MutableRefObject<FpvDrawnPosition | null>;
  /** Filled in with the FPV camera's move, which the flight layers call. */
  fpvCameraRef: MutableRefObject<MoveCamera | null>;
  panelCamera: MapPanelCameraState;
}) {
  const { map, isLoaded } = useMap();
  const { settings } = useSettings();
  const prevCityRef = useRef<string | null>(null);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const orbitFrameRef = useRef<number | null>(null);
  const isInteractingRef = useRef(false);
  const isFpvActiveRef = useRef(false);
  const previousFpvKeyRef = useRef<string | null>(null);
  const previousPanelFocusRef = useRef<string | null>(null);
  const previousPanelInsetRef = useRef(0);
  const cityTransitionTargetRef = useRef<[number, number] | null>(null);
  const panelCameraRef = useRef(panelCamera);
  const hasPanelCoordinates = panelCamera.coordinates !== null;
  const fpvKey = fpvIcao24;

  useEffect(() => {
    panelCameraRef.current = panelCamera;
  }, [panelCamera]);

  // Read by the panel camera below, which must not re-run when a follow
  // starts or ends; declared first so it is current when that runs.
  const followIcao24Ref = useRef(followIcao24);
  useEffect(() => {
    followIcao24Ref.current = followIcao24;
  }, [followIcao24]);

  // City flyTo
  useEffect(() => {
    if (!map || !isLoaded || !city) return;
    if (city.id === prevCityRef.current) return;

    prevCityRef.current = city.id;
    // Read the panel through its ref: depending on the panel object would
    // re-run this effect on every panel update, and the cleanup would cancel
    // the timer that clears the transition target.
    const panel = panelCameraRef.current;
    if (panel.open && panel.kind === "flight") {
      cityTransitionTargetRef.current = null;
      return;
    }

    cityTransitionTargetRef.current = city.coordinates;
    const isAirportPanelNavigation = panel.open && panel.kind === "airport";
    const reducePanelMotion =
      isAirportPanelNavigation &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const transitionOptions = isAirportPanelNavigation
      ? mapPanelMotionOptions(reducePanelMotion)
      : { duration: CITY_FLY_MS, essential: true as const };
    const clearTargetTimer = window.setTimeout(() => {
      if (coordinatesMatch(cityTransitionTargetRef.current, city.coordinates)) {
        cityTransitionTargetRef.current = null;
      }
    }, 0);
    map.flyTo({
      center: city.coordinates,
      zoom: DEFAULT_ZOOM,
      pitch: DEFAULT_PITCH,
      bearing: DEFAULT_BEARING,
      padding: mapPanelPadding(panel),
      ...transitionOptions,
    });

    return () => window.clearTimeout(clearTargetTimer);
  }, [map, isLoaded, city]);

  useEffect(() => {
    if (!map || !isLoaded) return;

    const activePanel = panelCameraRef.current;
    const padding = mapPanelPadding(activePanel);
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const panelMotion = mapPanelMotionOptions(reduceMotion);
    const isExitingFpv =
      previousFpvKeyRef.current !== null && fpvKey === null;
    const lastCockpitPosition = (): [number, number] => {
      const drawn = fpvDrawnRef.current;
      if (drawn) return [drawn.lng, drawn.lat];
      const { lng, lat } = cameraLngLatAltitude(map);
      return [lng, lat];
    };
    const insetChanged =
      Math.abs(activePanel.leftInsetPx - previousPanelInsetRef.current) > 0.5;

    if (!activePanel.open) {
      const shouldResetPadding =
        previousPanelFocusRef.current !== null ||
        previousPanelInsetRef.current > 0;
      previousPanelFocusRef.current = null;
      previousPanelInsetRef.current = 0;

      // Leaving the cockpit always pulls out to the aircraft, whatever is
      // pending: the camera would otherwise stay in the cockpit's pose.
      if (isExitingFpv) {
        cityTransitionTargetRef.current = null;
        map.easeTo(
          fpvExitCamera({
            panelCoordinates: null,
            cockpit: lastCockpitPosition(),
            padding,
            reduceMotion,
          }),
        );
        return;
      }
      if (!shouldResetPadding || cityTransitionTargetRef.current) return;

      map.easeTo({ padding, ...panelMotion });
      return;
    }

    const shouldCenter = shouldCenterMapPanel(
      previousPanelFocusRef.current,
      activePanel,
    );
    const focusKey = activePanel.focusKey;
    const coordinates = activePanel.coordinates;
    const followsCityTransition =
      activePanel.kind === "airport" &&
      coordinates !== null &&
      coordinatesMatch(cityTransitionTargetRef.current, coordinates);

    if (followsCityTransition) {
      previousPanelFocusRef.current = focusKey ?? null;
      previousPanelInsetRef.current = activePanel.leftInsetPx;
      return;
    }

    if (!shouldCenter && !insetChanged && !isExitingFpv) return;

    if (isExitingFpv) {
      cityTransitionTargetRef.current = null;
      map.easeTo(
        fpvExitCamera({
          panelCoordinates: coordinates,
          cockpit: lastCockpitPosition(),
          padding,
          reduceMotion,
        }),
      );
    } else {
      // While following, the follow camera keeps the aircraft centred, so
      // the panel only makes room for itself. Otherwise the camera goes
      // straight to the aircraft as drawn above its ground position.
      const following = followIcao24Ref.current !== null;
      const target =
        shouldCenter && coordinates && !following
          ? (drawnPanelTarget(
              map,
              activePanel,
              settings.altitudeDisplayMode,
              padding,
            ) ?? coordinates)
          : null;
      map.easeTo({
        ...(target ? { center: target } : {}),
        padding,
        ...panelMotion,
      });
    }

    if (shouldCenter || isExitingFpv) previousPanelFocusRef.current = focusKey;
    previousPanelInsetRef.current = activePanel.leftInsetPx;

    const shouldCorrectFlightAltitude =
      activePanel.kind === "flight" &&
      Boolean(focusKey && coordinates) &&
      (shouldCenter || insetChanged || isExitingFpv);
    if (!shouldCorrectFlightAltitude || !focusKey) return;

    // Center the drawn aircraft, which sits above its ground position, then
    // correct once more for the residual left by the first ease.
    const altitudeMode = settings.altitudeDisplayMode;
    const easeToDrawnAircraft = (duration: number): boolean => {
      const panel = panelCameraRef.current;
      if (!panel.open || panel.focusKey !== focusKey) return false;
      if (followIcao24Ref.current !== null) return false;
      const center = drawnAircraftCenter(map, panel, altitudeMode);
      if (!center) return false;
      map.easeTo({
        center,
        padding: mapPanelPadding(panel),
        duration: reduceMotion ? 0 : duration,
        easing: panelMotion.easing,
        essential: false,
      });
      return true;
    };

    // Correct once the first ease has finished, which leaving the cockpit
    // takes longer to do. A zoom under way, as from a double-click on the
    // aircraft or the wheel, finishes first: an ease now would stop it.
    const firstEaseMs = isExitingFpv
      ? FPV_EXIT_DURATION_MS
      : MAP_PANEL_TRANSITION_MS;
    const timers = new Set<number>();
    const later = (run: () => void, ms: number) => {
      const id = window.setTimeout(() => {
        timers.delete(id);
        run();
      }, ms);
      timers.add(id);
    };
    let onZoomEnd: (() => void) | null = null;
    // Runs once no zoom is under way. Waiting, it starts after the zoom's
    // events have all fired, not from inside them.
    const unlessZooming = (run: () => void) => {
      if (!map.isZooming()) {
        run();
        return;
      }
      onZoomEnd = () => {
        onZoomEnd = null;
        later(() => unlessZooming(run), 0);
      };
      map.once("zoomend", onZoomEnd);
    };
    later(
      () =>
        unlessZooming(() => {
          if (!easeToDrawnAircraft(PANEL_VISUAL_EASE_MS)) return;
          later(
            () =>
              unlessZooming(() =>
                easeToDrawnAircraft(PANEL_VISUAL_REFINEMENT_MS),
              ),
            reduceMotion ? 0 : PANEL_VISUAL_EASE_MS + 40,
          );
        }),
      reduceMotion ? 0 : firstEaseMs + 80,
    );

    return () => {
      for (const id of timers) window.clearTimeout(id);
      if (onZoomEnd) map.off("zoomend", onZoomEnd);
    };
  }, [
    map,
    isLoaded,
    fpvDrawnRef,
    panelCamera.open,
    panelCamera.focusKey,
    panelCamera.kind,
    panelCamera.leftInsetPx,
    hasPanelCoordinates,
    fpvKey,
    settings.altitudeDisplayMode,
    city.coordinates,
  ]);

  useEffect(() => {
    previousFpvKeyRef.current = fpvKey;
  }, [fpvKey]);

  useFollowCamera(map, isLoaded, followIcao24, followDrawnRef, onFollowEnd);

  useFpvCamera(
    map,
    isLoaded,
    fpvIcao24,
    fpvDrawnRef,
    fpvCameraRef,
    isFpvActiveRef,
  );

  // North-up & reset-view
  useEffect(() => {
    if (!map || !isLoaded || !city) return;

    let northUpRafId: number | undefined;

    const onNorthUp = () => {
      if (isFpvActiveRef.current) return;
      if (northUpRafId != null) cancelAnimationFrame(northUpRafId);
      if (!map) return;
      const m = map;

      // Stop any in-progress flyTo/easeTo (e.g. city transition, follow
      // init) so this RAF setBearing() loop won't fight a parallel
      // camera animation - which causes visible oscillation.
      m.stop();

      const startBearing = m.getBearing();
      const delta = ((0 - startBearing + 540) % 360) - 180;
      if (Math.abs(delta) < 0.5) {
        m.setBearing(0);
        return;
      }
      const duration = 650;
      const start = performance.now();
      function animateBearing() {
        const t = Math.min((performance.now() - start) / duration, 1);
        const eased = smoothstep(t);
        m.setBearing(startBearing + delta * eased);
        if (t < 1) {
          northUpRafId = requestAnimationFrame(animateBearing);
        } else {
          northUpRafId = undefined;
        }
      }
      northUpRafId = requestAnimationFrame(animateBearing);
    };

    const onResetView = (event: Event) => {
      if (isFpvActiveRef.current) return;
      const customEvent = event as CustomEvent<{ center?: [number, number] }>;
      const center = customEvent.detail?.center ?? city.coordinates;
      map.flyTo({
        center,
        zoom: DEFAULT_ZOOM,
        pitch: DEFAULT_PITCH,
        bearing: DEFAULT_BEARING,
        duration: 1200,
        essential: true,
      });
    };

    window.addEventListener("aeris:north-up", onNorthUp);
    window.addEventListener("aeris:reset-view", onResetView);

    return () => {
      if (northUpRafId != null) cancelAnimationFrame(northUpRafId);
      window.removeEventListener("aeris:north-up", onNorthUp);
      window.removeEventListener("aeris:reset-view", onResetView);
    };
  }, [map, isLoaded, city]);

  // Keyboard camera hook
  useKeyboardCamera(
    map,
    isLoaded,
    isFpvActiveRef,
    isInteractingRef,
    idleTimerRef,
  );

  // Auto-orbit hook
  useOrbitCamera(
    map,
    isLoaded,
    city,
    followIcao24 !== null,
    fpvFlight,
    settings,
    panelCamera.open,
    isInteractingRef,
    orbitFrameRef,
    idleTimerRef,
  );

  return null;
}
