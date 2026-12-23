import {
  LEADER_DIRECTIONS,
  SCOPE_PRESETS,
  type JRingNm,
  type LeaderDirection,
  type RingSpacing,
  type ScopeMapToggles,
  type ScopePresetId,
  type ScopeSettings,
  type ScopeState,
} from "./types";

/*
 * The scope's display settings: each look's defaults, the limits every
 * control steps within, how they are saved, and the address that shares
 * them. Each look keeps its own set, so switching between them never
 * carries one look's range or tools into another.
 */

/** Range steps for the RANGE control and the +/- keys, in nm. */
export const RANGE_LADDER: readonly number[] = [
  5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120, 150, 200, 250,
];
export const RANGE_MIN = 5;
export const RANGE_MAX = 250;

export const RING_STEPS: readonly RingSpacing[] = [0, 2, 5, 10, 20];
export const JRING_STEPS: readonly JRingNm[] = [0, 2.5, 3, 5, 10];

/** Predicted track line lengths in minutes; 0 is off. */
export const PTL_STEPS: Record<ScopePresetId, readonly number[]> = {
  plain: [0, 1, 2],
  terminal: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5],
  enroute: [0, 1, 2, 3, 5],
};

/** Brightness limits in percent. Data never goes dark enough to lose a target. */
export const BRITE_LIMITS: Record<
  keyof ScopeSettings["brite"],
  readonly [min: number, max: number]
> = {
  map: [0, 100],
  data: [40, 100],
  wx: [5, 60],
};
export const BRITE_STEP = 5;
export const HISTORY_MAX = 10;
export const LEADER_LEN_MAX = 7;
export const CHAR_SIZE_MAX = 5;
export const LIST_SIZE_MAX = 2;
/** The altitude filter's top, in hundreds of feet. */
export const ALT_FILTER_MAX = 999;

export const SCOPE_STORAGE_KEY = "aeris:scope";
/** Version 3 redrew the controller looks; older saves are dropped so everyone starts on their defaults. */
export const SCOPE_STORAGE_VERSION = 3;

function freezeSettings(settings: ScopeSettings): ScopeSettings {
  Object.freeze(settings.maps);
  Object.freeze(settings.brite);
  Object.freeze(settings.altFilter);
  return Object.freeze(settings);
}

export const DEFAULT_SCOPE_SETTINGS: Record<ScopePresetId, ScopeSettings> =
  Object.freeze({
    plain: freezeSettings({
      // Close enough to follow the landing line, without every light aircraft for miles.
      range: 25,
      ringSpacing: 10,
      maps: {
        geo: true,
        rwy: true,
        fix: false,
        nav: false,
        awy: false,
        airspace: false,
        labels: false,
      },
      wx: false,
      // The plain palette is drawn at its final brightness.
      brite: { map: 100, data: 100, wx: 30 },
      history: 5,
      ptl: 0,
      leaderDir: "auto",
      leaderLen: 2,
      charSize: 1,
      listSize: 1,
      // No height filter: overflights stay, in a quieter colour.
      altFilter: { lo: 0, hi: ALT_FILTER_MAX },
      jRing: 0,
      // Without clearances an alert is a guess, and a visitor reads it as drama.
      conflictAlert: false,
    }),
    terminal: freezeSettings({
      range: 30,
      ringSpacing: 5,
      maps: {
        geo: true,
        rwy: true,
        // Thousands of waypoint triangles bury the traffic; MAPS has them.
        fix: false,
        nav: false,
        awy: false,
        airspace: false,
        labels: false,
      },
      wx: false,
      // The FAA's map greys are drawn at about half strength on a real scope.
      brite: { map: 55, data: 90, wx: 30 },
      history: 5,
      ptl: 0,
      leaderDir: "auto",
      leaderLen: 2,
      charSize: 1,
      listSize: 1,
      // Approach control's airspace: jets passing over it are somebody else's.
      altFilter: { lo: 0, hi: 170 },
      jRing: 0,
      conflictAlert: true,
    }),
    enroute: freezeSettings({
      range: 60,
      ringSpacing: 10,
      maps: {
        geo: true,
        rwy: true,
        fix: false,
        nav: false,
        awy: true,
        airspace: false,
        labels: false,
      },
      wx: false,
      brite: { map: 70, data: 100, wx: 30 },
      history: 5,
      ptl: 1,
      leaderDir: "auto",
      leaderLen: 1,
      charSize: 1,
      listSize: 1,
      // Above the light aircraft, which en-route controllers do not work.
      altFilter: { lo: 60, hi: 600 },
      jRing: 0,
      conflictAlert: true,
    }),
  });

export const DEFAULT_SCOPE_STATE: ScopeState = Object.freeze({
  preset: "plain",
  sets: DEFAULT_SCOPE_SETTINGS,
});

/* ── Validation ───────────────────────────────────────────────────────── */

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isScopePreset(value: unknown): value is ScopePresetId {
  return SCOPE_PRESETS.includes(value as ScopePresetId);
}

function isLeaderDir(value: unknown): value is "auto" | LeaderDirection {
  return value === "auto" || LEADER_DIRECTIONS.includes(value as LeaderDirection);
}

function finite(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function clampTo(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function wholeIn(value: unknown, min: number, max: number, fallback: number) {
  return Math.round(clampTo(finite(value, fallback), min, max));
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

const STEP_EPSILON = 1e-6;

/** The step nearest a value; the lower one on a tie. */
export function snapTo<T extends number>(steps: readonly T[], value: number): T {
  let best = steps[0];
  for (const step of steps) {
    if (Math.abs(step - value) < Math.abs(best - value) - STEP_EPSILON) {
      best = step;
    }
  }
  return best;
}

function normalizeAltFilter(
  input: unknown,
  fallback: ScopeSettings["altFilter"],
): ScopeSettings["altFilter"] {
  const given = isRecord(input) ? input : {};
  let lo = wholeIn(given.lo, 0, ALT_FILTER_MAX, fallback.lo);
  let hi = wholeIn(given.hi, 0, ALT_FILTER_MAX, fallback.hi);
  if (lo > hi) [lo, hi] = [hi, lo];
  // An empty band would hide every block; open it by a hundred feet.
  if (lo === hi) {
    if (hi < ALT_FILTER_MAX) hi += 1;
    else lo -= 1;
  }
  return { lo, hi };
}

function normalizeMaps(input: unknown, fallback: ScopeMapToggles): ScopeMapToggles {
  const given = isRecord(input) ? input : {};
  const maps = { ...fallback };
  for (const key of Object.keys(fallback) as (keyof ScopeMapToggles)[]) {
    maps[key] = bool(given[key], fallback[key]);
  }
  return maps;
}

function normalizeBrite(
  input: unknown,
  fallback: ScopeSettings["brite"],
): ScopeSettings["brite"] {
  const given = isRecord(input) ? input : {};
  const level = (key: keyof ScopeSettings["brite"]) => {
    const [min, max] = BRITE_LIMITS[key];
    const value = clampTo(finite(given[key], fallback[key]), min, max);
    return Math.round(value / BRITE_STEP) * BRITE_STEP;
  };
  return { map: level("map"), data: level("data"), wx: level("wx") };
}

/** Keeps a range inside 5–250 nm, to a tenth of a mile. */
export function normalizeRange(range: unknown, fallback: number): number {
  const value = clampTo(finite(range, fallback), RANGE_MIN, RANGE_MAX);
  return Math.round(value * 10) / 10;
}

/**
 * A full, valid set of settings for a look from whatever was given: each
 * known key of the right type is kept and brought into its limits, and
 * everything else comes from that look's defaults.
 */
export function normalizeScopeSettings(
  input: unknown,
  preset: ScopePresetId,
): ScopeSettings {
  const base = DEFAULT_SCOPE_SETTINGS[preset];
  const given = isRecord(input) ? input : {};

  return {
    range: normalizeRange(given.range, base.range),
    ringSpacing: snapTo(RING_STEPS, finite(given.ringSpacing, base.ringSpacing)),
    maps: normalizeMaps(given.maps, base.maps),
    wx: bool(given.wx, base.wx),
    brite: normalizeBrite(given.brite, base.brite),
    history: wholeIn(given.history, 0, HISTORY_MAX, base.history),
    ptl: snapTo(PTL_STEPS[preset], finite(given.ptl, base.ptl)),
    leaderDir: isLeaderDir(given.leaderDir) ? given.leaderDir : base.leaderDir,
    leaderLen: wholeIn(given.leaderLen, 0, LEADER_LEN_MAX, base.leaderLen),
    charSize: wholeIn(given.charSize, 0, CHAR_SIZE_MAX, base.charSize),
    listSize: wholeIn(
      given.listSize,
      0,
      LIST_SIZE_MAX,
      base.listSize,
    ) as ScopeSettings["listSize"],
    altFilter: normalizeAltFilter(given.altFilter, base.altFilter),
    jRing: snapTo(JRING_STEPS, finite(given.jRing, base.jRing)),
    conflictAlert: bool(given.conflictAlert, base.conflictAlert),
  };
}

/* ── Storage ──────────────────────────────────────────────────────────── */

/**
 * The saved state from localStorage's raw text. Anything unreadable, and
 * anything saved before the plain look existed, gives the defaults; an
 * envelope from this version or a later one keeps whatever still fits.
 */
export function parseStoredScope(raw: string | null): ScopeState {
  if (!raw) return DEFAULT_SCOPE_STATE;
  let envelope: unknown;
  try {
    envelope = JSON.parse(raw);
  } catch {
    return DEFAULT_SCOPE_STATE;
  }
  if (!isRecord(envelope) || !isRecord(envelope.data)) {
    return DEFAULT_SCOPE_STATE;
  }
  const version = envelope.v;
  if (typeof version !== "number" || version < SCOPE_STORAGE_VERSION) {
    return DEFAULT_SCOPE_STATE;
  }
  const data = envelope.data;
  const sets = isRecord(data.sets) ? data.sets : {};
  return {
    preset: isScopePreset(data.preset) ? data.preset : DEFAULT_SCOPE_STATE.preset,
    sets: {
      plain: normalizeScopeSettings(sets.plain, "plain"),
      terminal: normalizeScopeSettings(sets.terminal, "terminal"),
      enroute: normalizeScopeSettings(sets.enroute, "enroute"),
    },
  };
}

/** The text saved under SCOPE_STORAGE_KEY. */
export function serializeScope(state: ScopeState): string {
  return JSON.stringify({ v: SCOPE_STORAGE_VERSION, data: state });
}

/* ── Changes ──────────────────────────────────────────────────────────── */

/** Each look keeps its own set, so switching only changes which one shows. */
export function switchPreset(state: ScopeState, next: ScopePresetId): ScopeState {
  return state.preset === next ? state : { ...state, preset: next };
}

function withActiveSet(state: ScopeState, settings: ScopeSettings): ScopeState {
  const current = state.sets[state.preset];
  if (JSON.stringify(current) === JSON.stringify(settings)) return state;
  return { ...state, sets: { ...state.sets, [state.preset]: settings } };
}

/** One setting of the look on screen changed, kept within its limits. */
export function updateScopeSetting<K extends keyof ScopeSettings>(
  state: ScopeState,
  key: K,
  value: ScopeSettings[K],
): ScopeState {
  const current = state.sets[state.preset];
  return withActiveSet(
    state,
    normalizeScopeSettings({ ...current, [key]: value }, state.preset),
  );
}

/** The look on screen back to its defaults; the other looks are left alone. */
export function resetScopeSet(state: ScopeState): ScopeState {
  return withActiveSet(state, DEFAULT_SCOPE_SETTINGS[state.preset]);
}

/**
 * The next step from a value in one direction. From a value between two
 * steps it goes to the nearer step that way; at either end it stays put.
 * Steps are in ascending order.
 */
export function stepIn<T extends number>(
  steps: readonly T[],
  value: number,
  dir: 1 | -1,
): T {
  if (dir > 0) {
    for (const step of steps) {
      if (step > value + STEP_EPSILON) return step;
    }
    return steps[steps.length - 1];
  }
  for (let i = steps.length - 1; i >= 0; i--) {
    if (steps[i] < value - STEP_EPSILON) return steps[i];
  }
  return steps[0];
}

/**
 * The range one step longer (+1, zoom out) or shorter (-1). Coarse steps
 * follow RANGE_LADDER; fine steps move to the next whole mile.
 */
export function stepRange(range: number, dir: 1 | -1, fine = false): number {
  const from = normalizeRange(range, DEFAULT_SCOPE_SETTINGS.terminal.range);
  if (!fine) return stepIn(RANGE_LADDER, from, dir);
  const next =
    dir > 0
      ? Math.floor(from + STEP_EPSILON) + 1
      : Math.ceil(from - STEP_EPSILON) - 1;
  return clampTo(next, RANGE_MIN, RANGE_MAX);
}

/**
 * The radius the live traffic query asks for: enough to fill the corners
 * of a wide screen, in 50 nm steps so small zooms don't refetch, and never
 * past the providers' 250 nm limit.
 */
export function queryRadiusNm(range: number): number {
  const r = normalizeRange(range, RANGE_MAX);
  return Math.min(RANGE_MAX, Math.ceil((r * 1.8) / 50) * 50);
}

/* ── The address ──────────────────────────────────────────────────────── */

export type ScopeQuery = { range?: number; preset?: ScopePresetId };

/** The plain look is the default, so only the controller looks name a mode. */
const PRESET_TO_MODE: Record<ScopePresetId, string | null> = {
  plain: null,
  terminal: "trml",
  enroute: "enrt",
};

const MODE_TO_PRESET: ReadonlyMap<string, ScopePresetId> = new Map([
  ["plain", "plain"],
  ["trml", "terminal"],
  ["enrt", "enroute"],
]);

/** `?range=<whole nm>&mode=plain|trml|enrt`; anything malformed is ignored. */
export function parseScopeQuery(search: string): ScopeQuery {
  const query: ScopeQuery = {};
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(search);
  } catch {
    return query;
  }
  const range = params.get("range")?.trim() ?? "";
  if (/^\d{1,3}$/.test(range)) {
    const nm = Number(range);
    if (nm >= RANGE_MIN && nm <= RANGE_MAX) query.range = nm;
  }
  const mode = params.get("mode")?.trim().toLowerCase() ?? "";
  const preset = MODE_TO_PRESET.get(mode);
  if (preset) query.preset = preset;
  return query;
}

/**
 * The address's query for a state: "" when the look is the plain one at
 * its default range, else e.g. "?range=60&mode=enrt". The range goes in
 * whole miles.
 */
export function formatScopeQuery(state: ScopeState): string {
  const preset = state.preset;
  const range = Math.round(state.sets[preset].range);
  const parts: string[] = [];
  if (range !== DEFAULT_SCOPE_SETTINGS[preset].range) parts.push(`range=${range}`);
  const mode = PRESET_TO_MODE[preset];
  if (mode) parts.push(`mode=${mode}`);
  return parts.length > 0 ? `?${parts.join("&")}` : "";
}

/** The address's look and range over the saved state, for this visit. */
export function applyScopeQuery(state: ScopeState, query: ScopeQuery): ScopeState {
  const next = query.preset ? switchPreset(state, query.preset) : state;
  if (query.range === undefined) return next;
  const current = next.sets[next.preset];
  return withActiveSet(
    next,
    normalizeScopeSettings({ ...current, range: query.range }, next.preset),
  );
}
