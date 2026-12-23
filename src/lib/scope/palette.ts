import type { ScopeColorKey, ScopePalette, ScopePresetId, ScopeSettings } from "./types";

/*
 * The scope's colours. MapLibre paint and canvas drawing can't read CSS
 * variables, so they live here as hex, and reach the controls as CSS
 * variables through paletteCssVars().
 *
 * Plain, the default: the main map's own look, for someone who has never
 * seen a radar. Land and water are CARTO's dark style as the homepage
 * draws it, and the lettering, panels, arrivals and departures are the
 * app's dark tokens (globals.css), so the two pages read as one. Traffic
 * that is not using this airport is a neutral grey, and map lines stay
 * under every word.
 *
 * Terminal: the FAA's STARS colour table (DOT/FAA/TC-08/15, Table 1) and
 * its rules for terminal displays (JO 7210.3, 3-9-1): black glass, a dim
 * grey map, blue targets with five fading history shades, white for the
 * blocks a controller owns, green for everyone else's, cyan for the one
 * picked out, red alerts.
 *
 * En route: EUROCONTROL's reference HMI (EEC Report 292; CoRe 2004 style
 * guide): warm mid-grey glass, taken a little darker here so small
 * lettering keeps its contrast, off-white labels for its own traffic and
 * grey for the rest, a yellow range and bearing tool and clock.
 *
 * Controllers colour a target by who owns it, not by what it is doing, so
 * both controller looks paint arriving, departing and passing as target.
 */

const PLAIN_LAND = "#0E0E0E";
const PLAIN_PASSING = "#7E7D84";

const PLAIN: ScopePalette = {
  background: PLAIN_LAND,
  water: "#2C353C",
  map: "#626168",
  mapDim: "#3A3A3F",
  ring: "#424248",
  airway: "#4A4A50",
  symbol: "#5A595F",
  // Ring distances and runway numbers.
  compass: "#8A898F",
  target: PLAIN_PASSING,
  data: "#F5F5F3",
  dataSelected: "#FFFFFF",
  dataDim: "#A3A2A8",
  alert: "#FF7B72",
  caution: "#EFE29A",
  vector: "#8A898F",
  rbl: "#F5F5F3",
  jRing: "#8A898F",
  highlight: "#F5F5F3",
  arriving: "#76EEAE",
  departing: "#F0B45A",
  passing: PLAIN_PASSING,
  weatherLow: "#397373",
  weatherHigh: "#7C7C40",
  list: "#F5F5F3",
  listDim: "#A3A2A8",
  clock: "#F5F5F3",
  dcbBg: "#121214",
  dcbButton: "#1B1B1E",
  dcbButtonOn: "#2A2A2E",
  dcbText: "#F5F5F3",
  dcbTextDim: "#8A898F",
  // The trail is drawn in each aircraft's own colour; this is the fallback.
  history: historyShades(PLAIN_PASSING, PLAIN_LAND),
};

const TERMINAL: ScopePalette = {
  background: "#000000",
  // Only the plain look fills its water.
  water: "#000000",
  map: "#8C8C8C",
  mapDim: "#6C6C6C",
  ring: "#545454",
  airway: "#606060",
  symbol: "#7A7A7A",
  compass: "#A0A0A0",
  target: "#1E78FF",
  arriving: "#1E78FF",
  departing: "#1E78FF",
  passing: "#1E78FF",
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
  list: "#1EC81E",
  listDim: "#1A911A",
  clock: "#1EC81E",
  dcbBg: "#000000",
  dcbButton: "#0F2B08",
  dcbButtonOn: "#245A16",
  dcbText: "#F0F0F0",
  dcbTextDim: "#7D8C79",
  history: ["#1E50C8", "#4646AA", "#323282", "#28286E", "#1E1E5A"],
};

const ENROUTE: ScopePalette = {
  background: "#454141",
  water: "#454141",
  map: "#9A9494",
  mapDim: "#787272",
  ring: "#635E5E",
  airway: "#6E6969",
  symbol: "#8E8888",
  compass: "#A6A0A0",
  target: "#FFFFFF",
  arriving: "#FFFFFF",
  departing: "#FFFFFF",
  passing: "#FFFFFF",
  data: "#EEEEC8",
  dataSelected: "#FFFFFF",
  dataDim: "#B8B2B2",
  // Light enough to letter the alert list at 4.5:1 on the grey glass.
  alert: "#FF8C82",
  caution: "#FFE61F",
  vector: "#EEEEC8",
  rbl: "#FFE61F",
  jRing: "#A6A6A6",
  highlight: "#75E04F",
  weatherLow: "#397373",
  weatherHigh: "#7C7C40",
  list: "#EEEEC8",
  listDim: "#B8B2B2",
  clock: "#FFE61F",
  dcbBg: "#393535",
  dcbButton: "#5A5555",
  dcbButtonOn: "#7D7676",
  dcbText: "#F5F5F0",
  dcbTextDim: "#A39D9D",
  history: ["#C8C3C3", "#A8A3A3", "#8D8888", "#767171", "#625D5D"],
};

export const SCOPE_PALETTES: Readonly<Record<ScopePresetId, ScopePalette>> = {
  plain: PLAIN,
  terminal: TERMINAL,
  enroute: ENROUTE,
};

/** The browser chrome colour on /scope pages: the default look's glass. */
export const SCOPE_THEME_COLOR = PLAIN.background;

/** Colours dimmed by the MAP brightness setting. */
const MAP_GROUP: readonly ScopeColorKey[] = ["water", "map", "mapDim", "ring", "airway", "symbol", "compass"];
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
  "arriving",
  "departing",
  "passing",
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

/**
 * Five history shades of a colour, newest first, for a trail drawn in the
 * aircraft's own colour. The strengths follow the FAA's 78, 38, 25 and 15
 * per cent ladder for successive history marks (TC-08/15), with 55 added
 * between the first two.
 */
export function historyShades(
  hex: string,
  background: string,
): readonly [string, string, string, string, string] {
  const [a, b, c, d, e] = [78, 55, 38, 25, 15].map((p) => applyBrightness(hex, p, background));
  return [a, b, c, d, e];
}

function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2's contrast ratio between two colours, from 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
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

/**
 * The palette as CSS variables for the controls and lists. The glass's
 * colours follow the brightness settings, but the ones that letter the
 * controls (focus ring, selected text, alert text, the plain view's key)
 * come from `base`, the look's undimmed palette, so dimming the data never
 * makes a control or a help page unreadable.
 */
export function paletteCssVars(palette: ScopePalette, base: ScopePalette = palette): Record<string, string> {
  return {
    "--scope-bg": palette.background,
    "--scope-map": palette.map,
    "--scope-list": palette.list,
    "--scope-list-dim": palette.listDim,
    "--scope-clock": palette.clock,
    "--scope-data": palette.data,
    "--scope-data-dim": base.dataDim,
    "--scope-select": base.dataSelected,
    "--scope-arriving": base.arriving,
    "--scope-departing": base.departing,
    "--scope-passing": base.passing,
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
