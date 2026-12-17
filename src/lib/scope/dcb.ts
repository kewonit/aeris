import {
  LEADER_DIRECTIONS,
  type JRingNm,
  type LeaderDirection,
  type RingSpacing,
  type ScopePresetId,
  type ScopeSettings,
} from "./types";
import { JRING_STEPS, PTL_STEPS, RANGE_LADDER, RING_STEPS, stepIn, stepRange } from "./settings";

/*
 * The control bar's arithmetic: what each spinner shows and says, how it
 * steps, and which buttons a width of screen keeps. The bar itself
 * (components/scope/chrome/dcb.tsx) only draws and wires these.
 *
 * Values are lettered as STARS letters them: capitals, three-digit
 * altitudes in hundreds of feet, OFF for a tool at zero.
 */

/* ── Spinners ─────────────────────────────────────────────────────────── */

export type SpinnerId =
  | "range"
  | "rr"
  | "history"
  | "ptl"
  | "jring"
  | "briteMap"
  | "briteData"
  | "briteWx"
  | "ldrDir"
  | "ldrLen"
  | "charData"
  | "charList"
  | "altLo"
  | "altHi";

/** One settings change, with its value typed to its key. */
export type SettingsUpdate = {
  [K in keyof ScopeSettings]: { key: K; value: ScopeSettings[K] };
}[keyof ScopeSettings];

/** A step: up or down (times over, finer with Shift), or straight to a limit. */
export type SpinMove = { dir: 1 | -1; times?: number; fine?: boolean } | { to: "min" | "max" };

export type SpinnerView = {
  /** Lettering on the button: "RANGE". */
  label: string;
  /** The value as lettered: "40", "OFF", "001". */
  value: string;
  /** Plain name for assistive technology: "Range". */
  name: string;
  /** aria-valuenow, -min, -max: the value, or its index for named steps. */
  now: number;
  min: number;
  max: number;
  /** aria-valuetext: "Range, 40 nautical miles". */
  valueText: string;
};

/* Limits from the brief, kept here so the bar never depends on how the
   settings module happens to name them. Brightness steps by 5 per cent;
   altitudes are hundreds of feet. */
const BRITE = { map: [0, 100], data: [40, 100], wx: [5, 60] } as const;
const BRITE_STEP = 5;
const HISTORY_MAX = 10;
const LEADER_LEN_MAX = 7;
const CHAR_SIZE_MAX = 5;
const LIST_SIZE_MAX = 2;
const ALT_MAX = 999;
const ALT_STEP = 10;

const LEADER_CHOICES: readonly ("auto" | LeaderDirection)[] = ["auto", ...LEADER_DIRECTIONS];
const LEADER_NAMES: Record<LeaderDirection, string> = {
  N: "north",
  NE: "northeast",
  E: "east",
  SE: "southeast",
  S: "south",
  SW: "southwest",
  W: "west",
  NW: "northwest",
};

type SpinnerDef = {
  label: string;
  name: string;
  get: (s: ScopeSettings) => number;
  min: (s: ScopeSettings, preset: ScopePresetId) => number;
  max: (s: ScopeSettings, preset: ScopePresetId) => number;
  step: (value: number, dir: 1 | -1, fine: boolean, preset: ScopePresetId) => number;
  set: (s: ScopeSettings, value: number) => SettingsUpdate;
  show: (value: number) => string;
  speak: (value: number) => string;
  /** Runs round from the last step to the first (leader direction). */
  wrap?: boolean;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** The next multiple of size above or below, so 001 steps to 010, not 011. */
function stepBy(value: number, dir: 1 | -1, size: number): number {
  return dir > 0
    ? Math.floor(value / size + 1e-9) * size + size
    : Math.ceil(value / size - 1e-9) * size - size;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Hundreds of feet as three digits: 1 → "001". */
export function formatHundreds(hundreds: number): string {
  return String(clamp(Math.round(hundreds), 0, ALT_MAX)).padStart(3, "0");
}

function feet(hundreds: number): string {
  return `${(hundreds * 100).toLocaleString("en-US")} feet`;
}

/** A spinner over a fixed list of values. */
function listSpinner(
  steps: (preset: ScopePresetId) => readonly number[],
): Pick<SpinnerDef, "min" | "max" | "step"> {
  return {
    min: (_, preset) => steps(preset)[0],
    max: (_, preset) => steps(preset)[steps(preset).length - 1],
    step: (value, dir, _fine, preset) => stepIn(steps(preset), value, dir),
  };
}

/** A spinner over a number range in even steps. */
function numberSpinner(min: number, max: number, size: number): Pick<SpinnerDef, "min" | "max" | "step"> {
  return {
    min: () => min,
    max: () => max,
    step: (value, dir) => stepBy(value, dir, size),
  };
}

function briteSpinner(
  which: keyof typeof BRITE,
  label: string,
  name: string,
  offAtZero: boolean,
): SpinnerDef {
  return {
    label,
    name,
    get: (s) => s.brite[which],
    ...numberSpinner(BRITE[which][0], BRITE[which][1], BRITE_STEP),
    set: (s, value) => ({ key: "brite", value: { ...s.brite, [which]: value } }),
    show: (v) => (offAtZero && v === 0 ? "OFF" : String(v)),
    speak: (v) => (offAtZero && v === 0 ? `${name}, off` : `${name}, ${v} percent`),
  };
}

const SPINNERS: Record<SpinnerId, SpinnerDef> = {
  range: {
    label: "RANGE",
    name: "Range",
    get: (s) => s.range,
    min: () => RANGE_LADDER[0],
    max: () => RANGE_LADDER[RANGE_LADDER.length - 1],
    step: (value, dir, fine) => stepRange(value, dir, fine),
    set: (_, value) => ({ key: "range", value }),
    show: (v) => String(Math.round(v)),
    speak: (v) => `Range, ${Math.round(v)} nautical miles`,
  },
  rr: {
    label: "RINGS",
    name: "Range rings",
    get: (s) => s.ringSpacing,
    ...listSpinner(() => RING_STEPS),
    set: (_, value) => ({ key: "ringSpacing", value: value as RingSpacing }),
    show: (v) => (v === 0 ? "OFF" : String(v)),
    speak: (v) => (v === 0 ? "Range rings, off" : `Range rings, every ${v} nautical miles`),
  },
  history: {
    label: "TRAIL",
    name: "Trail",
    get: (s) => s.history,
    ...numberSpinner(0, HISTORY_MAX, 1),
    set: (_, value) => ({ key: "history", value }),
    show: (v) => String(v),
    speak: (v) => (v === 0 ? "Trail, off" : `Trail, ${plural(v, "dot", "dots")}`),
  },
  ptl: {
    label: "AHEAD",
    name: "Line ahead",
    get: (s) => s.ptl,
    ...listSpinner((preset) => PTL_STEPS[preset]),
    set: (_, value) => ({ key: "ptl", value }),
    show: (v) => (v === 0 ? "OFF" : v.toFixed(1)),
    speak: (v) => (v === 0 ? "Line ahead, off" : `Line ahead, ${plural(v, "minute", "minutes")}`),
  },
  jring: {
    label: "RING",
    name: "Ring round the selected aircraft",
    get: (s) => s.jRing,
    ...listSpinner(() => JRING_STEPS),
    set: (_, value) => ({ key: "jRing", value: value as JRingNm }),
    show: (v) => (v === 0 ? "OFF" : String(v)),
    speak: (v) => (v === 0 ? "Ring, off" : `Ring, ${v} nautical miles`),
  },
  briteMap: briteSpinner("map", "MAP", "Map brightness", true),
  briteData: briteSpinner("data", "LABELS", "Label brightness", false),
  briteWx: briteSpinner("wx", "WEATHER", "Weather brightness", false),
  ldrDir: {
    label: "SIDE",
    name: "Label side",
    get: (s) => Math.max(0, LEADER_CHOICES.indexOf(s.leaderDir)),
    ...numberSpinner(0, LEADER_CHOICES.length - 1, 1),
    set: (_, value) => ({ key: "leaderDir", value: LEADER_CHOICES[value] }),
    show: (v) => (LEADER_CHOICES[v] === "auto" ? "AUTO" : LEADER_CHOICES[v]),
    speak: (v) => {
      const dir = LEADER_CHOICES[v];
      return `Label side, ${dir === "auto" ? "automatic" : LEADER_NAMES[dir]}`;
    },
    wrap: true,
  },
  ldrLen: {
    label: "DISTANCE",
    name: "Label distance",
    get: (s) => s.leaderLen,
    ...numberSpinner(0, LEADER_LEN_MAX, 1),
    set: (_, value) => ({ key: "leaderLen", value }),
    show: (v) => String(v),
    speak: (v) => `Label distance, ${v}`,
  },
  charData: {
    label: "LABELS",
    name: "Label size",
    get: (s) => s.charSize,
    ...numberSpinner(0, CHAR_SIZE_MAX, 1),
    set: (_, value) => ({ key: "charSize", value }),
    show: (v) => String(v + 1),
    speak: (v) => `Label size, ${v + 1} of ${CHAR_SIZE_MAX + 1}`,
  },
  charList: {
    label: "STATUS",
    name: "Status text size",
    get: (s) => s.listSize,
    ...numberSpinner(0, LIST_SIZE_MAX, 1),
    set: (_, value) => ({ key: "listSize", value: value as 0 | 1 | 2 }),
    show: (v) => String(v + 1),
    speak: (v) => `Status text size, ${v + 1} of ${LIST_SIZE_MAX + 1}`,
  },
  // The two ends of the altitude filter never cross.
  altLo: {
    label: "FROM",
    name: "Lowest altitude shown",
    get: (s) => s.altFilter.lo,
    min: () => 0,
    max: (s) => s.altFilter.hi,
    step: (value, dir, fine) => stepBy(value, dir, fine ? 1 : ALT_STEP),
    set: (s, value) => ({ key: "altFilter", value: { lo: value, hi: s.altFilter.hi } }),
    show: formatHundreds,
    speak: (v) => `Lowest altitude shown, ${feet(v)}`,
  },
  altHi: {
    label: "TO",
    name: "Highest altitude shown",
    get: (s) => s.altFilter.hi,
    min: (s) => s.altFilter.lo,
    max: () => ALT_MAX,
    step: (value, dir, fine) => stepBy(value, dir, fine ? 1 : ALT_STEP),
    set: (s, value) => ({ key: "altFilter", value: { lo: s.altFilter.lo, hi: value } }),
    show: formatHundreds,
    speak: (v) => `Highest altitude shown, ${feet(v)}`,
  },
};

export function spinnerView(id: SpinnerId, settings: ScopeSettings, preset: ScopePresetId): SpinnerView {
  const def = SPINNERS[id];
  const now = def.get(settings);
  return {
    label: def.label,
    value: def.show(now),
    name: def.name,
    now: Math.round(now * 10) / 10,
    min: def.min(settings, preset),
    max: def.max(settings, preset),
    valueText: def.speak(now),
  };
}

/** The settings change a step makes, or null when it changes nothing (at a limit). */
export function spinnerStep(
  id: SpinnerId,
  settings: ScopeSettings,
  preset: ScopePresetId,
  move: SpinMove,
): SettingsUpdate | null {
  const def = SPINNERS[id];
  const now = def.get(settings);
  const min = def.min(settings, preset);
  const max = def.max(settings, preset);
  let next: number;
  if ("to" in move) {
    next = move.to === "min" ? min : max;
  } else {
    next = now;
    for (let i = 0; i < (move.times ?? 1); i++) {
      const stepped = def.step(next, move.dir, move.fine ?? false, preset);
      next = def.wrap
        ? ((stepped - min + (max - min + 1)) % (max - min + 1)) + min
        : clamp(stepped, min, max);
    }
  }
  next = clamp(next, min, max);
  if (Math.abs(next - now) < 1e-9) return null;
  return def.set(settings, next);
}

/* ── Button values ────────────────────────────────────────────────────── */

/** The ALTITUDE button: both ends, "001 240". */
export function altFilterValue(filter: ScopeSettings["altFilter"]): string {
  return `${formatHundreds(filter.lo)} ${formatHundreds(filter.hi)}`;
}

export function altFilterText(filter: ScopeSettings["altFilter"]): string {
  return `Altitudes shown, ${feet(filter.lo)} to ${feet(filter.hi)}`;
}

/** The LABELS button: side and distance, "AUTO 2". */
export function leaderValue(settings: Pick<ScopeSettings, "leaderDir" | "leaderLen">): string {
  return `${settings.leaderDir === "auto" ? "AUTO" : settings.leaderDir} ${settings.leaderLen}`;
}

/** The MEASURE button: ARMED while picking, else how many lines are drawn. */
export function rblValue(rbl: { count: number; armed: boolean }): string {
  if (rbl.armed) return "ARMED";
  return rbl.count > 0 ? String(rbl.count) : "";
}

export function onOff(on: boolean): string {
  return on ? "ON" : "OFF";
}

/** The STYLE button: a US approach scope or a European en-route one. */
export function modeValue(preset: ScopePresetId): string {
  return preset === "terminal" ? "US" : "EU";
}

/* ── Which buttons a screen keeps ─────────────────────────────────────── */

/** phone < 640 px; medium 640–1279 px; wide from 1280 px (Tailwind sm and xl). */
export type DcbLayout = "phone" | "medium" | "wide";

export type DcbButtonKey =
  | "back"
  | "plain"
  | "range"
  | "offcntr"
  | "rr"
  | "maps"
  | "wx"
  | "brite"
  | "ldr"
  | "char"
  | "mode"
  | "site"
  | "history"
  | "ptl"
  | "altfil"
  | "rbl"
  | "jring"
  | "ca"
  | "comm"
  | "help"
  | "shift"
  | "menu";

/**
 * Every button, in the order STARS lays them out, then MORE and MENU. The
 * way back to the plain view sits beside the way back to the map.
 */
export const DCB_BUTTONS: readonly DcbButtonKey[] = [
  "back",
  "plain",
  "range",
  "offcntr",
  "rr",
  "maps",
  "wx",
  "brite",
  "ldr",
  "char",
  "mode",
  "site",
  "history",
  "ptl",
  "altfil",
  "rbl",
  "jring",
  "ca",
  "comm",
  "help",
  "shift",
  "menu",
];

/** The main bar's controls that MORE swaps out (1–9). */
const MAIN: ReadonlySet<DcbButtonKey> = new Set([
  "range",
  "offcntr",
  "rr",
  "maps",
  "wx",
  "brite",
  "ldr",
  "char",
  "mode",
]);
/** The auxiliary bar's (11–16). */
const AUX: ReadonlySet<DcbButtonKey> = new Set(["history", "ptl", "altfil", "rbl", "jring", "ca"]);

export function isAuxButton(key: DcbButtonKey): boolean {
  return AUX.has(key);
}

export function isMainButton(key: DcbButtonKey): boolean {
  return MAIN.has(key);
}

/**
 * Whether a button shows. Wide screens show the whole bar. Medium ones
 * show the main bar or, shifted, the auxiliary one, as STARS swaps its
 * two. Phones keep back, plain, range, site and comm, and the rest go in
 * MENU.
 */
export function dcbButtonVisible(key: DcbButtonKey, layout: DcbLayout, shifted: boolean): boolean {
  if (key === "shift") return layout === "medium";
  if (key === "menu") return layout === "phone";
  if (key === "back" || key === "plain" || key === "site" || key === "comm") return true;
  if (layout === "phone") return key === "range";
  if (layout === "wide") return true;
  if (MAIN.has(key)) return !shifted;
  if (AUX.has(key)) return shifted;
  return true;
}

/** The buttons that lead the bar whatever it shows. */
const FIRST: readonly DcbButtonKey[] = ["back", "plain"];

/** Bar order: shifted, the auxiliary controls take the main ones' place. */
export function dcbButtonOrder(shifted: boolean): readonly DcbButtonKey[] {
  if (!shifted) return DCB_BUTTONS;
  const aux = DCB_BUTTONS.filter((k) => AUX.has(k));
  const main = DCB_BUTTONS.filter((k) => MAIN.has(k));
  const rest = DCB_BUTTONS.filter((k) => !FIRST.includes(k) && !AUX.has(k) && !MAIN.has(k));
  return [...FIRST, ...aux, ...main, ...rest];
}
