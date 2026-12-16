import assert from "node:assert/strict";
import test from "node:test";

import { EMPTY_VIDEO_MAP_DATA } from "./types";
import {
  clearVideoMapCacheForTests,
  decodeScopeCell,
  loadVideoMapData,
  mergeScopeCells,
} from "./video-map-data";
import type { ScopeCell } from "./video-map-format";

type Routes = Record<string, () => Response>;

function json(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

async function withFetch(
  routes: Routes,
  run: (requests: string[], warnings: unknown[][]) => Promise<void>,
): Promise<void> {
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  const requests: string[] = [];
  const warnings: unknown[][] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    requests.push(url);
    const route = routes[url];
    if (!route) throw new Error(`Unexpected request: ${url}`);
    return route();
  }) as typeof fetch;
  console.warn = (...args: unknown[]) => {
    warnings.push(args);
  };
  clearVideoMapCacheForTests();
  try {
    await run(requests, warnings);
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
    clearVideoMapCacheForTests();
  }
}

const BUILD = "0123456789ab";
const INDEX = "/data/scope/index.json";
const cellUrl = (key: string) => `/data/scope/cells/${key}.json?v=${BUILD}`;

/** JFK's cell: the airport, a VOR-DME, two fixes and J79 into the next cell. */
const JFK_CELL: ScopeCell = {
  v: 1,
  ap: [
    [
      "KJFK",
      "JFK",
      40.6398,
      -73.7789,
      0,
      [["04L", 40.62202, -73.7856, "22R", 40.65051, -73.76332, 0]],
    ],
    ["KXXX", 0, 39.1, -77.9, 2, []],
  ],
  nv: [["JFK", 40.6329, -73.7713, 1]],
  fx: [
    ["MERIT", 41.3819, -73.1375, 1 | 4 | 64],
    ["CAMRN", 40.0172, -73.8612, 1 | 8],
    ["ZAPPO", 40.68, -73.8, 32],
  ],
  aw: [["J79", 1, [41.3819, -73.1375, 40.55, -73.0, 39.5, -72.5]]],
};

/** The cell to the north, holding the same J79 leg again. */
const NORTH_CELL: ScopeCell = {
  v: 1,
  ap: [],
  nv: [["FAR", 43.9, -70.1, 4]],
  fx: [],
  aw: [["J79", 1, [42.5, -73.5, 41.3819, -73.1375, 40.55, -73.0]]],
};

test("decoding a cell yields typed records", () => {
  const decoded = decodeScopeCell(JFK_CELL);
  const [jfk, small] = decoded.airports;
  assert.equal(jfk.ident, "KJFK");
  assert.equal(jfk.iata, "JFK");
  assert.equal(jfk.size, 0);
  assert.equal(small.iata, null);
  const [rwy] = jfk.runways;
  assert.equal(rwy.airport, "KJFK");
  assert.equal(rwy.le, "04L");
  assert.equal(rwy.he, "22R");
  assert.equal(rwy.quality, 0);
  assert.ok(Math.abs(rwy.lengthNm - 1.99) < 0.02);
  assert.ok(Math.abs(rwy.headingDeg - 31) < 0.5);

  assert.deepEqual(decoded.navaids, [
    { ident: "JFK", lat: 40.6329, lng: -73.7713, kind: "vordme" },
  ]);
  assert.deepEqual(
    decoded.fixes.map((f) => [f.id, f.rnav, f.tier]),
    [
      ["MERIT", true, 0],
      ["CAMRN", true, 1],
      ["ZAPPO", false, 2],
    ],
  );
  assert.deepEqual(decoded.airways, [
    { airway: "J79", high: true, from: [-73.1375, 41.3819], to: [-73.0, 40.55] },
    { airway: "J79", high: true, from: [-73.0, 40.55], to: [-72.5, 39.5] },
  ]);
});

test("merging drops far points and duplicate segments", () => {
  const merged = mergeScopeCells(
    [JFK_CELL, NORTH_CELL],
    { lat: 40.6398, lng: -73.7789 },
    60,
  );
  assert.deepEqual(merged.airports.map((a) => a.ident), ["KJFK"]);
  assert.deepEqual(merged.navaids.map((n) => n.ident), ["JFK"]);
  assert.deepEqual(merged.fixes.map((f) => f.id), ["MERIT", "CAMRN", "ZAPPO"]);
  assert.deepEqual(
    merged.airways.map((s) => [s.from[1], s.to[1]]),
    [
      [41.3819, 40.55],
      [40.55, 39.5],
      [42.5, 41.3819],
    ],
  );

  const tight = mergeScopeCells([JFK_CELL], { lat: 40.6398, lng: -73.7789 }, 5);
  assert.deepEqual(tight.fixes.map((f) => f.id), ["ZAPPO"]);
  // Legs with an end within the radius plus 50 nm stay.
  assert.equal(tight.airways.length, 2);
});

test("loads the cells around a point once and shares them", async () => {
  await withFetch(
    {
      [INDEX]: () => json({ v: 1, cellDeg: 4, build: BUILD, cells: ["32-26", "33-26", "40-40"] }),
      [cellUrl("32-26")]: () => json(JFK_CELL),
      [cellUrl("33-26")]: () => json(NORTH_CELL),
    },
    async (requests) => {
      const near = await loadVideoMapData(40.6398, -73.7789, 60);
      assert.equal(near.build, BUILD);
      assert.equal(near.cellsRequested, 1);
      assert.equal(near.cellsLoaded, 1);
      assert.deepEqual(near.airports.map((a) => a.ident), ["KJFK"]);

      const far = await loadVideoMapData(40.6398, -73.7789, 150);
      assert.equal(far.cellsRequested, 2);
      assert.equal(far.cellsLoaded, 2);
      assert.deepEqual(requests, [INDEX, cellUrl("32-26"), cellUrl("33-26")]);
    },
  );
});

test("a missing index gives the empty map with one warning", async () => {
  await withFetch(
    { [INDEX]: () => new Response("", { status: 404 }) },
    async (requests, warnings) => {
      assert.equal(await loadVideoMapData(40.6, -73.8, 60), EMPTY_VIDEO_MAP_DATA);
      assert.equal(await loadVideoMapData(40.6, -73.8, 150), EMPTY_VIDEO_MAP_DATA);
      assert.equal(warnings.length, 1);
      // The index is asked for again, in case the failure was passing.
      assert.deepEqual(requests, [INDEX, INDEX]);
    },
  );
});

test("a cell that fails is skipped and asked for again next time", async () => {
  let fail = true;
  await withFetch(
    {
      [INDEX]: () => json({ v: 1, cellDeg: 4, build: BUILD, cells: ["32-26", "33-26"] }),
      [cellUrl("32-26")]: () => json(JFK_CELL),
      [cellUrl("33-26")]: () => (fail ? new Response("", { status: 500 }) : json(NORTH_CELL)),
    },
    async (requests) => {
      const first = await loadVideoMapData(40.6398, -73.7789, 150);
      assert.equal(first.cellsRequested, 2);
      assert.equal(first.cellsLoaded, 1);
      assert.deepEqual(first.airports.map((a) => a.ident), ["KJFK"]);

      fail = false;
      const second = await loadVideoMapData(40.6398, -73.7789, 150);
      assert.equal(second.cellsLoaded, 2);
      assert.equal(requests.filter((url) => url === cellUrl("33-26")).length, 2);
      assert.equal(requests.filter((url) => url === cellUrl("32-26")).length, 1);
    },
  );
});

test("an aborted caller stops waiting without cancelling the shared fetch", async () => {
  await withFetch(
    {
      [INDEX]: () => json({ v: 1, cellDeg: 4, build: BUILD, cells: ["32-26"] }),
      [cellUrl("32-26")]: () => json(JFK_CELL),
    },
    async (requests) => {
      const controller = new AbortController();
      const aborted = loadVideoMapData(40.6398, -73.7789, 60, controller.signal);
      controller.abort();
      await assert.rejects(aborted, { name: "AbortError" });

      const data = await loadVideoMapData(40.6398, -73.7789, 60);
      assert.equal(data.cellsLoaded, 1);
      assert.equal(requests.filter((url) => url === INDEX).length, 1);
    },
  );
});
