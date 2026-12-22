"use client";

import { useEffect, useRef, useCallback } from "react";
import * as maplibregl from "maplibre-gl";
import { MapLibreOverlay } from "@deck.gl/maplibre";
import { IconLayer } from "@deck.gl/layers";
import { useMap } from "./map";
import { cameraLngLatAltitude } from "./map-camera";
import type { FlightState } from "@/lib/opensky";
import type { TrailTrack } from "@/lib/trails/types";
import {
  type Layer,
  type PickingInfo,
  WebMercatorViewport,
} from "@deck.gl/core";

import type { DeckGLOverlay } from "./flight-layer-constants";
import {
  AIRCRAFT_PICK_RADIUS_PX,
  SELECTION_FADE_MS,
  APPEAR_MS,
  GLOBE_FADE_ZOOM_FLOOR,
  GLOBE_FADE_ZOOM_CEIL,
  LOD_3D_ZOOM_IN,
  LOD_3D_ZOOM_OUT,
  type FlightLayerProps,
} from "./flight-layer-constants";

import {
  aircraftColor,
  AIRCRAFT_ICON_MAPPING,
  AIRCRAFT_OUTLINE_COLOR,
  OUTLINE_ICON_SCALE,
  getHaloUrl,
  getRingUrl,
  getAircraftAtlasUrl,
} from "./aircraft-appearance";

import { smoothStep } from "./flight-math";

import {
  attitudeForMotion,
  type AttitudeFollower,
  createAttitudeFollower,
  createAttitudeState,
  type DrawnMotion,
  stepAttitude,
  updateAttitudes,
} from "./aircraft-attitude";
import {
  createDrawnFlights,
  createTrafficMotion,
  FLIGHT_RENDER_STALE_MS,
  placeTraffic,
} from "./flight-interpolation";
import {
  createPlaybackClock,
  observePoll,
  playbackLocalTime,
  playbackTime,
} from "./playback-clock";

import { buildSelectionPulseLayers } from "./selection-pulse-layers";
import { buildTrailLayers, createTrailRenderCache } from "./trail-layers";
import {
  buildAircraftModelLayers,
  buildFollowedAircraftLayer,
} from "./aircraft-model-layers";
import {
  fpvFollowedFootprintPx,
  fpvGroundPixelsPerSecond,
} from "./camera-controller-utils";
import {
  aircraftFootprintPixels,
  aircraftTail,
  aircraftWingspanMeters,
  altitudeMagnification,
  type AircraftScreenSize,
  metersPerPixel,
} from "./aircraft-size";
import { preloadAllModels } from "./aircraft-model-mapping";
import { aircraftElevationMeters } from "./altitude-projection";
import {
  altitudeThemeKey,
  altitudeToColor,
  setAltitudeTheme,
} from "@/lib/flight-utils";
import type { AltitudeDisplayMode } from "@/lib/altitude-display-mode";
import { whenClickUnhandled } from "@/lib/map-click";
import { useGlobeDots } from "./use-globe-dots";
import {
  aircraftIconAngle,
  deckDrawsOnSphere,
  ICON_PARAMETERS,
  overlayViewProps,
} from "./globe-frame";
import {
  frameIntervalMs,
  isFrameDue,
  overviewFrameIntervalMs,
} from "./frame-rate";

/** Flat icons are never pitched, so their trails meet a level tail. */
const NO_PITCH = new Map<string, number>();
/**
 * The followed aircraft is drawn this wide on screen, whatever the zoom, so
 * it reads as the one the camera rides with without filling the view. On a
 * narrow screen it is drawn narrower, this share of the width.
 */
const FPV_FOLLOWED_PX = 100;
const NO_FLIGHTS: FlightState[] = [];
const FPV_FOLLOWED_WIDTH_SHARE = 1 / 6;

/**
 * deck's own render loop ticks on every display frame, 120 times a second
 * on a fast display, looking for work that only the rebuilds here create.
 * So it is stopped, and deck draws a frame with each rebuild instead. The
 * overlay still redraws it with each map render.
 */
type DeckFrameLoop = { stop(): void; redraw(): void };
function deckOf(overlay: MapLibreOverlay) {
  return (
    overlay as unknown as {
      _deck?: {
        isInitialized: boolean;
        animationLoop: DeckFrameLoop | null;
        layerManager: { updateLayers(): void } | null;
      };
    }
  )._deck;
}
function stopDeckLoop(overlay: MapLibreOverlay) {
  deckOf(overlay)?.animationLoop?.stop();
}
/** Draws deck's frame now: layer updates, hover picking and the render. */
function drawDeckFrame(overlay: MapLibreOverlay) {
  const deck = deckOf(overlay);
  if (deck?.isInitialized) deck.animationLoop?.redraw();
}
export function FlightLayers({
  flights,
  trails,
  onClick,
  selectedIcao24,
  showTrails,
  trailThickness,
  trailMinutes,
  trailCeilingMeters,
  showShadows,
  showAltitudeColors,
  altitudeDisplayMode,
  globeMode = false,
  fpvIcao24 = null,
  fpvDrawnRef,
  fpvCameraRef,
  followIcao24 = null,
  followDrawnRef,
  isDark = true,
  onImagery = false,
  backdrop = false,
}: FlightLayerProps) {
  const { map, isLoaded } = useMap();
  const backdropRef = useRef(backdrop);
  useEffect(() => {
    backdropRef.current = backdrop;
  }, [backdrop]);
  const overlayRef = useRef<MapLibreOverlay | null>(null);
  const atlasUrl = getAircraftAtlasUrl();
  const haloUrl = getHaloUrl();
  const ringUrl = getRingUrl();

  const dataTimestampRef = useRef(0);
  /** When traffic was first drawn after a blank map, to fade it in. */
  const appearStartRef = useRef(0);
  /** Whether the last poll had any traffic, so a blank map fades it in. */
  const hadTrafficRef = useRef(false);
  const animFrameRef = useRef(0);
  // The moment traffic is drawn at: a little behind its newest reports, so
  // every aircraft flies the path between two it has (see playback-clock).
  const playbackClockRef = useRef(createPlaybackClock());
  // Where each aircraft is drawn on the path through its reports, which its
  // trail is drawn along too (see flight-interpolation).
  const trafficMotionRef = useRef(createTrafficMotion());
  /** The fastest reported ground speed, which paces the overview's redraws. */
  const maxVelocityRef = useRef(0);

  // Persistent caches reused across animation frames to reduce GC pressure
  const trailRenderCacheRef = useRef(createTrailRenderCache());
  // In first person view the followed aircraft is drawn on its own, every
  // frame, and the rest of the traffic at the overview's rate: from lists
  // without it that last as long as the poll does, into layers kept until
  // the next traffic frame.
  const followedTrailCacheRef = useRef(createTrailRenderCache());
  const trafficListsRef = useRef<{
    raw: FlightState[];
    drawn: FlightState[];
    fpvId: string;
    rawWithout: FlightState[];
    drawnWithout: FlightState[];
  } | null>(null);
  const trafficLayersRef = useRef<{
    builtAt: number;
    layers: Layer[];
    /** Whether deck drew on the sphere when these layers were built. */
    onSphere: boolean;
  }>({
    builtAt: 0,
    layers: [],
    onSphere: false,
  });
  const trafficFrameRef = useRef(0);
  const interpolatedMapRef = useRef(new Map<string, FlightState>());
  const aircraftSizesRef = useRef(new Map<string, AircraftScreenSize>());
  // Every aircraft's shown pitch and bank, eased from frame to frame.
  const attitudeRef = useRef(createAttitudeState());
  // The first person aircraft's attitude, which follows the motion it is
  // drawn with, every frame, at an airliner's roll and pitch rates.
  const fpvAttitudeRef = useRef<{
    icao24: string;
    follower: AttitudeFollower;
    at: number;
  } | null>(null);
  // Cached trail-by-icao24 Map - rebuilt only when trailsRef changes, not every frame
  const trailMapRef = useRef(new Map<string, TrailTrack>());
  const lastTrailsForMapRef = useRef<TrailTrack[] | null>(null);

  // Interpolation pool - reuse FlightState objects between animation frames
  // to avoid ~18K object allocations/sec from spread syntax
  const interpArrayRef = useRef<FlightState[]>([]);
  const lastFlightsForInterpRef = useRef<FlightState[] | null>(null);

  /** Set on return to a tab left long enough that traffic fades back in. */
  const staleResumeRef = useRef(false);
  const pageActiveRef = useRef(true);
  const requestRenderRef = useRef<() => void>(() => {});

  // Data version increments when raw flight data changes - drives color/scale updateTriggers
  const dataVersionRef = useRef(0);

  const flightsRef = useRef(flights);
  const trailsRef = useRef(trails);
  const onClickRef = useRef(onClick);
  const showTrailsRef = useRef(showTrails);
  const trailThicknessRef = useRef(trailThickness);
  const trailMinutesRef = useRef(trailMinutes);
  const trailCeilingMetersRef = useRef(trailCeilingMeters);
  const showShadowsRef = useRef(showShadows);
  const onImageryRef = useRef(onImagery);
  const showAltColorsRef = useRef(showAltitudeColors);
  const altitudeDisplayModeRef = useRef(altitudeDisplayMode);
  const globeModeRef = useRef(globeMode);
  const selectedIcao24Ref = useRef(selectedIcao24);
  const fpvIcao24Ref = useRef(fpvIcao24);
  const fpvDrawnRefRef = useRef(fpvDrawnRef);
  const fpvCameraRefRef = useRef(fpvCameraRef);
  const followIcao24Ref = useRef(followIcao24);
  const followDrawnRefRef = useRef(followDrawnRef);
  const prevSelectedRef = useRef<string | null>(null);
  const selectionChangeTimeRef = useRef(0);

  const { updateGlobeDots } = useGlobeDots(
    map,
    isLoaded,
    flightsRef,
    trailsRef,
    dataTimestampRef,
    onClickRef,
    showTrailsRef,
    selectedIcao24Ref,
  );

  // Stabilize updateGlobeDots via ref so the animation loop doesn't restart on every render
  const updateGlobeDotsRef = useRef(updateGlobeDots);

  // ── Sync props into refs ───────────────────────────────────────────

  useEffect(() => {
    updateGlobeDotsRef.current = updateGlobeDots;
    flightsRef.current = flights;
    trailsRef.current = trails;
    showTrailsRef.current = showTrails;
    trailThicknessRef.current = trailThickness;
    trailMinutesRef.current = trailMinutes;
    trailCeilingMetersRef.current = trailCeilingMeters;
    showShadowsRef.current = showShadows;
    showAltColorsRef.current = showAltitudeColors;
    altitudeDisplayModeRef.current = altitudeDisplayMode;
    fpvIcao24Ref.current = fpvIcao24;
    fpvDrawnRefRef.current = fpvDrawnRef;
    fpvCameraRefRef.current = fpvCameraRef;
    followIcao24Ref.current = followIcao24;
    followDrawnRefRef.current = followDrawnRef;
    setAltitudeTheme(isDark ? "dark" : "light");
    onImageryRef.current = onImagery;
    onClickRef.current = onClick;
    globeModeRef.current = globeMode;
    if (selectedIcao24 !== selectedIcao24Ref.current) {
      prevSelectedRef.current = selectedIcao24Ref.current;
      selectionChangeTimeRef.current = performance.now();
    }
    selectedIcao24Ref.current = selectedIcao24;
    requestRenderRef.current();
  }, [
    updateGlobeDots,
    flights,
    trails,
    onClick,
    showTrails,
    trailThickness,
    trailMinutes,
    trailCeilingMeters,
    showShadows,
    showAltitudeColors,
    altitudeDisplayMode,
    globeMode,
    selectedIcao24,
    fpvIcao24,
    fpvDrawnRef,
    fpvCameraRef,
    followIcao24,
    followDrawnRef,
    isDark,
    onImagery,
  ]);

  // ── New reports ────────────────────────────────────────────────────

  useEffect(() => {
    const now = performance.now();
    const elapsed = now - dataTimestampRef.current;
    let fastest = 0;
    for (const f of flights) {
      if (f.velocity != null && f.velocity > fastest) fastest = f.velocity;
    }
    maxVelocityRef.current = fastest;
    // How late the feed runs sets how far behind its reports traffic is
    // drawn. The reports themselves reach the aircraft through their
    // trails, which hold the path each one flies.
    observePoll(playbackClockRef.current, flights, playbackLocalTime(now));

    // Traffic fades in on a blank map, or back in on return to a tab left
    // long enough for it to have moved on.
    const stale = dataTimestampRef.current === 0 || elapsed > FLIGHT_RENDER_STALE_MS;
    if (
      flights.length > 0 &&
      (!hadTrafficRef.current || (stale && staleResumeRef.current))
    ) {
      appearStartRef.current = now;
    }
    hadTrafficRef.current = flights.length > 0;
    staleResumeRef.current = false;
    trafficMotionRef.current.retain(new Set(flights.map((f) => f.icao24)));

    dataTimestampRef.current = now;
    // Increment data version so model layers know color/scale need recomputation
    dataVersionRef.current++;
    requestRenderRef.current();
  }, [flights]);

  // ── Cursor management ──────────────────────────────────────────────

  const handleHover = useCallback(
    (info: PickingInfo<FlightState>) => {
      const canvas = map?.getCanvas();
      if (canvas) canvas.style.cursor = info.object ? "pointer" : "";
    },
    [map],
  );

  useEffect(() => {
    return () => {
      const canvas = map?.getCanvas();
      if (canvas) canvas.style.cursor = "";
    };
  }, [map]);

  const handleClick = useCallback(
    (info: PickingInfo<FlightState>, event?: { srcEvent?: unknown }) => {
      if (!info.object) return;
      const src = event?.srcEvent as
        | {
            type?: string;
            originalEvent?: { detail?: number };
            preventDefault?: () => void;
          }
        | undefined;
      // deck hands on a double-click as a click too. The first click of it
      // has chosen already, so it is left to the map, which zooms in on it
      // as anywhere else.
      if (src?.type === "dblclick") return;
      // deck picks at mousedown; the map's own click listener picks again
      // at click time and deselects if it finds nothing there, as when the
      // aircraft moved on in between. Taking the map's click here stops it.
      src?.preventDefault?.();
      // The second click of a double-click would close the card the first
      // opened, as a click on the open aircraft does.
      if ((src?.originalEvent?.detail ?? 1) > 1) return;
      onClick(info);
    },
    [onClick],
  );

  // Stable refs for event handlers - prevents RAF loop restart when handlers change
  const handleHoverRef = useRef(handleHover);
  const handleClickRef = useRef(handleClick);
  useEffect(() => {
    handleHoverRef.current = handleHover;
    handleClickRef.current = handleClick;
  }, [handleHover, handleClick]);

  const stableHover = useCallback(
    (info: PickingInfo<FlightState>) => handleHoverRef.current(info),
    [],
  );
  const stableClick = useCallback(
    (info: PickingInfo<FlightState>, event?: { srcEvent?: unknown }) =>
      handleClickRef.current(info, event),
    [],
  );

  // ── Map click pass-through ─────────────────────────────────────────

  useEffect(() => {
    if (!map || !isLoaded) return;

    function onMapClick(e: maplibregl.MapMouseEvent) {
      if (e.defaultPrevented) return;
      // The second click of a double-click is the map's, to zoom on. The
      // first has chosen already, and by the second the camera may have
      // moved the aircraft from under the pointer, so it must not deselect.
      if ((e.originalEvent?.detail ?? 1) > 1) return;

      const overlay = overlayRef.current;
      if (!overlay) {
        onClick(null);
        return;
      }
      const picked = (overlay as unknown as DeckGLOverlay).pickObject?.({
        x: e.point.x,
        y: e.point.y,
        radius: AIRCRAFT_PICK_RADIUS_PX,
      });
      if (picked?.object) {
        // deck selects it; the click is taken, so nothing under it opens.
        e.preventDefault();
        return;
      }
      // An empty spot deselects, unless an airport or a dot took the click.
      whenClickUnhandled(e, () => onClick(null));
    }

    map.on("click", onMapClick);
    return () => {
      map.off("click", onMapClick);
    };
  }, [map, isLoaded, onClick]);

  // ── Overlay lifecycle ──────────────────────────────────────────────

  useEffect(() => {
    if (!map || !isLoaded) return;

    function createOverlay(): MapLibreOverlay {
      const overlay: MapLibreOverlay = new MapLibreOverlay({
        // deck's loop is stopped once deck has set itself up: stopped any
        // sooner, deck 9.4 never finishes and draws nothing.
        onLoad: () => {
          stopDeckLoop(overlay);
          requestRenderRef.current();
        },
        // Drawn over the map in its own canvas, in a view that follows the
        // map's projection: a globe view on the globe, so traffic and
        // trails sit on the sphere at every zoom, with a near plane close
        // enough to keep the first person aircraft (see deckMapView).
        interleaved: false,
        ...overlayViewProps(map!),
        pickingRadius: AIRCRAFT_PICK_RADIUS_PX,
        useDevicePixels: 1,
        // Multisampled, so the edges of models, shadows and icons do not
        // crawl in steps as they move and turn. At one canvas pixel per
        // screen point it costs little on the GPU and nothing on the CPU.
        deviceProps: {
          webgl: { antialias: true, preserveDrawingBuffer: false },
        },
        _typedArrayManagerProps: { overAlloc: 1.5, poolSize: 0 },
        layers: [],
      });
      overlayRef.current = overlay;
      map!.addControl(overlay as unknown as maplibregl.IControl);
      return overlay;
    }

    if (!overlayRef.current) {
      createOverlay();
      preloadAllModels();
    }

    // ── WebGL context loss recovery ──────────────────────────────
    // Mobile devices may reclaim GPU memory when the app is backgrounded.
    // Without explicit handling, the deck.gl overlay becomes permanently
    // blank. We listen for context events on MapLibre's canvas and
    // rebuild the overlay when the browser restores the context.
    const mapCanvas = map.getCanvas();
    let deckCanvas: HTMLCanvasElement | null = null;
    let recreatingOverlay = false;

    function onContextLost(e: Event) {
      e.preventDefault(); // allow browser to attempt restoration
    }

    function onContextRestored() {
      if (recreatingOverlay) return;
      recreatingOverlay = true;
      if (deckCanvas && deckCanvas !== mapCanvas) {
        deckCanvas.removeEventListener("webglcontextlost", onContextLost);
        deckCanvas.removeEventListener("webglcontextrestored", onContextRestored);
      }
      // Tear down the dead overlay and recreate with a fresh context.
      if (overlayRef.current) {
        try {
          map!.removeControl(
            overlayRef.current as unknown as maplibregl.IControl,
          );
          overlayRef.current.finalize();
        } catch {
          /* already dead */
        }
        overlayRef.current = null;
      }
      const restoredOverlay = createOverlay();
      trailRenderCacheRef.current = createTrailRenderCache();
      requestRenderRef.current();
      deckCanvas = restoredOverlay.getCanvas();
      if (deckCanvas && deckCanvas !== mapCanvas) {
        deckCanvas.addEventListener("webglcontextlost", onContextLost);
        deckCanvas.addEventListener("webglcontextrestored", onContextRestored);
      }
      recreatingOverlay = false;
    }

    // The overlay takes its view afresh at every map render, so on a
    // switch between globe and flat the view changes before the next one.
    const onProjectionChange = () => {
      overlayRef.current?.setProps(
        overlayViewProps(map, {
          firstPerson: fpvIcao24Ref.current != null,
          zoom: map.getZoom(),
        }),
      );
    };
    map.on("projectiontransition", onProjectionChange);

    mapCanvas.addEventListener("webglcontextlost", onContextLost);
    mapCanvas.addEventListener("webglcontextrestored", onContextRestored);
    deckCanvas = overlayRef.current?.getCanvas() ?? null;
    if (deckCanvas && deckCanvas !== mapCanvas) {
      deckCanvas.addEventListener("webglcontextlost", onContextLost);
      deckCanvas.addEventListener("webglcontextrestored", onContextRestored);
    }

    return () => {
      map.off("projectiontransition", onProjectionChange);
      mapCanvas.removeEventListener("webglcontextlost", onContextLost);
      mapCanvas.removeEventListener("webglcontextrestored", onContextRestored);
      if (deckCanvas && deckCanvas !== mapCanvas) {
        deckCanvas.removeEventListener("webglcontextlost", onContextLost);
        deckCanvas.removeEventListener("webglcontextrestored", onContextRestored);
      }
      if (overlayRef.current) {
        try {
          map.removeControl(
            overlayRef.current as unknown as maplibregl.IControl,
          );
          overlayRef.current.finalize();
        } catch {
          /* unmounted */
        }
        overlayRef.current = null;
      }
    };
  }, [map, isLoaded]);

  // Visual frame counter - increments once per rendered frame.
  // Used in updateTriggers so deck.gl recomputes attributes only when we push.
  const visualFrameRef = useRef(0);
  // LOD state: true = render 3D ScenegraphLayers, false = render 2D IconLayer.
  // Uses hysteresis to avoid flickering at the zoom boundary.
  const use3DRef = useRef(true);
  // Pitch/bank time-based throttle (~10fps regardless of animation frame rate)
  const lastPitchBankTimeRef = useRef(0);

  // ── Main animation loop ────────────────────────────────────────────

  useEffect(() => {
    if (!atlasUrl) return;

    // Hoisted constant - avoids allocating a new array every frame
    const DEFAULT_COLOR: [number, number, number, number] = [
      180, 220, 255, 200,
    ];

    // Only a hidden page pauses the map. A visible but unfocused window, such
    // as one on a second screen, keeps animating.
    const isPageActive = () => document.visibilityState === "visible";
    let lastRenderedAt = 0;
    let needsRender = true;
    let continueAnimating = true;
    let cameraMoving = false;

    function scheduleFrame() {
      if (
        animFrameRef.current !== 0 ||
        !pageActiveRef.current ||
        !isPageActive()
      ) {
        return;
      }
      animFrameRef.current = requestAnimationFrame(buildAndPushLayers);
    }

    function requestRender() {
      needsRender = true;
      scheduleFrame();
    }

    requestRenderRef.current = requestRender;

    // A hidden page stops drawing and nothing else: traffic keeps its
    // place, speed and heading, so it carries on as if watched throughout.
    function markPageInactive() {
      pageActiveRef.current = false;
      if (animFrameRef.current !== 0) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = 0;
      }
    }

    function handlePageResume() {
      pageActiveRef.current = isPageActive();
      // Away long enough for traffic to have moved on: the next report
      // fades it back in where it is, rather than jumping it there.
      if (
        dataTimestampRef.current > 0 &&
        performance.now() - dataTimestampRef.current > FLIGHT_RENDER_STALE_MS
      ) {
        staleResumeRef.current = true;
      }

      if (pageActiveRef.current) {
        requestRender();
      }
    }

    function onVisibilityChange() {
      if (document.visibilityState === "visible") {
        handlePageResume();
      } else {
        markPageInactive();
      }
    }
    pageActiveRef.current = isPageActive();
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", markPageInactive);
    window.addEventListener("pageshow", handlePageResume);
    document.addEventListener("freeze", markPageInactive);
    document.addEventListener("resume", handlePageResume);
    // Sizes and trail heads depend on the camera, so a moving camera redraws
    // at a faster cadence to keep them in step with it.
    // deck draws on the sphere up to zoom 12 and flat past it, which turns
    // every aircraft half a turn, and the overlay redraws deck with the
    // map's next render using the layers it has. So when the camera
    // crosses that zoom, the layers are rebuilt for deck's new frame at
    // once, before that render, or aircraft would face backwards for a
    // frame.
    let drawnOnSphere: boolean | null = null;
    // Set while the layers move the first person camera themselves, in the
    // middle of a redraw that then measures everything against the moved
    // camera; that move needs no redraw of its own.
    let movingFpvCamera = false;
    function onCameraMove() {
      if (movingFpvCamera) return;
      cameraMoving = true;
      if (
        map &&
        drawnOnSphere !== null &&
        deckDrawsOnSphere(map, map.getZoom(), fpvIcao24Ref.current != null) !==
          drawnOnSphere
      ) {
        if (animFrameRef.current !== 0) {
          cancelAnimationFrame(animFrameRef.current);
          animFrameRef.current = 0;
        }
        needsRender = true;
        lastRenderedAt = 0;
        buildAndPushLayers(performance.now());
        return;
      }
      requestRender();
    }
    map?.on("move", onCameraMove);
    map?.on("style.load", requestRender);
    // Hover picking happens in deck's frame. A mouse move runs one, at most
    // once a display frame, without rebuilding the layers.
    let pickFrameId = 0;
    function onMouseMove() {
      if (pickFrameId !== 0) return;
      pickFrameId = requestAnimationFrame(() => {
        pickFrameId = 0;
        const overlay = overlayRef.current;
        if (overlay) drawDeckFrame(overlay);
      });
    }
    map?.on("mousemove", onMouseMove);

    function buildAndPushLayers(now: number) {
      animFrameRef.current = 0;

      // Skip rendering while the tab is hidden.
      if (!isPageActive()) {
        if (pageActiveRef.current) {
          markPageInactive();
        }
        return;
      }

      const maxPixelsPerSecond = map
        ? maxVelocityRef.current /
          metersPerPixel(map.getZoom(), map.getCenter().lat)
        : Infinity;
      const fpvId = fpvIcao24Ref.current?.toLowerCase() ?? null;
      const frameInterval = frameIntervalMs({
        fpv: fpvId != null,
        cameraMoving,
        fading:
          (selectedIcao24Ref.current != null ||
            prevSelectedRef.current != null) &&
          now - selectionChangeTimeRef.current < SELECTION_FADE_MS,
        backdrop: backdropRef.current,
        maxPixelsPerSecond,
        groundPixelsPerSecond:
          fpvId && map
            ? fpvGroundPixelsPerSecond({
                cameraAltitude: cameraLngLatAltitude(map).altitude,
                pitch: map.getPitch(),
                fovDegrees: map.getVerticalFieldOfView(),
                heightPx: map.getCanvas().clientHeight,
                speedMps:
                  interpolatedMapRef.current.get(fpvId)?.velocity ??
                  maxVelocityRef.current,
              })
            : Infinity,
      });
      if (!isFrameDue(lastRenderedAt, now, frameInterval)) {
        scheduleFrame();
        return;
      }

      if (!needsRender && !continueAnimating) return;
      needsRender = false;
      cameraMoving = false;
      lastRenderedAt = now;

      const overlay = overlayRef.current;
      if (!overlay) return;

      visualFrameRef.current++;

      let currentZoom = map?.getZoom() ?? 10;
      const isGlobe = globeModeRef.current;
      let onSphere = map
        ? deckDrawsOnSphere(map, currentZoom, fpvId != null)
        : false;
      drawnOnSphere = onSphere;

      let globeFade = 1;
      let layersVisible = true;
      // Zoomed out on the globe, traffic hands over to the map's dots.
      // Not in first person: a first person link can start there, where
      // the intro's fly-in was stopped, and it is this frame that moves the
      // first person camera in, so hiding it would leave the camera there.
      if (isGlobe && fpvId == null) {
        if (currentZoom < GLOBE_FADE_ZOOM_FLOOR) {
          layersVisible = false;
          globeFade = 0;
        } else if (currentZoom < GLOBE_FADE_ZOOM_CEIL) {
          const t =
            (currentZoom - GLOBE_FADE_ZOOM_FLOOR) /
            (GLOBE_FADE_ZOOM_CEIL - GLOBE_FADE_ZOOM_FLOOR);
          globeFade = smoothStep(t);
        }
      }
      // Traffic fades in when it first appears on a blank map, rather
      // than popping on all at once.
      const appearT = (now - appearStartRef.current) / APPEAR_MS;
      const appearing = appearT < 1;
      if (appearing) globeFade *= smoothStep(Math.max(0, appearT));

      try {
        const elapsed = now - dataTimestampRef.current;
        // The moment every aircraft, and the head of its trail, is drawn
        // at, in the providers' clock.
        const renderTime = playbackTime(
          playbackClockRef.current,
          playbackLocalTime(now),
        );

        const currentFlights = flightsRef.current;
        const currentTrails = trailsRef.current;

        // Rebuild trail-by-icao24 Map only when trails reference changes
        if (currentTrails !== lastTrailsForMapRef.current) {
          trailMapRef.current.clear();
          for (const t of currentTrails) {
            trailMapRef.current.set(t.icao24, t);
          }
          lastTrailsForMapRef.current = currentTrails;
        }

        // On new poll data: new objects to draw with. Between polls they
        // are moved in place, with no allocations.
        let interpolated: FlightState[];
        if (currentFlights !== lastFlightsForInterpRef.current) {
          interpolated = createDrawnFlights(currentFlights);
          interpArrayRef.current = interpolated;
          lastFlightsForInterpRef.current = currentFlights;

          // Rebuild Map only on new poll - placeTraffic moves the same
          // FlightState objects in place, so existing Map entries remain
          // valid between polls.
          const interpolatedMap = interpolatedMapRef.current;
          interpolatedMap.clear();
          for (const f of interpolated) {
            interpolatedMap.set(f.icao24, f);
          }
        } else {
          interpolated = interpArrayRef.current;
        }
        // Every aircraft on the path through its reports, at renderTime.
        placeTraffic(
          interpolated,
          currentFlights,
          trailMapRef.current,
          renderTime,
          trafficMotionRef.current,
        );

        // ── Globe dots ────────────────────────────────────────────────
        // Not in first person, which draws the traffic itself even
        // zoomed out (see the globe fade above): both would show.
        updateGlobeDotsRef.current(isGlobe && fpvId == null, currentZoom, now);

        if (!layersVisible) {
          overlay.setProps({
            layers: [],
            ...overlayViewProps(map!, {
              firstPerson: fpvId != null,
              zoom: currentZoom,
            }),
          });
          drawDeckFrame(overlay);
          continueAnimating = false;
          return;
        }

        const altColors = showAltColorsRef.current;

        // The first person camera follows its aircraft at true height, so
        // all traffic is drawn at true heights too: the exaggerated
        // presentation heights would stack it far above the ground around
        // the aircraft.
        const altitudeMode: AltitudeDisplayMode = fpvId
          ? "realistic"
          : altitudeDisplayModeRef.current;

        // The first person aircraft flies the same path as on the map, and
        // the camera follows it exactly where it is drawn.
        const drawn = fpvId ? interpolatedMapRef.current.get(fpvId) : null;
        const drawnOut = fpvDrawnRefRef.current;
        if (drawnOut) {
          drawnOut.current =
            drawn && drawn.longitude != null && drawn.latitude != null
              ? {
                  lng: drawn.longitude,
                  lat: drawn.latitude,
                  elevation: aircraftElevationMeters(
                    drawn.baroAltitude,
                    altitudeMode,
                  ),
                  track: Number.isFinite(drawn.trueTrack)
                    ? drawn.trueTrack
                    : null,
                }
              : null;
        }

        // The followed aircraft, where it is drawn this frame, for the
        // camera that keeps it centred.
        const followOut = followDrawnRefRef.current;
        if (followOut) {
          const followId = followIcao24Ref.current?.toLowerCase() ?? null;
          const followed =
            followId && followId !== fpvId
              ? interpolatedMapRef.current.get(followId)
              : null;
          followOut.current =
            followed && followed.longitude != null && followed.latitude != null
              ? {
                  lng: followed.longitude,
                  lat: followed.latitude,
                  elevation: aircraftElevationMeters(
                    followed.baroAltitude,
                    altitudeMode,
                  ),
                  track: Number.isFinite(followed.trueTrack)
                    ? followed.trueTrack
                    : null,
                }
              : null;
        }

        // The first person camera moves to where the aircraft is now drawn,
        // before anything is measured against the camera, and the map and
        // deck are drawn together at the end. Left to the camera's own
        // frame, the aircraft would be drawn moved with the camera still
        // behind it every other frame, and flicker between the two places.
        let fpvCameraMoved = false;
        const moveFpvCamera = fpvId ? fpvCameraRefRef.current?.current : null;
        if (moveFpvCamera && map) {
          movingFpvCamera = true;
          try {
            fpvCameraMoved = moveFpvCamera(now);
          } finally {
            movingFpvCamera = false;
          }
          if (fpvCameraMoved) {
            currentZoom = map.getZoom();
            onSphere = deckDrawsOnSphere(map, currentZoom, true);
            drawnOnSphere = onSphere;
          }
        }

        // ── LOD: 3D models vs 2D icons ────────────────────────────────
        // At low zoom, aircraft are too small to distinguish 3D silhouettes.
        // Switch to a single IconLayer (2D) below LOD_3D_ZOOM_OUT and back
        // to ScenegraphLayers (3D) above LOD_3D_ZOOM_IN. The hysteresis
        // band (6.5–7.5) prevents rapid flickering at the boundary.
        if (use3DRef.current && currentZoom < LOD_3D_ZOOM_OUT) {
          use3DRef.current = false;
        } else if (!use3DRef.current && currentZoom >= LOD_3D_ZOOM_IN) {
          use3DRef.current = true;
        }

        // The followed aircraft, drawn apart from the traffic every frame.
        const followed = use3DRef.current && drawn ? drawn : null;
        let visibleFlights = interpolated;
        let modelFlights = currentFlights;
        if (followed && fpvId) {
          let lists = trafficListsRef.current;
          if (
            !lists ||
            lists.raw !== currentFlights ||
            lists.drawn !== interpolated ||
            lists.fpvId !== fpvId
          ) {
            lists = {
              raw: currentFlights,
              drawn: interpolated,
              fpvId,
              rawWithout: currentFlights.filter((f) => f.icao24 !== fpvId),
              drawnWithout: interpolated.filter((f) => f !== followed),
            };
            trafficListsRef.current = lists;
          }
          visibleFlights = lists.drawnWithout;
          modelFlights = lists.rawWithout;
        }
        const traffic = trafficLayersRef.current;
        const trafficDue =
          !followed ||
          traffic.onSphere !== onSphere ||
          isFrameDue(
            traffic.builtAt,
            now,
            overviewFrameIntervalMs(maxPixelsPerSecond),
          );

        // Pitch and bank follow the turns and climbs each aircraft is drawn
        // making and change slowly, so they are stepped at ~10fps whatever
        // the frame rate.
        const PITCH_BANK_INTERVAL_MS = 100;
        if (now - lastPitchBankTimeRef.current >= PITCH_BANK_INTERVAL_MS) {
          lastPitchBankTimeRef.current = now;
          const motion = trafficMotionRef.current;
          const motions: Array<[string, DrawnMotion]> = [];
          for (const flight of currentFlights) {
            const state = motion.stateOf(flight.icao24);
            if (state) motions.push([flight.icao24, state]);
          }
          updateAttitudes(motions, attitudeRef.current, now);
        }
        const pitchByIcao = attitudeRef.current.pitch;
        const bankByIcao = attitudeRef.current.bank;

        // The first person aircraft's attitude is stepped every frame, so
        // the view rolls and pitches smoothly; it picks up from the
        // attitude the map showed it at.
        const fpvRates =
          fpvId && drawn ? trafficMotionRef.current.stateOf(fpvId) : null;
        if (fpvId && drawn && fpvRates) {
          let held = fpvAttitudeRef.current;
          if (!held || held.icao24 !== fpvId) {
            held = {
              icao24: fpvId,
              follower: createAttitudeFollower({
                pitch: pitchByIcao.get(fpvId) ?? 0,
                bank: bankByIcao.get(fpvId) ?? 0,
              }),
              at: now,
            };
            fpvAttitudeRef.current = held;
          }
          stepAttitude(
            held.follower,
            attitudeForMotion(fpvRates),
            now - held.at,
          );
          held.at = now;
          pitchByIcao.set(fpvId, held.follower.pitch);
          bankByIcao.set(fpvId, held.follower.bank);
        } else if (!fpvId) {
          fpvAttitudeRef.current = null;
        }

        const frameLayers: Layer[] = [];

        // Every aircraft's drawn size, shared by models, icons, shadows, and
        // trail heads so they agree. 3D models are drawn at their height,
        // where perspective would enlarge them, so that enlargement is
        // measured and divided back out.
        const aircraftSizes = aircraftSizesRef.current;
        if (trafficDue) aircraftSizes.clear();
        let project: ((position: [number, number, number]) => number[]) | null =
          null;
        const bearing = map?.getBearing() ?? 0;
        // The follow camera sits close behind its aircraft, whose own ground
        // point is then behind the camera, so sizes are measured against the
        // map's centre instead (altitudeMagnification).
        let groundReference: [number, number] | undefined;
        if (use3DRef.current && map) {
          const canvas = map.getCanvas();
          const center = map.getCenter();
          if (fpvId) groundReference = [center.lng, center.lat];
          const viewport = new WebMercatorViewport({
            width: canvas.clientWidth,
            height: canvas.clientHeight,
            longitude: center.lng,
            latitude: center.lat,
            zoom: currentZoom,
            pitch: map.getPitch(),
            bearing,
            padding: map.getPadding(),
          });
          project = (position) => viewport.project(position);
        }
        const tailOf = (flight: FlightState, model: boolean) => {
          const tail = aircraftTail(flight, model);
          return { tailShare: tail.share, tailRise: tail.rise };
        };
        const magnificationOf = (flight: FlightState) =>
          project
            ? altitudeMagnification(
                project,
                flight.longitude!,
                flight.latitude!,
                aircraftElevationMeters(flight.baroAltitude, altitudeMode),
                bearing,
                groundReference,
              )
            : 1;
        for (const flight of trafficDue ? visibleFlights : NO_FLIGHTS) {
          if (flight.longitude == null || flight.latitude == null) continue;
          aircraftSizes.set(flight.icao24, {
            footprintPx: aircraftFootprintPixels(
              aircraftWingspanMeters(flight),
              currentZoom,
              flight.latitude,
            ),
            magnification: magnificationOf(flight),
            ...tailOf(flight, use3DRef.current),
          });
        }
        if (
          followed &&
          map &&
          followed.longitude != null &&
          followed.latitude != null
        ) {
          const camera = cameraLngLatAltitude(map);
          aircraftSizes.set(followed.icao24, {
            footprintPx: fpvFollowedFootprintPx(
              Math.min(
                FPV_FOLLOWED_PX,
                map.getCanvas().clientWidth * FPV_FOLLOWED_WIDTH_SHARE,
              ),
              {
                lng: followed.longitude,
                lat: followed.latitude,
                elevation: aircraftElevationMeters(
                  followed.baroAltitude,
                  altitudeMode,
                ),
              },
              {
                lng: camera.lng,
                lat: camera.lat,
                altitude: camera.altitude,
              },
            ),
            magnification: magnificationOf(followed),
            ...tailOf(followed, true),
          });
        }
        const footprintOf = (flight: FlightState) =>
          aircraftSizes.get(flight.icao24)?.footprintPx ?? 20;

        const shadowLayer = (id: string, data: FlightState[], frame: number) =>
          new IconLayer<FlightState>({
            id,
            pickable: false,
            visible: true,
            data,
            opacity: globeFade,
            getPosition: (d) => [d.longitude!, d.latitude!, 0],
            getIcon: () => "aircraft",
            getSize: footprintOf,
            getColor: () => [0, 0, 0, 60],
            getAngle: (d) =>
              aircraftIconAngle(
                Number.isFinite(d.trueTrack) ? d.trueTrack! : 0,
                onSphere,
              ),
            iconAtlas: atlasUrl,
            iconMapping: AIRCRAFT_ICON_MAPPING,
            billboard: false,
            parameters: ICON_PARAMETERS,
            sizeUnits: "pixels",
            sizeScale: 1,
            updateTriggers: {
              getPosition: frame,
              getAngle: [frame, onSphere],
              getSize: frame,
            },
          });
        const trailParams = {
          aircraftSizes,
          pitchByIcao: use3DRef.current ? pitchByIcao : NO_PITCH,
          glow: true,
          zoom: currentZoom,
          trailMap: trailMapRef.current,
          selectedIcao24: selectedIcao24Ref.current,
          followIcao24: fpvId ?? followIcao24Ref.current?.toLowerCase() ?? null,
          allTraffic: showTrailsRef.current,
          trailMinutes: trailMinutesRef.current,
          ceilingMeters: trailCeilingMetersRef.current,
          thickness: trailThicknessRef.current,
          altColors,
          altitudeDisplayMode: altitudeMode,
          defaultColor: DEFAULT_COLOR,
          opacity: globeFade,
          now,
          renderTime,
        };
        const modelParams = {
          interpolatedMap: interpolatedMapRef.current,
          dataVersion: dataVersionRef.current,
          layersVisible,
          globeFade,
          onSphere,
          aircraftSizes,
          altitudeDisplayMode: altitudeMode,
          altColors,
          defaultColor: DEFAULT_COLOR,
          pitchByIcao,
          bankByIcao,
          handleHover: stableHover,
          handleClick: stableClick,
          onImagery: onImageryRef.current,
        };

        if (trafficDue) {
          traffic.builtAt = now;
          traffic.onSphere = onSphere;
          trafficFrameRef.current += 1;
          const trafficFrame = trafficFrameRef.current;
          const layers: Layer[] = [];

        if (layersVisible && showShadowsRef.current) {
          layers.push(
            shadowLayer("flight-shadows", visibleFlights, trafficFrame),
          );
        }

        if (layersVisible) {
          layers.push(
            ...buildTrailLayers({
              ...trailParams,
              flights: visibleFlights,
              cache: trailRenderCacheRef.current,
            }),
          );
        }

        // Selection pulse layers (halo + rings) - skip entirely when
        // nothing is selected and no fade-out is in progress. Saves
        // constructing 4 IconLayer objects + deck.gl diffing per frame.
        if (
          layersVisible &&
          !fpvId &&
          (selectedIcao24Ref.current || prevSelectedRef.current)
        ) {
          const pulseResult = buildSelectionPulseLayers({
            selectionChangeTime: selectionChangeTimeRef.current,
            selectedId: selectedIcao24Ref.current,
            prevId: prevSelectedRef.current,
            interpolated,
            interpolatedMap: interpolatedMapRef.current,
            elapsed,
            globeFade,
            currentZoom,
            altitudeDisplayMode: altitudeMode,
            haloUrl,
            ringUrl,
            layersVisible,
          });
          layers.push(...pulseResult.layers);
          if (pulseResult.shouldClearPrev) {
            prevSelectedRef.current = null;
          }
        }

        if (!layersVisible) {
          // Native MapLibre globe layers own low-zoom rendering. Leaving the
          // Deck layer list empty releases its per-layer buffers and work.
        } else if (use3DRef.current) {
          // 3D: one ScenegraphLayer per model type
          layers.push(
            ...buildAircraftModelLayers({
              ...modelParams,
              rawFlights: modelFlights,
              frameCounter: trafficFrame,
            }),
          );
        } else {
          const onImageryNow = onImageryRef.current;
          // Over aerial imagery, a dark outline of each aircraft goes first.
          if (onImageryNow) {
            layers.push(
              new IconLayer<FlightState>({
                id: "flight-aircraft-2d-outline",
                pickable: false,
                visible: true,
                data: visibleFlights,
                opacity: globeFade,
                getPosition: (d) => [
                  d.longitude!,
                  d.latitude!,
                  aircraftElevationMeters(d.baroAltitude, altitudeMode),
                ],
                getIcon: () => "aircraft-outline",
                getSize: (d) => footprintOf(d) * OUTLINE_ICON_SCALE,
                getColor: () => AIRCRAFT_OUTLINE_COLOR,
                getAngle: (d) =>
                  aircraftIconAngle(
                    Number.isFinite(d.trueTrack) ? d.trueTrack! : 0,
                    onSphere,
                  ),
                iconAtlas: atlasUrl,
                iconMapping: AIRCRAFT_ICON_MAPPING,
                billboard: false,
                parameters: ICON_PARAMETERS,
                sizeUnits: "pixels",
                sizeScale: 1,
                updateTriggers: {
                  getPosition: [trafficFrame, altitudeMode],
                  getAngle: [trafficFrame, onSphere],
                  getSize: trafficFrame,
                },
              }),
            );
          }
          // 2D: single IconLayer using the sprite atlas (much cheaper GPU-wise)
          layers.push(
            new IconLayer<FlightState>({
              id: "flight-aircraft-2d",
              pickable: true,
              visible: true,
              data: visibleFlights,
              opacity: globeFade,
              getPosition: (d) => [
                d.longitude!,
                d.latitude!,
                aircraftElevationMeters(d.baroAltitude, altitudeMode),
              ],
              getIcon: () => "aircraft",
              getSize: footprintOf,
              getColor: (d) => {
                const base = altColors
                  ? altitudeToColor(d.baroAltitude)
                  : DEFAULT_COLOR;
                const color = aircraftColor(base, d);
                // Solid over imagery, which would show through.
                return onImageryNow
                  ? [color[0], color[1], color[2], 255]
                  : color;
              },
              getAngle: (d) =>
                aircraftIconAngle(
                  Number.isFinite(d.trueTrack) ? d.trueTrack! : 0,
                  onSphere,
                ),
              iconAtlas: atlasUrl,
              iconMapping: AIRCRAFT_ICON_MAPPING,
              billboard: false,
              parameters: ICON_PARAMETERS,
              sizeUnits: "pixels",
              sizeScale: 1,
              onHover: stableHover,
              onClick: stableClick,
              autoHighlight: true,
              highlightColor: [255, 255, 255, 80],
              updateTriggers: {
                getPosition: [trafficFrame, altitudeMode],
                getAngle: [trafficFrame, onSphere],
                getSize: trafficFrame,
                getColor: [
                  dataVersionRef.current,
                  altColors,
                  altitudeThemeKey(),
                  onImageryNow,
                ],
              },
            }),
          );
        }

          traffic.layers = layers;
        }
        frameLayers.push(...traffic.layers);

        if (followed && layersVisible) {
          const frame = visualFrameRef.current;
          if (showShadowsRef.current) {
            frameLayers.push(
              shadowLayer("flight-shadow-followed", [followed], frame),
            );
          }
          frameLayers.push(
            ...buildTrailLayers({
              ...trailParams,
              flights: [followed],
              cache: followedTrailCacheRef.current,
              idSuffix: "followed",
              // On the flat map the trail is drawn from the aircraft, as
              // the aircraft itself is (buildFollowedAircraftLayer).
              origin:
                !onSphere &&
                followed.longitude != null &&
                followed.latitude != null
                  ? [followed.longitude, followed.latitude]
                  : null,
            }),
          );
          frameLayers.push(
            ...buildFollowedAircraftLayer(followed, {
              ...modelParams,
              frameCounter: frame,
            }),
          );
        }

        overlay.setProps({
          layers: frameLayers,
          ...overlayViewProps(map!, {
            firstPerson: fpvId != null,
            zoom: currentZoom,
          }),
        });
        // deck takes its camera from the map's render, so after a camera
        // move the map renders now, and deck with it, rather than on the
        // map's next frame with deck drawn here against the old camera.
        // deck only takes new layers in its own frame, so they are applied
        // first: the map's render then draws them, once.
        if (fpvCameraMoved && map) {
          deckOf(overlay)?.layerManager?.updateLayers();
          map.redraw();
        }
        drawDeckFrame(overlay);

        const selectionAnimating =
          (selectedIcao24Ref.current != null || prevSelectedRef.current != null) &&
          now - selectionChangeTimeRef.current < SELECTION_FADE_MS;
        continueAnimating =
          layersVisible &&
          (currentFlights.length > 0 ||
            fpvId != null ||
            selectionAnimating ||
            appearing);
        if (continueAnimating) scheduleFrame();
      } catch (err) {
        continueAnimating = false;
        if (process.env.NODE_ENV === "development") {
          console.error("[aeris] FlightLayers render error:", err);
        }
      }
    }

    requestRender();
    return () => {
      requestRenderRef.current = () => {};
      if (animFrameRef.current !== 0) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = 0;
      }
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", markPageInactive);
      window.removeEventListener("pageshow", handlePageResume);
      document.removeEventListener("freeze", markPageInactive);
      document.removeEventListener("resume", handlePageResume);
      map?.off("move", onCameraMove);
      map?.off("mousemove", onMouseMove);
      if (pickFrameId !== 0) cancelAnimationFrame(pickFrameId);
      map?.off("style.load", requestRender);
    };
  }, [atlasUrl, haloUrl, ringUrl, stableHover, stableClick, map]);

  return null;
}
