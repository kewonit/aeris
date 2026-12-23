import assert from "node:assert/strict";
import test from "node:test";

import { SCOPE_PALETTES } from "@/lib/scope/palette";
import type { ScopePalette } from "@/lib/scope/types";
import {
  fixTierForRange,
  labelPointsInView,
  pickVectorSource,
  SCOPE_DATA_SOURCES,
  SCOPE_LAYER_GROUPS,
  SCOPE_LAYER_IDS,
  SCOPE_SOURCES,
  scopeBeforeId,
  scopeBlankStyle,
  scopeLayer,
  scopeLayerSource,
  scopeLayersForSource,
  scopeLayerVisibility,
  scopeLineWidths,
  scopeOffCentre,
  scopePaintUpdates,
  scopeRings,
  wrapLngNear,
  type ScopeLayerToggles,
  type ScopeMapPoint,
} from "./scope-map-style";

const ALL_ON: ScopeLayerToggles = {
  labels: true,
  geo: true,
  rwy: true,
  fix: true,
  nav: true,
  awy: true,
  airspace: true,
  rings: true,
  wx: true,
};

const CARTO_STYLE = {
  version: 8,
  sources: {
    protomaps: {
      type: "vector",
      tiles: [
        "https://tiles.basemaps.cartocdn.com/v/20261118-01/vectortiles/carto.streets/v2/{z}/{x}/{y}.mvt",
      ],
      minzoom: 0,
      maxzoom: 15,
      attribution: "OpenStreetMap contributors, CARTO",
    },
  },
  layers: [{ id: "background", type: "background" }],
};

test("the coastline tiles are read from CARTO's style", () => {
  assert.deepEqual(pickVectorSource(CARTO_STYLE), {
    tiles: [
      "https://tiles.basemaps.cartocdn.com/v/20261118-01/vectortiles/carto.streets/v2/{z}/{x}/{y}.mvt",
    ],
    minzoom: 0,
    maxzoom: 15,
  });
});

test("a style without inline https vector tiles gives no tiles", () => {
  for (const junk of [
    null,
    undefined,
    "style",
    42,
    [],
    {},
    { sources: [] },
    { sources: { a: { type: "raster", tiles: ["https://example.com/{z}/{x}/{y}.png"] } } },
    { sources: { a: { type: "vector", url: "https://example.com/tiles.json" } } },
    { sources: { a: { type: "vector", tiles: [] } } },
    { sources: { a: { type: "vector", tiles: [7, null] } } },
    { sources: { a: { type: "vector", tiles: ["http://example.com/{z}/{x}/{y}.mvt"] } } },
  ]) {
    assert.equal(pickVectorSource(junk), null, JSON.stringify(junk));
  }
});

test("every toggle group names layers that exist in the layer list", () => {
  const ids = new Set<string>(SCOPE_LAYER_IDS);
  for (const [group, layers] of Object.entries(SCOPE_LAYER_GROUPS)) {
    assert.ok(layers.length > 0, group);
    for (const id of layers) assert.ok(ids.has(id), `${group}: ${id}`);
  }
});

test("a layer is hidden while its toggle is off, and the glass never is", () => {
  const off = scopeLayerVisibility({ ...ALL_ON, geo: false, wx: false });
  assert.equal(off["scope-coast"], false);
  assert.equal(off["scope-border-in"], false);
  assert.equal(off["scope-wx"], false);
  assert.equal(off["scope-rings"], true);
  assert.equal(off["scope-glass"], true);

  const none = Object.fromEntries(Object.keys(ALL_ON).map((k) => [k, false])) as ScopeLayerToggles;
  const hidden = scopeLayerVisibility(none);
  for (const id of SCOPE_LAYER_IDS) assert.equal(hidden[id], id === "scope-glass", id);

  const ctx = { palette: SCOPE_PALETTES.terminal, toggles: none, wxOpacity: 0.3, maxTier: 2 };
  const fixes = scopeLayer("scope-fixes", ctx);
  assert.equal(fixes.type === "symbol" && fixes.layout?.visibility, "none");
});

test("paint updates colour every map layer from the palette", () => {
  // A palette whose every colour is different, so each update names its key.
  const keys = Object.keys(SCOPE_PALETTES.terminal).filter((k) => k !== "history");
  const palette = Object.fromEntries(
    keys.map((key, i) => [key, `#${(i + 1).toString(16).padStart(6, "0")}`]),
  ) as unknown as ScopePalette;
  const byColour = new Map(keys.map((key) => [palette[key as keyof ScopePalette] as string, key]));

  const updates = scopePaintUpdates(palette);
  const coloured = new Set(updates.map(([id]) => id));
  for (const id of SCOPE_LAYER_IDS) {
    if (id === "scope-wx") continue; // weather is a picture, dimmed by its own brightness
    assert.ok(coloured.has(id), id);
  }
  for (const [id, property, value] of updates) {
    assert.ok(byColour.has(value), `${id} ${property}`);
    const spec = scopeLayer(id, { palette, toggles: ALL_ON, wxOpacity: 1, maxTier: 2 });
    const paint = spec.paint as Record<string, unknown>;
    assert.equal(paint[property], value, `${id} ${property}`);
  }
  assert.ok(updates.some(([id, p, v]) => id === "scope-glass" && p === "background-color" && v === palette.background));
  assert.ok(updates.some(([id, p, v]) => id === "scope-rings" && p === "line-color" && v === palette.ring));
  assert.ok(updates.some(([id, p, v]) => id === "scope-navaids" && p === "icon-color" && v === palette.symbol));
  assert.ok(updates.some(([id, p, v]) => id === "scope-airways" && p === "line-color" && v === palette.airway));
});

test("ring, runway and symbol layers are ordered above the geography", () => {
  const at = (id: (typeof SCOPE_LAYER_IDS)[number]) => SCOPE_LAYER_IDS.indexOf(id);
  const under = [
    "scope-sea",
    "scope-wx",
    "scope-coast",
    "scope-water",
    "scope-border",
    "scope-border-in",
    "scope-airspace-sua",
    "scope-airspace",
  ] as const;
  const over = [
    "scope-rings",
    "scope-centrelines",
    "scope-runways-other",
    "scope-runways",
    "scope-airports",
    "scope-fixes",
    "scope-navaids",
  ] as const;
  const top = Math.max(...under.map(at));
  for (const id of over) assert.ok(at(id) > top, id);
  assert.equal(at("scope-glass"), 0);
  const [glass] = scopeBlankStyle("#0E0E0E").layers;
  assert.equal(glass.id, "scope-glass");
  assert.deepEqual(glass.paint, { "background-color": "#0E0E0E" });
});

test("a layer added late goes under the next layer up that is on the map", () => {
  const onMap = new Set(["scope-glass", "scope-airways", "scope-rings", "scope-navaids"]);
  const has = (id: string) => onMap.has(id);
  assert.equal(scopeBeforeId("scope-coast", has), "scope-airways");
  assert.equal(scopeBeforeId("scope-wx", has), "scope-airways");
  assert.equal(scopeBeforeId("scope-airspace", has), "scope-airways");
  assert.equal(scopeBeforeId("scope-fixes", has), "scope-navaids");
  assert.equal(scopeBeforeId("scope-navaids", has), undefined);
});

test("every layer draws from a known source, and each source has layers", () => {
  const sources = new Set<string>(Object.values(SCOPE_SOURCES));
  for (const id of SCOPE_LAYER_IDS) {
    const source = scopeLayerSource(id);
    if (id === "scope-glass") assert.equal(source, null);
    else assert.ok(source && sources.has(source), id);
  }
  for (const source of Object.values(SCOPE_SOURCES)) {
    assert.ok(scopeLayersForSource(source).length > 0, source);
  }
  for (const source of SCOPE_DATA_SOURCES) assert.ok(sources.has(source));
});

test("approach fixes show close in, SID and STAR fixes mid-range, en-route fixes always", () => {
  assert.equal(fixTierForRange(250), 0);
  assert.equal(fixTierForRange(60.1), 0);
  assert.equal(fixTierForRange(60), 1);
  assert.equal(fixTierForRange(20.1), 1);
  assert.equal(fixTierForRange(20), 2);
  assert.equal(fixTierForRange(5), 2);

  const ctx = { palette: SCOPE_PALETTES.enroute, toggles: ALL_ON, wxOpacity: 1, maxTier: 1 };
  const fixes = scopeLayer("scope-fixes", ctx);
  assert.match(JSON.stringify(fixes.type === "symbol" && fixes.filter), /"<=",\["get","tier"\],1/);
});

test("a longitude wraps to the copy nearest the centre", () => {
  assert.equal(wrapLngNear(-179, 179), 181);
  assert.equal(wrapLngNear(179, -179), -181);
  assert.equal(wrapLngNear(10, 0), 10);
  assert.equal(wrapLngNear(-170, 0), -170);
  assert.equal(wrapLngNear(-73.78, -73.78), -73.78);
});

test("the scope is off centre once the centre has moved more than a sliver of the range", () => {
  assert.equal(scopeOffCentre(0, 40), false);
  assert.equal(scopeOffCentre(0.5, 40), false);
  assert.equal(scopeOffCentre(0.6, 40), true);
  assert.equal(scopeOffCentre(0.15, 5), true);
  assert.equal(scopeOffCentre(0.05, 5), false);
});

test("label points follow the toggles, the fix tier and the view", () => {
  const point = (id: string, kind: ScopeMapPoint["kind"], lng: number, lat: number, tier = 0): ScopeMapPoint => ({
    id,
    kind,
    lng,
    lat,
    label: id,
    rank: 0,
    tier,
  });
  const points = [
    point("CRI", "vor", -73.8, 40.6),
    point("KJFK", "airport", -73.78, 40.64),
    point("ROBER", "fix", -73.9, 40.7, 0),
    point("ZALPO", "fix", -73.7, 40.5, 2),
    point("FAR", "vor", -60, 40.6),
  ];
  const view = { west: -74.5, south: 40, east: -73, north: 41.2 };
  const ids = (f: Partial<Parameters<typeof labelPointsInView>[1]>) =>
    labelPointsInView(points, { nav: true, fix: true, airports: true, maxTier: 2, view, margin: 0.1, ...f }).map(
      (p) => p.id,
    );

  assert.deepEqual(ids({}), ["CRI", "KJFK", "ROBER", "ZALPO"]);
  assert.deepEqual(ids({ maxTier: 0 }), ["CRI", "KJFK", "ROBER"]);
  assert.deepEqual(ids({ nav: false, airports: false }), ["ROBER", "ZALPO"]);
  assert.deepEqual(ids({ fix: false }), ["CRI", "KJFK"]);

  // Across the antimeridian the view's longitudes run past 180.
  const fiji = [point("NAN", "vor", -179.5, -17.7), point("NFFN", "airport", 177.4, -17.75)];
  const across = { west: 176, south: -19, east: 181, north: -16 };
  assert.deepEqual(
    labelPointsInView(fiji, { nav: true, fix: true, airports: true, maxTier: 2, view: across, margin: 0 }).map(
      (p) => p.id,
    ),
    ["NAN", "NFFN"],
  );
});

test("the plain view fills the water and outlines nothing; the controller looks do the opposite", () => {
  const plain = scopeLayerVisibility(ALL_ON, "plain");
  assert.equal(plain["scope-sea"], true);
  for (const id of ["scope-coast", "scope-water", "scope-border", "scope-border-in", "scope-centrelines", "scope-airports"] as const) {
    assert.equal(plain[id], false, id);
  }
  assert.equal(plain["scope-runways"], true);
  for (const preset of [undefined, "terminal", "enroute"] as const) {
    const shown = scopeLayerVisibility(ALL_ON, preset);
    for (const id of SCOPE_LAYER_IDS) assert.equal(shown[id], id !== "scope-sea", `${preset} ${id}`);
  }
});

test("other airports' runways are drawn in the plain view only when it names them", () => {
  assert.equal(scopeLayerVisibility(ALL_ON, "plain")["scope-runways-other"], true);
  assert.equal(scopeLayerVisibility({ ...ALL_ON, labels: false }, "plain")["scope-runways-other"], false);
  assert.equal(scopeLayerVisibility({ ...ALL_ON, labels: false }, "terminal")["scope-runways-other"], true);
});

test("the plain view draws the home runways heaviest, and the others more quietly", () => {
  const palette = SCOPE_PALETTES.plain;
  const colours = new Map(scopePaintUpdates(palette, "plain").map(([id, , value]) => [id, value]));
  assert.equal(colours.get("scope-runways"), palette.map);
  assert.equal(colours.get("scope-runways-other"), palette.symbol);

  const widths = new Map(scopeLineWidths("plain"));
  const heaviest = Math.max(...widths.values());
  assert.equal(widths.get("scope-runways"), heaviest);
  assert.ok((widths.get("scope-runways-other") ?? heaviest) < heaviest);
  // What scopeLayer builds agrees with the updates sent when the look changes.
  const spec = scopeLayer("scope-runways", { palette, toggles: ALL_ON, wxOpacity: 1, maxTier: 2, preset: "plain" });
  assert.equal((spec.paint as Record<string, unknown>)["line-width"], widths.get("scope-runways"));
});

test("the plain view has two rings in round numbers; a controller's are as set", () => {
  const plain = (range: number) => scopeRings({ range, ringSpacing: 5 }, "plain");
  assert.deepEqual(plain(40), { spacingNm: 20, maxNm: 40 });
  assert.deepEqual(plain(30), { spacingNm: 10, maxNm: 20 });
  assert.deepEqual(plain(5), { spacingNm: 2, maxNm: 4 });
  assert.deepEqual(plain(250), { spacingNm: 100, maxNm: 200 });
  // Closer in than its smallest step, it still draws one.
  assert.equal(plain(1).spacingNm, 1);
  // Turned off, they are off in every look.
  assert.equal(scopeRings({ range: 40, ringSpacing: 0 }, "plain").spacingNm, 0);
  assert.equal(scopeRings({ range: 40, ringSpacing: 5 }, "terminal").spacingNm, 5);
});

test("the controller looks keep their map exactly", () => {
  for (const preset of ["terminal", "enroute"] as const) {
    assert.deepEqual(scopePaintUpdates(SCOPE_PALETTES[preset], preset), scopePaintUpdates(SCOPE_PALETTES[preset]));
    assert.deepEqual(scopeLineWidths(preset), scopeLineWidths());
    for (const id of SCOPE_LAYER_IDS) {
      const ctx = { palette: SCOPE_PALETTES[preset], toggles: ALL_ON, wxOpacity: 0.3, maxTier: 2 };
      assert.deepEqual(scopeLayer(id, { ...ctx, preset }), scopeLayer(id, ctx), `${preset} ${id}`);
    }
  }
});
