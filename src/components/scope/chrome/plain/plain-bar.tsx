"use client";

import {
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import Link from "next/link";
import type { ActivityCounts, ActivityKind } from "@/lib/scope/activity";

/*
 * The plain view's top bar: where you are, what the traffic is doing, and
 * the few things a visitor might want next. The three counts are the
 * colour key and a filter at once, so the legend is never a separate thing
 * to learn. Styles live in scope-plain-bar.css.
 */

export type PlainBarProps = {
  airport: { iata: string; name: string; city: string };
  /** null until the first sweep. */
  counts: ActivityCounts | null;
  filter: ActivityKind | null;
  onFilter: (kind: ActivityKind | null) => void;
  /** Opens the airport search. */
  onOpenAirport: () => void;
  /** Whether the airport search is open (for aria-expanded). */
  airportOpen: boolean;
  /** Where "back" goes: the Aeris map for this airport. */
  backHref: string;
  /** Whether there is a feed, whether it plays, and whether its panel is open. */
  radio: { available: boolean; playing: boolean; open: boolean };
  /** Opens the radio panel, as the controller view's RADIO does. */
  onRadio: () => void;
  /** The "?" button: the key on a first visit, the help after it. */
  onKey: () => void;
  onControllerView: () => void;
};

/** Each activity's word in the bar, in the order the bar shows them. */
export const PLAIN_COUNT_WORDS: readonly { kind: ActivityKind; word: string }[] = [
  { kind: "arriving", word: "landing" },
  { kind: "departing", word: "leaving" },
  { kind: "passing", word: "passing over" },
];

/** Drawn in place of a count until the first sweep, the width of one digit. */
export const PLAIN_COUNT_UNSET = "–";

/**
 * The airport as the bar names it: the city a visitor knows, then the
 * code on their ticket. With no city it falls back to the airport's name.
 */
export function plainPlaceName(airport: PlainBarProps["airport"]): { place: string; code: string } {
  const code = airport.iata.trim().toUpperCase();
  const place = (airport.city || airport.name).trim();
  return { place: place.toUpperCase() === code ? "" : place, code };
}

/* ── Screen width ─────────────────────────────────────────────────────── */

// Tailwind's sm: under it the controller view switch moves out of the bar.
const SM = "(min-width: 40rem)";

function subscribeWidth(onChange: () => void): () => void {
  const query = window.matchMedia(SM);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

const readWide = () => window.matchMedia(SM).matches;
const serverWide = () => true;

/* ── Glyphs ───────────────────────────────────────────────────────────── */

function ChevronLeft() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" className="shrink-0">
      <path
        d="M10 3.5 5.5 8l4.5 4.5"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ChevronDown() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" className="scope-plain-place-chevron">
      <path
        d="M2.5 4 5 6.5 7.5 4"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.25}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The aircraft mark from the glass, turned to say down, up or level. */
function Dart() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className="scope-plain-mark">
      <path d="M11 6 2 1.5 4.25 6 2 10.5Z" fill="currentColor" />
    </svg>
  );
}

/** A speaker: its waves are faint while the radio is off, and full while it plays. */
function Speaker() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" className="scope-plain-speaker">
      <path d="M2.5 6.25h2.25L8 3.5v9L4.75 9.75H2.5Z" fill="currentColor" />
      <path
        className="scope-plain-speaker-waves"
        d="M10.25 6a2.75 2.75 0 0 1 0 4M12.25 4.25a5.25 5.25 0 0 1 0 7.5"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.25}
        strokeLinecap="round"
      />
    </svg>
  );
}

/* ── The bar ──────────────────────────────────────────────────────────── */

type ItemKey = "back" | "airport" | ActivityKind | "radio" | "key" | "controller";

/** The bar's items that arrow keys can reach, as laid out now. */
function shownItems(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>("[data-plain-item]")).filter(
    (el) => el.getClientRects().length > 0,
  );
}

export function PlainBar({
  airport,
  counts,
  filter,
  onFilter,
  onOpenAirport,
  airportOpen,
  backHref,
  radio,
  onRadio,
  onKey,
  onControllerView,
}: PlainBarProps) {
  const wide = useSyncExternalStore(subscribeWidth, readWide, serverWide);
  const [focusKey, setFocusKey] = useState<ItemKey>("back");
  // One item takes Tab at a time; if it has been hidden by the width, the
  // first one does.
  const rovingKey: ItemKey = !wide && focusKey === "controller" ? "back" : focusKey;
  const item = (key: ItemKey) => ({
    tabIndex: key === rovingKey ? 0 : -1,
    onFocus: () => setFocusKey(key),
    "data-plain-item": "",
  });

  const { place, code } = plainPlaceName(airport);
  const placeWords = place ? `${place} ${code}` : code;

  // Left and Right walk the bar, Home and End jump to its ends. The page's
  // own arrow keys pan the glass, so they must not see these.
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = shownItems(event.currentTarget);
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    const n = items.length;
    let to: number;
    if (event.key === "ArrowRight") to = (at + 1) % n;
    else if (event.key === "ArrowLeft") to = (at - 1 + n) % n;
    else if (event.key === "Home") to = 0;
    else if (event.key === "End") to = n - 1;
    else return;
    event.preventDefault();
    event.stopPropagation();
    items[to].focus();
  };

  return (
    <div
      role="toolbar"
      aria-label="Radar controls"
      className="scope-plain-bar bg-card font-sans font-normal text-foreground"
      onKeyDown={onKeyDown}
    >
      <div className="scope-plain-bar-place">
        <Link
          href={backHref}
          className="scope-plain-btn scope-plain-back text-small"
          aria-label="Back to the Aeris map"
          {...item("back")}
        >
          <ChevronLeft />
          <span className="hidden sm:inline">Aeris</span>
        </Link>
        <button
          type="button"
          className="scope-plain-place text-body sm:text-value"
          aria-label={`${placeWords}, change airport`}
          aria-haspopup="dialog"
          aria-expanded={airportOpen}
          title="Change airport (/)"
          onClick={onOpenAirport}
          {...item("airport")}
        >
          {place ? <span className="scope-plain-city font-medium">{place}</span> : null}
          <span className={place ? "scope-plain-code text-muted-foreground" : "scope-plain-code font-medium"}>
            {code}
          </span>
          <ChevronDown />
        </button>
      </div>

      <div
        role="group"
        aria-label="Show only"
        className="scope-plain-counts text-small"
        data-filter={filter ?? undefined}
      >
        {PLAIN_COUNT_WORDS.map(({ kind, word }) => {
          const n = counts ? counts[kind] : null;
          const pressed = filter === kind;
          return (
            <button
              key={kind}
              type="button"
              className="scope-plain-count"
              data-kind={kind}
              aria-pressed={pressed}
              aria-label={n === null ? word : `${n} ${word}`}
              title={pressed ? "Show every aircraft" : `Show only aircraft ${word}`}
              onClick={() => onFilter(pressed ? null : kind)}
              {...item(kind)}
            >
              <Dart />
              <span className="scope-plain-num scope-text">{n === null ? PLAIN_COUNT_UNSET : n}</span>
              <span className="scope-plain-word">{word}</span>
            </button>
          );
        })}
      </div>

      <div className="scope-plain-bar-end text-small">
        <button
          type="button"
          className="scope-plain-btn scope-plain-radio"
          aria-haspopup="dialog"
          aria-expanded={radio.available && radio.open}
          aria-disabled={radio.available ? undefined : true}
          data-playing={radio.available && radio.playing ? "" : undefined}
          title={
            !radio.available
              ? "No live radio near this airport"
              : radio.playing
                ? "The radio is on (Space stops it)"
                : "Listen to air traffic control (Space plays it)"
          }
          onClick={() => {
            if (radio.available) onRadio();
          }}
          {...item("radio")}
        >
          <Speaker />
          <span>Radio</span>
        </button>
        <button
          type="button"
          className="scope-plain-btn scope-plain-ask"
          aria-label="How to read this"
          title="How to read this (?)"
          onClick={onKey}
          {...item("key")}
        >
          ?
        </button>
        <button
          type="button"
          className="scope-plain-btn scope-plain-view hidden sm:inline-flex"
          title="The scope as controllers see it, with their codes"
          onClick={onControllerView}
          {...item("controller")}
        >
          Controller view
        </button>
      </div>
    </div>
  );
}
