// Shared by the data generator in tools/scope-data, its check and the
// browser loader, so all three read and write one cell shape.

import { nmToDegLat } from "@/lib/scope/geo";

export const SCOPE_DATA_VERSION = 1 as const;
/** Cells are squares of this many degrees of latitude and longitude. */
export const SCOPE_CELL_DEG = 4;

const ROWS = 180 / SCOPE_CELL_DEG;
const COLS = 360 / SCOPE_CELL_DEG;

/** Navaid type codes, in the order the cells number them. */
export const NAVAID_KINDS = [
  "vor",
  "vordme",
  "vortac",
  "tacan",
  "ndb",
  "ndbdme",
  "dme",
] as const;

/** Fix flags: which charts carry the fix, and whether an airway uses it. */
export const FIX_RNAV = 1;
export const FIX_ENROUTE_HIGH = 2;
export const FIX_ENROUTE_LOW = 4;
export const FIX_STAR = 8;
export const FIX_SID = 16;
export const FIX_IAP = 32;
export const FIX_AIRWAY = 64;
const FIX_FLAG_MASK = 127;

export type RunwayQuality = 0 | 1 | 2;
export type AirportSize = 0 | 1 | 2;

/** Low end, high end, and how the ends were found. */
export type CompactRunway = readonly [
  leId: string,
  leLat: number,
  leLng: number,
  heId: string,
  heLat: number,
  heLng: number,
  quality: RunwayQuality,
];

export type CompactAirport = readonly [
  ident: string,
  iata: string | 0,
  lat: number,
  lng: number,
  size: AirportSize,
  runways: readonly CompactRunway[],
];

export type CompactNavaid = readonly [
  ident: string,
  lat: number,
  lng: number,
  type: number,
];

export type CompactFix = readonly [
  id: string,
  lat: number,
  lng: number,
  flags: number,
];

/** An airway run: its points as lat, lng, lat, lng, … */
export type CompactAirway = readonly [
  id: string,
  hi: 0 | 1,
  path: readonly number[],
];

export type ScopeCell = {
  v: typeof SCOPE_DATA_VERSION;
  ap: readonly CompactAirport[];
  nv: readonly CompactNavaid[];
  fx: readonly CompactFix[];
  aw: readonly CompactAirway[];
};

/** Lists every cell file. `build` changes whenever any cell does. */
export type ScopeCellIndex = {
  v: typeof SCOPE_DATA_VERSION;
  cellDeg: typeof SCOPE_CELL_DEG;
  build: string;
  cells: readonly string[];
};

const CELL_KEY_PATTERN = /^\d{1,2}-\d{1,2}$/;

function cellRow(lat: number): number {
  return Math.min(ROWS - 1, Math.max(0, Math.floor((lat + 90) / SCOPE_CELL_DEG)));
}

function cellCol(lng: number): number {
  const col = Math.floor((lng + 180) / SCOPE_CELL_DEG) % COLS;
  return col < 0 ? col + COLS : col;
}

/** "row-col" of the cell holding a point; the poles clamp, longitudes wrap. */
export function cellKey(lat: number, lng: number): string {
  return `${cellRow(lat)}-${cellCol(lng)}`;
}

/** The south-west corner of a cell, in degrees. */
export function cellOrigin(key: string): { lat: number; lng: number } {
  const [row, col] = key.split("-").map(Number);
  return {
    lat: row * SCOPE_CELL_DEG - 90,
    lng: col * SCOPE_CELL_DEG - 180,
  };
}

/**
 * Every cell the box around a circle touches, in key order. Columns wrap
 * across the antimeridian; rows stop at the poles, and a circle that
 * reaches a pole takes every column.
 */
export function cellKeysForRadius(
  lat: number,
  lng: number,
  radiusNm: number,
): string[] {
  const dLat = nmToDegLat(Math.max(0, radiusNm));
  const south = lat - dLat;
  const north = lat + dLat;
  const rows: number[] = [];
  for (let row = cellRow(south); row <= cellRow(north); row++) rows.push(row);

  // The circle is widest in longitude at its poleward edge. Worked out
  // here rather than with nmToDegLng, which stops at Mercator's limit.
  const poleward = Math.max(Math.abs(south), Math.abs(north));
  const cos = Math.cos((poleward * Math.PI) / 180);
  const dLng = poleward >= 90 || cos < 1e-9 ? 360 : dLat / cos;
  const cols: number[] = [];
  if (dLng * 2 >= 360 - SCOPE_CELL_DEG) {
    for (let col = 0; col < COLS; col++) cols.push(col);
  } else {
    const first = Math.floor((lng - dLng + 180) / SCOPE_CELL_DEG);
    const last = Math.floor((lng + dLng + 180) / SCOPE_CELL_DEG);
    for (let col = first; col <= last; col++) {
      cols.push(((col % COLS) + COLS) % COLS);
    }
  }

  const keys = new Set<string>();
  for (const row of rows) {
    for (const col of cols) keys.add(`${row}-${col}`);
  }
  return [...keys].sort();
}

function isLat(value: unknown): value is number {
  return typeof value === "number" && value >= -90 && value <= 90;
}

function isLng(value: unknown): value is number {
  return typeof value === "number" && value >= -180 && value <= 180;
}

function isIdent(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 12;
}

function isCompactRunway(value: unknown): value is CompactRunway {
  return (
    Array.isArray(value) &&
    value.length === 7 &&
    typeof value[0] === "string" &&
    isLat(value[1]) &&
    isLng(value[2]) &&
    typeof value[3] === "string" &&
    isLat(value[4]) &&
    isLng(value[5]) &&
    (value[6] === 0 || value[6] === 1 || value[6] === 2)
  );
}

function isCompactAirport(value: unknown): value is CompactAirport {
  return (
    Array.isArray(value) &&
    value.length === 6 &&
    isIdent(value[0]) &&
    (value[1] === 0 || (typeof value[1] === "string" && value[1].length > 0)) &&
    isLat(value[2]) &&
    isLng(value[3]) &&
    (value[4] === 0 || value[4] === 1 || value[4] === 2) &&
    Array.isArray(value[5]) &&
    value[5].every(isCompactRunway)
  );
}

function isCompactNavaid(value: unknown): value is CompactNavaid {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    isIdent(value[0]) &&
    isLat(value[1]) &&
    isLng(value[2]) &&
    Number.isInteger(value[3]) &&
    value[3] >= 0 &&
    value[3] < NAVAID_KINDS.length
  );
}

function isCompactFix(value: unknown): value is CompactFix {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    isIdent(value[0]) &&
    isLat(value[1]) &&
    isLng(value[2]) &&
    Number.isInteger(value[3]) &&
    value[3] > 0 &&
    (value[3] & ~FIX_FLAG_MASK) === 0
  );
}

function isCompactAirway(value: unknown): value is CompactAirway {
  if (
    !Array.isArray(value) ||
    value.length !== 3 ||
    !isIdent(value[0]) ||
    (value[1] !== 0 && value[1] !== 1) ||
    !Array.isArray(value[2])
  ) {
    return false;
  }
  const path: unknown[] = value[2];
  if (path.length < 4 || path.length % 2 !== 0) return false;
  for (let i = 0; i < path.length; i += 2) {
    if (!isLat(path[i]) || !isLng(path[i + 1])) return false;
  }
  return true;
}

export function isScopeCell(value: unknown): value is ScopeCell {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const cell = value as Partial<Record<keyof ScopeCell, unknown>>;
  return (
    cell.v === SCOPE_DATA_VERSION &&
    Array.isArray(cell.ap) &&
    cell.ap.every(isCompactAirport) &&
    Array.isArray(cell.nv) &&
    cell.nv.every(isCompactNavaid) &&
    Array.isArray(cell.fx) &&
    cell.fx.every(isCompactFix) &&
    Array.isArray(cell.aw) &&
    cell.aw.every(isCompactAirway)
  );
}

export function isScopeIndex(value: unknown): value is ScopeCellIndex {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const index = value as Partial<Record<keyof ScopeCellIndex, unknown>>;
  return (
    index.v === SCOPE_DATA_VERSION &&
    index.cellDeg === SCOPE_CELL_DEG &&
    typeof index.build === "string" &&
    /^[0-9a-f]{12}$/.test(index.build) &&
    Array.isArray(index.cells) &&
    index.cells.every(
      (key) => typeof key === "string" && CELL_KEY_PATTERN.test(key),
    )
  );
}
