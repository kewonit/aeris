import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { AIRPORTS } from "../../src/lib/airports";
import { SCOPE_CELL_DEG, SCOPE_DATA_VERSION } from "../../src/lib/scope/video-map-format";
import { downloadSource } from "../aviation-data/download";
import {
  serializeJson,
  sha256,
  validateCountChange,
  type SourceManifestEntry,
} from "../aviation-data/lib";
import { checkScopeData, SCOPE_DATA_DIRECTORY } from "./check";
import {
  buildScopeData,
  cellRecordCount,
  currentNasrCycle,
  NASR_LICENSE,
  nasrCsvText,
  nasrUrl,
  OURAIRPORTS_LICENSE,
  parseNasrCycle,
  previousNasrCycle,
  SCOPE_NOTICE,
  serializeScopeCells,
  type ListedAirports,
  type NasrProduct,
  type ScopeCounts,
  type ScopeDataManifest,
  type ScopeSourceName,
} from "./lib";

const STAGING_DIRECTORY = `${SCOPE_DATA_DIRECTORY}.next`;
const PREVIOUS_DIRECTORY = `${SCOPE_DATA_DIRECTORY}.previous`;

const OURAIRPORTS_BASE = "https://davidmegginson.github.io/ourairports-data";
const OURAIRPORTS_SOURCES = {
  airports: `${OURAIRPORTS_BASE}/airports.csv`,
  runways: `${OURAIRPORTS_BASE}/runways.csv`,
  navaids: `${OURAIRPORTS_BASE}/navaids.csv`,
} as const;

const NASR_SOURCES = {
  nasrFix: { product: "FIX", member: "FIX_BASE.csv", env: "AERIS_SCOPE_NASR_FIX_FILE" },
  nasrAwy: { product: "AWY", member: "AWY_SEG_ALT.csv", env: "AERIS_SCOPE_NASR_AWY_FILE" },
  nasrNav: { product: "NAV", member: "NAV_BASE.csv", env: "AERIS_SCOPE_NASR_NAV_FILE" },
} as const satisfies Record<string, { product: NasrProduct; member: string; env: string }>;

type NasrName = keyof typeof NASR_SOURCES;
const NASR_NAMES = Object.keys(NASR_SOURCES) as NasrName[];

async function readPreviousManifest(): Promise<ScopeDataManifest | null> {
  try {
    const manifest = JSON.parse(
      await readFile(path.join(SCOPE_DATA_DIRECTORY, "manifest.json"), "utf8"),
    ) as ScopeDataManifest;
    return manifest.schemaVersion === SCOPE_DATA_VERSION ? manifest : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function retrievedAt(
  hash: string,
  previous: SourceManifestEntry | undefined,
  now: string,
): string {
  // Keep the date stable while the source file is unchanged, so a rerun
  // over the same inputs writes identical files.
  return previous?.sha256 === hash ? previous.retrievedAt : now;
}

function isNotFound(error: unknown): boolean {
  return error instanceof Error && /HTTP 404\b/.test(error.message);
}

async function downloadNasrCycle(
  cycle: string,
): Promise<Record<NasrName, Uint8Array>> {
  const bytes = await Promise.all(
    NASR_NAMES.map((name) =>
      downloadSource(
        nasrUrl(cycle, NASR_SOURCES[name].product),
        process.env[NASR_SOURCES[name].env],
      ),
    ),
  );
  return Object.fromEntries(NASR_NAMES.map((name, i) => [name, bytes[i]])) as Record<
    NasrName,
    Uint8Array
  >;
}

/**
 * The newest NASR cycle, or the one AERIS_NASR_CYCLE names. The FAA posts
 * a cycle's files a little before it starts and sometimes late, so when
 * today's cycle is missing the one before it is used.
 */
async function downloadNasr(): Promise<{
  cycle: string;
  bytes: Record<NasrName, Uint8Array>;
}> {
  const pinned = process.env.AERIS_NASR_CYCLE;
  const cycle = pinned ? parseNasrCycle(pinned) : currentNasrCycle(new Date());
  try {
    return { cycle, bytes: await downloadNasrCycle(cycle) };
  } catch (error) {
    if (pinned || !isNotFound(error)) throw error;
    const previous = previousNasrCycle(cycle);
    console.warn(`NASR cycle ${cycle} is not posted; using ${previous}.`);
    return { cycle: previous, bytes: await downloadNasrCycle(previous) };
  }
}

function listedAirports(): ListedAirports {
  const icao = new Set<string>();
  const iata = new Set<string>();
  for (const airport of AIRPORTS) {
    if (airport.icao) icao.add(airport.icao.toUpperCase());
    if (airport.iata) iata.add(airport.iata.toUpperCase());
  }
  return { icao, iata };
}

/** Totals that may not fall by more than a tenth between builds. */
const GUARDED_COUNTS: readonly [keyof ScopeCounts, string][] = [
  ["airports", "Airport"],
  ["runways", "Runway"],
  ["navaids", "Navaid"],
  ["fixes", "Fix"],
  ["airways", "Airway"],
  ["airwaySegments", "Airway segment"],
];

export async function buildScopeFiles(): Promise<ScopeDataManifest> {
  const previous = await readPreviousManifest();
  const now = new Date().toISOString();
  const [airports, runways, navaids, nasr] = await Promise.all([
    downloadSource(OURAIRPORTS_SOURCES.airports, process.env.AERIS_SCOPE_AIRPORTS_FILE),
    downloadSource(OURAIRPORTS_SOURCES.runways, process.env.AERIS_SCOPE_RUNWAYS_FILE),
    downloadSource(OURAIRPORTS_SOURCES.navaids, process.env.AERIS_SCOPE_NAVAIDS_FILE),
    downloadNasr(),
  ]);
  const raw: Record<ScopeSourceName, Uint8Array> = {
    airports,
    runways,
    navaids,
    ...nasr.bytes,
  };

  const decoder = new TextDecoder("utf-8");
  const build = buildScopeData(
    {
      airports: decoder.decode(airports),
      runways: decoder.decode(runways),
      navaids: decoder.decode(navaids),
      nasrFix: nasrCsvText(nasr.bytes.nasrFix, NASR_SOURCES.nasrFix.member),
      nasrAwy: nasrCsvText(nasr.bytes.nasrAwy, NASR_SOURCES.nasrAwy.member),
      nasrNav: nasrCsvText(nasr.bytes.nasrNav, NASR_SOURCES.nasrNav.member),
    },
    listedAirports(),
  );

  for (const name of Object.keys(raw) as ScopeSourceName[]) {
    validateCountChange(name, previous?.sources[name]?.records, build.records[name]);
  }
  for (const [key, label] of GUARDED_COUNTS) {
    validateCountChange(label, previous?.counts[key], build.counts[key]);
  }

  const urls: Record<ScopeSourceName, string> = {
    ...OURAIRPORTS_SOURCES,
    nasrAwy: nasrUrl(nasr.cycle, "AWY"),
    nasrFix: nasrUrl(nasr.cycle, "FIX"),
    nasrNav: nasrUrl(nasr.cycle, "NAV"),
  };
  const source = (name: ScopeSourceName): SourceManifestEntry => {
    const hash = sha256(raw[name]);
    const licence = name.startsWith("nasr") ? NASR_LICENSE : OURAIRPORTS_LICENSE;
    return {
      url: urls[name],
      sha256: hash,
      retrievedAt: retrievedAt(hash, previous?.sources[name], now),
      ...licence,
      records: build.records[name],
    };
  };
  const sources: ScopeDataManifest["sources"] = {
    airports: source("airports"),
    runways: source("runways"),
    navaids: source("navaids"),
    nasrFix: source("nasrFix"),
    nasrAwy: source("nasrAwy"),
    nasrNav: source("nasrNav"),
  };

  const { files } = serializeScopeCells(build.cells);
  const manifestFiles: ScopeDataManifest["files"] = {};
  for (const [key, cell] of build.cells) {
    const fileName = `cells/${key}.json`;
    manifestFiles[fileName] = {
      sha256: sha256(files.get(fileName)!),
      records: cellRecordCount(cell),
    };
  }
  const manifest: ScopeDataManifest = {
    schemaVersion: SCOPE_DATA_VERSION,
    dataDate: Object.values(sources)
      .map((entry) => entry.retrievedAt)
      .sort()
      .at(-1)!,
    nasrCycle: nasr.cycle,
    cellDeg: SCOPE_CELL_DEG,
    sources,
    counts: build.counts,
    files: manifestFiles,
  };

  await rm(STAGING_DIRECTORY, { recursive: true, force: true });
  await mkdir(path.join(STAGING_DIRECTORY, "cells"), { recursive: true });
  for (const [fileName, content] of files) {
    await writeFile(path.join(STAGING_DIRECTORY, fileName), content);
  }
  await writeFile(path.join(STAGING_DIRECTORY, "manifest.json"), serializeJson(manifest));
  await writeFile(path.join(STAGING_DIRECTORY, "NOTICE.md"), SCOPE_NOTICE);

  try {
    await checkScopeData(STAGING_DIRECTORY);
  } catch (error) {
    await rm(STAGING_DIRECTORY, { recursive: true, force: true });
    throw error;
  }

  await rm(PREVIOUS_DIRECTORY, { recursive: true, force: true });
  try {
    await rename(SCOPE_DATA_DIRECTORY, PREVIOUS_DIRECTORY);
  } catch (error) {
    // The first build has nothing to move aside.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  await rename(STAGING_DIRECTORY, SCOPE_DATA_DIRECTORY);
  await rm(PREVIOUS_DIRECTORY, { recursive: true, force: true });
  return manifest;
}

async function main(): Promise<void> {
  try {
    const manifest = await buildScopeFiles();
    const { airports, runways, navaids, fixes, airwaySegments, cells } = manifest.counts;
    console.log(
      `Wrote ${airports} airports (${runways} runways), ${navaids} navaids, ${fixes} fixes and ${airwaySegments} airway segments in ${cells} cells from NASR cycle ${manifest.nasrCycle}.`,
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
