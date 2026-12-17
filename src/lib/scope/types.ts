/*
 * The radar scope's shared vocabulary. Every part of /scope (the video
 * map, the target engine, the canvas and the controls) speaks in these
 * types, so they can be built and tested apart.
 *
 * Units are the scope's own: nautical miles, feet, knots, degrees true,
 * unix milliseconds. Lng/lat pairs are in GeoJSON order.
 */

import type { PositionSource } from "@/lib/opensky-types";
import type { AtcFeed } from "@/lib/atc-types";
import type { Runway } from "@/lib/airport-runways";
import type { Activity, QueuePlace } from "./activity";

export type LngLat = readonly [lng: number, lat: number];

/**
 * The three looks: a plain one for visitors, and the two a controller
 * would know, a US terminal scope (STARS-like) and a European en-route one.
 */
export type ScopePresetId = "plain" | "terminal" | "enroute";
export const SCOPE_PRESETS: readonly ScopePresetId[] = ["plain", "terminal", "enroute"];
/** The looks drawn as a controller sees them. */
export type ControllerPresetId = Exclude<ScopePresetId, "plain">;
export function isControllerPreset(preset: ScopePresetId): preset is ControllerPresetId {
  return preset !== "plain";
}

/** Leader directions, clockwise from north; index 0 is N. */
export type LeaderDirection = "N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW";
export const LEADER_DIRECTIONS: readonly LeaderDirection[] = [
  "N",
  "NE",
  "E",
  "SE",
  "S",
  "SW",
  "W",
  "NW",
];

/* ── Settings ─────────────────────────────────────────────────────────── */

/** Video map toggles (MAPS menu). */
export type ScopeMapToggles = {
  /** Coastline, lakes and country borders. */
  geo: boolean;
  /** Runways and extended centrelines. */
  rwy: boolean;
  /** Fixes and waypoints (US only). */
  fix: boolean;
  /** VOR, DME and NDB symbols. */
  nav: boolean;
  /** Airways (US only). */
  awy: boolean;
  /** Airspace outlines, when the server has an OpenAIP key. */
  airspace: boolean;
  /** Names beside fixes, navaids and airports. */
  labels: boolean;
};

export type RingSpacing = 0 | 2 | 5 | 10 | 20;
export type JRingNm = 0 | 2.5 | 3 | 5 | 10;

export type ScopeSettings = {
  /** Nautical miles from the scope centre to the nearest screen edge, 5–250. */
  range: number;
  /** Range ring spacing in nm; 0 is off. */
  ringSpacing: RingSpacing;
  maps: ScopeMapToggles;
  /** Precipitation overlay. */
  wx: boolean;
  /** Brightness in percent: map lines and rings, data blocks and targets, weather. */
  brite: { map: number; data: number; wx: number };
  /** History dots per target, 0–10. */
  history: number;
  /** Predicted track line length in minutes; 0 is off. */
  ptl: number;
  /** Default leader direction, or automatic placement. */
  leaderDir: "auto" | LeaderDirection;
  /** Leader length step, 0–7. */
  leaderLen: number;
  /** Data block character size step, 0–5. */
  charSize: number;
  /** Status area and list text size, 0–2. */
  listSize: 0 | 1 | 2;
  /** Altitude filter in hundreds of feet: targets outside show a symbol only. */
  altFilter: { lo: number; hi: number };
  /** Ring drawn around the selected target, in nm; 0 is off. */
  jRing: JRingNm;
  /** Conflict alert (predicted proximity) on or off. */
  conflictAlert: boolean;
};

export type ScopeState = {
  preset: ScopePresetId;
  sets: Record<ScopePresetId, ScopeSettings>;
};

/* ── Palette ──────────────────────────────────────────────────────────── */

export type ScopeColorKey =
  /* glass and video map */
  | "background"
  | "map"
  | "mapDim"
  | "ring"
  | "airway"
  | "symbol"
  | "compass"
  /* targets and data blocks */
  | "target"
  | "data"
  | "dataSelected"
  | "dataDim"
  | "alert"
  | "caution"
  | "vector"
  | "rbl"
  | "jRing"
  | "highlight"
  /* what an aircraft is doing (plain view); the controller looks set all three to `target` */
  | "arriving"
  | "departing"
  | "passing"
  | "weatherLow"
  | "weatherHigh"
  /* controls and lists */
  | "list"
  | "listDim"
  | "clock"
  | "dcbBg"
  | "dcbButton"
  | "dcbButtonOn"
  | "dcbText"
  | "dcbTextDim";

/** Hex colours (#rrggbb), plus five history shades from newest to oldest. */
export type ScopePalette = Readonly<Record<ScopeColorKey, string>> & {
  readonly history: readonly [string, string, string, string, string];
};

/* ── Targets ──────────────────────────────────────────────────────────── */

export type WakeCategory = "L" | "M" | "H" | "J";
export type VerticalTrend = -1 | 0 | 1;
export type EmergencyKind =
  | "hijack"
  | "radio"
  | "emergency"
  | "lostLink"
  | "minFuel"
  | "medical";

/**
 * new: seen once, held at its only report.
 * tracked: plotted between two real reports.
 * extrapolated: plotted ahead of its newest report (under 15 s).
 * coast: no report for 15 s; dropped at 30 s.
 */
export type TargetStatus = "new" | "tracked" | "extrapolated" | "coast";

export type ScopeTarget = {
  /** icao24, lower case. */
  id: string;
  callsign: string | null;
  registration: string | null;
  /** Plotted position at the sweep instant. */
  lng: number;
  lat: number;
  /** Pressure altitude (1013.25 hPa) of the newest report at or before the sweep. */
  altitudeFt: number | null;
  verticalRateFpm: number | null;
  trend: VerticalTrend;
  groundSpeedKt: number | null;
  /** Track over ground, degrees true. */
  trackDeg: number | null;
  squawk: string | null;
  /** ICAO type designator, e.g. B738. */
  typeCode: string | null;
  wake: WakeCategory | null;
  emergency: EmergencyKind | null;
  /** SPI / ident pressed. */
  ident: boolean;
  /** Squawking a VFR code (1200 or 7000). */
  vfr: boolean;
  /** A helicopter, by its broadcast category or type. Absent means not known to be one. */
  rotorcraft?: boolean;
  /** Altitude selected on the autopilot (MCP, else FMS), as broadcast. Never an ATC clearance. */
  selectedAltFt: number | null;
  source: PositionSource | null;
  status: TargetStatus;
  /** Sweep instant minus the newest report's time, >= 0. */
  positionAgeMs: number;
  /** Outside the altitude filter: drawn as a symbol and history only. */
  filtered: boolean;
  /** Distance and bearing (true) from the scope's airport. */
  distanceNm: number;
  bearingDeg: number;
  /** Reported past positions, newest first. */
  history: readonly LngLat[];
};

/* ── Data blocks ──────────────────────────────────────────────────────── */

export type BlockLevel = "full" | "standard" | "limited";

export type BlockSegment = {
  text: string;
  color: ScopeColorKey;
  /** Blinks at 1 Hz until acknowledged. */
  blink?: boolean;
};

/**
 * How a block's line is lettered. `lead` is the plain view's name line,
 * heavier and a step larger; `body` is everything else, and every line of
 * a controller's block.
 */
export type BlockLineStyle = "lead" | "body";

/**
 * How much the plain view says beside an aircraft: `full` is the name
 * over its height and speed, `short` the name alone in its shortest form.
 * With no room for either, the aircraft keeps its mark and no label.
 */
export type PlainTier = "full" | "short";

export type DataBlock = {
  level: BlockLevel;
  lines: readonly (readonly BlockSegment[])[];
  /** One per line; absent means every line is `body`. */
  styles?: readonly BlockLineStyle[];
  /** Drawn as a filled plaque (en-route selected label). */
  plaque: boolean;
  /** Blocks with equal keys draw identically: the sprite cache key. */
  key: string;
};

/* ── Alerts and tools ─────────────────────────────────────────────────── */

export type ScopeAlert = {
  /** "a|b" with the two ids sorted. */
  id: string;
  kind: "ca";
  a: string;
  b: string;
  /** Predicted closest approach. */
  cpaNm: number;
  cpaS: number;
  vertAtCpaFt: number;
  /** Separation now. */
  nowNm: number;
  nowVertFt: number;
  firstAtMs: number;
};

export type RblEnd =
  | { kind: "target"; id: string }
  | { kind: "point"; lng: number; lat: number };

export type RangeBearingLine = { id: number; from: RblEnd; to: RblEnd };

export type ScopeRbl = {
  lines: readonly RangeBearingLine[];
  /** First end of a line being drawn, if any. */
  pending: RblEnd | null;
  /** The next pick sets an end. */
  armed: boolean;
};

/* ── The map, as the canvas sees it ───────────────────────────────────── */

/** A labelled point on the video map, for the canvas to letter. */
export type ScopeLabelPoint = {
  id: string;
  kind: ScopeSymbolKind;
  lng: number;
  lat: number;
  label: string;
  /** Lower draws first when labels collide: navaid 0, airport 1, fix 2. */
  rank: number;
};

export type ScopeSymbolKind =
  | "vor"
  | "vordme"
  | "vortac"
  | "tacan"
  | "ndb"
  | "ndbdme"
  | "dme"
  | "fix"
  | "rnav"
  | "airport";

export interface ScopeMapHandle {
  /** CSS pixels from the map container's top-left. */
  project(lng: number, lat: number): { x: number; y: number };
  unproject(x: number, y: number): { lng: number; lat: number };
  /** Called on every frame the camera moves or the container resizes. Returns an unsubscribe. */
  onMove(listener: () => void): () => void;
  /** Called once a camera movement settles. Returns an unsubscribe. */
  onMoveEnd(listener: () => void): () => void;
  getRangeNm(): number;
  getSize(): { width: number; height: number };
  /** Video map points currently in view whose layers are on (labels toggle aside). */
  getLabelPoints(): readonly ScopeLabelPoint[];
  /** Pan back to the airport. */
  recentre(): void;
  isOffCentre(): boolean;
  /** Pan by a screen offset in CSS pixels (arrow keys). */
  panBy(dx: number, dy: number): void;
  /** Stop map drag-panning while a data block is dragged. */
  lockPan(locked: boolean): void;
}

/* ── Video map data (public/data/scope) ───────────────────────────────── */

export type ScopeRunway = {
  airport: string;
  le: string;
  he: string;
  leLat: number;
  leLng: number;
  heLat: number;
  heLng: number;
  lengthNm: number;
  /** True heading from the le end to the he end. */
  headingDeg: number;
  /** 0 surveyed ends; 1 synthesised from true heading; 2 from the runway number. */
  quality: 0 | 1 | 2;
};

export type ScopeAirportRef = {
  /** OurAirports ident, usually the ICAO code. */
  ident: string;
  iata: string | null;
  lat: number;
  lng: number;
  /** 0 large, 1 medium, 2 small. */
  size: 0 | 1 | 2;
  runways: ScopeRunway[];
};

export type ScopeNavaid = {
  ident: string;
  lat: number;
  lng: number;
  kind: "vor" | "vordme" | "vortac" | "tacan" | "ndb" | "ndbdme" | "dme";
};

export type ScopeFix = {
  id: string;
  lat: number;
  lng: number;
  rnav: boolean;
  /** 0 en route or on an airway, 1 SID/STAR only, 2 approach only. */
  tier: 0 | 1 | 2;
};

export type ScopeAirwaySegment = {
  airway: string;
  high: boolean;
  from: LngLat;
  to: LngLat;
};

export type ScopeVideoMapData = {
  airports: ScopeAirportRef[];
  navaids: ScopeNavaid[];
  fixes: ScopeFix[];
  airways: ScopeAirwaySegment[];
  cellsRequested: number;
  cellsLoaded: number;
  build: string | null;
};

export const EMPTY_VIDEO_MAP_DATA: ScopeVideoMapData = {
  airports: [],
  navaids: [],
  fixes: [],
  airways: [],
  cellsRequested: 0,
  cellsLoaded: 0,
  build: null,
};

/* ── The airport a scope is centred on (from the server) ──────────────── */

export type ScopeFeed = Pick<AtcFeed, "id" | "name" | "frequency" | "type" | "mountPoint"> & {
  /** The airport whose feed this is. */
  icao: string;
  /** IATA of the airport lent from, when this airport has no feed of its own. */
  from: string | null;
  distanceNm: number;
};

export type ScopeAirport = {
  iata: string;
  /** "" when unknown. */
  icao: string;
  name: string;
  city: string;
  country: string;
  lat: number;
  lng: number;
  elevationFt: number | null;
  runways: Runway[];
  feeds: ScopeFeed[];
  nearby: { iata: string; icao: string; city: string; lat: number; lng: number; distanceNm: number }[];
};

/* ── What the canvas reports each sweep ───────────────────────────────── */

export type ScopeSweep = {
  /** The sweep instant, on the providers' clock. */
  atMs: number;
  /** How far the picture runs behind real time. */
  lagMs: number;
  /** Every target within reach, filtered or not, in a stable order. */
  targets: readonly ScopeTarget[];
  alerts: readonly ScopeAlert[];
  /** What each target is doing, by id. */
  activities?: ReadonlyMap<string, Activity>;
  /** Each lined-up arrival's place in its runway's queue, by id. */
  queue?: ReadonlyMap<string, QueuePlace>;
  /** Targets whose emergency code has held long enough to show calmly (plain view). */
  heldEmergencies?: ReadonlySet<string>;
};

export type ScopePick = {
  /** The target under the pointer, if any. */
  targetId: string | null;
  part: "block" | "symbol" | null;
  lngLat: { lng: number; lat: number };
  double: boolean;
};
