import type { ScopeColorKey, ScopePalette, ScopePresetId, ScopeSettings } from "./types";

/*
 * The scope's colours. MapLibre paint and canvas drawing can't read CSS
 * variables, so they live here as hex, and reach the controls as CSS
 * variables through paletteCssVars().
 *
 * Plain, the default: a scope for someone who has never seen one, on a
 * near-black glass with a slight cool cast so it is visibly not STARS.
 * Lettering is off-white at 7:1 or better and its second line at 4.5:1,
 * WCAG's two levels. Rings and map lines sit between 1.5 and 3:1, so the
 * furniture never out-shouts the data. Colour says what an aircraft is
 * doing, on its mark and trail only: arriving and departing start from
 * the app's own --arrival and --departure (globals.css), so the scope
 * agrees with the airport card, and passing over is a neutral grey. One
 * vermilion is kept for emergencies. Selection is brightness and a ring,
 * never a new hue.
 *
 * Terminal: the FAA's STARS colour table (DOT/FAA/TC-08/15, Table 1):
 * black glass, grey map and rings, blue targets with five fading history
 * shades, green data blocks, white for the selected one, red alerts.
 *
 * En route: EUROCONTROL's reference HMI (EEC Report 292; CoRe 2004 style
 * guide) moved onto a dark charcoal glass: off-white labels, white track
 * symbols, grey history, a yellow range and bearing tool and clock.
 *
 * Controllers colour a target by who owns it, not by what it is doing, so
 * both controller looks paint arriving, departing and passing as target.
 */

const PLAIN_GLASS = "#0B0F14";
const PLAIN_PASSING = "#8A9099";

const PLAIN: ScopePalette = {
  background: PLAIN_GLASS,
  // Runways and centrelines are the strongest furniture, rings and
  // coastlines the weakest, and all of it stays under the dimmest text.
  // The weakest still have to be found at a glance: a 1 px ring under
  // 2:1 vanishes on most screens, and with it the sense of a radar.
  map: "#5A626D",
  mapDim: "#414954",
  ring: "#464E59",
  airway: "#48505B",
  symbol: "#4A525D",
  compass: "#545C67",
  target: PLAIN_PASSING,
  data: "#E6E9EE",
  dataSelected: "#FFFFFF",
  dataDim: "#9AA2AD",
  alert: "#FF6A3D",
  // Pale yellow, well clear of the departing amber.
  caution: "#EFE29A",
  vector: "#6F7782",
  rbl: "#E6E9EE",
  jRing: "#7A828D",
  highlight: "#FFFFFF",
  // The app's arrival green, lifted. At the app's own lightness it reads
  // as the departing amber to protanopes and deuteranopes, and turned
  // cyan it reads as the passing grey; lighter, it stays apart from both.
  arriving: "#6DF5C2",
  departing: "#F0B45A",
  passing: PLAIN_PASSING,
  weatherLow: "#397373",
  weatherHigh: "#7C7C40",
  list: "#E6E9EE",
  listDim: "#9AA2AD",
  clock: "#E6E9EE",
  dcbBg: "#141A21",
  dcbButton: "#1D242D",
  dcbButtonOn: "#2A333E",
  dcbText: "#E6E9EE",
  dcbTextDim: "#8A929D",
  // The trail is drawn in each aircraft's own colour; this is the fallback.
  history: historyShades(PLAIN_PASSING, PLAIN_GLASS),
};

const TERMINAL: ScopePalette = {
  background: "#000000",
  map: "#8C8C8C",
  mapDim: "#6A6A6A",
  ring: "#6E6E6E",
  airway: "#7A7A7A",
  symbol: "#8C8C8C",
  compass: "#8C8C8C",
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
  arriving: "#FFFFFF",
  departing: "#FFFFFF",
  passing: "#FFFFFF",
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
  plain: PLAIN,
  terminal: TERMINAL,
  enroute: ENROUTE,
};

/** The browser chrome colour on /scope pages: the default look's glass. */
export const SCOPE_THEME_COLOR = PLAIN.background;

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
