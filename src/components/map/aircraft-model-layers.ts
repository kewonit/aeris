// ── Aircraft Model Layers ──────────────────────────────────────────────
//
// Builds one ScenegraphLayer per model type from bucketised flights.
// This keeps flight-layers.tsx slim and model logic self-contained.
//
// Performance strategy:
// 1. Bucket raw flights by model key (cached between polls via
//    bucketFlightsByModel - only recomputes when flightsRef changes).
// 2. Pass STABLE data arrays to each ScenegraphLayer (same reference
//    between animation frames) so deck.gl skips full attribute rebuild.
// 3. Use updateTriggers to selectively recompute only position & orientation
//    each frame. Color and scale are recomputed only on new data.
// 4. Layers are created for model keys that have active flights or were
//    recently active (within MODEL_DEACTIVATE_MS grace period). Truly
//    inactive models are omitted entirely to reduce overhead.
// ────────────────────────────────────────────────────────────────────────

import {
  ScenegraphLayer,
  type ScenegraphLayerProps,
} from "@deck.gl/mesh-layers";
import type { AltitudeDisplayMode } from "@/lib/altitude-display-mode";
import type { FlightState } from "@/lib/opensky";
import { altitudeThemeKey, altitudeToColor } from "@/lib/flight-utils";
import { aircraftColor, AIRCRAFT_OUTLINE_COLOR } from "./aircraft-appearance";
import { COORDINATE_SYSTEM, type PickingInfo } from "@deck.gl/core";
import {
  type AircraftModelKey,
  ALL_MODEL_KEYS,
  bucketFlightsByModel,
  type ModelDetail,
  modelNoseTurn,
  modelUrl,
  resolveModelKeyCached,
} from "./aircraft-model-mapping";
import type { AircraftScreenSize } from "./aircraft-size";
import { aircraftElevationMeters } from "./altitude-projection";
import { sphereTurn } from "./globe-frame";

// Stable empty array - same reference every frame so deck.gl skips buffer work
const EMPTY_DATA: FlightState[] = [];

// Track when each model type was last seen in flight data.
// Models not seen for MODEL_DEACTIVATE_MS are omitted from the layer array
// entirely, avoiding ScenegraphLayer constructor and deck.gl diffing overhead.
const modelLastUsed = new Map<string, number>();
const MODEL_DEACTIVATE_MS = 15_000; // 15 second grace period (covers 3+ poll cycles)
const MODEL_LAST_USED_MAX = 50; // bound the Map to prevent unbounded growth

/** Turns the glTF Y-up models upright in deck's Z-up world. */
const BASE_MODEL_ROLL = 90;
/** Yaw that points a normalised model, nose along +X, due north. */
const NORTH_YAW = 90;

/** Pixel size used until a flight's size has been measured this frame. */
const FALLBACK_FOOTPRINT_PX = 20;

const IDENTITY_MATRIX = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

type SceneNode = {
  getBounds(): number[][] | null;
  setMatrix(matrix: number[]): void;
};

/** A model's spans along X and Z, as shares of its footprint. */
export type ModelFootprint = { x: number; z: number };

const normalizedScenes = new WeakMap<SceneNode, ModelFootprint | null>();

/**
 * Centres a model on its origin, turns it about its up axis so its nose
 * points along +X, and scales its footprint, the larger of its wingspan and
 * length, to one unit. The source meshes are off-centre, in unrelated units
 * and face different ways, so without this a model sits beside its
 * position, its size depends on how the file was authored, and pitch and
 * bank tilt it about the wrong axes.
 */
export function normalizeScene(
  scene: SceneNode,
  noseTurnDegrees = 0,
): ModelFootprint | null {
  const known = normalizedScenes.get(scene);
  if (known !== undefined) return known;

  scene.setMatrix(IDENTITY_MATRIX);
  const bounds = scene.getBounds();
  let footprint: ModelFootprint | null = null;
  if (bounds) {
    const [min, max] = bounds;
    const [cx, cy, cz] = [0, 1, 2].map((axis) => (min[axis] + max[axis]) / 2);
    // Y is up in glTF, so X and Z span the footprint.
    const spanX = max[0] - min[0];
    const spanZ = max[2] - min[2];
    const extent = Math.max(spanX, spanZ);
    const scale = extent > 0 ? 1 / extent : 1;
    // Turns are whole quarter turns, so round away floating-point dust.
    const radians = (noseTurnDegrees * Math.PI) / 180;
    const cos = Math.round(Math.cos(radians) * 1e9) / 1e9;
    const sin = Math.round(Math.sin(radians) * 1e9) / 1e9;
    // Columns of scale · turn about Y · move the centre to the origin.
    scene.setMatrix([
      scale * cos, 0, -scale * sin, 0,
      0, scale, 0, 0,
      scale * sin, 0, scale * cos, 0,
      -scale * (cos * cx + sin * cz),
      -scale * cy,
      -scale * (cos * cz - sin * cx),
      1,
    ]);
    footprint = {
      x: (Math.abs(cos) * spanX + Math.abs(sin) * spanZ) * scale,
      z: (Math.abs(sin) * spanX + Math.abs(cos) * spanZ) * scale,
    };
  }
  normalizedScenes.set(scene, footprint);
  return footprint;
}

/**
 * deck's [pitch, yaw, roll] for a normalised model. deck turns by roll,
 * then pitch, then yaw, each about a fixed axis; with the nose along +X
 * that is heading, then pitch, then bank in the aircraft's own frame.
 * Negative pitch raises the nose and positive bank lowers the right wing.
 * On the sphere, deck turns every model a further half turn, which the
 * yaw turns back.
 */
export function aircraftOrientation(
  track: number,
  pitch: number,
  bank: number,
  onSphere = false,
): [number, number, number] {
  return [
    pitch,
    NORTH_YAW - track + sphereTurn(onSphere),
    BASE_MODEL_ROLL + bank,
  ];
}

type GetScene = NonNullable<ScenegraphLayerProps<FlightState>["getScene"]>;

const sceneLoaders = new Map<string, GetScene>();

/** Models whose detailed version has loaded, so first person can show it. */
const detailLoaded = new Set<AircraftModelKey>();

/** deck's default scene choice, normalised. */
function sceneLoaderFor(
  key: AircraftModelKey,
  detail: ModelDetail = "map",
): GetScene {
  const id = `${key}:${detail}`;
  let loader = sceneLoaders.get(id);
  if (!loader) {
    loader = (scenegraph) => {
      // While the model is still loading deck passes null, and expects it
      // back untouched; anything else is logged as an invalid scenegraph.
      if (!scenegraph?.scenes) return scenegraph;
      const scene =
        typeof scenegraph.scene === "object"
          ? scenegraph.scene
          : scenegraph.scenes[scenegraph.scene || 0];
      if (scene) {
        normalizeScene(scene, modelNoseTurn(key));
        if (detail === "detail") detailLoaded.add(key);
      }
      return scene;
    };
    sceneLoaders.set(id, loader);
  }
  return loader;
}

// ── Types ──────────────────────────────────────────────────────────────

export interface AircraftLayerParams {
  /** Raw flights (flightsRef.current) - stable between polls. Used for bucketing. */
  rawFlights: FlightState[];
  /** Interpolated flight map (icao24 → interpolated FlightState). Updated every frame. */
  interpolatedMap: Map<string, FlightState>;
  /** Animation frame counter - increments every rAF. Drives position/orientation updates. */
  frameCounter: number;
  /** Data version - increments on new poll data. Triggers color/scale recomputation. */
  dataVersion: number;
  layersVisible: boolean;
  globeFade: number;
  /** Whether deck draws this frame on the globe as a sphere. */
  onSphere: boolean;
  /** Each aircraft's drawn size this frame, keyed by icao24. */
  aircraftSizes: Map<string, AircraftScreenSize>;
  altitudeDisplayMode: AltitudeDisplayMode;
  altColors: boolean;
  defaultColor: [number, number, number, number];
  pitchByIcao: Map<string, number>;
  bankByIcao: Map<string, number>;
  handleHover: (info: PickingInfo<FlightState>) => void;
  handleClick: (info: PickingInfo<FlightState>) => void;
  /**
   * Over aerial imagery the traffic is drawn solid, each aircraft over a
   * dark outline of its own shape, so its colour reads against the ground.
   */
  onImagery?: boolean;
}

/** How far the outline reaches past the aircraft, in pixels. */
const OUTLINE_PX = 2;
/** Drawn behind the aircraft without hiding them: it writes no depth. */
const OUTLINE_PARAMETERS = { depthWriteEnabled: false } as const;

// ── Builder ────────────────────────────────────────────────────────────

/**
 * Returns an array of ScenegraphLayers - one per model key.
 *
 * Key optimization: `data` uses the CACHED bucket arrays (stable reference
 * between animation frames). Accessors look up interpolated positions from
 * the `interpolatedMap`. `updateTriggers` selectively recompute:
 *   - getPosition / getOrientation: every frame (via frameCounter)
 *   - getColor: only on new data (via dataVersion)
 *
 * This eliminates per-frame color/scale attribute recomputation for all
 * 14 layers and massively reduces GC pressure from array allocations.
 */
export function buildAircraftModelLayers(
  params: AircraftLayerParams,
): ScenegraphLayer<FlightState>[] {
  const { rawFlights } = params;

  // Cached bucketing - only recomputes when rawFlights reference changes
  const buckets = bucketFlightsByModel(rawFlights);
  const now = performance.now();

  // Only build layers for models that have data or are within the grace
  // period. Truly inactive models (no data AND expired) are skipped entirely,
  // avoiding ScenegraphLayer constructor + deck.gl diffing overhead.
  // Evict stale entries to bound memory growth over long sessions
  if (modelLastUsed.size > MODEL_LAST_USED_MAX) {
    for (const [k, ts] of modelLastUsed) {
      if (now - ts > MODEL_DEACTIVATE_MS) modelLastUsed.delete(k);
    }
  }

  const keys = ALL_MODEL_KEYS.filter((key) => {
    const hasData = (buckets.get(key)?.length ?? 0) > 0;
    if (hasData) {
      modelLastUsed.set(key, now);
      return true;
    }
    // A model never used has no layer: counting it as last used at time
    // zero kept every model's layer, and so its download, for the first
    // fifteen seconds after the page loaded.
    const lastUsed = modelLastUsed.get(key);
    return lastUsed !== undefined && now - lastUsed < MODEL_DEACTIVATE_MS;
  });
  // deck reads a layer's lighting only when it builds the model, so the
  // unshaded aircraft are layers of their own: under one id, changing the
  // map style would leave them lit for the style before.
  const kind = params.onImagery ? "flight-aircraft-imagery" : "flight-aircraft";
  const aircraft = keys.map((modelKey) =>
    modelLayer(
      `${kind}-${modelKey}`,
      modelKey,
      buckets.get(modelKey) ?? EMPTY_DATA,
      params,
      { opaque: params.onImagery === true, unshaded: params.onImagery === true },
    ),
  );
  if (!params.onImagery) return aircraft;
  // Every outline first, so none is drawn over another type's aircraft.
  const outlines = keys.map((modelKey) =>
    modelLayer(
      `flight-aircraft-${modelKey}-outline`,
      modelKey,
      buckets.get(modelKey) ?? EMPTY_DATA,
      params,
      { outline: true },
    ),
  );
  return [...outlines, ...aircraft];
}

/**
 * The first person aircraft's own layer, rebuilt every frame so that it
 * moves with the camera, while the rest of the traffic is rebuilt at the
 * overview's rate. It draws the detailed model, seen a few hundred pixels
 * across. Until that has loaded, the light model stands in, so the
 * aircraft never vanishes; the detailed layer loads meanwhile, hidden.
 *
 * It is drawn solid, and on the flat map in metres around its own
 * position. Zoomed out past 12, deck places degrees with 32-bit floats,
 * and so close to the camera that rounding moved the aircraft half a
 * pixel or so each frame, a different way each time: it shimmered.
 */
export function buildFollowedAircraftLayer(
  flight: FlightState,
  params: Omit<AircraftLayerParams, "rawFlights">,
): ScenegraphLayer<FlightState>[] {
  const key = resolveModelKeyCached(flight);
  const ready = detailLoaded.has(key);
  const anchor: [number, number] | null =
    !params.onSphere && flight.longitude != null && flight.latitude != null
      ? [flight.longitude, flight.latitude]
      : null;
  const detailed = modelLayer(
    "flight-aircraft-followed-detail",
    key,
    [flight],
    params,
    { detail: "detail", shown: ready, anchor, opaque: true },
  );
  if (ready) return [detailed];
  return [
    detailed,
    modelLayer("flight-aircraft-followed", key, [flight], params, {
      anchor,
      opaque: true,
    }),
  ];
}

type ModelLayerOptions = {
  detail?: ModelDetail;
  shown?: boolean;
  /**
   * Draw the aircraft in metres around this longitude and latitude, where
   * it is, rather than in degrees.
   */
  anchor?: [number, number] | null;
  /** Drawn solid rather than see-through like the traffic. */
  opaque?: boolean;
  /**
   * Drawn in its colour as it is, unshaded: over imagery, shading darkened
   * aircraft into the ground around them.
   */
  unshaded?: boolean;
  /**
   * The dark outline drawn behind the aircraft on imagery: the same model,
   * OUTLINE_PX wider all round, in one flat colour.
   */
  outline?: boolean;
};

function modelLayer(
  id: string,
  modelKey: AircraftModelKey,
  flights: FlightState[],
  params: Omit<AircraftLayerParams, "rawFlights">,
  {
    detail = "map",
    shown = true,
    anchor = null,
    opaque = false,
    unshaded = false,
    outline = false,
  }: ModelLayerOptions = {},
): ScenegraphLayer<FlightState> {
  const {
    interpolatedMap,
    frameCounter,
    dataVersion,
    layersVisible,
    globeFade,
    onSphere,
    aircraftSizes,
    altitudeDisplayMode,
    altColors,
    defaultColor,
    pitchByIcao,
    bankByIcao,
    handleHover,
    handleClick,
  } = params;
  const hasData = flights.length > 0;

  return new ScenegraphLayer<FlightState>({
      id,
      visible: hasData && layersVisible && shown,
      data: flights,
      opacity: globeFade,
      ...(anchor && {
        coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS,
        coordinateOrigin: [anchor[0], anchor[1], 0],
      }),
      getPosition: (d) => {
        const src = interpolatedMap.get(d.icao24) ?? d;
        const elevation = aircraftElevationMeters(
          src.baroAltitude,
          altitudeDisplayMode,
        );
        if (anchor) return [0, 0, elevation];
        return [src.longitude ?? 0, src.latitude ?? 0, elevation];
      },
      getOrientation: (d) => {
        const src = interpolatedMap.get(d.icao24) ?? d;
        return aircraftOrientation(
          Number.isFinite(src.trueTrack) ? src.trueTrack! : 0,
          pitchByIcao.get(d.icao24) ?? 0,
          bankByIcao.get(d.icao24) ?? 0,
          onSphere,
        );
      },
      getColor: (d) => {
        if (outline) return AIRCRAFT_OUTLINE_COLOR;
        const base = altColors ? altitudeToColor(d.baroAltitude) : defaultColor;
        const color = aircraftColor(base, d);
        return opaque ? [color[0], color[1], color[2], 255] : color;
      },
      scenegraph: modelUrl(modelKey, detail),
      getScene: sceneLoaderFor(modelKey, detail),
      // The normalised model is one unit wide and one unit is one pixel, so
      // the scale is the drawn width, less any perspective enlargement.
      getScale: (d) => {
        const size = aircraftSizes.get(d.icao24);
        const pixels = size
          ? size.footprintPx / size.magnification
          : FALLBACK_FOOTPRINT_PX;
        const scale = outline ? pixels + 2 * OUTLINE_PX : pixels;
        return [scale, scale, scale];
      },
      sizeScale: 1,
      sizeMinPixels: 1,
      sizeMaxPixels: 1,
      updateTriggers: {
        getPosition: [frameCounter, altitudeDisplayMode],
        getOrientation: [frameCounter, onSphere],
        getScale: frameCounter,
        getColor: [dataVersion, altColors, altitudeThemeKey(), opaque, outline],
      },
      ...(outline
        ? {
            _lighting: "flat" as const,
            pickable: false,
            parameters: OUTLINE_PARAMETERS,
          }
        : {
            _lighting: unshaded ? ("flat" as const) : ("pbr" as const),
            pickable: hasData,
            onHover: handleHover,
            onClick: handleClick,
            autoHighlight: true,
            highlightColor: [255, 255, 255, 80] as [number, number, number, number],
          }),
  });
}
