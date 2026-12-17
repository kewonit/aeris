"use client";

// Scope lettering is typed in capitals, as real consoles are; no class does it.

import { useId, useSyncExternalStore } from "react";
import type { ScopePresetId } from "@/lib/scope/types";
import { ExampleTrack, sampleBlock } from "./example-track";

/*
 * A first visit's key: one aircraft and its label, read out in plain
 * words. It goes for good once closed, once an aircraft is picked, or
 * once HELP is opened, which says the same and more.
 */

const STORAGE_KEY = "aeris:scope-key";
const listeners = new Set<() => void>();

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  window.addEventListener("storage", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
}

function seen(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "seen";
  } catch {
    // Storage blocked: showing the key on every visit would nag.
    return true;
  }
}

/** Whether this visitor has seen the key; the server renders as if they have. */
export function useScopeKeySeen(): boolean {
  return useSyncExternalStore(subscribe, seen, () => true);
}

export function markScopeKeySeen(): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, "seen");
  } catch {
    // Storage blocked: the key closes for this page only.
  }
  for (const listener of listeners) listener();
}

const TERMINAL_READING =
  "Each dot is an aircraft, with dots behind it where it has been. Its label is the flight, then altitude in hundreds of feet and speed in tens of knots: 4,500 feet, climbing, at 250 knots.";

const READING: Record<ScopePresetId, string> = {
  plain: TERMINAL_READING,
  terminal: TERMINAL_READING,
  enroute:
    "Each circle is an aircraft. Its label is the flight, then altitude in hundreds of feet with the level it is climbing to, then speed in tens of knots and the aircraft type: 23,000 feet, climbing to 31,000, at 450 knots, a Boeing 777.",
};

export function ScopeKey({ preset, onClose }: { preset: ScopePresetId; onClose: () => void }) {
  const titleId = useId();
  const block = sampleBlock(preset, false);
  return (
    <section aria-labelledby={titleId} className="scope-key scope-panel text-small">
      <div className="scope-key-head">
        <h2 id={titleId} className="scope-text scope-fg-list text-caption">
          READING THE SCOPE
        </h2>
        <button type="button" className="scope-strip-close" aria-label="Close the key" onClick={onClose}>
          ×
        </button>
      </div>
      {block ? <ExampleTrack preset={preset} block={block} /> : null}
      <p>{READING[preset]}</p>
      <p className="scope-fg-dim">Pick an aircraft for its details. HELP has the rest.</p>
    </section>
  );
}
