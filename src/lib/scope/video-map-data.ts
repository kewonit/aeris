import { bearingDeg, distanceNm } from "@/lib/scope/geo";
import {
  EMPTY_VIDEO_MAP_DATA,
  type ScopeAirportRef,
  type ScopeAirwaySegment,
  type ScopeFix,
  type ScopeNavaid,
  type ScopeVideoMapData,
} from "@/lib/scope/types";
import {
  cellKeysForRadius,
  FIX_AIRWAY,
  FIX_ENROUTE_HIGH,
  FIX_ENROUTE_LOW,
  FIX_RNAV,
  FIX_SID,
  FIX_STAR,
  isScopeCell,
  isScopeIndex,
  NAVAID_KINDS,
  type ScopeCell,
} from "@/lib/scope/video-map-format";

/*
 * Loads the video map around a scope from the 4° cells in
 * public/data/scope. The index and recent cells are shared by every
 * caller, so a scope that moves or widens its radius fetches only the
 * cells it has not seen.
 */

const BASE_PATH = "/data/scope";
// The widest map, 400 nm round a centre at 50°N, spans about 35 cells.
const MAX_CACHED_CELLS = 64;
/** Airway legs this far past the radius still reach into the picture. */
const AIRWAY_MARGIN_NM = 50;

type VideoMapRecords = Pick<ScopeVideoMapData, "airports" | "navaids" | "fixes" | "airways">;
type LoadedIndex = { build: string; cells: ReadonlySet<string> };

let indexRequest: Promise<LoadedIndex> | null = null;
const cellCache = new Map<string, Promise<ScopeCell>>();
let warned = false;

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Scope map data returned HTTP ${response.status}`);
  }
  return response.json();
}

function loadIndex(): Promise<LoadedIndex> {
  indexRequest ??= fetchJson(`${BASE_PATH}/index.json`)
    .then((value) => {
      if (!isScopeIndex(value)) {
        throw new Error("Scope map index has an invalid shape");
      }
      return { build: value.build, cells: new Set(value.cells) };
    })
    .catch((error) => {
      indexRequest = null;
      throw error;
    });
  return indexRequest;
}

function loadCell(key: string, build: string): Promise<ScopeCell> {
  const url = `${BASE_PATH}/cells/${key}.json?v=${build}`;
  const cached = cellCache.get(url);
  if (cached) {
    // Re-insert to mark the cell as recently used.
    cellCache.delete(url);
    cellCache.set(url, cached);
    return cached;
  }

  const request = fetchJson(url)
    .then((value) => {
      if (!isScopeCell(value)) {
        throw new Error(`Scope map cell ${key} has an invalid shape`);
      }
      return value;
    })
    .catch((error) => {
      cellCache.delete(url);
      throw error;
    });
  cellCache.set(url, request);
  if (cellCache.size > MAX_CACHED_CELLS) {
    cellCache.delete(cellCache.keys().next().value!);
  }
  return request;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
}

function fixTier(flags: number): ScopeFix["tier"] {
  if ((flags & (FIX_ENROUTE_HIGH | FIX_ENROUTE_LOW | FIX_AIRWAY)) !== 0) return 0;
  if ((flags & (FIX_STAR | FIX_SID)) !== 0) return 1;
  return 2;
}

/** A cell's compact rows as the scope's types. */
export function decodeScopeCell(cell: ScopeCell): VideoMapRecords {
  const airports: ScopeAirportRef[] = cell.ap.map(
    ([ident, iata, lat, lng, size, runways]) => ({
      ident,
      iata: iata === 0 ? null : iata,
      lat,
      lng,
      size,
      runways: runways.map(([le, leLat, leLng, he, heLat, heLng, quality]) => ({
        airport: ident,
        le,
        he,
        leLat,
        leLng,
        heLat,
        heLng,
        lengthNm: distanceNm(leLat, leLng, heLat, heLng),
        headingDeg: bearingDeg(leLat, leLng, heLat, heLng),
        quality,
      })),
    }),
  );
  const navaids: ScopeNavaid[] = cell.nv.map(([ident, lat, lng, type]) => ({
    ident,
    lat,
    lng,
    kind: NAVAID_KINDS[type],
  }));
  const fixes: ScopeFix[] = cell.fx.map(([id, lat, lng, flags]) => ({
    id,
    lat,
    lng,
    rnav: (flags & FIX_RNAV) !== 0,
    tier: fixTier(flags),
  }));
  const airways: ScopeAirwaySegment[] = [];
  for (const [airway, hi, path] of cell.aw) {
    for (let i = 2; i < path.length; i += 2) {
      airways.push({
        airway,
        high: hi === 1,
        from: [path[i - 1], path[i - 2]],
        to: [path[i + 1], path[i]],
      });
    }
  }
  return { airports, navaids, fixes, airways };
}

/**
 * Joins cells into one picture of the circle: points beyond the radius go,
 * and an airway leg stored in two cells is kept once. A leg stays while
 * either end is within the radius plus a margin, so airways run off the
 * edge of the scope rather than stopping short of it.
 */
export function mergeScopeCells(
  cells: readonly ScopeCell[],
  centre: { lat: number; lng: number },
  radiusNm: number,
): VideoMapRecords {
  const within = (lat: number, lng: number, limit: number) =>
    distanceNm(centre.lat, centre.lng, lat, lng) <= limit;
  const merged: VideoMapRecords = { airports: [], navaids: [], fixes: [], airways: [] };
  const segments = new Set<string>();

  for (const cell of cells) {
    const { airports, navaids, fixes, airways } = decodeScopeCell(cell);
    for (const a of airports) if (within(a.lat, a.lng, radiusNm)) merged.airports.push(a);
    for (const n of navaids) if (within(n.lat, n.lng, radiusNm)) merged.navaids.push(n);
    for (const f of fixes) if (within(f.lat, f.lng, radiusNm)) merged.fixes.push(f);
    for (const s of airways) {
      const reach = radiusNm + AIRWAY_MARGIN_NM;
      if (!within(s.from[1], s.from[0], reach) && !within(s.to[1], s.to[0], reach)) continue;
      const key = `${s.airway}|${s.from.join(",")}|${s.to.join(",")}`;
      if (segments.has(key)) continue;
      segments.add(key);
      merged.airways.push(s);
    }
  }
  return merged;
}

/**
 * The video map within a radius of a point. Never rejects except with an
 * AbortError: a missing index gives the empty map, and a cell that fails
 * is left out (cellsLoaded falls short of cellsRequested) and retried on
 * the next call. Fetches are shared, so the caller's signal stops only
 * the caller's wait, never a fetch another scope is waiting on.
 */
export async function loadVideoMapData(
  lat: number,
  lng: number,
  radiusNm: number,
  signal?: AbortSignal,
): Promise<ScopeVideoMapData> {
  throwIfAborted(signal);
  let index: LoadedIndex;
  try {
    index = await loadIndex();
  } catch (error) {
    throwIfAborted(signal);
    if (!warned) {
      warned = true;
      console.warn("Scope map data is unavailable", error);
    }
    return EMPTY_VIDEO_MAP_DATA;
  }
  throwIfAborted(signal);

  const keys = cellKeysForRadius(lat, lng, radiusNm).filter((key) =>
    index.cells.has(key),
  );
  const cells = await Promise.all(
    keys.map((key) => loadCell(key, index.build).catch(() => null)),
  );
  throwIfAborted(signal);

  const loaded = cells.filter((cell): cell is ScopeCell => cell !== null);
  return {
    ...mergeScopeCells(loaded, { lat, lng }, radiusNm),
    cellsRequested: keys.length,
    cellsLoaded: loaded.length,
    build: index.build,
  };
}

export function clearVideoMapCacheForTests(): void {
  indexRequest = null;
  cellCache.clear();
  warned = false;
}
