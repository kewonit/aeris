import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { distanceNm } from "../../src/lib/scope/geo";
import {
  cellKey,
  isScopeCell,
  isScopeIndex,
  SCOPE_CELL_DEG,
  SCOPE_DATA_VERSION,
  type ScopeCell,
} from "../../src/lib/scope/video-map-format";
import { sha256 } from "../aviation-data/lib";
import {
  countCells,
  MAX_RUNWAY_NM,
  MIN_RUNWAY_NM,
  SCOPE_SOURCE_NAMES,
  scopeBuildId,
  segmentCellKeys,
  type ScopeCounts,
  type ScopeDataManifest,
} from "./lib";

export const SCOPE_DATA_DIRECTORY = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../public/data/scope",
);

/** A cell file above this is too heavy to fetch while the scope opens. */
export const MAX_CELL_BYTES = 200 * 1024;

const COUNT_FLOORS: Partial<Record<keyof ScopeCounts, number>> = {
  airports: 10_000,
  navaids: 8_000,
  fixes: 40_000,
  airwaySegments: 12_000,
};

const COUNT_KEYS: readonly (keyof ScopeCounts)[] = [
  "airports",
  "runways",
  "runwaysSynthesised",
  "navaids",
  "fixes",
  "airways",
  "airwaySegments",
  "cells",
];

function isIsoDate(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function checkManifest(manifest: ScopeDataManifest): void {
  if (manifest.schemaVersion !== SCOPE_DATA_VERSION) {
    throw new Error("Scope manifest has an unsupported schema version");
  }
  if (manifest.cellDeg !== SCOPE_CELL_DEG) {
    throw new Error("Scope manifest has the wrong cell size");
  }
  if (!isIsoDate(manifest.dataDate)) {
    throw new Error("Scope manifest has an invalid data date");
  }
  if (
    typeof manifest.nasrCycle !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(manifest.nasrCycle) ||
    !isIsoDate(manifest.nasrCycle)
  ) {
    throw new Error("Scope manifest has an invalid NASR cycle");
  }
  if (
    Object.keys(manifest.sources ?? {}).sort().join(",") !==
    [...SCOPE_SOURCE_NAMES].sort().join(",")
  ) {
    throw new Error("Scope manifest has invalid sources");
  }
  for (const name of SCOPE_SOURCE_NAMES) {
    const entry = manifest.sources[name];
    if (
      !entry.url?.startsWith("https://") ||
      !/^[0-9a-f]{64}$/.test(entry.sha256) ||
      !isIsoDate(entry.retrievedAt) ||
      !entry.license?.trim() ||
      !entry.licenseUrl?.startsWith("https://") ||
      !entry.attribution?.trim() ||
      !Number.isInteger(entry.records) ||
      entry.records <= 0
    ) {
      throw new Error(`Scope source metadata is invalid: ${name}`);
    }
  }
  for (const key of COUNT_KEYS) {
    const value = manifest.counts?.[key];
    if (!Number.isInteger(value) || value < 0) {
      throw new Error(`Scope manifest count is invalid: ${key}`);
    }
    if (value < (COUNT_FLOORS[key] ?? 0)) {
      throw new Error(`Scope manifest count is too small: ${key} ${value}`);
    }
  }
}

function inRange(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  );
}

function checkCell(key: string, cell: ScopeCell, fileName: string): void {
  const point = (kind: string, id: string, lat: number, lng: number) => {
    if (!inRange(lat, lng)) {
      throw new Error(`${fileName}: ${kind} ${id} is out of range`);
    }
    if (cellKey(lat, lng) !== key) {
      throw new Error(`${fileName}: ${kind} ${id} is in the wrong cell`);
    }
  };

  for (const [ident, , lat, lng, , runways] of cell.ap) {
    point("airport", ident, lat, lng);
    for (const [le, leLat, leLng, he, heLat, heLng] of runways) {
      if (!inRange(leLat, leLng) || !inRange(heLat, heLng)) {
        throw new Error(`${fileName}: runway ${ident} ${le}/${he} is out of range`);
      }
      const length = distanceNm(leLat, leLng, heLat, heLng);
      if (length < MIN_RUNWAY_NM - 1e-9 || length > MAX_RUNWAY_NM + 1e-9) {
        throw new Error(
          `${fileName}: runway ${ident} ${le}/${he} is ${length.toFixed(3)} nm long`,
        );
      }
    }
  }
  for (const [ident, lat, lng] of cell.nv) point("navaid", ident, lat, lng);
  for (const [id, lat, lng] of cell.fx) point("fix", id, lat, lng);
  for (const [id, , path] of cell.aw) {
    for (let i = 2; i < path.length; i += 2) {
      if (!inRange(path[i], path[i + 1])) {
        throw new Error(`${fileName}: airway ${id} is out of range`);
      }
      if (!segmentCellKeys(path[i - 2], path[i - 1], path[i], path[i + 1]).has(key)) {
        throw new Error(`${fileName}: airway ${id} has a leg outside the cell`);
      }
    }
  }
}

export async function checkScopeData(
  dataDirectory = SCOPE_DATA_DIRECTORY,
): Promise<ScopeDataManifest> {
  const manifest = JSON.parse(
    await readFile(path.join(dataDirectory, "manifest.json"), "utf8"),
  ) as ScopeDataManifest;
  checkManifest(manifest);

  const notice = await readFile(path.join(dataDirectory, "NOTICE.md"), "utf8");
  for (const name of SCOPE_SOURCE_NAMES) {
    const entry = manifest.sources[name];
    if (
      !notice.includes(entry.attribution) ||
      !notice.includes(`License: ${entry.license}.`)
    ) {
      throw new Error(`Scope notice is incomplete: ${name}`);
    }
  }

  const index: unknown = JSON.parse(
    await readFile(path.join(dataDirectory, "index.json"), "utf8"),
  );
  if (!isScopeIndex(index)) {
    throw new Error("Scope cell index has an invalid shape");
  }
  const sortedKeys = [...new Set(index.cells)].sort();
  if (sortedKeys.join(",") !== index.cells.join(",")) {
    throw new Error("Scope cell index is not sorted and unique");
  }

  const expectedFiles = index.cells.map((key) => `${key}.json`);
  const actualFiles = (await readdir(path.join(dataDirectory, "cells"))).sort();
  if (actualFiles.join(",") !== expectedFiles.join(",")) {
    throw new Error("Scope cell files do not match the index");
  }
  if (
    Object.keys(manifest.files ?? {}).sort().join(",") !==
    expectedFiles.map((name) => `cells/${name}`).join(",")
  ) {
    throw new Error("Scope manifest files do not match the index");
  }

  const cells = new Map<string, ScopeCell>();
  const contents = new Map<string, string>();
  for (const key of index.cells) {
    const fileName = `cells/${key}.json`;
    const content = await readFile(path.join(dataDirectory, fileName), "utf8");
    const expected = manifest.files[fileName];
    if (sha256(content) !== expected.sha256) {
      throw new Error(`${fileName} hash does not match the manifest`);
    }
    if (Buffer.byteLength(content) > MAX_CELL_BYTES) {
      throw new Error(`${fileName} is larger than ${MAX_CELL_BYTES} bytes`);
    }
    const cell: unknown = JSON.parse(content);
    if (!isScopeCell(cell)) {
      throw new Error(`Scope cell has an invalid shape: ${fileName}`);
    }
    const records = cell.ap.length + cell.nv.length + cell.fx.length + cell.aw.length;
    if (records === 0 || records !== expected.records) {
      throw new Error(`Scope cell count is invalid: ${fileName}`);
    }
    checkCell(key, cell, fileName);
    cells.set(key, cell);
    contents.set(key, content);
  }

  if (scopeBuildId(contents) !== index.build) {
    throw new Error("Scope cell index build does not match the cells");
  }
  const totals = countCells(cells);
  for (const key of COUNT_KEYS) {
    if (totals[key] !== manifest.counts[key]) {
      throw new Error(
        `Scope ${key} total ${totals[key]} does not match the manifest ${manifest.counts[key]}`,
      );
    }
  }
  return manifest;
}

async function main(): Promise<void> {
  try {
    const manifest = await checkScopeData();
    const { airports, navaids, fixes, airwaySegments, cells } = manifest.counts;
    console.log(
      `Checked ${airports} airports, ${navaids} navaids, ${fixes} fixes and ${airwaySegments} airway segments in ${cells} cells.`,
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) void main();
