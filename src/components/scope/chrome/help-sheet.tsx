"use client";

// Scope lettering is typed in capitals, as real consoles are; no class does it.

import {
  useEffect,
  useId,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { SCOPE_PALETTES } from "@/lib/scope/palette";
import type { ScopePresetId } from "@/lib/scope/types";
import { ExampleTrack } from "./example-track";

export type HelpSheetProps = {
  preset: ScopePresetId;
  onClose: () => void;
  /** Where focus goes on close; by default, wherever it was when the sheet opened. */
  returnFocusRef?: RefObject<HTMLElement | null>;
};

/* ── Symbols ──────────────────────────────────────────────────────────── */

function SymbolGlyph({ preset, kind }: { preset: ScopePresetId; kind: "disc" | "ring" | "history" | "dot" }) {
  const palette = SCOPE_PALETTES[preset];
  return (
    <svg width="24" height="12" viewBox="0 0 24 12" aria-hidden="true" className="shrink-0">
      {kind === "disc" ? <circle cx={12} cy={6} r={4} fill={palette.target} /> : null}
      {kind === "ring" ? (
        <circle cx={12} cy={6} r={3.5} fill="none" stroke={palette.target} strokeWidth={1.25} />
      ) : null}
      {kind === "dot" ? <circle cx={12} cy={6} r={2} fill={palette.target} opacity={0.45} /> : null}
      {kind === "history"
        ? [2, 1, 0].map((age, i) => (
            <circle key={age} cx={4 + i * 8} cy={6} r={1.5} fill={palette.history[age]} />
          ))
        : null}
    </svg>
  );
}

/** The position symbols of a US approach scope. */
const LETTERS: readonly (readonly [string, string])[] = [
  ["A", "Approach has it: it is landing here."],
  ["D", "Departure has it: it has just left."],
  ["V", "Flying by eye (VFR), talking to nobody here."],
  ["*", "Another controller's, or just passing."],
];

/* ── Keys ─────────────────────────────────────────────────────────────── */

const KEYS: readonly (readonly [string, string])[] = [
  ["A–Z 0–9", "Type a callsign or squawk; Enter picks it"],
  ["DIGIT ENTER", "With an aircraft picked, moves its label: keypad directions, 5 automatic"],
  ["ESC", "Back out"],
  ["SPACE", "Radio"],
  ["− +", "Range"],
  ["[ ]", "Previous or next aircraft"],
  [", .", "Line ahead"],
  ["ARROWS", "Pan"],
  ["HOME", "Recentre"],
  ["*", "Measure"],
  ["/", "Change airport"],
  ["?", "This help"],
];

const POINTER: readonly (readonly [string, string])[] = [
  ["Wheel or pinch", "Range"],
  ["Drag", "Pan"],
  ["Click or tap", "Pick an aircraft"],
  ["Drag a label", "Move it"],
  ["Double-click", "Recentre"],
];

function Heading({ children }: { children: ReactNode }) {
  return <h3 className="scope-text scope-fg-list pb-2 pt-6 text-caption">{children}</h3>;
}

function Rows({ rows, keyed }: { rows: readonly (readonly [string, string])[]; keyed: boolean }) {
  return (
    <dl className="grid grid-cols-[minmax(6rem,auto)_1fr] gap-x-4 gap-y-1.5">
      {rows.map(([key, does]) => (
        <div key={key} className="contents">
          <dt className={keyed ? "scope-text scope-fg-list text-label" : ""}>{key}</dt>
          <dd>{does}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * How to read the scope: a block taken apart, the symbols, what the data
 * is and is not, and every key. Prose in the app's own type for reading;
 * the scope's lettering only where it shows what the glass shows.
 */
export function HelpSheet({ preset, onClose, returnFocusRef }: HelpSheetProps) {
  const sheetRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  // Focus moves into the sheet and, on close, back to the HELP button (or
  // wherever it was) unless the user has put it somewhere else since.
  useEffect(() => {
    const sheet = sheetRef.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const target = returnFocusRef?.current ?? previous;
    bodyRef.current?.focus();
    return () => {
      const active = document.activeElement;
      const lost = !active || active === document.body || sheet?.contains(active);
      if (lost && target?.isConnected) target.focus();
    };
  }, [returnFocusRef]);

  // A modal: Tab stays inside, and no key reaches the scope behind.
  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key !== "Tab") return;
    const sheet = sheetRef.current;
    if (!sheet) return;
    const focusable = Array.from(
      sheet.querySelectorAll<HTMLElement>("a[href], button, [tabindex]:not([tabindex='-1'])"),
    );
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !sheet.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !sheet.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <>
      <div aria-hidden="true" className="scope-scrim fixed inset-0 z-50" onClick={onClose} />
      <section
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="scope-sheet fixed inset-0 z-50 flex flex-col sm:left-auto sm:w-[30rem]"
        onKeyDown={onKeyDown}
      >
        <header className="flex shrink-0 items-center gap-3 border-b py-1 pl-4 pr-1">
          <h2 id={titleId} className="scope-fg-select flex-1 font-sans text-body font-medium">
            Reading the scope
          </h2>
          <button
            type="button"
            className="scope-dcb-btn scope-text flex-none text-micro"
            aria-label="Close help"
            onClick={onClose}
          >
            CLOSE
          </button>
        </header>

        <div
          ref={bodyRef}
          tabIndex={0}
          aria-labelledby={titleId}
          className="scope-scroll scope-fg-select min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-8 font-sans text-small font-normal"
        >
          <Heading>LABELS</Heading>
          <div className="flex flex-wrap gap-x-6 gap-y-3 pb-3">
            <ExampleTrack preset={preset} kind="own" />
            <ExampleTrack preset={preset} kind="other" />
            <ExampleTrack preset={preset} kind="picked" />
          </div>
          {preset === "terminal" ? (
            <div className="space-y-2">
              <p>
                White is the airport&apos;s own traffic: landing there, or leaving it. Line 1 is the
                flight. Line 2 is altitude in hundreds of feet and speed in tens of knots: 045 25 is
                4,500 ft at 250 kt. H, J or F after it marks a heavy, a super or a 757.
              </p>
              <p>
                For one second in three, line 2 shows the runway it is lined up with and its type
                instead.
              </p>
              <p>
                Green is everyone else&apos;s: altitude and speed, or for a VFR aircraft its altitude
                alone. Point at one to read it in full. Cyan is the one you picked.
              </p>
              <p className="scope-fg-dim">
                A real scope colours a label by which controller has the aircraft. Nobody broadcasts
                that, so here it is worked out from where each aircraft is flying.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <p>
                A bright label is the airport&apos;s own traffic. Line 1 is the flight. Line 2 is
                altitude in hundreds of feet, an arrow while it climbs or descends and, when it
                differs, the level the crew has set on the autopilot: 230 ↑ 310 is climbing through
                23,000 ft for 31,000. That is not a clearance.
              </p>
              <p>
                Line 3 is speed in tens of knots with the wake category (L light, M medium, H heavy,
                J super), then the type: 45H B772 is a heavy 777 at 450 kt.
              </p>
              <p>
                Grey is everyone else&apos;s: flight and level. Point at one to read it in full. The
                one you pick fills in and adds its squawk.
              </p>
            </div>
          )}

          <Heading>SYMBOLS</Heading>
          <ul className="space-y-1.5">
            {preset === "terminal"
              ? LETTERS.map(([letter, means]) => (
                  <li key={letter} className="flex items-center gap-3">
                    <span
                      className={`scope-text w-6 shrink-0 text-center text-label ${letter === "A" || letter === "D" ? "scope-fg-select" : "scope-fg-data"}`}
                    >
                      {letter}
                    </span>
                    <span>{means}</span>
                  </li>
                ))
              : null}
            <li className="flex items-center gap-3">
              <SymbolGlyph preset={preset} kind="disc" />
              <span>
                {preset === "terminal" ? "Blue disc" : "White circle"}: a position the aircraft
                broadcast by ADS-B.
              </span>
            </li>
            <li className="flex items-center gap-3">
              <SymbolGlyph preset={preset} kind="ring" />
              <span>Ring: a position worked out by multilateration or another source.</span>
            </li>
            <li className="flex items-center gap-3">
              <span className="scope-text scope-fg-list w-6 shrink-0 text-center text-label">
                {preset === "terminal" ? "CST" : "#"}
              </span>
              <span>Coasting: no report for 15 seconds, so the position is a guess.</span>
            </li>
            <li className="flex items-center gap-3">
              <SymbolGlyph preset={preset} kind="history" />
              <span>Trail: where its earlier reports put it.</span>
            </li>
            <li className="flex items-center gap-3">
              <SymbolGlyph preset={preset} kind="dot" />
              <span>
                Small dot: other traffic outside the heights{" "}
                {preset === "terminal" ? "FILTER" : "LEVELS"} lets through.
              </span>
            </li>
          </ul>

          <Heading>WHAT THIS IS</Heading>
          <div className="space-y-2">
            <p>
              Positions aircraft broadcast themselves (ADS-B), picked up by volunteers&apos;
              receivers. They arrive a few seconds late, and aircraft without ADS-B don&apos;t
              appear. This is not radar and not an air traffic control system: don&apos;t use it for
              navigation or anything operational.
            </p>
            <p>
              {preset === "terminal" ? "CA" : "STCA"} on two labels means they look set to pass
              close. It is worked out here from positions alone, without flight plans or
              clearances, so it can flag aircraft a controller has kept safely apart and miss real
              conflicts. The {preset === "terminal" ? "CA" : "STCA"} key turns it off.
            </p>
            <p>Radio comes from LiveATC.net volunteers and can lag the picture.</p>
          </div>

          <Heading>KEYS</Heading>
          <Rows rows={KEYS} keyed />

          <Heading>POINTER</Heading>
          <Rows rows={POINTER} keyed={false} />

          <p className="scope-fg-dim pt-6">
            {preset === "terminal"
              ? "Typeface: Aeris Scope, drawn for this display. "
              : "Typeface: B612 Mono, SIL Open Font License. "}
            Map data: OurAirports and FAA NASR (public
            domain).
          </p>
        </div>
      </section>
    </>
  );
}
