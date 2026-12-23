"use client";

import * as maplibregl from "maplibre-gl";
import { setWorkerUrl } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import { INDIA_BORDERS_PATH } from "@/components/atc/tower-map-style";
import { airspaceBoundsKey, computeAirspaceBounds } from "@/lib/airspace-style";
import {
  bearingDeg,
  destinationPoint,
  distanceNm,
  nmToDegLat,
  rangeNmToZoom,
  zoomToRangeNm,
} from "@/lib/scope/geo";
import { buildSymbolSdf, symbolIconId } from "@/lib/scope/symbols";
import type {
  ScopeAirportRef,
  ScopeMapHandle,
  ScopePalette,
  ScopePresetId,
  ScopeSettings,
  ScopeVideoMapData,
} from "@/lib/scope/types";
import {
  buildAirways,
  buildExtendedCentrelines,
  buildRangeRings,
  buildRunways,
  buildScopePoints,
  scopePointsToGeoJson,
  type ScopePoint,
} from "@/lib/scope/video-map";
import { cn } from "@/lib/utils";
import {
  fetchLatestRadarFrame,
  RADAR_REFRESH_MS,
  radarTileUrl,
  RAINVIEWER_MAX_ZOOM,
} from "@/lib/weather-radar-tiles";
import {
  fixTierForRange,
  labelPointsInView,
  pickVectorSource,
  SCOPE_AIRPORT_MIN_ZOOM,
  SCOPE_AIRSPACE_MAX_ZOOM,
  SCOPE_AIRSPACE_MIN_ZOOM,
  SCOPE_CARTO_MAX_ZOOM,
  SCOPE_LAKES_MAX_ZOOM,
  SCOPE_OUTLINE_MAX_ZOOM,
  SCOPE_CARTO_STYLE_URL,
  SCOPE_DATA_SOURCES,
  SCOPE_LAYER_IDS,
  SCOPE_MAX_RANGE_NM,
  SCOPE_MIN_RANGE_NM,
  SCOPE_PAN_LIMIT_NM,
  SCOPE_RANGE_TOLERANCE,
  SCOPE_SOURCES,
  SCOPE_SYMBOL_KINDS,
  scopeBeforeId,
  scopeBlankStyle,
  scopeFixFilter,
  scopeLayer,
  scopeLayersForSource,
  scopeLayerVisibility,
  scopeLineWidths,
  scopeOffCentre,
  scopePaintUpdates,
  scopeRings,
  wrapLngNear,
  type ScopeLayerContext,
  type ScopeSourceId,
} from "./scope-map-style";

export type ScopeMapProps = {
  airport: { lat: number; lng: number; icao: string; iata: string };
  /** The plain view draws a quieter map. */
  preset: ScopePresetId;
  /** Reads range, ringSpacing, maps, wx and brite.wx. */
  settings: ScopeSettings;
  /** Brightness already applied (scopePalette()). */
  palette: ScopePalette;
  data: ScopeVideoMapData;
  airspaceAvailable: boolean;
  onReady: (handle: ScopeMapHandle | null) => void;
  /** After a wheel or pinch zoom, rounded to 0.1 nm. */
  onRangeChange: (rangeNm: number) => void;
  onOffCentreChange: (off: boolean) => void;
  className?: string;
};

type Home = ScopeMapProps["airport"];
type GeoJsonData = Parameters<maplibregl.GeoJSONSource["setData"]>[0];

// MapLibre 6 runs its worker from a module file of its own, as on the main
// map. The scope can be the first map a visitor opens, so it sets this too.
setWorkerUrl(
  new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).toString(),
);

const EMPTY: GeoJsonData = { type: "FeatureCollection", features: [] };
/** Symbols are drawn at twice their size and shown at half, for sharp edges. */
const SYMBOL_PIXEL_RATIO = 2;
/** Labels for points just outside the view can still reach into it. */
const LABEL_MARGIN = 0.1;
/** The big neighbours' centrelines appear at this range and closer, shorter than the scope's own. */
const NEAR_RANGE_NM = 40;
const NEIGHBOUR_CENTRELINE_NM = 8;
/** A size to start from when the container has none yet. */
const FALLBACK_PX = 800;

/** The map's shorter side in CSS pixels, as MapLibre last sized it: range runs to it. */
function viewportPx(map: maplibregl.Map): number {
  const canvas = map.getCanvas();
  return Math.min(canvas.clientWidth, canvas.clientHeight);
}

function setZoomLimits(map: maplibregl.Map, lat: number, px: number): void {
  if (px <= 0) return;
  // Open the limits first, so the old and new pairs never cross.
  map.setMinZoom(null);
  map.setMaxZoom(rangeNmToZoom(SCOPE_MIN_RANGE_NM, lat, px));
  map.setMinZoom(rangeNmToZoom(SCOPE_MAX_RANGE_NM, lat, px));
}

function layerContext(
  settings: ScopeSettings,
  palette: ScopePalette,
  maxTier: number,
  preset: ScopePresetId,
): ScopeLayerContext {
  return {
    preset,
    palette,
    toggles: {
      ...settings.maps,
      rings: settings.ringSpacing > 0,
      wx: settings.wx,
    },
    wxOpacity: settings.brite.wx / 100,
    maxTier,
  };
}

/** Adds a source's layers, each in its place in the stack. */
function addSourceLayers(map: maplibregl.Map, source: ScopeSourceId, ctx: ScopeLayerContext): void {
  for (const id of scopeLayersForSource(source)) {
    if (map.getLayer(id)) continue;
    map.addLayer(scopeLayer(id, ctx), scopeBeforeId(id, (other) => !!map.getLayer(other)));
  }
}

function removeSourceAndLayers(map: maplibregl.Map, source: ScopeSourceId): void {
  for (const id of scopeLayersForSource(source)) {
    if (map.getLayer(id)) map.removeLayer(id);
  }
  if (map.getSource(source)) map.removeSource(source);
}

function setData(map: maplibregl.Map, source: ScopeSourceId, data: unknown): void {
  // Rejects only when the map is torn down mid-update.
  map
    .getSource<maplibregl.GeoJSONSource>(source)
    ?.setData(data as GeoJsonData)
    .catch(() => undefined);
}

function isHomeAirport(airport: ScopeAirportRef, home: { icao: string; iata: string }): boolean {
  const icao = home.icao.trim().toUpperCase();
  const iata = home.iata.trim().toUpperCase();
  if (icao && airport.ident.toUpperCase() === icao) return true;
  return Boolean(iata && airport.iata && airport.iata.toUpperCase() === iata);
}

/**
 * The airports drawn: the scope's own, and the large and medium ones round
 * it, or from an en-route sector's height the large ones alone. Small
 * strips, heliports and seaplane bases are noise, however many of them a
 * city has, and no facility puts them all on its map.
 */
function isDrawnAirport(
  airport: ScopeAirportRef,
  home: { icao: string; iata: string },
  preset: ScopePresetId,
): boolean {
  return airport.size <= (preset === "enroute" ? 0 : 1) || isHomeAirport(airport, home);
}

/** The centre pulled back onto the circle the scope may be dragged within, if it strayed past it. */
function clampCentre(home: Home, center: maplibregl.LngLat): maplibregl.LngLat | null {
  if (distanceNm(home.lat, home.lng, center.lat, center.lng) <= SCOPE_PAN_LIMIT_NM) return null;
  const bearing = bearingDeg(home.lat, home.lng, center.lat, center.lng);
  const [lng, lat] = destinationPoint(home.lat, home.lng, bearing, SCOPE_PAN_LIMIT_NM);
  return new maplibregl.LngLat(wrapLngNear(lng, center.lng), lat);
}

/**
 * The scope's video map: its own MapLibre map on black glass, north up and
 * flat, at the device's own pixel ratio. Targets and data blocks are drawn
 * by the canvas above it, through the handle passed to onReady.
 */
export default function ScopeMap({
  airport,
  preset,
  settings,
  palette,
  data,
  airspaceAvailable,
  onReady,
  onRangeChange,
  onOffCentreChange,
  className,
}: ScopeMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);

  const airportRef = useRef<Home>(airport);
  const settingsRef = useRef(settings);
  const paletteRef = useRef(palette);
  const presetRef = useRef(preset);
  const callbacksRef = useRef({ onReady, onRangeChange, onOffCentreChange });
  const pointsRef = useRef<readonly ScopePoint[]>([]);
  const tierRef = useRef<number>(fixTierForRange(settings.range));
  /** The range last sent up, so its echo back down doesn't move the map. */
  const reportedRef = useRef<number | null>(null);
  const offCentreRef = useRef(false);
  const airspaceKeyRef = useRef<string | null>(null);
  const wxRef = useRef<{ frame: string | null; at: number }>({ frame: null, at: 0 });

  const { lat, lng, icao, iata } = airport;
  const { range, ringSpacing, wx } = settings;
  const { geo, rwy, fix, nav, awy, airspace, labels } = settings.maps;
  const wxBrite = settings.brite.wx;
  const nearRange = range <= NEAR_RANGE_NM;
  const plain = preset === "plain";
  const { spacingNm: ringNm, maxNm: ringMaxNm } = scopeRings(settings, preset);

  useEffect(() => {
    callbacksRef.current = { onReady, onRangeChange, onOffCentreChange };
  }, [onReady, onRangeChange, onOffCentreChange]);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);
  useEffect(() => {
    paletteRef.current = palette;
  }, [palette]);
  useEffect(() => {
    presetRef.current = preset;
  }, [preset]);

  // ── The map, made once ─────────────────────────────────────────────
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const home = airportRef.current;
    let lastPx = Math.min(container.clientWidth, container.clientHeight);
    const startPx = lastPx > 0 ? lastPx : FALLBACK_PX;

    const map = new maplibregl.Map({
      container,
      style: scopeBlankStyle(paletteRef.current.background),
      center: [home.lng, home.lat],
      zoom: rangeNmToZoom(settingsRef.current.range, home.lat, startPx),
      minZoom: rangeNmToZoom(SCOPE_MAX_RANGE_NM, home.lat, startPx),
      maxZoom: rangeNmToZoom(SCOPE_MIN_RANGE_NM, home.lat, startPx),
      pitch: 0,
      bearing: 0,
      maxPitch: 0,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      keyboard: false,
      doubleClickZoom: false,
      boxZoom: false,
      // A scope changes range about its centre, not the pointer.
      scrollZoom: { around: "center" },
      touchZoomRotate: { around: "center" },
      attributionControl: false,
      fadeDuration: 0,
      renderWorldCopies: true,
      // North up and flat, and never dragged far from the airport.
      transformCameraUpdate: (next) => {
        const centre = clampCentre(airportRef.current, next.center);
        return centre
          ? { center: centre, bearing: 0, pitch: 0, roll: 0 }
          : { bearing: 0, pitch: 0, roll: 0 };
      },
    });
    map.touchZoomRotate.disableRotation();
    // The page owns the keyboard, and nothing under aria-hidden may take focus.
    map.getCanvas().tabIndex = -1;
    mapRef.current = map;

    const currentRange = (): number => {
      const px = viewportPx(map);
      return px > 0
        ? zoomToRangeNm(map.getZoom(), airportRef.current.lat, px)
        : settingsRef.current.range;
    };
    const currentContext = () =>
      layerContext(settingsRef.current, paletteRef.current, tierRef.current, presetRef.current);

    const geography = new AbortController();
    const loadGeography = async () => {
      try {
        const res = await fetch(SCOPE_CARTO_STYLE_URL, { signal: geography.signal });
        if (!res.ok) return;
        const tiles = pickVectorSource(await res.json());
        if (!tiles || geography.signal.aborted) return;
        map.addSource(SCOPE_SOURCES.carto, {
          type: "vector",
          tiles: tiles.tiles,
          minzoom: tiles.minzoom,
          maxzoom: Math.max(tiles.minzoom, Math.min(tiles.maxzoom, SCOPE_CARTO_MAX_ZOOM)),
        });
        // The same tiles from further out: the controller looks' plain outline.
        for (const [source, maxzoom] of [
          [SCOPE_SOURCES.cartoFar, SCOPE_OUTLINE_MAX_ZOOM],
          [SCOPE_SOURCES.cartoLakes, SCOPE_LAKES_MAX_ZOOM],
        ] as const) {
          map.addSource(source, {
            type: "vector",
            tiles: tiles.tiles,
            minzoom: tiles.minzoom,
            maxzoom: Math.max(tiles.minzoom, Math.min(tiles.maxzoom, maxzoom)),
          });
        }
        map.addSource(SCOPE_SOURCES.bordersIn, {
          type: "geojson",
          data: `${window.location.origin}${INDIA_BORDERS_PATH}`,
        });
        const ctx = currentContext();
        addSourceLayers(map, SCOPE_SOURCES.carto, ctx);
        addSourceLayers(map, SCOPE_SOURCES.cartoFar, ctx);
        addSourceLayers(map, SCOPE_SOURCES.cartoLakes, ctx);
        addSourceLayers(map, SCOPE_SOURCES.bordersIn, ctx);
      } catch {
        // No coastline or borders; the scope works without them.
      }
    };

    const handle: ScopeMapHandle = {
      project(pointLng, pointLat) {
        // The copy of the point nearest the centre, so the antimeridian doesn't split the scope.
        const p = map.project([wrapLngNear(pointLng, map.getCenter().lng), pointLat]);
        return { x: p.x, y: p.y };
      },
      unproject(x, y) {
        const point = map.unproject([x, y]).wrap();
        return { lng: point.lng, lat: point.lat };
      },
      onMove(listener) {
        const run = () => listener();
        map.on("move", run);
        map.on("resize", run);
        return () => {
          map.off("move", run);
          map.off("resize", run);
        };
      },
      onMoveEnd(listener) {
        const run = () => listener();
        map.on("moveend", run);
        return () => {
          map.off("moveend", run);
        };
      },
      getRangeNm: currentRange,
      getSize() {
        const canvas = map.getCanvas();
        return { width: canvas.clientWidth, height: canvas.clientHeight };
      },
      getLabelPoints() {
        const { maps } = settingsRef.current;
        const bounds = map.getBounds();
        return labelPointsInView(pointsRef.current, {
          nav: maps.nav,
          fix: maps.fix,
          airports: maps.rwy && map.getZoom() >= SCOPE_AIRPORT_MIN_ZOOM,
          maxTier: tierRef.current,
          view: {
            west: bounds.getWest(),
            south: bounds.getSouth(),
            east: bounds.getEast(),
            north: bounds.getNorth(),
          },
          margin: LABEL_MARGIN,
        });
      },
      recentre() {
        const here = airportRef.current;
        map.jumpTo({ center: [here.lng, here.lat] });
      },
      isOffCentre() {
        const here = airportRef.current;
        const centre = map.getCenter();
        return scopeOffCentre(distanceNm(here.lat, here.lng, centre.lat, centre.lng), currentRange());
      },
      panBy(dx, dy) {
        map.panBy([dx, dy], { duration: 0 });
      },
      lockPan(locked) {
        if (locked) map.dragPan.disable();
        else map.dragPan.enable();
      },
    };

    map.on("load", () => {
      for (const kind of SCOPE_SYMBOL_KINDS) {
        const id = symbolIconId(kind);
        if (map.hasImage(id)) continue;
        map.addImage(id, buildSymbolSdf(kind, SYMBOL_PIXEL_RATIO), {
          sdf: true,
          pixelRatio: SYMBOL_PIXEL_RATIO,
        });
      }
      const ctx = currentContext();
      for (const source of SCOPE_DATA_SOURCES) {
        map.addSource(source, { type: "geojson", data: EMPTY });
        addSourceLayers(map, source, ctx);
      }
      void loadGeography();
      setReady(true);
      callbacksRef.current.onReady(handle);
    });

    // A wheel or pinch sets the range; the range prop setting the zoom does not report back.
    let userZoom = false;
    map.on("zoom", (event) => {
      if (event.originalEvent) userZoom = true;
      const tier = fixTierForRange(currentRange());
      if (tier === tierRef.current) return;
      tierRef.current = tier;
      if (map.getLayer("scope-fixes")) map.setFilter("scope-fixes", scopeFixFilter(tier));
    });
    map.on("zoomend", () => {
      if (!userZoom) return;
      userZoom = false;
      const rangeNm = Math.round(currentRange() * 10) / 10;
      reportedRef.current = rangeNm;
      callbacksRef.current.onRangeChange(rangeNm);
    });
    map.on("moveend", () => {
      const off = handle.isOffCentre();
      if (off === offCentreRef.current) return;
      offCentreRef.current = off;
      callbacksRef.current.onOffCentreChange(off);
    });
    // A resized window keeps its range: the zoom follows the new size.
    map.on("resize", () => {
      const px = viewportPx(map);
      if (px <= 0) return;
      const here = airportRef.current;
      const keep =
        lastPx > 0 ? zoomToRangeNm(map.getZoom(), here.lat, lastPx) : settingsRef.current.range;
      lastPx = px;
      setZoomLimits(map, here.lat, px);
      map.jumpTo({ zoom: rangeNmToZoom(keep, here.lat, px) });
    });

    return () => {
      geography.abort();
      callbacksRef.current.onReady(null);
      setReady(false);
      mapRef.current = null;
      map.remove();
    };
  }, []);

  // ── Airport: move, don't remake ────────────────────────────────────
  useEffect(() => {
    const map = mapRef.current;
    const previous = airportRef.current;
    airportRef.current = { lat, lng, icao, iata };
    if (!map || (previous.lat === lat && previous.lng === lng)) return;
    const px = viewportPx(map);
    if (px <= 0) {
      map.jumpTo({ center: [lng, lat] });
      return;
    }
    // Same range at the new site; Mercator's scale changes with latitude.
    const keep = zoomToRangeNm(map.getZoom(), previous.lat, px);
    setZoomLimits(map, lat, px);
    map.jumpTo({ center: [lng, lat], zoom: rangeNmToZoom(keep, lat, px) });
  }, [lat, lng, icao, iata]);

  // ── Video map data ─────────────────────────────────────────────────
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    setData(
      map,
      SCOPE_SOURCES.rings,
      ringNm > 0 ? buildRangeRings({ lat, lng }, ringNm, ringMaxNm) : EMPTY,
    );
  }, [ready, lat, lng, ringNm, ringMaxNm]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const home = { icao, iata };
    const airports = data.airports.filter((a) => isDrawnAirport(a, home, preset));
    setData(map, SCOPE_SOURCES.runways, buildRunways(airports, home));
    // The home field's final approach courses always; a big neighbour's only
    // close in, and shorter. The plain view has none: their ticks read as
    // stray dashes to anyone who has not been taught them, and the arrivals
    // draw the line anyway.
    const courses = plain
      ? []
      : airports
          .filter((a) => isHomeAirport(a, home) || (nearRange && a.size === 0))
          .flatMap((a) =>
            isHomeAirport(a, home)
              ? buildExtendedCentrelines(a.runways).features
              : buildExtendedCentrelines(a.runways, { lengthNm: NEIGHBOUR_CENTRELINE_NM, tickEveryNm: 0 }).features,
          );
    setData(map, SCOPE_SOURCES.centrelines, { type: "FeatureCollection", features: courses });
  }, [ready, data.airports, icao, iata, nearRange, plain, preset]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    setData(map, SCOPE_SOURCES.airways, buildAirways(data.airways, lng));
  }, [ready, data.airways, lng]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const home = { icao, iata };
    const shown = { ...data, airports: data.airports.filter((a) => isDrawnAirport(a, home, preset)) };
    const points = buildScopePoints(shown, home);
    pointsRef.current = points;
    setData(map, SCOPE_SOURCES.points, scopePointsToGeoJson(points));
  }, [ready, data, icao, iata, preset]);

  // ── MAPS toggles ───────────────────────────────────────────────────
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const visible = scopeLayerVisibility(
      { geo, rwy, fix, nav, awy, airspace, labels, rings: ringSpacing > 0, wx },
      preset,
    );
    for (const id of SCOPE_LAYER_IDS) {
      if (id === "scope-glass" || !map.getLayer(id)) continue;
      map.setLayoutProperty(id, "visibility", visible[id] ? "visible" : "none");
    }
  }, [ready, preset, geo, rwy, fix, nav, awy, airspace, labels, ringSpacing, wx]);

  // ── Palette, brightness and look ───────────────────────────────────
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    for (const [id, property, value] of scopePaintUpdates(palette, preset)) {
      if (map.getLayer(id)) map.setPaintProperty(id, property, value);
    }
  }, [ready, palette, preset]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    for (const [id, width] of scopeLineWidths(preset)) {
      if (map.getLayer(id)) map.setPaintProperty(id, "line-width", width);
    }
  }, [ready, preset]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !map.getLayer("scope-wx")) return;
    map.setPaintProperty("scope-wx", "raster-opacity", Math.min(1, Math.max(0, wxBrite / 100)));
  }, [ready, wxBrite]);

  // ── Range from the controls ────────────────────────────────────────
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const reported = reportedRef.current;
    reportedRef.current = null;
    if (reported === range) return;
    const px = viewportPx(map);
    if (px <= 0) return;
    const here = airportRef.current;
    const current = zoomToRangeNm(map.getZoom(), here.lat, px);
    if (Math.abs(range - current) <= current * SCOPE_RANGE_TOLERANCE) return;
    map.jumpTo({ zoom: rangeNmToZoom(range, here.lat, px) });
  }, [ready, range]);

  // ── Airspace, added the first time it is asked for ─────────────────
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !airspace || !airspaceAvailable) return;
    // Tiles only near the airport: the farthest the centre can go, and a screen beyond.
    const bounds = computeAirspaceBounds({
      coordinates: [lng, lat],
      radius: nmToDegLat(SCOPE_PAN_LIMIT_NM),
    });
    const key = airspaceBoundsKey(bounds);
    if (map.getSource(SCOPE_SOURCES.airspace) && airspaceKeyRef.current === key) return;
    // A vector source's bounds are fixed, so a new site means a new source.
    removeSourceAndLayers(map, SCOPE_SOURCES.airspace);
    map.addSource(SCOPE_SOURCES.airspace, {
      type: "vector",
      // Absolute: MapLibre requests tiles from a worker, which can't resolve a relative URL.
      tiles: [`${window.location.origin}/api/airspace-tiles?z={z}&x={x}&y={y}`],
      minzoom: SCOPE_AIRSPACE_MIN_ZOOM,
      maxzoom: SCOPE_AIRSPACE_MAX_ZOOM,
      ...(bounds ? { bounds: [...bounds] as [number, number, number, number] } : {}),
    });
    addSourceLayers(
      map,
      SCOPE_SOURCES.airspace,
      layerContext(settingsRef.current, paletteRef.current, tierRef.current, presetRef.current),
    );
    airspaceKeyRef.current = key;
  }, [ready, airspace, airspaceAvailable, lat, lng]);

  // ── Weather, added when first turned on, refreshed while on ────────
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !wx) return;
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const frame = await fetchLatestRadarFrame(controller.signal);
        if (!frame || controller.signal.aborted) return;
        const previous = wxRef.current.frame;
        wxRef.current = { frame, at: Date.now() };
        const tiles = [radarTileUrl(frame)];
        const source = map.getSource<maplibregl.RasterTileSource>(SCOPE_SOURCES.wx);
        if (source) {
          if (frame !== previous) source.setTiles(tiles);
          return;
        }
        map.addSource(SCOPE_SOURCES.wx, {
          type: "raster",
          tiles,
          tileSize: 256,
          maxzoom: RAINVIEWER_MAX_ZOOM,
        });
        addSourceLayers(
          map,
          SCOPE_SOURCES.wx,
          layerContext(settingsRef.current, paletteRef.current, tierRef.current, presetRef.current),
        );
      } catch {
        // Aborted, or RainViewer unreachable: the next refresh tries again.
      }
    };
    const stale = Date.now() - wxRef.current.at >= RADAR_REFRESH_MS;
    if (stale || !map.getSource(SCOPE_SOURCES.wx)) void refresh();
    const timer = setInterval(() => void refresh(), RADAR_REFRESH_MS);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [ready, wx]);

  return <div ref={containerRef} className={cn("size-full", className)} aria-hidden="true" />;
}
