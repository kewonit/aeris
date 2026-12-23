import assert from "node:assert/strict";
import test from "node:test";
import { getAttributions, MAP_STYLES } from "./map-styles";

const labels = (...args: Parameters<typeof getAttributions>) =>
  getAttributions(...args).map((entry) => entry.label);

test("CARTO maps credit OpenStreetMap contributors and CARTO, nothing else", () => {
  assert.deepEqual(labels("dark"), ["© OpenStreetMap contributors", "© CARTO"]);
  assert.deepEqual(labels("voyager-labels"), [
    "© OpenStreetMap contributors",
    "© CARTO",
  ]);
});

test("the terrain map adds a link to the terrain sources", () => {
  assert.deepEqual(labels("dark-terrain"), [
    "© OpenStreetMap contributors",
    "© CARTO",
    "Terrain sources",
  ]);
});

test("Esri maps say Powered by Esri and credit OpenStreetMap", () => {
  for (const style of ["satellite", "topo"]) {
    assert.deepEqual(labels(style), [
      "Powered by Esri",
      "© OpenStreetMap contributors",
    ]);
  }
});

test("MapLibre is never credited on the map", () => {
  for (const style of MAP_STYLES) {
    assert.ok(!labels(style.id).some((label) => /maplibre/i.test(label)));
  }
});

test("only the provider the aircraft come from is credited", () => {
  assert.deepEqual(labels("dark", { flightSource: "adsbfi" }).slice(2), [
    "adsb.fi",
  ]);
  assert.deepEqual(labels("dark", { flightSource: "adsb" }).slice(2), [
    "adsb.lol (ODbL)",
  ]);
  assert.deepEqual(labels("dark", { flightSource: "airplanes" }).slice(2), [
    "airplanes.live",
  ]);
  assert.deepEqual(labels("dark", { flightSource: "opensky" }).slice(2), [
    "The OpenSky Network",
  ]);
  assert.deepEqual(labels("dark", { flightSource: "none" }).slice(2), []);
  assert.deepEqual(labels("dark", { flightSource: null }).slice(2), []);
});

test("overlays are credited only while they are on", () => {
  assert.deepEqual(
    labels("dark", { showWeatherRadar: true, showAirspace: true }).slice(2),
    ["RainViewer", "OpenAIP"],
  );
  assert.deepEqual(labels("dark", {}).slice(2), []);
});

test("the scope credits OpenStreetMap contributors and CARTO while its coastline or borders are drawn", () => {
  assert.deepEqual(labels("scope", { showGeography: true }), [
    "© OpenStreetMap contributors",
    "© CARTO",
  ]);
  assert.deepEqual(
    labels("scope", { showGeography: true, flightSource: "adsbfi" }),
    ["© OpenStreetMap contributors", "© CARTO", "adsb.fi"],
  );
});

test("with its geography off, the scope credits only the provider and overlays", () => {
  assert.deepEqual(labels("scope"), []);
  assert.deepEqual(labels("scope", { showGeography: false, flightSource: "airplanes" }), [
    "airplanes.live",
  ]);
  assert.deepEqual(
    labels("scope", { flightSource: "adsb", showWeatherRadar: true, showAirspace: true }),
    ["adsb.lol (ODbL)", "RainViewer", "OpenAIP"],
  );
});

test("the scope credits RainViewer and OpenAIP only while those are on", () => {
  const base = { showGeography: true, flightSource: "opensky" };
  assert.deepEqual(labels("scope", base).slice(3), []);
  assert.deepEqual(labels("scope", { ...base, showWeatherRadar: true }).slice(3), [
    "RainViewer",
  ]);
  assert.deepEqual(labels("scope", { ...base, showAirspace: true }).slice(3), ["OpenAIP"]);
  assert.deepEqual(
    labels("scope", { ...base, showWeatherRadar: true, showAirspace: true }).slice(3),
    ["RainViewer", "OpenAIP"],
  );
});

test("the scope never credits public-domain map data", () => {
  for (const showGeography of [true, false]) {
    for (const on of [true, false]) {
      const credits = labels("scope", {
        showGeography,
        showWeatherRadar: on,
        showAirspace: on,
        flightSource: "adsbfi",
      });
      assert.ok(
        !credits.some((label) => /ourairports|faa|natural earth|maplibre/i.test(label)),
        credits.join(", "),
      );
    }
  }
});

test("every linked credit links somewhere real", () => {
  for (const entry of getAttributions("dark-terrain", {
    flightSource: "adsb",
    showWeatherRadar: true,
    showAirspace: true,
  })) {
    if (entry.url) assert.match(entry.url, /^https:\/\//);
  }
});
