import type { MutableRefObject } from "react";
import { type MapLibreOverlay } from "@deck.gl/maplibre";
import { type PickingInfo } from "@deck.gl/core";
import type { FlightState } from "@/lib/opensky";
import type { AltitudeDisplayMode } from "@/lib/altitude-display-mode";
import type { TrailTrack } from "@/lib/trails/types";

// ── Overlay type augmentation ──────────────────────────────────────────

export type DeckGLOverlay = MapLibreOverlay & {
  pickObject?(opts: {
    x: number;
    y: number;
    radius: number;
  }): PickingInfo | null;
};

// ── Animation & rendering constants ────────────────────────────────────

export const DEFAULT_ANIM_DURATION_MS = 4_500;
export const MIN_ANIM_DURATION_MS = 1_000;
export const MAX_ANIM_DURATION_MS = 30_000;
export const TRACK_DAMPING = 0.18;
export const AIRCRAFT_PICK_RADIUS_PX = 14;
export const SELECTION_FADE_MS = 600;
/** Traffic fades in over this long when it first appears. */
export const APPEAR_MS = 500;
/** Leaving first person, its aircraft eases back onto the map over this long. */
export const FPV_EXIT_MS = 12_000;

// On the globe, the whole earth in view is drawn as light dots by the map
// itself; from about zoom 3.5, with a region in view, deck draws aircraft
// and trails on the sphere. The two cross-fade over half a zoom level.
export const GLOBE_SWITCH_ZOOM = 3.5;
export const GLOBE_FADE_ZOOM_FLOOR = GLOBE_SWITCH_ZOOM - 0.25;
export const GLOBE_FADE_ZOOM_CEIL = GLOBE_SWITCH_ZOOM + 0.25;
export const GLOBE_NATIVE_ZOOM_CEIL = GLOBE_FADE_ZOOM_CEIL;

// LOD: switch between 3D ScenegraphLayers and 2D IconLayer.
// Uses hysteresis to avoid flickering when hovering near the boundary.
// Zoom in past LOD_3D_ZOOM_IN → 3D models; zoom out past LOD_3D_ZOOM_OUT → 2D icons.
export const LOD_3D_ZOOM_IN = 6.0;
export const LOD_3D_ZOOM_OUT = 5.0;

// GeoJSON globe dot layer timing
export const GEOJSON_THROTTLE_MS = 1500;
export const GEOJSON_DEBOUNCE_MS = 0;

// ── Shared types ───────────────────────────────────────────────────────

export type Snapshot = {
  lng: number;
  lat: number;
  alt: number;
  /** The track, eased a little towards each report so it doesn't twitch. */
  track: number;
  /**
   * The track as last reported, not eased. In a fast turn the eased track
   * lags far behind, so this is what a move is checked against.
   */
  reportedTrack?: number;
  /**
   * Which way the aircraft pointed when this snapshot began a move, so its
   * nose turns on from there; unset for a fresh or teleported aircraft.
   */
  heading?: number;
  /**
   * False when no track has been reported yet, so `track` is a placeholder
   * and the nose takes the direction of travel instead of pointing north.
   */
  trackKnown?: boolean;
  /**
   * True when the reported track is noise, as a hovering aircraft's is:
   * with no move to follow, the nose then holds the eased track rather
   * than each report (see isTrackNoisy).
   */
  trackNoisy?: boolean;
};

export type FlightLayerProps = {
  flights: FlightState[];
  trails: TrailTrack[];
  onClick: (info: PickingInfo<FlightState> | null) => void;
  selectedIcao24: string | null;
  showTrails: boolean;
  trailThickness: number;
  trailMinutes: number;
  /** Aircraft flying above this many metres get no trail; null for none. */
  trailCeilingMeters: number | null;
  showShadows: boolean;
  showAltitudeColors: boolean;
  altitudeDisplayMode: AltitudeDisplayMode;
  globeMode?: boolean;
  fpvIcao24?: string | null;
  /**
   * Written every frame with where the first person aircraft is drawn, so
   * the camera can follow it exactly; null while it is not drawn.
   */
  fpvDrawnRef?: MutableRefObject<FpvDrawnPosition | null>;
  /**
   * Set by the first person camera. The layers call it each time they
   * place the aircraft, before they draw, so the aircraft and the camera
   * reach the screen together.
   */
  fpvCameraRef?: MutableRefObject<MoveCamera | null>;
  /** The followed aircraft, whose drawn position is shared like FPV's. */
  followIcao24?: string | null;
  followDrawnRef?: MutableRefObject<FpvDrawnPosition | null>;
  /** Whether the map is dark, for the colour of lines drawn on it. */
  isDark?: boolean;
  /**
   * Whether the map is aerial imagery, which swallows an aircraft's colour:
   * there aircraft are drawn solid, with a dark outline.
   */
  onImagery?: boolean;
};

/**
 * Moves a camera to where its aircraft is drawn now, at this frame time,
 * and says whether it moved.
 */
export type MoveCamera = (frameTime: number) => boolean;

/** Where the first person aircraft is drawn this frame. */
export type FpvDrawnPosition = {
  lng: number;
  lat: number;
  /** Metres above the map. */
  elevation: number;
  /** Degrees, or null until a track is known. */
  track: number | null;
};
