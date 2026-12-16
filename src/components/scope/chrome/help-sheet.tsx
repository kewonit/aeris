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
import { formatBlock } from "@/lib/scope/format";
import { SCOPE_PALETTES } from "@/lib/scope/palette";
import type { DataBlock, ScopeColorKey, ScopePresetId, ScopeTarget } from "@/lib/scope/types";

export type HelpSheetProps = {
  preset: ScopePresetId;
  onClose: () => void;
  /** Where focus goes on close; by default, wherever it was when the sheet opened. */
  returnFocusRef?: RefObject<HTMLElement | null>;
};

/* ── The example blocks, drawn by the scope's own formatter ───────────── */

const SAMPLE_BASE: ScopeTarget = {
  id: "a1b2c3",
  callsign: "UAL899",
  registration: null,
  lng: 0,
  lat: 0,
  altitudeFt: 4_500,
  verticalRateFpm: 1_500,
  trend: 1,
  groundSpeedKt: 250,
  trackDeg: 90,
  squawk: "4521",
  typeCode: "B772",
  wake: "H",
  emergency: null,
  ident: false,
  vfr: false,
  selectedAltFt: 24_000,
  source: "adsb",
  status: "tracked",
  positionAgeMs: 0,
  filtered: false,
  distanceNm: 12,
  bearingDeg: 45,
  history: [],
};

const SAMPLES: Record<ScopePresetId, ScopeTarget> = {
  terminal: SAMPLE_BASE,
  enroute: {
    ...SAMPLE_BASE,
    callsign: "BAW2345",
    altitudeFt: 23_000,
    groundSpeedKt: 450,
    selectedAltFt: 31_000,
  },
};

function sampleBlock(preset: ScopePresetId, selected: boolean): DataBlock | null {
  // Reduced motion holds the time-shared field on the speed.
  return formatBlock(SAMPLES[preset], {
    preset,
    selected,
    nowMs: 0,
    reducedMotion: true,
    alert: "none",
  });
}

const SEGMENT_CLASS: Partial<Record<ScopeColorKey, string>> = {
  data: "scope-fg-data",
  dataSelected: "scope-fg-select",
  dataDim: "scope-fg-dim",
  alert: "scope-fg-alert",
  caution: "scope-fg-caution",
};

/** A target, its history and leader, and its block, as the scope draws them. */
function ExampleTrack({ preset, block }: { preset: ScopePresetId; block: DataBlock }) {
  const palette = SCOPE_PALETTES[preset];
  const leader = block.level === "full" ? palette.dataSelected : palette.data;
  return (
    <figure className="flex items-center">
      <svg width="64" height="24" viewBox="0 0 64 24" aria-hidden="true" className="shrink-0">
        {[2, 1, 0].map((age, i) => (
          <circle key={age} cx={4 + i * 7} cy={12} r={1.5} fill={palette.history[age]} />
        ))}
        <circle cx={28} cy={12} r={4} fill={palette.target} />
        <line x1={34} y1={12} x2={63} y2={12} stroke={leader} strokeWidth={1} />
      </svg>
      <figcaption className="scope-text whitespace-pre text-label leading-tight">
        {block.lines.map((line, i) => (
          <div key={i}>
            {line.map((segment, j) => (
              <span key={j} className={SEGMENT_CLASS[segment.color] ?? "scope-fg-data"}>
                {segment.text}
              </span>
            ))}
          </div>
        ))}
      </figcaption>
    </figure>
  );
}

/* ── Symbols ──────────────────────────────────────────────────────────── */

function SymbolGlyph({ preset, kind }: { preset: ScopePresetId; kind: "disc" | "ring" | "history" }) {
  const palette = SCOPE_PALETTES[preset];
  return (
    <svg width="24" height="12" viewBox="0 0 24 12" aria-hidden="true" className="shrink-0">
      {kind === "disc" ? <circle cx={12} cy={6} r={4} fill={palette.target} /> : null}
      {kind === "ring" ? (
        <circle cx={12} cy={6} r={3.5} fill="none" stroke={palette.target} strokeWidth={1.25} />
      ) : null}
      {kind === "history"
        ? [2, 1, 0].map((age, i) => (
            <circle key={age} cx={4 + i * 8} cy={6} r={1.5} fill={palette.history[age]} />
          ))
        : null}
    </svg>
  );
}

/* ── Keys ─────────────────────────────────────────────────────────────── */

const KEYS: readonly (readonly [string, string])[] = [
  ["A–Z 0–9", "Type a callsign or squawk; Enter selects it"],
  ["DIGIT ENTER", "With an aircraft selected, one digit moves its label: keypad directions, 5 automatic"],
  ["ESC", "Back out"],
  ["SPACE", "Radio"],
  ["− +", "Range"],
  ["[ ]", "Previous or next aircraft"],
  [", .", "Track line length"],
  ["ARROWS", "Pan"],
  ["HOME", "Recentre"],
  ["*", "Range and bearing line"],
  ["/", "Site"],
  ["?", "This help"],
];

const POINTER: readonly (readonly [string, string])[] = [
  ["Wheel or pinch", "Range"],
  ["Drag", "Pan"],
  ["Click", "Select"],
  ["Drag a data block", "Move its label"],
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

  const standard = sampleBlock(preset, false);
  const selected = preset === "terminal" ? sampleBlock(preset, true) : null;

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
          <Heading>DATA BLOCKS</Heading>
          <div className="flex flex-wrap gap-x-8 gap-y-3 pb-3">
            {standard ? <ExampleTrack preset={preset} block={standard} /> : null}
            {selected ? <ExampleTrack preset={preset} block={selected} /> : null}
          </div>
          {preset === "terminal" ? (
            <div className="space-y-2">
              <p>
                Line 1 is the callsign. Line 2 is altitude in hundreds of feet and ground speed in
                tens of knots: 045 25 means 4,500 ft and 250 kt. H, J or F after the speed marks a
                heavy, a super or a 757. An arrow after the altitude marks a climb or descent, and
                the speed gives way to the aircraft type for one second in three.
              </p>
              <p>
                Click an aircraft and its block turns white and adds a line: the squawk, then S240.
                S240 on a selected block is the altitude the crew has selected on the autopilot, not
                a clearance.
              </p>
              <p className="scope-fg-dim">
                Aircraft without a callsign show their squawk over their altitude.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <p>
                Line 1 is the callsign. Line 2 is the level in hundreds of feet, with an arrow while
                climbing or descending and, when it differs, the level the crew has selected on the
                autopilot: 230 ↑ 310 is climbing through 23,000 ft for 31,000. That selected level
                is what the crew dialled in, not a clearance.
              </p>
              <p>
                Line 3 is ground speed in tens of knots with the wake category (L light, M medium,
                H heavy, J super), then the aircraft type: 45H B772 is a heavy 777 at 450 kt. Click
                an aircraft and its label fills in and adds its squawk.
              </p>
            </div>
          )}

          <Heading>SYMBOLS</Heading>
          <ul className="space-y-1.5">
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
              <span className="scope-text scope-fg-list w-6 shrink-0 text-center text-label">#</span>
              <span>Coasting: no report for 15 seconds.</span>
            </li>
            <li className="flex items-center gap-3">
              <SymbolGlyph preset={preset} kind="history" />
              <span>History dots: where its earlier reports put it.</span>
            </li>
          </ul>

          <Heading>WHAT THIS IS</Heading>
          <div className="space-y-2">
            <p>
              This is public ADS-B data: positions aircraft broadcast themselves, picked up by
              volunteers&apos; receivers. It reaches you a few seconds late, and aircraft without
              ADS-B do not appear. It is not radar and not an air traffic control system. Do not use
              it for navigation or any operational purpose.
            </p>
            <p>
              CA marks two aircraft predicted to pass close together, worked out here from broadcast
              positions without flight plans or clearances. It is an approximation: it can flag
              aircraft a controller has safely separated and miss real conflicts.
            </p>
            <p>Radio comes from LiveATC.net volunteers and can lag the picture.</p>
          </div>

          <Heading>KEYS</Heading>
          <Rows rows={KEYS} keyed />

          <Heading>POINTER</Heading>
          <Rows rows={POINTER} keyed={false} />

          <p className="scope-fg-dim pt-6">
            Typeface: B612 Mono, SIL Open Font License. Map data: OurAirports and FAA NASR (public
            domain).
          </p>
        </div>
      </section>
    </>
  );
}
