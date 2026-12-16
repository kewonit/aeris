"use client";

import { useMemo, useSyncExternalStore } from "react";

import {
  DEFAULT_SCOPE_STATE,
  SCOPE_STORAGE_KEY,
  applyScopeQuery,
  formatScopeQuery,
  parseScopeQuery,
  parseStoredScope,
  resetScopeSet,
  serializeScope,
  switchPreset,
  updateScopeSetting,
} from "@/lib/scope/settings";
import type {
  ScopePresetId,
  ScopeSettings,
  ScopeState,
} from "@/lib/scope/types";

/*
 * The scope's settings, shared by everything on the page through one
 * module-level store. The first read takes the saved state and lets the
 * address's range and look win for this visit; nothing is written back
 * until the visitor changes something, and then the save and the address
 * follow a moment later.
 */

const WRITE_DEBOUNCE_MS = 300;
const SCOPE_PATH = "/scope";

let snapshot: ScopeState | undefined;
const listeners = new Set<() => void>();
let writeTimer: ReturnType<typeof setTimeout> | null = null;

function readInitialState(): ScopeState {
  if (typeof window === "undefined") return DEFAULT_SCOPE_STATE;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(SCOPE_STORAGE_KEY);
  } catch {
    // Storage can be blocked (private browsing, site settings).
  }
  return applyScopeQuery(
    parseStoredScope(raw),
    parseScopeQuery(window.location.search),
  );
}

function getSnapshot(): ScopeState {
  if (!snapshot) snapshot = readInitialState();
  return snapshot;
}

function getServerSnapshot(): ScopeState {
  return DEFAULT_SCOPE_STATE;
}

function save(state: ScopeState) {
  try {
    window.localStorage.setItem(SCOPE_STORAGE_KEY, serializeScope(state));
  } catch {
    // Full or blocked storage: the settings last this visit only.
  }
}

function syncAddress(state: ScopeState) {
  try {
    const { pathname, search, hash } = window.location;
    // Only a scope page's address carries scope settings.
    if (pathname !== SCOPE_PATH && !pathname.startsWith(`${SCOPE_PATH}/`)) {
      return;
    }
    const query = formatScopeQuery(state);
    if (query === search || (query === "" && search === "?")) return;
    const url = `${pathname}${query}${hash}`;
    window.history.replaceState(window.history.state, "", url);
  } catch {
    // The history API can refuse in sandboxed frames.
  }
}

function flush() {
  writeTimer = null;
  if (!snapshot) return;
  save(snapshot);
  syncAddress(snapshot);
}

function commit(next: ScopeState) {
  if (next === getSnapshot()) return;
  snapshot = next;
  for (const listener of listeners) listener();
  if (writeTimer !== null) clearTimeout(writeTimer);
  writeTimer = setTimeout(flush, WRITE_DEBOUNCE_MS);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0 || writeTimer === null) return;
    // The scope is closing: save now, but leave the address alone, since
    // by the time the timer fires it may belong to the next page.
    clearTimeout(writeTimer);
    writeTimer = null;
    if (snapshot) save(snapshot);
  };
}

function update<K extends keyof ScopeSettings>(key: K, value: ScopeSettings[K]) {
  commit(updateScopeSetting(getSnapshot(), key, value));
}

function setPreset(preset: ScopePresetId) {
  commit(switchPreset(getSnapshot(), preset));
}

/** Puts the look on screen back to its defaults. */
function reset() {
  commit(resetScopeSet(getSnapshot()));
}

export function useScopeSettings(): {
  state: ScopeState;
  preset: ScopePresetId;
  settings: ScopeSettings;
  update: <K extends keyof ScopeSettings>(key: K, value: ScopeSettings[K]) => void;
  setPreset: (p: ScopePresetId) => void;
  reset: () => void;
} {
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return useMemo(
    () => ({
      state,
      preset: state.preset,
      settings: state.sets[state.preset],
      update,
      setPreset,
      reset,
    }),
    [state],
  );
}
