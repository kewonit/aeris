import assert from "node:assert/strict";
import test from "node:test";

import { applyBrightness, paletteCssVars, SCOPE_PALETTES, scopePalette } from "./palette";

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
