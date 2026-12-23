import { unzipSync } from "fflate";

import { gcDistanceDeg, greatCircleIntermediate } from "../../src/lib/geo";
import { bearingDeg, destinationPoint, distanceNm } from "../../src/lib/scope/geo";
import {
  cellKey,
  FIX_AIRWAY,
  FIX_ENROUTE_HIGH,
  FIX_ENROUTE_LOW,
  FIX_IAP,
  FIX_RNAV,
  FIX_SID,
  FIX_STAR,
  SCOPE_CELL_DEG,
  SCOPE_DATA_VERSION,
  type AirportSize,
  type CompactAirport,
  type CompactAirway,
  type CompactFix,
  type CompactNavaid,
  type CompactRunway,
  type RunwayQuality,
  type ScopeCell,
  type ScopeCellIndex,
} from "../../src/lib/scope/video-map-format";
import {
  iterateCsvRows,
  serializeJson,
  sha256,
  type SourceManifestEntry,
} from "../aviation-data/lib";

/* ── Manifest ─────────────────────────────────────────────────────────── */

export const SCOPE_SOURCE_NAMES = [
  "airports",
  "nasrAwy",
  "nasrFix",
  "nasrNav",
  "navaids",
  "runways",
] as const;
export type ScopeSourceName = (typeof SCOPE_SOURCE_NAMES)[number];

export type ScopeCounts = {
  airports: number;
  runways: number;
  runwaysSynthesised: number;
  navaids: number;
  fixes: number;
  /** Airway designators with at least one segment drawn. */
  airways: number;
  airwaySegments: number;
  cells: number;
};

export type ScopeDataManifest = {
  schemaVersion: typeof SCOPE_DATA_VERSION;
  dataDate: string;
  /** First day of the NASR cycle the fixes, airways and US navaids come from. */
  nasrCycle: string;
  cellDeg: typeof SCOPE_CELL_DEG;
  sources: Record<ScopeSourceName, SourceManifestEntry>;
  counts: ScopeCounts;
  files: Record<string, { sha256: string; records: number }>;
};

export const OURAIRPORTS_LICENSE = {
  license: "Public domain",
  licenseUrl: "https://ourairports.com/data/",
  attribution: "Contains data from OurAirports.",
} as const;

export const NASR_LICENSE = {
  license: "United States government public data",
  licenseUrl:
    "https://www.faa.gov/air_traffic/flight_info/aeronav/aero_data/NASR_Subscription/",
  attribution:
    "Source: Federal Aviation Administration, National Airspace System Resources 28-day subscription.",
} as const;

export const SCOPE_NOTICE = `# Scope map data sources

Positions of airports, runways, navaids, fixes and airways, for display only. Not for navigation.

## OurAirports

${OURAIRPORTS_LICENSE.attribution} License: ${OURAIRPORTS_LICENSE.license}. [Source](${OURAIRPORTS_LICENSE.licenseUrl})

## FAA NASR

${NASR_LICENSE.attribution} License: ${NASR_LICENSE.license}. [Source](${NASR_LICENSE.licenseUrl}). Fixes and airways cover the United States and its territories only. Runways marked synthesised are drawn from an airport's reference point, heading and length.
`;

/* ── NASR cycles ──────────────────────────────────────────────────────── */

const DAY_MS = 86_400_000;
const CYCLE_DAYS = 28;
/** A known cycle start; every other is a whole number of cycles away. */
const CYCLE_ANCHOR_MS = Date.UTC(2026, 10, 26);
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export type NasrProduct = "FIX" | "AWY" | "NAV";

function isoDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** The latest cycle start on or before the day, as YYYY-MM-DD (UTC). */
export function currentNasrCycle(today: Date): string {
  const day = Math.floor(today.getTime() / DAY_MS) * DAY_MS;
  const cycles = Math.floor((day - CYCLE_ANCHOR_MS) / (CYCLE_DAYS * DAY_MS));
  return isoDay(CYCLE_ANCHOR_MS + cycles * CYCLE_DAYS * DAY_MS);
}

export function previousNasrCycle(cycle: string): string {
  return isoDay(Date.parse(`${cycle}T00:00:00Z`) - CYCLE_DAYS * DAY_MS);
}

/** Accepts 2026-11-26 or the FAA's 26_Nov_2026; returns YYYY-MM-DD. */
export function parseNasrCycle(value: string): string {
  const trimmed = value.trim();
  const faa = /^(\d{2})_([A-Za-z]{3})_(\d{4})$/.exec(trimmed);
  let iso = trimmed;
  if (faa) {
    const [, day, name, year] = faa;
    const month = MONTHS.findIndex((m) => m.toLowerCase() === name.toLowerCase()) + 1;
    iso = `${year}-${String(month).padStart(2, "0")}-${day}`;
  }
  const ms = Date.parse(`${iso}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || !Number.isFinite(ms) || isoDay(ms) !== iso) {
    throw new Error(`NASR cycle is not a date: ${value}`);
  }
  if ((ms - CYCLE_ANCHOR_MS) % (CYCLE_DAYS * DAY_MS) !== 0) {
    throw new Error(`NASR cycle does not start a 28-day cycle: ${value}`);
  }
  return iso;
}

export function nasrUrl(cycle: string, product: NasrProduct): string {
  const [year, month, day] = cycle.split("-");
  const name = `${day}_${MONTHS[Number(month) - 1]}_${year}_${product}_CSV.zip`;
  return `https://nfdc.faa.gov/webContent/28DaySub/extra/${name}`;
}

/* ── Reading sources ──────────────────────────────────────────────────── */

/** The CSV text of a NASR archive member, or the bytes as text when they are already a CSV. */
export function nasrCsvText(data: Uint8Array, member: string): string {
  const isZip = data[0] === 0x50 && data[1] === 0x4b;
  if (!isZip) return new TextDecoder("utf-8").decode(data);
  const files = unzipSync(data, { filter: ({ name }) => name === member });
  if (!files[member]) throw new Error(`NASR archive does not contain ${member}`);
  return new TextDecoder("utf-8").decode(files[member]);
}

/** Rows as objects holding only the named columns, trimmed. Header case is ignored. */
export function readCsv<K extends string>(
  text: string,
  fields: readonly K[],
  label: string,
): Record<K, string>[] {
  const rows = iterateCsvRows(text);
  const first = rows.next();
  if (first.done) throw new Error(`${label} is empty`);
  const header = new Map(
    first.value.map((name, index) => [name.trim().toUpperCase(), index]),
  );
  const indexes = fields.map((field) => {
    const index = header.get(field.toUpperCase());
    if (index === undefined) throw new Error(`${label} is missing ${field}`);
    return index;
  });
  const out: Record<K, string>[] = [];
  for (const row of rows) {
    const record = {} as Record<K, string>;
    fields.forEach((field, i) => {
      record[field] = row[indexes[i]]?.trim() ?? "";
    });
    out.push(record);
  }
  return out;
}

function num(value: string): number | null {
  if (value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function round(value: number, places: number): number {
  const scale = 10 ** places;
  const rounded = Math.round(value * scale) / scale;
  return rounded === 0 ? 0 : rounded;
}

const r4 = (value: number) => round(value, 4);
const r5 = (value: number) => round(value, 5);

function wrapLng(lng: number): number {
  const wrapped = ((((lng + 180) % 360) + 360) % 360) - 180;
  return wrapped === -180 && lng > 0 ? 180 : wrapped;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/* ── Airports and runways ─────────────────────────────────────────────── */

export const AIRPORT_FIELDS = [
  "ident",
  "type",
  "latitude_deg",
  "longitude_deg",
  "iso_country",
  "icao_code",
  "iata_code",
  "gps_code",
] as const;

export const RUNWAY_FIELDS = [
  "airport_ident",
  "length_ft",
  "surface",
  "closed",
  "le_ident",
  "le_latitude_deg",
  "le_longitude_deg",
  "le_heading_degT",
  "he_ident",
  "he_latitude_deg",
  "he_longitude_deg",
  "he_heading_degT",
] as const;

export type AirportRow = Record<(typeof AIRPORT_FIELDS)[number], string>;
export type RunwayRow = Record<(typeof RUNWAY_FIELDS)[number], string>;

/** Airports the app already lists, by ICAO and IATA code. */
export type ListedAirports = {
  icao: ReadonlySet<string>;
  iata: ReadonlySet<string>;
};

const SIZES: Record<string, AirportSize> = {
  large_airport: 0,
  medium_airport: 1,
  small_airport: 2,
};
const HARD_SURFACE = /ASP|CON|BIT|PEM|TAR|PAV|MAC|SEALED/i;
const FT_PER_NM = 6076.115;
/** Surveyed ends further than this from the reference point are wrong. */
const MAX_END_OFFSET_NM = 10;
export const MIN_RUNWAY_NM = 0.05;
export const MAX_RUNWAY_NM = 5;
/** Synthesised runways closer than this in heading are drawn once. */
const PARALLEL_DEG = 5;

export type AirportRecord = {
  ident: string;
  iata: string | null;
  lat: number;
  lng: number;
  size: AirportSize;
  runways: CompactRunway[];
};

function isOpen(row: RunwayRow): boolean {
  return row.closed !== "1" && (num(row.length_ft) ?? 0) > 0;
}

function isListed(row: AirportRow, listed: ListedAirports): boolean {
  return (
    [row.icao_code, row.gps_code, row.ident].some(
      (code) => code !== "" && listed.icao.has(code.toUpperCase()),
    ) ||
    (row.iata_code !== "" && listed.iata.has(row.iata_code.toUpperCase()))
  );
}

function runwayNumber(ident: string): number | null {
  const match = /^0?(\d{1,2})[LRCGSUWT]?$/i.exec(ident);
  if (!match) return null;
  const n = Number(match[1]);
  return n >= 1 && n <= 36 ? n : null;
}

function axisDelta(a: number, b: number): number {
  const d = Math.abs(a - b) % 180;
  return Math.min(d, 180 - d);
}

type RunwayDraft = { runway: CompactRunway; lengthNm: number; heading: number };

/**
 * One runway from its row: surveyed ends when both are believable,
 * otherwise drawn through the reference point along the best heading
 * known. Null when there is no length or no usable heading.
 */
export function buildRunway(
  airport: { lat: number; lng: number },
  row: RunwayRow,
): RunwayDraft | null {
  if (!isOpen(row)) return null;
  const le = { lat: num(row.le_latitude_deg), lng: num(row.le_longitude_deg) };
  const he = { lat: num(row.he_latitude_deg), lng: num(row.he_longitude_deg) };

  if (le.lat !== null && le.lng !== null && he.lat !== null && he.lng !== null) {
    const leLat = r5(le.lat);
    const leLng = r5(le.lng);
    const heLat = r5(he.lat);
    const heLng = r5(he.lng);
    const lengthNm = distanceNm(leLat, leLng, heLat, heLng);
    if (
      distanceNm(airport.lat, airport.lng, leLat, leLng) <= MAX_END_OFFSET_NM &&
      distanceNm(airport.lat, airport.lng, heLat, heLng) <= MAX_END_OFFSET_NM &&
      lengthNm >= MIN_RUNWAY_NM &&
      lengthNm <= MAX_RUNWAY_NM
    ) {
      return {
        runway: [row.le_ident, leLat, leLng, row.he_ident, heLat, heLng, 0],
        lengthNm,
        heading: bearingDeg(leLat, leLng, heLat, heLng),
      };
    }
  }

  let heading: number | null = null;
  let quality: RunwayQuality = 1;
  const leHeading = num(row.le_heading_degT);
  const heHeading = num(row.he_heading_degT);
  const leNumber = runwayNumber(row.le_ident);
  const heNumber = runwayNumber(row.he_ident);
  if (leHeading !== null) heading = leHeading;
  else if (heHeading !== null) heading = heHeading + 180;
  else if (leNumber !== null) [heading, quality] = [leNumber * 10, 2];
  else if (heNumber !== null) [heading, quality] = [heNumber * 10 + 180, 2];
  if (heading === null) return null;
  heading = ((heading % 360) + 360) % 360;

  const half = (num(row.length_ft) ?? 0) / FT_PER_NM / 2;
  const [leLng, leLat] = destinationPoint(airport.lat, airport.lng, heading + 180, half);
  const [heLng, heLat] = destinationPoint(airport.lat, airport.lng, heading, half);
  const runway: CompactRunway = [
    row.le_ident,
    r5(leLat),
    r5(wrapLng(leLng)),
    row.he_ident,
    r5(heLat),
    r5(wrapLng(heLng)),
    quality,
  ];
  const lengthNm = distanceNm(runway[1], runway[2], runway[4], runway[5]);
  if (lengthNm < MIN_RUNWAY_NM || lengthNm > MAX_RUNWAY_NM) return null;
  return { runway, lengthNm, heading };
}

/** An airport's runways, with synthesised parallels drawn once (the longest). */
export function buildAirportRunways(
  airport: { lat: number; lng: number },
  rows: readonly RunwayRow[],
): CompactRunway[] {
  const drafts = rows
    .map((row) => buildRunway(airport, row))
    .filter((draft): draft is RunwayDraft => draft !== null);
  const surveyed = drafts.filter((d) => d.runway[6] === 0);
  const synthesised = drafts
    .filter((d) => d.runway[6] !== 0)
    .sort(
      (a, b) =>
        b.lengthNm - a.lengthNm ||
        a.runway[6] - b.runway[6] ||
        compare(a.runway[0], b.runway[0]) ||
        compare(a.runway[3], b.runway[3]),
    );
  const kept: RunwayDraft[] = [];
  for (const draft of synthesised) {
    if (kept.every((k) => axisDelta(k.heading, draft.heading) > PARALLEL_DEG)) {
      kept.push(draft);
    }
  }
  return [...surveyed, ...kept]
    .map((d) => d.runway)
    .sort(
      (a, b) =>
        compare(a[0], b[0]) ||
        compare(a[3], b[3]) ||
        a[1] - b[1] ||
        a[2] - b[2],
    );
}

/**
 * Airports worth drawing: every large and medium one, plus small ones the
 * app lists or that have an open hard runway of 3,000 ft or more.
 */
export function selectAirports(
  airportRows: readonly AirportRow[],
  runwayRows: readonly RunwayRow[],
  listed: ListedAirports,
): AirportRecord[] {
  const runwaysByAirport = new Map<string, RunwayRow[]>();
  for (const row of runwayRows) {
    const list = runwaysByAirport.get(row.airport_ident);
    if (list) list.push(row);
    else runwaysByAirport.set(row.airport_ident, [row]);
  }

  const airports: AirportRecord[] = [];
  for (const row of airportRows) {
    const size = SIZES[row.type];
    const lat = num(row.latitude_deg);
    const lng = num(row.longitude_deg);
    if (size === undefined || lat === null || lng === null) continue;
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
    const runways = runwaysByAirport.get(row.ident) ?? [];
    const keep =
      size < 2 ||
      isListed(row, listed) ||
      runways.some(
        (r) =>
          isOpen(r) &&
          (num(r.length_ft) ?? 0) >= 3_000 &&
          HARD_SURFACE.test(r.surface),
      );
    if (!keep) continue;
    const ref = { lat: r4(lat), lng: r4(lng) };
    airports.push({
      ident: row.ident,
      iata: row.iata_code || null,
      ...ref,
      size,
      runways: buildAirportRunways(ref, runways),
    });
  }
  return airports.sort(
    (a, b) => compare(a.ident, b.ident) || a.lat - b.lat || a.lng - b.lng,
  );
}

/* ── Navaids ──────────────────────────────────────────────────────────── */

export const OURAIRPORTS_NAVAID_FIELDS = [
  "ident",
  "type",
  "latitude_deg",
  "longitude_deg",
  "iso_country",
] as const;
export const NASR_NAV_FIELDS = [
  "NAV_ID",
  "NAV_TYPE",
  "NAV_STATUS",
  "LAT_DECIMAL",
  "LONG_DECIMAL",
] as const;

export type OurNavaidRow = Record<(typeof OURAIRPORTS_NAVAID_FIELDS)[number], string>;
export type NasrNavRow = Record<(typeof NASR_NAV_FIELDS)[number], string>;

/** Type codes as video-map-format numbers them: VOR, VOR-DME, VORTAC, TACAN, NDB, NDB-DME, DME. */
const NASR_NAVAID_TYPES: Record<string, number> = {
  VOR: 0,
  "VOR/DME": 1,
  VORTAC: 2,
  TACAN: 3,
  NDB: 4,
  "NDB/DME": 5,
  DME: 6,
};
const OURAIRPORTS_NAVAID_TYPES: Record<string, number> = {
  VOR: 0,
  "VOR-DME": 1,
  VORTAC: 2,
  TACAN: 3,
  NDB: 4,
  "NDB-DME": 5,
  DME: 6,
};
/** NASR covers these; OurAirports rows in them are left out. */
const NASR_COUNTRIES = new Set(["US", "PR", "GU", "VI", "AS", "MP"]);
const SAME_AID_NM = 5;

export type NavaidRecord = { ident: string; lat: number; lng: number; type: number };

/**
 * NASR navaids where the FAA publishes them, OurAirports everywhere else.
 * An OurAirports aid with a same-ident NASR aid within 5 nm is the same
 * aid, so only NASR's copy is kept.
 */
export function selectNavaids(
  nasrRows: readonly NasrNavRow[],
  ourRows: readonly OurNavaidRow[],
): NavaidRecord[] {
  const nasrByIdent = new Map<string, { lat: number; lng: number }[]>();
  const navaids: NavaidRecord[] = [];
  for (const row of nasrRows) {
    const type = NASR_NAVAID_TYPES[row.NAV_TYPE];
    const lat = num(row.LAT_DECIMAL);
    const lng = num(row.LONG_DECIMAL);
    if (type === undefined || lat === null || lng === null || !row.NAV_ID) continue;
    const list = nasrByIdent.get(row.NAV_ID) ?? [];
    list.push({ lat, lng });
    nasrByIdent.set(row.NAV_ID, list);
    if (row.NAV_STATUS.toUpperCase() === "SHUTDOWN") continue;
    navaids.push({ ident: row.NAV_ID, lat: r4(lat), lng: r4(lng), type });
  }

  for (const row of ourRows) {
    const type = OURAIRPORTS_NAVAID_TYPES[row.type];
    const lat = num(row.latitude_deg);
    const lng = num(row.longitude_deg);
    if (type === undefined || lat === null || lng === null || !row.ident) continue;
    if (NASR_COUNTRIES.has(row.iso_country)) continue;
    const twins = nasrByIdent.get(row.ident) ?? [];
    if (twins.some((t) => distanceNm(t.lat, t.lng, lat, lng) <= SAME_AID_NM)) continue;
    navaids.push({ ident: row.ident, lat: r4(lat), lng: r4(lng), type });
  }

  return navaids.sort(
    (a, b) =>
      compare(a.ident, b.ident) || a.type - b.type || a.lat - b.lat || a.lng - b.lng,
  );
}

/* ── Airways ──────────────────────────────────────────────────────────── */

export const NASR_AWY_FIELDS = [
  "AWY_ID",
  "AWY_LOCATION",
  "POINT_SEQ",
  "FROM_POINT",
  "FROM_PT_TYPE",
  "AWY_SEG_GAP_FLAG",
] as const;
export const NASR_FIX_FIELDS = [
  "FIX_ID",
  "LAT_DECIMAL",
  "LONG_DECIMAL",
  "FIX_USE_CODE",
  "CHARTS",
] as const;

export type NasrAwyRow = Record<(typeof NASR_AWY_FIELDS)[number], string>;
export type NasrFixRow = Record<(typeof NASR_FIX_FIELDS)[number], string>;

/** An unbroken stretch of one airway, as points in sequence order. */
export type AirwayRun = {
  id: string;
  location: string;
  hi: 0 | 1;
  points: { lat: number; lng: number }[];
};

type Point = { lat: number; lng: number };

/**
 * Turns airway point lists into drawable runs. Points are looked up in
 * FIX_BASE, or NAV_BASE when the point is a navaid; a run ends at a gap
 * flag (the next leg is not part of the airway) or at a point that
 * cannot be found, such as a border crossing.
 */
export function resolveAirways(
  awyRows: readonly NasrAwyRow[],
  fixRows: readonly NasrFixRow[],
  navRows: readonly NasrNavRow[],
): { runs: AirwayRun[]; fixesOnAirways: Set<string> } {
  const fixes = new Map<string, Point>();
  for (const row of fixRows) {
    const lat = num(row.LAT_DECIMAL);
    const lng = num(row.LONG_DECIMAL);
    if (lat !== null && lng !== null) fixes.set(row.FIX_ID, { lat: r4(lat), lng: r4(lng) });
  }
  const navaids = new Map<string, Point[]>();
  for (const row of navRows) {
    const lat = num(row.LAT_DECIMAL);
    const lng = num(row.LONG_DECIMAL);
    if (lat === null || lng === null) continue;
    const key = `${row.NAV_ID}|${row.NAV_TYPE}`;
    const list = navaids.get(key) ?? [];
    list.push({ lat: r4(lat), lng: r4(lng) });
    navaids.set(key, list);
  }

  const groups = new Map<string, NasrAwyRow[]>();
  for (const row of awyRows) {
    if (!row.AWY_ID) continue;
    const key = `${row.AWY_ID}|${row.AWY_LOCATION}`;
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }

  const runs: AirwayRun[] = [];
  const fixesOnAirways = new Set<string>();
  for (const key of [...groups.keys()].sort(compare)) {
    const rows = groups.get(key)!.sort(
      (a, b) => (num(a.POINT_SEQ) ?? 0) - (num(b.POINT_SEQ) ?? 0),
    );
    const { AWY_ID: id, AWY_LOCATION: location } = rows[0];
    const hi: 0 | 1 = /^[JQ]/.test(id) ? 1 : 0;
    let points: Point[] = [];
    const flush = () => {
      if (points.length >= 2) runs.push({ id, location, hi, points });
      points = [];
    };

    for (const row of rows) {
      const type = row.FROM_PT_TYPE;
      let point: Point | undefined;
      if (Object.hasOwn(NASR_NAVAID_TYPES, type)) {
        const candidates = navaids.get(`${row.FROM_POINT}|${type}`) ?? [];
        // Navaid idents repeat across the country; take the one nearest the run.
        const last = points.at(-1);
        point = last
          ? candidates
              .slice()
              .sort(
                (a, b) =>
                  distanceNm(last.lat, last.lng, a.lat, a.lng) -
                  distanceNm(last.lat, last.lng, b.lat, b.lng),
              )[0]
          : candidates[0];
      } else if (type !== "") {
        point = fixes.get(row.FROM_POINT);
        if (point) fixesOnAirways.add(row.FROM_POINT);
      }

      if (!point) {
        flush();
        continue;
      }
      const last = points.at(-1);
      if (!last || last.lat !== point.lat || last.lng !== point.lng) points.push(point);
      if (row.AWY_SEG_GAP_FLAG.toUpperCase() === "Y") flush();
    }
    flush();
  }
  return { runs, fixesOnAirways };
}

/* ── Fixes ────────────────────────────────────────────────────────────── */

const KEPT_FIX_USES = new Set(["WP", "RP", "RADAR"]);

/** Chart flags from FIX_BASE's CHARTS list, e.g. "ENROUTE LOW,IAP,STAR". */
export function fixChartFlags(charts: string): number {
  let flags = 0;
  for (const raw of charts.split(",")) {
    const token = raw.trim().toUpperCase();
    if (token === "ENROUTE HIGH") flags |= FIX_ENROUTE_HIGH;
    else if (token === "ENROUTE LOW") flags |= FIX_ENROUTE_LOW;
    else if (token === "STAR" || token.endsWith(" STAR")) flags |= FIX_STAR;
    else if (token === "SID" || token.endsWith(" SID") || token.endsWith(" DP")) {
      flags |= FIX_SID;
    } else if (token === "IAP" || token.endsWith(" IAP")) flags |= FIX_IAP;
  }
  return flags;
}

export type FixRecord = { id: string; lat: number; lng: number; flags: number };

/** Waypoints, reporting points and radar fixes that some chart or airway uses. */
export function selectFixes(
  rows: readonly NasrFixRow[],
  fixesOnAirways: ReadonlySet<string>,
): FixRecord[] {
  const out: FixRecord[] = [];
  for (const row of rows) {
    // NASR pads the code with spaces ("WP   ").
    const use = row.FIX_USE_CODE.trim().toUpperCase();
    if (!KEPT_FIX_USES.has(use)) continue;
    const lat = num(row.LAT_DECIMAL);
    const lng = num(row.LONG_DECIMAL);
    if (lat === null || lng === null || !row.FIX_ID) continue;
    let flags = fixChartFlags(row.CHARTS);
    if (use === "WP") flags |= FIX_RNAV;
    if (fixesOnAirways.has(row.FIX_ID)) flags |= FIX_AIRWAY;
    if ((flags & ~FIX_RNAV) === 0) continue;
    out.push({ id: row.FIX_ID, lat: r4(lat), lng: r4(lng), flags });
  }
  return out.sort((a, b) => compare(a.id, b.id) || a.lat - b.lat || a.lng - b.lng);
}

/* ── Cells ────────────────────────────────────────────────────────────── */

/** Great-circle samples are at most this far apart, in degrees. */
const SAMPLE_DEG = 0.2;

/** Every cell a great-circle segment passes through. */
export function segmentCellKeys(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): Set<string> {
  const keys = new Set([cellKey(lat1, lng1), cellKey(lat2, lng2)]);
  const steps = Math.ceil(gcDistanceDeg(lng1, lat1, lng2, lat2) / SAMPLE_DEG);
  for (let i = 1; i < steps; i++) {
    const [lng, lat] = greatCircleIntermediate(lng1, lat1, lng2, lat2, i / steps);
    keys.add(cellKey(lat, wrapLng(lng)));
  }
  return keys;
}

type CellDraft = {
  ap: CompactAirport[];
  nv: CompactNavaid[];
  fx: CompactFix[];
  aw: CompactAirway[];
};

/**
 * Sorts every record into its 4° cell. An airway run is cut into the
 * stretches of consecutive segments that touch each cell, so a cell holds
 * every leg that crosses it and nothing more.
 */
export function assignCells(data: {
  airports: readonly AirportRecord[];
  navaids: readonly NavaidRecord[];
  fixes: readonly FixRecord[];
  runs: readonly AirwayRun[];
}): Map<string, ScopeCell> {
  const drafts = new Map<string, CellDraft>();
  const draft = (key: string): CellDraft => {
    let cell = drafts.get(key);
    if (!cell) {
      cell = { ap: [], nv: [], fx: [], aw: [] };
      drafts.set(key, cell);
    }
    return cell;
  };

  for (const a of data.airports) {
    draft(cellKey(a.lat, a.lng)).ap.push([a.ident, a.iata ?? 0, a.lat, a.lng, a.size, a.runways]);
  }
  for (const n of data.navaids) {
    draft(cellKey(n.lat, n.lng)).nv.push([n.ident, n.lat, n.lng, n.type]);
  }
  for (const f of data.fixes) {
    draft(cellKey(f.lat, f.lng)).fx.push([f.id, f.lat, f.lng, f.flags]);
  }
  for (const run of data.runs) {
    const segmentCells = run.points
      .slice(1)
      .map((to, i) =>
        segmentCellKeys(run.points[i].lat, run.points[i].lng, to.lat, to.lng),
      );
    const touched = new Set(segmentCells.flatMap((keys) => [...keys]));
    for (const key of touched) {
      let path: number[] = [];
      const flush = () => {
        if (path.length >= 4) draft(key).aw.push([run.id, run.hi, path]);
        path = [];
      };
      segmentCells.forEach((keys, i) => {
        if (!keys.has(key)) {
          flush();
          return;
        }
        const from = run.points[i];
        const to = run.points[i + 1];
        if (path.length === 0) path.push(from.lat, from.lng);
        path.push(to.lat, to.lng);
      });
      flush();
    }
  }

  const cells = new Map<string, ScopeCell>();
  for (const key of [...drafts.keys()].sort(compare)) {
    const cell = drafts.get(key)!;
    cells.set(key, {
      v: SCOPE_DATA_VERSION,
      ap: cell.ap,
      nv: cell.nv,
      fx: cell.fx,
      aw: cell.aw.sort(
        (a, b) =>
          compare(a[0], b[0]) ||
          a[2][0] - b[2][0] ||
          a[2][1] - b[2][1] ||
          a[2].length - b[2].length,
      ),
    });
  }
  return cells;
}

export function cellRecordCount(cell: ScopeCell): number {
  return cell.ap.length + cell.nv.length + cell.fx.length + cell.aw.length;
}

/** Identifies one airway leg, so a leg stored in two cells counts once. */
export function airwaySegmentKey(
  id: string,
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): string {
  return `${id}|${lat1},${lng1}|${lat2},${lng2}`;
}

/** Totals over a set of cells, as the manifest records them. */
export function countCells(cells: ReadonlyMap<string, ScopeCell>): ScopeCounts {
  const counts: ScopeCounts = {
    airports: 0,
    runways: 0,
    runwaysSynthesised: 0,
    navaids: 0,
    fixes: 0,
    airways: 0,
    airwaySegments: 0,
    cells: cells.size,
  };
  const airways = new Set<string>();
  const segments = new Set<string>();
  for (const cell of cells.values()) {
    counts.airports += cell.ap.length;
    for (const airport of cell.ap) {
      counts.runways += airport[5].length;
      counts.runwaysSynthesised += airport[5].filter((r) => r[6] !== 0).length;
    }
    counts.navaids += cell.nv.length;
    counts.fixes += cell.fx.length;
    for (const [id, , path] of cell.aw) {
      airways.add(id);
      for (let i = 2; i < path.length; i += 2) {
        segments.add(airwaySegmentKey(id, path[i - 2], path[i - 1], path[i], path[i + 1]));
      }
    }
  }
  counts.airways = airways.size;
  counts.airwaySegments = segments.size;
  return counts;
}

/* ── The whole build ──────────────────────────────────────────────────── */

export type ScopeSourceTexts = {
  airports: string;
  runways: string;
  navaids: string;
  nasrFix: string;
  nasrAwy: string;
  nasrNav: string;
};

export type ScopeBuild = {
  cells: Map<string, ScopeCell>;
  counts: ScopeCounts;
  /** Data rows read from each source. */
  records: Record<ScopeSourceName, number>;
};

export function buildScopeData(
  sources: ScopeSourceTexts,
  listed: ListedAirports,
): ScopeBuild {
  const airportRows = readCsv(sources.airports, AIRPORT_FIELDS, "OurAirports airports");
  const runwayRows = readCsv(sources.runways, RUNWAY_FIELDS, "OurAirports runways");
  const navaidRows = readCsv(sources.navaids, OURAIRPORTS_NAVAID_FIELDS, "OurAirports navaids");
  const fixRows = readCsv(sources.nasrFix, NASR_FIX_FIELDS, "NASR FIX_BASE");
  const awyRows = readCsv(sources.nasrAwy, NASR_AWY_FIELDS, "NASR AWY_SEG_ALT");
  const navRows = readCsv(sources.nasrNav, NASR_NAV_FIELDS, "NASR NAV_BASE");

  const { runs, fixesOnAirways } = resolveAirways(awyRows, fixRows, navRows);
  const cells = assignCells({
    airports: selectAirports(airportRows, runwayRows, listed),
    navaids: selectNavaids(navRows, navaidRows),
    fixes: selectFixes(fixRows, fixesOnAirways),
    runs,
  });
  return {
    cells,
    counts: countCells(cells),
    records: {
      airports: airportRows.length,
      nasrAwy: awyRows.length,
      nasrFix: fixRows.length,
      nasrNav: navRows.length,
      navaids: navaidRows.length,
      runways: runwayRows.length,
    },
  };
}

/** The 12-hex build id: a hash over every cell file, in key order. */
export function scopeBuildId(cellFiles: ReadonlyMap<string, string>): string {
  const keys = [...cellFiles.keys()].sort(compare);
  return sha256(keys.map((key) => `${key}\n${cellFiles.get(key)}`).join("\n")).slice(0, 12);
}

/** index.json and cells/*.json, keyed by path under public/data/scope. */
export function serializeScopeCells(cells: ReadonlyMap<string, ScopeCell>): {
  index: ScopeCellIndex;
  files: Map<string, string>;
} {
  const cellFiles = new Map<string, string>();
  for (const [key, cell] of cells) cellFiles.set(key, serializeJson(cell));
  const keys = [...cells.keys()].sort(compare);
  const index: ScopeCellIndex = {
    v: SCOPE_DATA_VERSION,
    cellDeg: SCOPE_CELL_DEG,
    build: scopeBuildId(cellFiles),
    cells: keys,
  };
  const files = new Map<string, string>([["index.json", serializeJson(index)]]);
  for (const key of keys) files.set(`cells/${key}.json`, cellFiles.get(key)!);
  return { index, files };
}
