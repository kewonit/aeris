"use client";

import {
  useEffect,
  useId,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import type { ActivityKind } from "@/lib/scope/activity";
import { knotsAsMph, nmiAsMiles } from "@/lib/scope/describe";
import { colourWords } from "@/lib/scope/live-key";
import { CloseGlyph, PlaneMark } from "./live-key";

export type PlainHelpProps = {
  onClose: () => void;
  /** Brings the live key back, on whichever aircraft it picks. */
  onShowKey: () => void;
  radioAvailable: boolean;
  /** Where focus goes on close; by default, wherever it was when the sheet opened. */
  returnFocusRef?: RefObject<HTMLElement | null>;
};

/*
 * The plain view's help: what a newcomer asks, each answered in a few
 * sentences under the question itself, the way a museum label is written.
 * The keys sit folded at the end; the live key does the teaching.
 */

const KINDS: readonly ActivityKind[] = ["arriving", "departing", "passing"];

/** A worked conversion for each unit, said once here and nowhere else. */
const EXAMPLE_KT = 100;
const EXAMPLE_NMI = 10;

type Way = {
  does: string;
  keys: readonly string[];
  /** The same with a mouse or a finger. */
  gesture?: string;
};

/** The shortcuts the plain view uses (lib/scope/keys.ts), in plain words. */
function ways(radioAvailable: boolean): Way[] {
  return [
    { does: "Pick a plane", keys: [], gesture: "Click or tap it, or type its callsign and press Enter" },
    { does: "Zoom out or in", keys: ["−", "+"], gesture: "scroll or pinch" },
    { does: "Move the map", keys: ["←", "↑", "→", "↓"], gesture: "drag" },
    { does: "Back to the airport", keys: ["Home"], gesture: "double-click" },
    { does: "Previous or next plane", keys: ["[", "]"] },
    ...(radioAvailable ? [{ does: "Radio on or off", keys: ["Space"] }] : []),
    { does: "Change airport", keys: ["/"] },
    { does: "This help", keys: ["?"] },
    { does: "Close, or let go of a plane", keys: ["Esc"] },
  ];
}

function Card({ question, children }: { question: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="scope-plain-help-card" aria-labelledby={id}>
      <h3 id={id} className="text-small font-medium text-foreground">
        {question}
      </h3>
      <div className="mt-1 space-y-2 text-muted-foreground">{children}</div>
    </section>
  );
}

/**
 * About this radar, for someone who has never seen one: what it shows,
 * what its colours and numbers mean, and what it is not. A modal sheet,
 * as the controller view's help is.
 */
export function PlainHelp({ onClose, onShowKey, radioAvailable, returnFocusRef }: PlainHelpProps) {
  const sheetRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  // Focus moves into the sheet and, on close, back to the button that
  // opened it (or wherever it was) unless the user has put it somewhere else.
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
      sheet.querySelectorAll<HTMLElement>("a[href], button, summary, [tabindex]:not([tabindex='-1'])"),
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

  const showKey = () => {
    onShowKey();
    onClose();
  };

  return (
    <>
      <div aria-hidden="true" className="scope-scrim fixed inset-0 z-50" onClick={onClose} />
      <section
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="scope-plain-help fixed inset-0 z-50 flex flex-col bg-card font-sans text-foreground sm:left-auto sm:w-[26rem] sm:border-l sm:border-border"
        onKeyDown={onKeyDown}
      >
        <header className="flex shrink-0 items-center gap-3 border-b border-border py-2 pl-5 pr-3">
          <h2 id={titleId} className="flex-1 text-body font-medium">
            About this radar
          </h2>
          <button type="button" className="scope-plain-close" aria-label="Close help" onClick={onClose}>
            <CloseGlyph />
          </button>
        </header>

        <div
          ref={bodyRef}
          tabIndex={0}
          aria-labelledby={titleId}
          className="scope-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-8 text-small"
        >
          <Card question="What am I looking at?">
            <p>
              Live aircraft around this airport, drawn the way an air traffic controller&apos;s
              radar shows them. Each mark is one aircraft. The rings show distance from the
              airport.
            </p>
            <p className="pt-1">
              <button type="button" className="scope-plain-button" onClick={showKey}>
                Show me on a real plane
              </button>
            </p>
          </Card>

          <Card question="What do the colours mean?">
            <ul className="space-y-1.5 text-foreground">
              {KINDS.map((kind) => (
                <li key={kind} className="flex items-center gap-2.5">
                  <PlaneMark kind={kind} />
                  {colourWords(kind)}
                </li>
              ))}
            </ul>
            <p>The counts along the top use the same colours: pick one to fade the rest.</p>
          </Card>

          <Card question="What do the numbers mean?">
            <dl className="grid grid-cols-[3rem_1fr] gap-x-3 gap-y-1.5">
              <dt className="scope-text text-label text-foreground">ft</dt>
              <dd>Height, in feet above sea level.</dd>
              <dt className="scope-text text-label text-foreground">kt</dt>
              <dd>
                Speed over the ground, in knots. {EXAMPLE_KT} kt is about {knotsAsMph(EXAMPLE_KT)} mph.
              </dd>
              <dt className="scope-text text-label text-foreground">nmi</dt>
              <dd>
                Distance, in nautical miles. {EXAMPLE_NMI} nmi is about {nmiAsMiles(EXAMPLE_NMI)} miles.
              </dd>
              <dt className="scope-text text-label text-foreground">↑ ↓</dt>
              <dd>Climbing or descending.</dd>
            </dl>
          </Card>

          <Card question="Why do some planes have no name?">
            <p>
              The radar labels only as many planes as fit without crowding. Point at or tap any
              mark to see its label. A few aircraft broadcast no name at all.
            </p>
          </Card>

          <Card question="Is this real radar?">
            <p>
              No: this is not radar, and not an air traffic control system. Aircraft broadcast
              their own positions (ADS-B) and volunteers&apos; receivers pick them up, a few
              seconds late. Aircraft without ADS-B don&apos;t appear. Never use it for navigation
              or anything operational.
            </p>
          </Card>

          <Card question="What does ‘asked for priority’ mean?">
            <p>
              When a label reads <span className="scope-text scope-fg-alert">priority</span>, the
              crew has asked controllers to handle it first. It is common, and does not by itself
              mean danger.
            </p>
          </Card>

          {radioAvailable ? (
            <Card question="Where does the sound come from?">
              <p>
                The radio between pilots and controllers, streamed by LiveATC.net volunteers. It
                can run behind the picture.
              </p>
            </Card>
          ) : null}

          <details className="scope-plain-disclosure">
            <summary className="text-small font-medium text-foreground">
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" className="scope-plain-chevron">
                <path d="M3.5 1.5L7 5L3.5 8.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
              </svg>
              Keys and gestures
            </summary>
            <dl className="grid grid-cols-[minmax(7.5rem,auto)_1fr] gap-x-4 gap-y-2 pb-2 pt-1">
              {ways(radioAvailable).map((way) => (
                <div key={way.does} className="contents">
                  <dt className="text-foreground">{way.does}</dt>
                  <dd className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
                    {way.keys.map((key) => (
                      <kbd key={key} className="scope-plain-kbd">
                        {key}
                      </kbd>
                    ))}
                    {way.gesture ? (
                      <span className={way.keys.length > 0 ? "pl-1" : undefined}>{way.gesture}</span>
                    ) : null}
                  </dd>
                </div>
              ))}
            </dl>
          </details>

          <p className="pt-6 text-caption text-muted-foreground">
            Typeface: B612 Mono, SIL Open Font License. Map data: OurAirports and FAA NASR (public
            domain).
          </p>
        </div>
      </section>
    </>
  );
}
