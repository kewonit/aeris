"use client";

// Scope lettering is typed in capitals, as real consoles are; no class does it.

import { useId, useSyncExternalStore } from "react";
import type { ScopePresetId } from "@/lib/scope/types";
import { ExampleTrack } from "./example-track";

/*
 * A first visit's key: one of the airport's own aircraft and one of
 * anyone else's, with what sets them apart. It goes for good once closed, once an aircraft is picked, or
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

const OTHERS: Record<ScopePresetId, string> = {
  plain: "",
  terminal: "Everyone else: height and speed.",
  enroute: "Everyone else: flight and height.",
};
const CODE: Record<ScopePresetId, string> = {
  plain: "",
  terminal: "045 25 is 4,500 ft at 250 knots.",
  enroute: "230 is 23,000 ft, 45 is 450 knots.",
};

export function ScopeKey({ preset, iata, onClose }: { preset: ScopePresetId; iata: string; onClose: () => void }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="scope-key scope-panel text-small">
      <div className="scope-key-head">
        <h2 id={titleId} className="scope-text scope-fg-list text-label">
          READING THE SCOPE
        </h2>
        <button type="button" className="scope-strip-close" aria-label="Close the key" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="scope-key-row">
        <ExampleTrack preset={preset} kind="own" />
        <p>Landing at or leaving {iata}.</p>
      </div>
      <div className="scope-key-row">
        <ExampleTrack preset={preset} kind="other" />
        <p>{OTHERS[preset]}</p>
      </div>
      <p className="scope-fg-dim">{CODE[preset]} Pick any aircraft for its details.</p>
    </section>
  );
}
