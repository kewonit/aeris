/*
 * When the plain view shows an emergency. A pilot changing code can pass
 * through an emergency code by accident, and a red alert over a flight
 * frightens people who may know someone on board, so an emergency shows
 * only once its code has held for half a minute, and then calmly.
 *
 * A hijack code is never shown: a mis-set code would otherwise be
 * announced to the public as a hijacking.
 */

import type { EmergencyKind, ScopeTarget } from "./types";

/** How long an emergency has to hold, unchanged, before it shows. */
export const EMERGENCY_HOLD_MS = 30_000;
/** A missing aircraft's clock is kept this long, so a gap in reports does not restart it. */
const FORGET_MS = 60_000;

type Clock = { kind: EmergencyKind; sinceMs: number; seenMs: number };

export type EmergencyHoldState = { memory: Map<string, Clock> };

export function createEmergencyHold(): EmergencyHoldState {
  return { memory: new Map() };
}

/**
 * The aircraft whose emergency has held for at least EMERGENCY_HOLD_MS at
 * this sweep. A different kind starts the clock again; a code that clears
 * is forgotten at once.
 */
export function heldEmergencies(
  state: EmergencyHoldState,
  targets: readonly ScopeTarget[],
  atMs: number,
): Set<string> {
  const held = new Set<string>();
  for (const t of targets) {
    // A hijack code is treated as no emergency at all.
    if (!t.emergency || t.emergency === "hijack") {
      state.memory.delete(t.id);
      continue;
    }
    let clock = state.memory.get(t.id);
    if (!clock || clock.kind !== t.emergency) {
      clock = { kind: t.emergency, sinceMs: atMs, seenMs: atMs };
      state.memory.set(t.id, clock);
    } else {
      clock.seenMs = atMs;
    }
    if (atMs - clock.sinceMs >= EMERGENCY_HOLD_MS) held.add(t.id);
  }
  for (const [id, clock] of state.memory) {
    if (atMs - clock.seenMs > FORGET_MS) state.memory.delete(id);
  }
  return held;
}
