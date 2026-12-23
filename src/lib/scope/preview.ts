import { expandFlightQuery } from "@/lib/airlines";

import type { LeaderDirection, ScopeTarget } from "./types";

/*
 * The preview area's entries, read the way a terminal scope reads them:
 * a single keypad digit points the leader, four octal digits are a beacon
 * code, and anything else names an aircraft by callsign, flight number,
 * registration or ICAO address. An entry that names nothing answers
 * NO MATCH, where STARS says ILL TRK.
 */

export type PreviewResult =
  | { kind: "select"; id: string }
  | { kind: "leader"; dir: "auto" | LeaderDirection }
  | { kind: "none"; message: string };

export const ILLEGAL_TRACK = "NO MATCH";

/** Leader directions by numeric keypad position; 5, the middle, is automatic. */
export const KEYPAD_LEADER: ReadonlyMap<string, "auto" | LeaderDirection> =
  new Map([
    ["1", "SW"],
    ["2", "S"],
    ["3", "SE"],
    ["4", "W"],
    ["5", "auto"],
    ["6", "E"],
    ["7", "NW"],
    ["8", "N"],
    ["9", "NE"],
  ]);

function callsignOf(target: ScopeTarget): string {
  return target.callsign?.trim().toUpperCase() ?? "";
}

function compact(text: string): string {
  return text.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/**
 * The nearest match to the airport. When the selected aircraft is one of
 * several matches, the next nearest, so entering the same text again
 * steps through them.
 */
function pick(
  matches: readonly ScopeTarget[],
  selectedId: string | null,
): ScopeTarget {
  const sorted = [...matches].sort(
    (a, b) => a.distanceNm - b.distanceNm || a.id.localeCompare(b.id),
  );
  const at = selectedId ? sorted.findIndex((t) => t.id === selectedId) : -1;
  return at >= 0 ? sorted[(at + 1) % sorted.length] : sorted[0];
}

function findTarget(
  entry: string,
  targets: readonly ScopeTarget[],
  selectedId: string | null,
): ScopeTarget | null {
  const stages: ((t: ScopeTarget) => boolean)[] = [];

  if (/^[0-7]{4}$/.test(entry)) {
    stages.push((t) => t.squawk?.trim() === entry);
  }

  stages.push((t) => callsignOf(t) === entry);
  stages.push((t) => callsignOf(t).startsWith(entry));

  // ADS-B carries the ICAO callsign (DAL123); people type the flight
  // number they know (DL123).
  const flights = expandFlightQuery(entry).filter((v) => v !== entry);
  if (flights.length > 0) {
    stages.push((t) => flights.includes(callsignOf(t)));
    stages.push((t) => {
      const callsign = callsignOf(t);
      return flights.some((v) => callsign.startsWith(v));
    });
  }

  // Only letters and digits reach the preview area, so G-EZAB is GEZAB.
  const bare = compact(entry);
  if (bare) {
    stages.push((t) => t.registration !== null && compact(t.registration) === bare);
  }

  if (/^[0-9A-F]{6}$/.test(entry)) {
    const hex = entry.toLowerCase();
    stages.push((t) => t.id === hex);
  }

  for (const matches of stages) {
    const found = targets.filter(matches);
    if (found.length > 0) return pick(found, selectedId);
  }
  return null;
}

/** What an entry in the preview area does, once Enter is pressed. */
export function parsePreviewCommand(
  text: string,
  targets: readonly ScopeTarget[],
  ctx: { selectedId: string | null },
): PreviewResult {
  const entry = text.trim().toUpperCase().replace(/\s+/g, "");
  if (!entry) return { kind: "none", message: "" };

  const leader = KEYPAD_LEADER.get(entry);
  if (leader) return { kind: "leader", dir: leader };

  const target = findTarget(entry, targets, ctx.selectedId);
  return target
    ? { kind: "select", id: target.id }
    : { kind: "none", message: ILLEGAL_TRACK };
}
