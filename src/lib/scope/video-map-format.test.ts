import assert from "node:assert/strict";
import test from "node:test";

import {
  cellKey,
  cellKeysForRadius,
  cellOrigin,
  isScopeCell,
  isScopeIndex,
} from "./video-map-format";

test("cell keys wrap at the antimeridian and clamp at the poles", () => {
  assert.equal(cellKey(0, 180), "22-0");
  assert.equal(cellKey(0, -180), "22-0");
  assert.equal(cellKey(52, 179.99), "35-89");
  assert.equal(cellKey(90, 0), "44-45");
  assert.equal(cellKey(-90, 0), "0-45");
  assert.deepEqual(cellOrigin("35-89"), { lat: 50, lng: 176 });

  assert.deepEqual(cellKeysForRadius(52, 179, 150), [
    "34-0",
    "34-88",
    "34-89",
    "35-0",
    "35-88",
    "35-89",
    "36-0",
    "36-88",
    "36-89",
  ]);

  const polar = cellKeysForRadius(89, 0, 100);
  assert.equal(polar.length, 90);
  assert.ok(polar.every((key) => key.startsWith("44-")));
  const south = cellKeysForRadius(-89.5, 10, 30);
  assert.equal(south.length, 90);
  assert.ok(south.every((key) => key.startsWith("0-")));
  // Near a pole a circle spans far more longitude than at its centre.
  assert.ok(cellKeysForRadius(86, 0, 150).length > 30);
});

test("a 150 nm radius at JFK asks for a handful of cells", () => {
  assert.deepEqual(cellKeysForRadius(40.6398, -73.7789, 150), [
    "32-25",
    "32-26",
    "32-27",
    "33-25",
    "33-26",
    "33-27",
  ]);
  assert.deepEqual(cellKeysForRadius(40.6398, -73.7789, 0), ["32-26"]);
});

test("cell and index shapes are checked field by field", () => {
  const cell = {
    v: 1,
    ap: [["KJFK", "JFK", 40.6398, -73.7789, 0, [["04L", 40.622, -73.7856, "22R", 40.6505, -73.7633, 0]]]],
    nv: [["JFK", 40.6329, -73.7713, 1]],
    fx: [["MERIT", 41.3819, -73.1375, 69]],
    aw: [["J79", 1, [41.3819, -73.1375, 40.55, -73.0]]],
  };
  assert.equal(isScopeCell(cell), true);
  assert.equal(isScopeCell({ ...cell, v: 2 }), false);
  assert.equal(isScopeCell({ ...cell, nv: [["JFK", 40.6, -73.7, 7]] }), false);
  assert.equal(isScopeCell({ ...cell, fx: [["MERIT", 91, -73.1, 4]] }), false);
  assert.equal(isScopeCell({ ...cell, aw: [["J79", 1, [41.3, -73.1]]] }), false);
  assert.equal(isScopeCell({ ...cell, ap: [["KJFK", null, 40.6, -73.7, 0, []]] }), false);

  const index = { v: 1, cellDeg: 4, build: "0123456789ab", cells: ["32-26"] };
  assert.equal(isScopeIndex(index), true);
  assert.equal(isScopeIndex({ ...index, cellDeg: 5 }), false);
  assert.equal(isScopeIndex({ ...index, build: "xyz" }), false);
  assert.equal(isScopeIndex({ ...index, cells: ["../etc"] }), false);
});
