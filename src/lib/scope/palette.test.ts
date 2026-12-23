import assert from "node:assert/strict";
import test from "node:test";

import {
  applyBrightness,
  contrastRatio,
  historyShades,
  paletteCssVars,
  SCOPE_PALETTES,
  scopePalette,
} from "./palette";
import type { ScopeColorKey, ScopePresetId } from "./types";

test("on black glass, brightness multiplies each channel", () => {
  assert.equal(applyBrightness("#8C8C8C", 50), "#464646");
  assert.equal(applyBrightness("#00FF00", 60), "#009900");
  assert.equal(applyBrightness("#FFFFFF", 100), "#FFFFFF");
  assert.equal(applyBrightness("#FFFFFF", 0), "#000000");
});

test("on charcoal glass, a dimmed colour fades toward the glass, not black", () => {
  const glass = SCOPE_PALETTES.enroute.background;
  assert.equal(applyBrightness("#FFFFFF", 0, glass), glass.toUpperCase());
});

test("map brightness dims the map but not the data blocks", () => {
  const dim = scopePalette("terminal", { map: 50, data: 100, wx: 30 });
  assert.equal(dim.map, "#464646");
  assert.equal(dim.data, "#00FF00");
});

test("alerts stay readable when data blocks are dimmed right down", () => {
  const dim = scopePalette("terminal", { map: 100, data: 10, wx: 30 });
  assert.equal(dim.alert, "#B30000");
});

test("every colour in both palettes is six-digit hex", () => {
  for (const palette of Object.values(SCOPE_PALETTES)) {
    for (const [key, value] of Object.entries(palette)) {
      const values = Array.isArray(value) ? value : [value];
      for (const v of values) assert.match(v, /^#[0-9A-F]{6}$/i, key);
    }
    assert.equal(paletteCssVars(palette)["--scope-bg"], palette.background);
  }
});

// Every colour key, written out so a key added to the type fails to compile here.
const EVERY_KEY: Record<ScopeColorKey, true> = {
  background: true,
  water: true,
  map: true,
  mapDim: true,
  ring: true,
  airway: true,
  symbol: true,
  compass: true,
  target: true,
  data: true,
  dataSelected: true,
  dataDim: true,
  alert: true,
  caution: true,
  vector: true,
  rbl: true,
  jRing: true,
  highlight: true,
  arriving: true,
  departing: true,
  passing: true,
  weatherLow: true,
  weatherHigh: true,
  list: true,
  listDim: true,
  clock: true,
  dcbBg: true,
  dcbButton: true,
  dcbButtonOn: true,
  dcbText: true,
  dcbTextDim: true,
};

const plain = SCOPE_PALETTES.plain;
const onGlass = (key: ScopeColorKey) => contrastRatio(plain[key], plain.background);

test("every look has every colour, as six-digit hex", () => {
  for (const [preset, palette] of Object.entries(SCOPE_PALETTES)) {
    for (const key of Object.keys(EVERY_KEY) as ScopeColorKey[]) {
      assert.match(palette[key], /^#[0-9A-F]{6}$/i, `${preset}.${key}`);
    }
    assert.equal(palette.history.length, 5, preset);
  }
});

test("the controller looks paint every aircraft as a target, whatever it is doing", () => {
  const controller: readonly ScopePresetId[] = ["terminal", "enroute"];
  for (const preset of controller) {
    const palette = SCOPE_PALETTES[preset];
    assert.equal(palette.arriving, palette.target, preset);
    assert.equal(palette.departing, palette.target, preset);
    assert.equal(palette.passing, palette.target, preset);
  }
});

test("contrast is WCAG 2's ratio", () => {
  assert.ok(Math.abs(contrastRatio("#FFFFFF", "#000000") - 21) < 1e-9);
  assert.equal(contrastRatio("#000000", "#FFFFFF"), contrastRatio("#FFFFFF", "#000000"));
  assert.equal(contrastRatio("#777777", "#777777"), 1);
  assert.equal(contrastRatio("#777777", "#FFFFFF").toFixed(2), "4.48");
});

test("plain lettering reads at 7:1, and its second line and marks at 4.5:1", () => {
  assert.ok(onGlass("data") >= 7, `data ${onGlass("data").toFixed(2)}`);
  for (const key of ["dataDim", "arriving", "departing", "passing", "alert", "highlight"] as const) {
    assert.ok(onGlass(key) >= 4.5, `${key} ${onGlass(key).toFixed(2)}`);
  }
  assert.ok(onGlass("dataSelected") > onGlass("data"));
  assert.ok(onGlass("passing") < onGlass("data"));
  assert.equal(plain.target, plain.passing);
});

test("plain map lines and rings stay quieter than any text", () => {
  const furniture = ["map", "mapDim", "ring", "airway", "symbol"] as const;
  for (const key of furniture) {
    const ratio = onGlass(key);
    assert.ok(ratio >= 1.3 && ratio <= 3.2, `${key} ${ratio.toFixed(2)}`);
    assert.ok(ratio < onGlass("dataDim"), key);
    // Runways and centrelines are the strongest of it, rings and coastlines the weakest.
    assert.ok(onGlass("map") >= ratio, key);
    if (key !== "ring" && key !== "mapDim") {
      assert.ok(ratio > onGlass("ring") && ratio > onGlass("mapDim"), key);
    }
  }
});

test("ring distances and runway numbers can be read, but stay quieter than the labels", () => {
  assert.ok(onGlass("compass") >= 4.5);
  assert.ok(onGlass("compass") < onGlass("dataDim"));
});

test("the plain look's panels letter at 4.5:1 or better", () => {
  assert.ok(contrastRatio(plain.dcbText, plain.dcbBg) >= 7);
  assert.ok(contrastRatio(plain.dataDim, plain.dcbBg) >= 4.5);
  assert.ok(contrastRatio(plain.dcbTextDim, plain.dcbBg) >= 4.5);
  assert.ok(contrastRatio(plain.dcbTextDim, plain.dcbButton) >= 4.5);
  assert.ok(contrastRatio(plain.dcbBg, plain.background) > 1);
});

/*
 * Colour-vision deficiency, simulated with Machado, Oliveira and Fernandes
 * (2009) at full severity, applied in linear RGB, and compared in CIE Lab.
 */
const DEFICIENCIES = {
  protanopia: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deuteranopia: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritanopia: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
} as const;

type Matrix = readonly (readonly number[])[];
const IDENTITY: Matrix = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

function linearRgb(hex: string): number[] {
  return [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
}

function seenAs(hex: string, m: Matrix): [number, number, number] {
  const c = linearRgb(hex);
  const [r, g, b] = m.map((row) => Math.min(1, Math.max(0, row[0] * c[0] + row[1] * c[1] + row[2] * c[2])));
  // Linear sRGB to XYZ, then to Lab against the D65 white.
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

function difference(a: string, b: string, m: Matrix) {
  const p = seenAs(a, m);
  const q = seenAs(b, m);
  return { e: Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), l: Math.abs(p[0] - q[0]) };
}

test("arriving and departing stay apart for the three common colour-vision types", () => {
  for (const [name, m] of Object.entries(DEFICIENCIES)) {
    const { e, l } = difference(plain.arriving, plain.departing, m);
    assert.ok(e >= 20, `${name}: ΔE ${e.toFixed(1)}`);
    assert.ok(l >= 5, `${name}: ΔL ${l.toFixed(1)}`);
  }
});

test("neither arriving nor departing fades into the passing grey for them either", () => {
  for (const [name, m] of Object.entries(DEFICIENCIES)) {
    for (const key of ["arriving", "departing"] as const) {
      const { e } = difference(plain[key], plain.passing, m);
      assert.ok(e >= 20, `${name} ${key}: ΔE ${e.toFixed(1)}`);
    }
  }
});

test("the caution yellow and the emergency vermilion are not the departing amber", () => {
  assert.ok(difference(plain.caution, plain.departing, IDENTITY).e >= 20);
  assert.ok(difference(plain.alert, plain.departing, IDENTITY).e >= 20);
});

test("history shades fade toward the glass, newest first", () => {
  assert.deepEqual(historyShades("#FFFFFF", "#000000"), ["#C7C7C7", "#8C8C8C", "#616161", "#404040", "#262626"]);
  for (const colour of [plain.arriving, plain.departing, plain.passing]) {
    const shades = historyShades(colour, plain.background);
    assert.equal(shades.length, 5);
    let previous = contrastRatio(colour, plain.background);
    for (const shade of shades) {
      const ratio = contrastRatio(shade, plain.background);
      assert.ok(ratio < previous, `${colour} ${shade}`);
      previous = ratio;
    }
  }
  assert.deepEqual(plain.history, historyShades(plain.passing, plain.background));
});

test("the plain key's colours stay undimmed when the data is turned down", () => {
  const dim = scopePalette("plain", { map: 100, data: 10, wx: 30 });
  assert.notEqual(dim.arriving, plain.arriving);
  const vars = paletteCssVars(dim, plain);
  assert.equal(vars["--scope-arriving"], plain.arriving);
  assert.equal(vars["--scope-departing"], plain.departing);
  assert.equal(vars["--scope-passing"], plain.passing);
  assert.equal(vars["--scope-data-dim"], plain.dataDim);
});
