import assert from "node:assert/strict";
import test from "node:test";

import { strToU8, zipSync } from "fflate";

import { bearingDeg, distanceNm } from "../../src/lib/scope/geo";
import {
  FIX_AIRWAY,
  FIX_ENROUTE_HIGH,
  FIX_ENROUTE_LOW,
  FIX_IAP,
  FIX_RNAV,
  FIX_SID,
  FIX_STAR,
} from "../../src/lib/scope/video-map-format";
import {
  assignCells,
  buildAirportRunways,
  buildScopeData,
  currentNasrCycle,
  fixChartFlags,
  nasrCsvText,
  nasrUrl,
  parseNasrCycle,
  previousNasrCycle,
  resolveAirways,
  segmentCellKeys,
  selectAirports,
  selectFixes,
  selectNavaids,
  serializeScopeCells,
  type AirportRow,
  type ListedAirports,
  type NasrAwyRow,
  type NasrFixRow,
  type NasrNavRow,
  type OurNavaidRow,
  type RunwayRow,
} from "./lib";

const NONE_LISTED: ListedAirports = { icao: new Set(), iata: new Set() };

function airport(overrides: Partial<AirportRow>): AirportRow {
  return {
    ident: "KAAA",
    type: "small_airport",
    latitude_deg: "40",
    longitude_deg: "-74",
    iso_country: "US",
    icao_code: "",
    iata_code: "",
    gps_code: "",
    ...overrides,
  };
}

function runway(overrides: Partial<RunwayRow>): RunwayRow {
  return {
    airport_ident: "KAAA",
    length_ft: "5000",
    surface: "ASP",
    closed: "0",
    le_ident: "09",
    le_latitude_deg: "",
    le_longitude_deg: "",
    le_heading_degT: "",
    he_ident: "27",
    he_latitude_deg: "",
    he_longitude_deg: "",
    he_heading_degT: "",
    ...overrides,
  };
}

function nasrNav(overrides: Partial<NasrNavRow>): NasrNavRow {
  return {
    NAV_ID: "JFK",
    NAV_TYPE: "VOR/DME",
    NAV_STATUS: "OPERATIONAL IFR",
    LAT_DECIMAL: "40.6",
    LONG_DECIMAL: "-73.8",
    ...overrides,
  };
}

function ourNav(overrides: Partial<OurNavaidRow>): OurNavaidRow {
  return {
    ident: "LON",
    type: "VOR-DME",
    latitude_deg: "51.48",
    longitude_deg: "-0.46",
    iso_country: "GB",
    ...overrides,
  };
}

function fix(overrides: Partial<NasrFixRow>): NasrFixRow {
  return {
    FIX_ID: "AAAAA",
    LAT_DECIMAL: "40",
    LONG_DECIMAL: "-74",
    FIX_USE_CODE: "WP",
    CHARTS: "ENROUTE LOW",
    ...overrides,
  };
}

function awy(overrides: Partial<NasrAwyRow>): NasrAwyRow {
  return {
    AWY_ID: "V1",
    AWY_LOCATION: "C",
    POINT_SEQ: "10",
    FROM_POINT: "AAAAA",
    FROM_PT_TYPE: "RP",
    AWY_SEG_GAP_FLAG: "N",
    ...overrides,
  };
}

function csv(rows: readonly Record<string, string>[]): string {
  const fields = Object.keys(rows[0]);
  const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
  return [
    fields.map(quote).join(","),
    ...rows.map((row) => fields.map((field) => quote(row[field])).join(",")),
  ].join("\r\n");
}

test("keeps large, medium and listed airports and small ones with a long paved runway", () => {
  const airports = selectAirports(
    [
      airport({ ident: "KLRG", type: "large_airport" }),
      airport({ ident: "KMED", type: "medium_airport", iata_code: "MED" }),
      airport({ ident: "KLST", gps_code: "KLST" }),
      airport({ ident: "XIAT", iata_code: "XIA" }),
      airport({ ident: "KPAV" }),
      airport({ ident: "KSHT" }),
      airport({ ident: "KGRS" }),
    ],
    [
      runway({ airport_ident: "KPAV", length_ft: "3200", surface: "ASPH-G" }),
      runway({ airport_ident: "KSHT", length_ft: "2500", surface: "ASP" }),
      runway({ airport_ident: "KGRS", length_ft: "6000", surface: "TURF" }),
    ],
    { icao: new Set(["KLST"]), iata: new Set(["XIA"]) },
  );
  assert.deepEqual(
    airports.map((a) => [a.ident, a.size, a.iata]),
    [
      ["KLRG", 0, null],
      ["KLST", 2, null],
      ["KMED", 1, "MED"],
      ["KPAV", 2, null],
      ["XIAT", 2, "XIA"],
    ],
  );
});

test("skips heliports, closed airports and closed runways", () => {
  const airports = selectAirports(
    [
      airport({ ident: "HELI", type: "heliport" }),
      airport({ ident: "SHUT", type: "closed" }),
      airport({ ident: "KOPN", type: "medium_airport" }),
      airport({ ident: "KCLS" }),
    ],
    [
      runway({ airport_ident: "KOPN", le_ident: "09", le_heading_degT: "90" }),
      runway({ airport_ident: "KOPN", le_ident: "18", closed: "1", le_heading_degT: "180" }),
      runway({ airport_ident: "KOPN", le_ident: "04", length_ft: "", le_heading_degT: "40" }),
      runway({ airport_ident: "KCLS", closed: "1", length_ft: "8000" }),
    ],
    NONE_LISTED,
  );
  assert.deepEqual(airports.map((a) => a.ident), ["KOPN"]);
  assert.deepEqual(airports[0].runways.map((r) => r[0]), ["09"]);
});

test("uses surveyed ends when both exist", () => {
  const [rwy] = buildAirportRunways({ lat: 40, lng: -74 }, [
    runway({
      le_latitude_deg: "40.0000123",
      le_longitude_deg: "-74.01",
      he_latitude_deg: "40.0000456",
      he_longitude_deg: "-73.99",
      le_heading_degT: "45",
    }),
  ]);
  assert.deepEqual(rwy, ["09", 40.00001, -74.01, "27", 40.00005, -73.99, 0]);
});

test("synthesises a runway from reference point, true heading and length", () => {
  const [rwy] = buildAirportRunways({ lat: 40, lng: -74 }, [
    runway({ length_ft: "6076", le_heading_degT: "92", he_heading_degT: "272" }),
  ]);
  const [, leLat, leLng, , heLat, heLng, quality] = rwy;
  assert.equal(quality, 1);
  assert.ok(Math.abs(distanceNm(leLat, leLng, heLat, heLng) - 1) < 0.001);
  assert.ok(Math.abs(bearingDeg(leLat, leLng, heLat, heLng) - 92) < 0.1);
  assert.ok(distanceNm(40, -74, (leLat + heLat) / 2, (leLng + heLng) / 2) < 0.01);

  const [fromHigh] = buildAirportRunways({ lat: 40, lng: -74 }, [
    runway({ he_heading_degT: "272" }),
  ]);
  assert.equal(fromHigh[6], 1);
  assert.ok(Math.abs(bearingDeg(fromHigh[1], fromHigh[2], fromHigh[4], fromHigh[5]) - 92) < 0.1);
});

test("falls back to the runway number and skips non-numeric idents", () => {
  const runways = buildAirportRunways({ lat: 40, lng: -74 }, [
    runway({ le_ident: "04L", he_ident: "22R" }),
    runway({ le_ident: "N", he_ident: "S" }),
    runway({ le_ident: "H1", he_ident: "" }),
  ]);
  assert.equal(runways.length, 1);
  const [le, leLat, leLng, he, heLat, heLng, quality] = runways[0];
  assert.deepEqual([le, he, quality], ["04L", "22R", 2]);
  assert.ok(Math.abs(bearingDeg(leLat, leLng, heLat, heLng) - 40) < 0.1);
});

test("collapses synthesised parallels", () => {
  const runways = buildAirportRunways({ lat: 40, lng: -74 }, [
    runway({ le_ident: "04L", he_ident: "22R", length_ft: "9000", le_heading_degT: "40" }),
    runway({ le_ident: "04R", he_ident: "22L", length_ft: "12000", le_heading_degT: "41" }),
    runway({ le_ident: "13", he_ident: "31", length_ft: "7000", le_heading_degT: "130" }),
    runway({ le_ident: "22", he_ident: "04", length_ft: "3000", le_heading_degT: "222" }),
  ]);
  assert.deepEqual(runways.map((r) => r[0]), ["04R", "13"]);
});

test("rejects ends far from the airport", () => {
  const [rwy] = buildAirportRunways({ lat: 40, lng: -74 }, [
    runway({
      le_latitude_deg: "41",
      le_longitude_deg: "-74.01",
      he_latitude_deg: "41",
      he_longitude_deg: "-73.99",
      le_heading_degT: "90",
    }),
  ]);
  assert.equal(rwy[6], 1);
  assert.ok(distanceNm(40, -74, rwy[1], rwy[2]) < 1);
});

test("maps both sources' navaid types to one code and drops shut-down aids", () => {
  const navaids = selectNavaids(
    [
      nasrNav({ NAV_ID: "AAA", NAV_TYPE: "VOR" }),
      nasrNav({ NAV_ID: "BBB", NAV_TYPE: "VOR/DME" }),
      nasrNav({ NAV_ID: "CCC", NAV_TYPE: "VORTAC" }),
      nasrNav({ NAV_ID: "DDD", NAV_TYPE: "TACAN" }),
      nasrNav({ NAV_ID: "EE", NAV_TYPE: "NDB" }),
      nasrNav({ NAV_ID: "FF", NAV_TYPE: "NDB/DME" }),
      nasrNav({ NAV_ID: "GGG", NAV_TYPE: "DME" }),
      nasrNav({ NAV_ID: "HHH", NAV_TYPE: "VOT" }),
      nasrNav({ NAV_ID: "III", NAV_TYPE: "VORTAC", NAV_STATUS: "SHUTDOWN" }),
    ],
    [
      ourNav({ ident: "OA", type: "VOR" }),
      ourNav({ ident: "OB", type: "VOR-DME" }),
      ourNav({ ident: "OC", type: "VORTAC" }),
      ourNav({ ident: "OD", type: "TACAN" }),
      ourNav({ ident: "OE", type: "NDB" }),
      ourNav({ ident: "OF", type: "NDB-DME" }),
      ourNav({ ident: "OG", type: "DME" }),
      ourNav({ ident: "OH", type: "VOT" }),
    ],
  );
  assert.deepEqual(
    navaids.map((n) => [n.ident, n.type]),
    [
      ["AAA", 0],
      ["BBB", 1],
      ["CCC", 2],
      ["DDD", 3],
      ["EE", 4],
      ["FF", 5],
      ["GGG", 6],
      ["OA", 0],
      ["OB", 1],
      ["OC", 2],
      ["OD", 3],
      ["OE", 4],
      ["OF", 5],
      ["OG", 6],
    ],
  );
});

test("prefers NASR over OurAirports for the same US aid", () => {
  const navaids = selectNavaids(
    [
      nasrNav({ NAV_ID: "JFK", LAT_DECIMAL: "40.63", LONG_DECIMAL: "-73.77" }),
      nasrNav({ NAV_ID: "YYZ", LAT_DECIMAL: "43.67", LONG_DECIMAL: "-79.63" }),
    ],
    [
      ourNav({ ident: "JFK", latitude_deg: "40.64", longitude_deg: "-73.77", iso_country: "US" }),
      ourNav({ ident: "SJU", latitude_deg: "18.44", longitude_deg: "-65.99", iso_country: "PR" }),
      ourNav({ ident: "YYZ", latitude_deg: "43.68", longitude_deg: "-79.62", iso_country: "CA" }),
      ourNav({ ident: "YYZ", latitude_deg: "49.9", longitude_deg: "-97.2", iso_country: "CA" }),
    ],
  );
  assert.deepEqual(
    navaids.map((n) => [n.ident, n.lat, n.lng]),
    [
      ["JFK", 40.63, -73.77],
      ["YYZ", 43.67, -79.63],
      ["YYZ", 49.9, -97.2],
    ],
  );
});

test("keeps waypoints and reporting points and drops other fix uses", () => {
  const fixes = selectFixes(
    [
      fix({ FIX_ID: "WAYPT", FIX_USE_CODE: "WP   " }),
      fix({ FIX_ID: "REPPT", FIX_USE_CODE: "RP" }),
      fix({ FIX_ID: "RADAR", FIX_USE_CODE: "RADAR" }),
      fix({ FIX_ID: "MILRP", FIX_USE_CODE: "MR" }),
      fix({ FIX_ID: "CNFIX", FIX_USE_CODE: "CN" }),
      fix({ FIX_ID: "VFRPT", FIX_USE_CODE: "VFR" }),
      fix({ FIX_ID: "NOCHT", FIX_USE_CODE: "WP", CHARTS: "NOT REQUIRED" }),
    ],
    new Set(),
  );
  assert.deepEqual(
    fixes.map((f) => [f.id, f.flags]),
    [
      ["RADAR", FIX_ENROUTE_LOW],
      ["REPPT", FIX_ENROUTE_LOW],
      ["WAYPT", FIX_RNAV | FIX_ENROUTE_LOW],
    ],
  );
});

test("derives chart flags", () => {
  assert.equal(
    fixChartFlags("CONTROLLER HIGH,ENROUTE HIGH,ENROUTE LOW,STAR"),
    FIX_ENROUTE_HIGH | FIX_ENROUTE_LOW | FIX_STAR,
  );
  assert.equal(fixChartFlags("SPECIAL DP,MILITARY SID"), FIX_SID);
  assert.equal(fixChartFlags("SID,SPECIAL IAP"), FIX_SID | FIX_IAP);
  assert.equal(fixChartFlags("MILITARY STAR"), FIX_STAR);
  assert.equal(fixChartFlags("SECTIONAL,NOT REQUIRED"), 0);

  const [onAirway] = selectFixes(
    [fix({ FIX_ID: "AWYPT", FIX_USE_CODE: "RP", CHARTS: "NOT REQUIRED" })],
    new Set(["AWYPT"]),
  );
  assert.equal(onAirway.flags, FIX_AIRWAY);
});

test("resolves airway points in sequence order", () => {
  const { runs, fixesOnAirways } = resolveAirways(
    [
      awy({ AWY_ID: "J1", POINT_SEQ: "30", FROM_POINT: "CCCCC", FROM_PT_TYPE: "WP" }),
      awy({ AWY_ID: "J1", POINT_SEQ: "10", FROM_POINT: "AAAAA" }),
      awy({ AWY_ID: "J1", POINT_SEQ: "20", FROM_POINT: "VOR", FROM_PT_TYPE: "VORTAC" }),
      awy({ AWY_ID: "J1", POINT_SEQ: "100", FROM_POINT: "DDDDD" }),
    ],
    [
      fix({ FIX_ID: "AAAAA", LAT_DECIMAL: "40", LONG_DECIMAL: "-74" }),
      fix({ FIX_ID: "CCCCC", LAT_DECIMAL: "42", LONG_DECIMAL: "-74" }),
      fix({ FIX_ID: "DDDDD", LAT_DECIMAL: "43", LONG_DECIMAL: "-74" }),
      fix({ FIX_ID: "VOR", LAT_DECIMAL: "0", LONG_DECIMAL: "0" }),
    ],
    [
      nasrNav({ NAV_ID: "VOR", NAV_TYPE: "VORTAC", LAT_DECIMAL: "41", LONG_DECIMAL: "-74" }),
      nasrNav({ NAV_ID: "VOR", NAV_TYPE: "VORTAC", LAT_DECIMAL: "30", LONG_DECIMAL: "-90" }),
    ],
  );
  assert.equal(runs.length, 1);
  assert.deepEqual(
    runs[0].points.map((p) => p.lat),
    [40, 41, 42, 43],
  );
  assert.equal(runs[0].hi, 1);
  assert.deepEqual([...fixesOnAirways].sort(), ["AAAAA", "CCCCC", "DDDDD"]);
});

test("breaks an airway at a gap flag or unresolved point", () => {
  const { runs } = resolveAirways(
    [
      awy({ POINT_SEQ: "10", FROM_POINT: "P1" }),
      awy({ POINT_SEQ: "20", FROM_POINT: "P2", AWY_SEG_GAP_FLAG: "Y" }),
      awy({ POINT_SEQ: "30", FROM_POINT: "P3" }),
      awy({ POINT_SEQ: "40", FROM_POINT: "P4" }),
      awy({ POINT_SEQ: "50", FROM_POINT: "U.S. CANADIAN BORDER-1", FROM_PT_TYPE: "" }),
      awy({ POINT_SEQ: "60", FROM_POINT: "P5" }),
      awy({ POINT_SEQ: "70", FROM_POINT: "MISSING" }),
      awy({ POINT_SEQ: "80", FROM_POINT: "P6" }),
    ],
    ["P1", "P2", "P3", "P4", "P5", "P6"].map((id, i) =>
      fix({ FIX_ID: id, LAT_DECIMAL: String(40 + i), LONG_DECIMAL: "-74" }),
    ),
    [],
  );
  assert.deepEqual(
    runs.map((run) => run.points.map((p) => p.lat)),
    [
      [40, 41],
      [42, 43],
    ],
  );
  assert.equal(runs[0].hi, 0);
});

test("puts a segment in every cell it crosses, including across the antimeridian", () => {
  assert.deepEqual([...segmentCellKeys(41, -75, 41, -69)].sort(), ["32-26", "32-27"]);
  assert.deepEqual([...segmentCellKeys(52, 179, 52, -179)].sort(), ["35-0", "35-89"]);

  const cells = assignCells({
    airports: [],
    navaids: [],
    fixes: [],
    runs: [
      {
        id: "A1",
        location: "A",
        hi: 0,
        points: [
          { lat: 52, lng: 175 },
          { lat: 52, lng: 179 },
          { lat: 52, lng: -177 },
        ],
      },
    ],
  });
  assert.deepEqual([...cells.keys()], ["35-0", "35-88", "35-89"]);
  assert.deepEqual(cells.get("35-88")!.aw, [["A1", 0, [52, 175, 52, 179]]]);
  assert.deepEqual(cells.get("35-89")!.aw, [["A1", 0, [52, 175, 52, 179, 52, -177]]]);
  assert.deepEqual(cells.get("35-0")!.aw, [["A1", 0, [52, 179, 52, -177]]]);
});

test("a rerun over the same inputs is byte-identical", () => {
  const airports = [
    airport({ ident: "KJFK", type: "large_airport", iata_code: "JFK", latitude_deg: "40.6399", longitude_deg: "-73.7787" }),
    airport({ ident: "KLGA", type: "large_airport", iata_code: "LGA", latitude_deg: "40.7772", longitude_deg: "-73.8726" }),
  ];
  const runways = [
    runway({ airport_ident: "KJFK", le_ident: "04L", he_ident: "22R", le_heading_degT: "31", length_ft: "12079" }),
    runway({ airport_ident: "KJFK", le_ident: "13R", he_ident: "31L", le_heading_degT: "121", length_ft: "14511" }),
    runway({ airport_ident: "KLGA", le_ident: "04", he_ident: "22", length_ft: "7001" }),
  ];
  const navaids = [ourNav({ ident: "LON" }), ourNav({ ident: "BIG", latitude_deg: "51.33", longitude_deg: "0.03" })];
  const fixes = [
    fix({ FIX_ID: "MERIT", LAT_DECIMAL: "41.38", LONG_DECIMAL: "-73.14" }),
    fix({ FIX_ID: "BETTE", LAT_DECIMAL: "40.55", LONG_DECIMAL: "-73.0", CHARTS: "STAR" }),
  ];
  const airwayRows = [
    awy({ AWY_ID: "J79", POINT_SEQ: "10", FROM_POINT: "MERIT" }),
    awy({ AWY_ID: "J79", POINT_SEQ: "20", FROM_POINT: "BETTE" }),
  ];
  const navs = [nasrNav({}), nasrNav({ NAV_ID: "DPK", LAT_DECIMAL: "40.79", LONG_DECIMAL: "-73.3" })];

  const build = (reverse: boolean) => {
    const order = <T>(rows: T[]) => (reverse ? [...rows].reverse() : rows);
    const result = buildScopeData(
      {
        airports: csv(order(airports)),
        runways: csv(order(runways)),
        navaids: csv(order(navaids)),
        nasrFix: csv(order(fixes)),
        nasrAwy: csv(order(airwayRows)),
        nasrNav: csv(order(navs)),
      },
      NONE_LISTED,
    );
    return { result, files: serializeScopeCells(result.cells).files };
  };

  const first = build(false);
  const second = build(false);
  const reversed = build(true);
  assert.deepEqual([...second.files], [...first.files]);
  assert.deepEqual([...reversed.files], [...first.files]);
  assert.deepEqual(first.result.counts, {
    airports: 2,
    runways: 3,
    runwaysSynthesised: 3,
    navaids: 4,
    fixes: 2,
    airways: 1,
    airwaySegments: 1,
    cells: 3,
  });
  assert.match(
    first.files.get("index.json")!,
    /^\{"v":1,"cellDeg":4,"build":"[0-9a-f]{12}","cells":\["32-26","35-44","35-45"\]\}\n$/,
  );
});

test("reads a NASR member from its archive or as plain CSV", () => {
  const text = 'FIX_ID,LAT_DECIMAL\r\n"AAAAA",40\r\n';
  const archive = zipSync({ "FIX_BASE.csv": strToU8(text), "FIX_NAV.csv": strToU8("x") });
  assert.equal(nasrCsvText(archive, "FIX_BASE.csv"), text);
  assert.equal(nasrCsvText(strToU8(text), "FIX_BASE.csv"), text);
  assert.throws(() => nasrCsvText(archive, "AWY_SEG_ALT.csv"), /does not contain/);
});

test("computes the NASR cycle and URL for a day", () => {
  assert.equal(currentNasrCycle(new Date("2026-11-26T00:00:00Z")), "2026-11-26");
  assert.equal(currentNasrCycle(new Date("2026-12-12T15:00:00Z")), "2026-11-26");
  assert.equal(currentNasrCycle(new Date("2026-12-23T23:59:59Z")), "2026-11-26");
  assert.equal(currentNasrCycle(new Date("2026-12-24T00:00:00Z")), "2026-12-24");
  assert.equal(currentNasrCycle(new Date("2026-11-25T12:00:00Z")), "2026-10-29");
  assert.equal(currentNasrCycle(new Date("2027-01-21T00:00:00Z")), "2027-01-21");
  assert.equal(previousNasrCycle("2026-12-24"), "2026-11-26");
  assert.equal(parseNasrCycle("24_Dec_2026"), "2026-12-24");
  assert.equal(parseNasrCycle("2026-11-26"), "2026-11-26");
  assert.throws(() => parseNasrCycle("2026-11-27"), /28-day cycle/);
  assert.equal(
    nasrUrl("2026-11-26", "FIX"),
    "https://nfdc.faa.gov/webContent/28DaySub/extra/26_Nov_2026_FIX_CSV.zip",
  );
  assert.equal(
    nasrUrl("2027-01-21", "AWY"),
    "https://nfdc.faa.gov/webContent/28DaySub/extra/21_Jan_2027_AWY_CSV.zip",
  );
});
