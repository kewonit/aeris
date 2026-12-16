import type { ScopeColorKey, ScopePalette, ScopePresetId, ScopeSettings } from "./types";

/*
 * The scope's colours. MapLibre paint and canvas drawing can't read CSS
 * variables, so they live here as hex, and reach the controls as CSS
 * variables through paletteCssVars().
 *
 * Terminal: the FAA's STARS colour table (DOT/FAA/TC-08/15, Table 1):
 * black glass, grey map and rings, blue targets with five fading history
 * shades, green data blocks, white for the selected one, red alerts.
 *
 * En route: EUROCONTROL's reference HMI (EEC Report 292; CoRe 2004 style
 * guide) moved onto a dark charcoal glass: off-white labels, white track
 * symbols, grey history, a yellow range and bearing tool and clock.
 */

const TERMINAL: ScopePalette = {
  background: "#000000",
  map: "#8C8C8C",
  mapDim: "#6A6A6A",
  ring: "#6E6E6E",
  airway: "#7A7A7A",
  symbol: "#8C8C8C",
  compass: "#8C8C8C",
  target: "#1E78FF",
  data: "#00FF00",
  dataSelected: "#FFFFFF",
  dataDim: "#008B00",
  alert: "#FF0000",
  caution: "#FFFF00",
  vector: "#FFFFFF",
  rbl: "#00FF00",
  jRing: "#6060FF",
  highlight: "#00FFFF",
  weatherLow: "#397373",
  weatherHigh: "#7C7C40",
  list: "#00FF00",
  listDim: "#00A000",
  clock: "#00FF00",
  dcbBg: "#000000",
  dcbButton: "#004000",
  dcbButtonOn: "#007A00",
  dcbText: "#FFFFFF",
  dcbTextDim: "#7A9A7A",
  history: ["#1E50C8", "#4646AA", "#323282", "#28286E", "#1E1E5A"],
};

const ENROUTE: ScopePalette = {
  background: "#1E1F21",
  map: "#6B6B70",
  mapDim: "#4A4B50",
  ring: "#55565B",
  airway: "#5C5D62",
  symbol: "#8A8A90",
  compass: "#8A8A90",
  target: "#FFFFFF",
  data: "#EEEEC8",
  dataSelected: "#FFFFFF",
  dataDim: "#A6A6A6",
  // Light enough to letter the alert list at 4.5:1 on the charcoal glass.
  alert: "#FF4040",
  caution: "#FFE61F",
  vector: "#EEEEC8",
  rbl: "#FFE61F",
  jRing: "#A6A6A6",
  highlight: "#75E04F",
  weatherLow: "#397373",
  weatherHigh: "#7C7C40",
  list: "#EEEEC8",
  listDim: "#A6A6A6",
  clock: "#FFE61F",
  dcbBg: "#26272A",
  dcbButton: "#36373C",
  dcbButtonOn: "#55575E",
  dcbText: "#E6E6E6",
  dcbTextDim: "#8A8A90",
  history: ["#BCBCBC", "#9C9C9D", "#818283", "#68696A", "#545556"],
};

export const SCOPE_PALETTES: Readonly<Record<ScopePresetId, ScopePalette>> = {
  terminal: TERMINAL,
  enroute: ENROUTE,
};

/** The browser chrome colour on /scope pages. */
export const SCOPE_THEME_COLOR = TERMINAL.background;

/** Colours dimmed by the MAP brightness setting. */
const MAP_GROUP: readonly ScopeColorKey[] = ["map", "mapDim", "ring", "airway", "symbol", "compass"];
/** Colours dimmed by the DATA brightness setting. */
const DATA_GROUP: readonly ScopeColorKey[] = [
  "target",
  "data",
  "dataSelected",
  "dataDim",
  "vector",
  "rbl",
  "jRing",
  "highlight",
];
/** Alerts never fall below this brightness, whatever DATA says. */
const ALERT_FLOOR = 70;

function parseHex(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16)) as [number, number, number];
}

function toHex(channels: readonly number[]): string {
  return `#${channels
    .map((c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, "0"))
    .join("")}`.toUpperCase();
}

/**
 * A colour at a brightness, the way STARS dims: each channel scaled toward
 * the background. On black glass this is a plain multiply.
 */
export function applyBrightness(hex: string, percent: number, background = "#000000"): string {
  const p = Math.min(100, Math.max(0, percent)) / 100;
  const c = parseHex(hex);
  const b = parseHex(background);
  return toHex(c.map((v, i) => b[i] + (v - b[i]) * p));
}

/** A preset's palette with the MAP and DATA brightness applied. */
export function scopePalette(
  preset: ScopePresetId,
  brite: ScopeSettings["brite"],
): ScopePalette {
  const base = SCOPE_PALETTES[preset];
  const out: Record<string, unknown> = { ...base };
  for (const key of MAP_GROUP) out[key] = applyBrightness(base[key], brite.map, base.background);
  for (const key of DATA_GROUP) out[key] = applyBrightness(base[key], brite.data, base.background);
  const alertLevel = Math.max(ALERT_FLOOR, brite.data);
  out.alert = applyBrightness(base.alert, alertLevel, base.background);
  out.caution = applyBrightness(base.caution, alertLevel, base.background);
  out.history = base.history.map((h) => applyBrightness(h, brite.data, base.background));
  return out as ScopePalette;
}

/** The palette as CSS custom properties for the scope's controls and lists. */
/**
 * The palette as CSS variables for the controls and lists. The glass's
 * colours follow the brightness settings, but the ones that letter the
 * controls (focus ring, selected text, alert text) come from `base`, the
 * look's undimmed palette, so dimming the data never makes a control or a
 * help page unreadable.
 */
export function paletteCssVars(palette: ScopePalette, base: ScopePalette = palette): Record<string, string> {
  return {
    "--scope-bg": palette.background,
    "--scope-map": palette.map,
    "--scope-list": palette.list,
    "--scope-list-dim": palette.listDim,
    "--scope-clock": palette.clock,
    "--scope-data": palette.data,
    "--scope-select": base.dataSelected,
    "--scope-alert": base.alert,
    "--scope-caution": palette.caution,
    "--scope-highlight": base.highlight,
    "--scope-dcb-bg": palette.dcbBg,
    "--scope-dcb-btn": palette.dcbButton,
    "--scope-dcb-on": palette.dcbButtonOn,
    "--scope-dcb-text": palette.dcbText,
    "--scope-dcb-text-dim": palette.dcbTextDim,
  };
}
