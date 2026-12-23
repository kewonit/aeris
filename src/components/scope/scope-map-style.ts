import type {
  FilterSpecification,
  LayerSpecification,
  LineLayerSpecification,
  StyleSpecification,
  SymbolLayerSpecification,
} from "maplibre-gl";
import { UNDISPUTED_BORDERS } from "@/components/atc/tower-map-style";
import { RANGE_MIN } from "@/lib/scope/settings";
import type {
  ScopeColorKey,
  ScopeLabelPoint,
  ScopeMapToggles,
  ScopePalette,
  ScopePresetId,
  ScopeSettings,
  ScopeSymbolKind,
} from "@/lib/scope/types";

// The scope's video map as MapLibre layers: what each one draws, from
// which source, in which palette colour, and in what order. MapLibre paint
// can't read CSS variables, so colours come in from the palette.

/* ── Limits ────────────────────────────────────────────────────────────── */

/** The longest range the map zooms out to. */
export const SCOPE_MAX_RANGE_NM = 250;
/** The shortest range a wheel or pinch can reach: the RANGE control's own floor. */
export const SCOPE_MIN_RANGE_NM = RANGE_MIN;
/** How far the centre can be dragged from the airport. */
export const SCOPE_PAN_LIMIT_NM = 300;
/** Range rings stop here. */
export const SCOPE_RING_MAX_NM = 250;
/** A range prop this close to the map's own range is the same range. */
export const SCOPE_RANGE_TOLERANCE = 0.005;

/* ── Sources ───────────────────────────────────────────────────────────── */

export const SCOPE_SOURCES = {
  /** CARTO's OpenStreetMap vector tiles: coastline, lakes, borders. */
  carto: "scope-carto",
  /** The same tiles, never closer than a region's: the controller looks' simple outline. */
  cartoFar: "scope-carto-far",
  /** Further out still, for lakes: only the great ones are left. */
  cartoLakes: "scope-carto-lakes",
  /** India's borders and the world's disputed lines (see tower-map-style.ts). */
  bordersIn: "scope-borders-in",
  /** OpenAIP airspace through /api/airspace-tiles. */
  airspace: "scope-airspace",
  /** RainViewer precipitation through /api/weather-tiles. */
  wx: "scope-wx",
  airways: "scope-airways",
  rings: "scope-rings",
  centrelines: "scope-centrelines",
  runways: "scope-runways",
  points: "scope-points",
} as const;

export type ScopeSourceId = (typeof SCOPE_SOURCES)[keyof typeof SCOPE_SOURCES];

/** The GeoJSON sources filled from the video map, added empty on load. */
export const SCOPE_DATA_SOURCES: readonly ScopeSourceId[] = [
  SCOPE_SOURCES.airways,
  SCOPE_SOURCES.rings,
  SCOPE_SOURCES.centrelines,
  SCOPE_SOURCES.runways,
  SCOPE_SOURCES.points,
];

/** CARTO's dark style, read only for the address of its vector tiles. */
export const SCOPE_CARTO_STYLE_URL =
  "https://basemaps.cartocdn.com/gl/dark-matter-nolabels-gl-style/style.json";
/** Coastlines need no finer tiles than this; MapLibre over-zooms them. */
export const SCOPE_CARTO_MAX_ZOOM = 10;
/**
 * A controller's map has a shore drawn in a few straight strokes, not
 * every creek and pier: tiles from this far out are already simplified so.
 */
export const SCOPE_OUTLINE_MAX_ZOOM = 7;
export const SCOPE_LAKES_MAX_ZOOM = 6;

export const SCOPE_AIRSPACE_MIN_ZOOM = 4;
export const SCOPE_AIRSPACE_MAX_ZOOM = 14;

/* ── The empty style ───────────────────────────────────────────────────── */

/** Glass of one colour and nothing else: no glyphs or sprite to fetch. */
export function scopeBlankStyle(background: string): StyleSpecification {
  return {
    version: 8,
    projection: { type: "mercator" },
    sources: {},
    layers: [{ id: "scope-glass", type: "background", paint: { "background-color": background } }],
  };
}

/* ── Symbols ───────────────────────────────────────────────────────────── */

const SYMBOL_GROUP: Record<ScopeSymbolKind, "navaid" | "fix" | "airport"> = {
  vor: "navaid",
  vordme: "navaid",
  vortac: "navaid",
  tacan: "navaid",
  ndb: "navaid",
  ndbdme: "navaid",
  dme: "navaid",
  fix: "fix",
  rnav: "fix",
  airport: "airport",
};

/** Every symbol the video map draws, one SDF icon each. */
export const SCOPE_SYMBOL_KINDS = Object.keys(SYMBOL_GROUP) as ScopeSymbolKind[];
const NAVAID_KINDS = SCOPE_SYMBOL_KINDS.filter((k) => SYMBOL_GROUP[k] === "navaid");
const FIX_KINDS = SCOPE_SYMBOL_KINDS.filter((k) => SYMBOL_GROUP[k] === "fix");

/* ── Layers, bottom to top ─────────────────────────────────────────────── */

export const SCOPE_LAYER_IDS = [
  "scope-glass",
  "scope-sea",
  "scope-wx",
  "scope-coast",
  "scope-water",
  "scope-border",
  "scope-border-in",
  "scope-airspace-sua",
  "scope-airspace",
  "scope-airways",
  "scope-rings",
  "scope-centrelines",
  "scope-runways-other",
  "scope-runways",
  "scope-airports",
  "scope-fixes",
  "scope-navaids",
] as const;

export type ScopeLayerId = (typeof SCOPE_LAYER_IDS)[number];

type LineDef = {
  type: "line";
  source: ScopeSourceId;
  sourceLayer?: string;
  filter?: FilterSpecification;
  minzoom?: number;
  color: ScopeColorKey;
  width: number;
  dash?: number[];
  cap?: "butt";
};
type SymbolDef = {
  type: "symbol";
  source: ScopeSourceId;
  filter: FilterSpecification;
  minzoom?: number;
  color: ScopeColorKey;
};
type LayerDef =
  | { type: "background"; color: ScopeColorKey }
  | { type: "fill"; source: ScopeSourceId; sourceLayer: string; filter: FilterSpecification; color: ScopeColorKey }
  | { type: "raster"; source: ScopeSourceId }
  | LineDef
  | SymbolDef;

const POLYGONS: FilterSpecification = ["==", ["geometry-type"], "Polygon"];
const BORDER_DASH = [8, 3, 2, 3];

/** The highest fix tier shown at a range: approach fixes only close in. */
export function fixTierForRange(rangeNm: number): 0 | 1 | 2 {
  if (rangeNm > 60) return 0;
  if (rangeNm > 20) return 1;
  return 2;
}

export function scopeFixFilter(maxTier: number): FilterSpecification {
  return [
    "all",
    ["in", ["get", "kind"], ["literal", FIX_KINDS]],
    ["<=", ["get", "tier"], maxTier],
  ];
}

const LAYERS: Record<ScopeLayerId, LayerDef> = {
  "scope-glass": { type: "background", color: "background" },
  "scope-sea": {
    type: "fill",
    source: SCOPE_SOURCES.carto,
    sourceLayer: "water",
    filter: POLYGONS,
    color: "water",
  },
  "scope-wx": { type: "raster", source: SCOPE_SOURCES.wx },
  "scope-coast": {
    type: "line",
    source: SCOPE_SOURCES.cartoFar,
    sourceLayer: "earth",
    filter: POLYGONS,
    minzoom: 0,
    color: "mapDim",
    width: 1,
  },
  "scope-water": {
    type: "line",
    source: SCOPE_SOURCES.cartoLakes,
    sourceLayer: "water",
    // Lakes and reservoirs; the sea is the coastline already.
    filter: [
      "all",
      ["==", ["geometry-type"], "Polygon"],
      ["in", ["get", "kind"], ["literal", ["lake", "water"]]],
      [
        "!",
        [
          "in",
          ["coalesce", ["get", "kind_detail"], ""],
          ["literal", ["stream", "canal", "drain", "ditch"]],
        ],
      ],
    ],
    minzoom: 6,
    color: "mapDim",
    width: 0.75,
  },
  "scope-border": {
    type: "line",
    source: SCOPE_SOURCES.cartoFar,
    sourceLayer: "boundaries",
    // Countries only, with the same border policy as /atc.
    filter: ["all", ["==", ["get", "kind_detail"], 2], UNDISPUTED_BORDERS],
    minzoom: 0,
    color: "mapDim",
    width: 1,
    dash: BORDER_DASH,
  },
  "scope-border-in": {
    type: "line",
    source: SCOPE_SOURCES.bordersIn,
    minzoom: 0,
    color: "mapDim",
    width: 1,
    dash: BORDER_DASH,
  },
  "scope-airspace-sua": {
    type: "line",
    source: SCOPE_SOURCES.airspace,
    sourceLayer: "airspaces",
    filter: ["match", ["get", "type"], ["restricted", "danger", "prohibited"], true, false],
    minzoom: 5,
    color: "mapDim",
    width: 1,
  },
  "scope-airspace": {
    type: "line",
    source: SCOPE_SOURCES.airspace,
    sourceLayer: "airspaces",
    filter: [
      "any",
      ["match", ["get", "type"], ["ctr", "tma", "cta"], true, false],
      [
        "all",
        ["==", ["get", "type"], "other"],
        ["match", ["get", "icao_class"], ["a", "b", "c", "d"], true, false],
      ],
    ],
    minzoom: 5,
    color: "map",
    width: 1,
    dash: [6, 3],
  },
  // High and low airways draw alike.
  "scope-airways": { type: "line", source: SCOPE_SOURCES.airways, color: "airway", width: 1 },
  "scope-rings": { type: "line", source: SCOPE_SOURCES.rings, color: "ring", width: 1 },
  "scope-centrelines": { type: "line", source: SCOPE_SOURCES.centrelines, color: "map", width: 1 },
  "scope-runways-other": {
    type: "line",
    source: SCOPE_SOURCES.runways,
    filter: ["!=", ["get", "home"], true],
    minzoom: 7,
    color: "map",
    width: 1.5,
  },
  "scope-runways": {
    type: "line",
    source: SCOPE_SOURCES.runways,
    filter: ["==", ["get", "home"], true],
    color: "map",
    width: 2,
    cap: "butt",
  },
  "scope-airports": {
    type: "symbol",
    source: SCOPE_SOURCES.points,
    filter: ["==", ["get", "kind"], "airport"],
    minzoom: 6,
    color: "symbol",
  },
  // The tier part of this filter follows the range (scopeFixFilter).
  "scope-fixes": {
    type: "symbol",
    source: SCOPE_SOURCES.points,
    filter: scopeFixFilter(2),
    color: "symbol",
  },
  "scope-navaids": {
    type: "symbol",
    source: SCOPE_SOURCES.points,
    filter: ["in", ["get", "kind"], ["literal", NAVAID_KINDS]],
    color: "symbol",
  },
};

/**
 * The plain view's map is the main map's: land and water filled, with no
 * outlines, and this airport's runways the only lines a visitor needs.
 */
const PLAIN_LOOK: Partial<Record<ScopeLayerId, { color?: ScopeColorKey; width?: number }>> = {
  "scope-runways": { width: 3 },
  "scope-runways-other": { color: "symbol", width: 1.5 },
};

/** The controller looks outline the land; the plain one fills the water instead. */
const PLAIN_HIDDEN: ReadonlySet<ScopeLayerId> = new Set([
  "scope-coast",
  "scope-water",
  "scope-border",
  "scope-border-in",
  "scope-centrelines",
  "scope-airports",
]);
const PLAIN_ONLY: ReadonlySet<ScopeLayerId> = new Set(["scope-sea"]);

function layerColor(id: ScopeLayerId, preset: ScopePresetId | undefined): ScopeColorKey | null {
  const def = LAYERS[id];
  if (def.type === "raster") return null;
  return (preset === "plain" ? PLAIN_LOOK[id]?.color : undefined) ?? def.color;
}

function lineWidth(id: ScopeLayerId, def: LineDef, preset: ScopePresetId | undefined): number {
  return (preset === "plain" ? PLAIN_LOOK[id]?.width : undefined) ?? def.width;
}

/** Airport symbols, and so their labels, appear from this zoom. */
export const SCOPE_AIRPORT_MIN_ZOOM = 6;

/** The source a layer draws from; the glass has none. */
export function scopeLayerSource(id: ScopeLayerId): ScopeSourceId | null {
  const def = LAYERS[id];
  return "source" in def ? def.source : null;
}

export function scopeLayersForSource(source: ScopeSourceId): ScopeLayerId[] {
  return SCOPE_LAYER_IDS.filter((id) => scopeLayerSource(id) === source);
}

/** The layer a late-added one goes under: the next one up that is on the map. */
export function scopeBeforeId(
  id: ScopeLayerId,
  has: (layerId: string) => boolean,
): ScopeLayerId | undefined {
  const start = SCOPE_LAYER_IDS.indexOf(id);
  return SCOPE_LAYER_IDS.slice(start + 1).find((next) => has(next));
}

/* ── Toggles ───────────────────────────────────────────────────────────── */

export type ScopeLayerToggles = Pick<
  ScopeMapToggles,
  "geo" | "rwy" | "fix" | "nav" | "awy" | "airspace" | "labels"
> & {
  /** Range rings: spacing above zero. */
  rings: boolean;
  wx: boolean;
};

/** The layers each MAPS toggle shows and hides. */
export const SCOPE_LAYER_GROUPS: Readonly<
  Record<Exclude<keyof ScopeLayerToggles, "labels">, readonly ScopeLayerId[]>
> = {
  geo: ["scope-sea", "scope-coast", "scope-water", "scope-border", "scope-border-in"],
  rwy: ["scope-runways", "scope-runways-other", "scope-centrelines", "scope-airports"],
  fix: ["scope-fixes"],
  nav: ["scope-navaids"],
  awy: ["scope-airways"],
  airspace: ["scope-airspace-sua", "scope-airspace"],
  rings: ["scope-rings"],
  wx: ["scope-wx"],
};

/**
 * Whether each layer is shown; the glass always is. The plain view draws
 * other airports only when it is asked to name them.
 */
export function scopeLayerVisibility(
  toggles: ScopeLayerToggles,
  preset?: ScopePresetId,
): Record<ScopeLayerId, boolean> {
  const out = Object.fromEntries(SCOPE_LAYER_IDS.map((id) => [id, true])) as Record<
    ScopeLayerId,
    boolean
  >;
  for (const [group, ids] of Object.entries(SCOPE_LAYER_GROUPS)) {
    for (const id of ids) out[id] = toggles[group as keyof ScopeLayerToggles];
  }
  const plain = preset === "plain";
  for (const id of plain ? PLAIN_HIDDEN : PLAIN_ONLY) out[id] = false;
  if (plain) out["scope-runways-other"] = toggles.rwy && toggles.labels;
  return out;
}

/* ── Specs and paint ───────────────────────────────────────────────────── */

export type ScopeLayerContext = {
  palette: ScopePalette;
  toggles: ScopeLayerToggles;
  /** Weather brightness, 0–1. */
  wxOpacity: number;
  /** Highest fix tier shown now. */
  maxTier: number;
  /** The plain view draws a quieter map; the controller looks as they are. */
  preset?: ScopePresetId;
};

/** A layer's full spec, in the palette, shown or hidden as the toggles say. */
export function scopeLayer(id: ScopeLayerId, ctx: ScopeLayerContext): LayerSpecification {
  const def = LAYERS[id];
  const visibility = scopeLayerVisibility(ctx.toggles, ctx.preset)[id] ? "visible" : "none";
  const color = ctx.palette[layerColor(id, ctx.preset) ?? "map"];

  switch (def.type) {
    case "background":
      return { id, type: "background", paint: { "background-color": color } };
    case "fill":
      return {
        id,
        type: "fill",
        source: def.source,
        "source-layer": def.sourceLayer,
        filter: def.filter,
        layout: { visibility },
        paint: { "fill-color": color },
      };
    case "raster":
      return {
        id,
        type: "raster",
        source: def.source,
        layout: { visibility },
        paint: {
          "raster-opacity": Math.min(1, Math.max(0, ctx.wxOpacity)),
          // Muted and darkened, so returns sit under the map, as on a scope.
          "raster-saturation": -0.7,
          "raster-brightness-max": 0.7,
          // RainViewer's intensity bins stay crisp blocks when over-zoomed.
          "raster-resampling": "nearest",
          "raster-fade-duration": 0,
        },
      };
    case "line": {
      const spec: LineLayerSpecification = {
        id,
        type: "line",
        source: def.source,
        layout: def.cap ? { visibility, "line-cap": def.cap } : { visibility },
        paint: {
          "line-color": color,
          "line-width": lineWidth(id, def, ctx.preset),
          ...(def.dash ? { "line-dasharray": def.dash } : {}),
        },
      };
      if (def.sourceLayer) spec["source-layer"] = def.sourceLayer;
      if (def.filter) spec.filter = def.filter;
      if (def.minzoom !== undefined) spec.minzoom = def.minzoom;
      return spec;
    }
    case "symbol": {
      const spec: SymbolLayerSpecification = {
        id,
        type: "symbol",
        source: def.source,
        filter: id === "scope-fixes" ? scopeFixFilter(ctx.maxTier) : def.filter,
        layout: {
          visibility,
          "icon-image": ["get", "icon"],
          "icon-size": 1,
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
          "icon-padding": 0,
        },
        paint: { "icon-color": color },
      };
      if (def.minzoom !== undefined) spec.minzoom = def.minzoom;
      return spec;
    }
  }
}

const COLOR_PROPERTY = {
  background: "background-color",
  fill: "fill-color",
  line: "line-color",
  symbol: "icon-color",
} as const;

export type ScopeColorProperty = (typeof COLOR_PROPERTY)[keyof typeof COLOR_PROPERTY];

/** Every colour on the map, as [layer, paint property, colour], for a new palette or look. */
export function scopePaintUpdates(
  palette: ScopePalette,
  preset?: ScopePresetId,
): Array<[layerId: ScopeLayerId, property: ScopeColorProperty, value: string]> {
  const updates: Array<[ScopeLayerId, ScopeColorProperty, string]> = [];
  for (const id of SCOPE_LAYER_IDS) {
    const def = LAYERS[id];
    const key = layerColor(id, preset);
    if (def.type === "raster" || key === null) continue;
    updates.push([id, COLOR_PROPERTY[def.type], palette[key]]);
  }
  return updates;
}

/** Every line layer's width in a look, as [layer, width], for when the look changes. */
export function scopeLineWidths(preset?: ScopePresetId): Array<[layerId: ScopeLayerId, width: number]> {
  const widths: Array<[ScopeLayerId, number]> = [];
  for (const id of SCOPE_LAYER_IDS) {
    const def = LAYERS[id];
    if (def.type === "line") widths.push([id, lineWidth(id, def, preset)]);
  }
  return widths;
}

/* ── CARTO's tiles ─────────────────────────────────────────────────────── */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The vector tiles behind a MapLibre style.json: the first vector source
 * with inline https tile URLs. CARTO moves its tiles to a new dated path
 * now and then, so the scope reads them from the style instead of pinning one.
 */
export function pickVectorSource(
  styleJson: unknown,
): { tiles: string[]; minzoom: number; maxzoom: number } | null {
  if (!isRecord(styleJson) || !isRecord(styleJson.sources)) return null;
  for (const source of Object.values(styleJson.sources)) {
    if (!isRecord(source) || source.type !== "vector" || !Array.isArray(source.tiles)) continue;
    const tiles = source.tiles.filter(
      (tile): tile is string => typeof tile === "string" && tile.startsWith("https://"),
    );
    if (tiles.length === 0) continue;
    const minzoom = typeof source.minzoom === "number" && Number.isFinite(source.minzoom) ? source.minzoom : 0;
    const maxzoom = typeof source.maxzoom === "number" && Number.isFinite(source.maxzoom) ? source.maxzoom : 14;
    return { tiles, minzoom: Math.max(0, minzoom), maxzoom: Math.max(minzoom, maxzoom) };
  }
  return null;
}

/* ── Range rings ───────────────────────────────────────────────────────── */

const PLAIN_RING_STEPS = [1, 2, 5, 10, 20, 50, 100] as const;

/**
 * How far apart the range rings are and where they stop. A controller sets
 * the spacing; the plain view has two, in round numbers that fit its range,
 * enough to judge a distance by.
 */
export function scopeRings(
  settings: Pick<ScopeSettings, "range" | "ringSpacing">,
  preset: ScopePresetId,
): { spacingNm: number; maxNm: number } {
  if (preset !== "plain" || !(settings.ringSpacing > 0)) {
    return { spacingNm: settings.ringSpacing, maxNm: SCOPE_RING_MAX_NM };
  }
  const spacingNm = PLAIN_RING_STEPS.findLast((step) => step * 2 <= settings.range) ?? PLAIN_RING_STEPS[0];
  return { spacingNm, maxNm: spacingNm * 2 };
}

/* ── Camera and view helpers ───────────────────────────────────────────── */

/** A longitude moved by whole turns to lie within 180° of another. */
export function wrapLngNear(lng: number, refLng: number): number {
  return refLng + ((((lng - refLng) % 360) + 540) % 360) - 180;
}

/** Whether a centre this far from the airport counts as moved off it. */
export function scopeOffCentre(distanceNm: number, rangeNm: number): boolean {
  return distanceNm > 0.02 * rangeNm || distanceNm > 0.5;
}

export type ScopeViewBox = { west: number; south: number; east: number; north: number };

export type ScopeMapPoint = ScopeLabelPoint & { tier: number };

export type ScopeLabelFilter = {
  nav: boolean;
  fix: boolean;
  airports: boolean;
  maxTier: number;
  view: ScopeViewBox;
  /** Extra room around the view, as a fraction of its size. */
  margin: number;
};

/** The points whose symbols are drawn and fall in (or near) the view. */
export function labelPointsInView<P extends ScopeMapPoint>(
  points: readonly P[],
  filter: ScopeLabelFilter,
): P[] {
  const { view, margin } = filter;
  const midLng = (view.west + view.east) / 2;
  const halfLng = ((view.east - view.west) / 2) * (1 + 2 * margin);
  const latPad = (view.north - view.south) * margin;
  return points.filter((p) => {
    const group = SYMBOL_GROUP[p.kind];
    if (group === "navaid" && !filter.nav) return false;
    if (group === "airport" && !filter.airports) return false;
    if (group === "fix" && (!filter.fix || p.tier > filter.maxTier)) return false;
    if (p.lat < view.south - latPad || p.lat > view.north + latPad) return false;
    return Math.abs(wrapLngNear(p.lng, midLng) - midLng) <= halfLng;
  });
}
