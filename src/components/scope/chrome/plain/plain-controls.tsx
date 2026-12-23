"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  CircleQuestionMark,
  Layers as LayersIcon,
  Locate,
  Minus,
  Plus,
  Radio,
} from "lucide-react";
import Link from "next/link";
import type { ActivityCounts, ActivityKind } from "@/lib/scope/activity";
import { cn } from "@/lib/utils";
import { MarkGlyph } from "./mark-glyph";

/*
 * The plain view's controls, laid out and drawn as the main map's are:
 * small rounded pieces floating over the map, with where you are at the
 * top left, what else there is at the top right, what the traffic is
 * doing at the bottom left and the camera at the bottom right.
 *
 * Every piece is marked data-scope-chrome, so the canvas never letters an
 * aircraft underneath one.
 */

const SURFACE = "border border-border bg-background";
/** A finger's reach round a small control, without drawing it any larger. */
const TOUCH_REACH = "relative pointer-coarse:before:absolute pointer-coarse:before:-inset-1 pointer-coarse:before:content-['']";
const ROUND_BUTTON = cn(
  "aeris-press grid size-9 place-items-center rounded-full text-muted-foreground hover:text-foreground",
  SURFACE,
  TOUCH_REACH,
);

/* ── Words ────────────────────────────────────────────────────────────── */

/** Each activity's word, in the order the counts show them. */
export const PLAIN_COUNT_WORDS: readonly { kind: ActivityKind; word: string }[] = [
  { kind: "arriving", word: "landing" },
  { kind: "departing", word: "leaving" },
  { kind: "passing", word: "passing" },
];

/** Drawn in place of a count until the first sweep, the width of one digit. */
export const PLAIN_COUNT_UNSET = "–";

export type PlainPlace = { iata: string; name: string; city: string };

/**
 * The airport as the page names it: the city a visitor knows, then the
 * code on their ticket. With no city it falls back to the airport's name.
 */
export function plainPlaceName(airport: PlainPlace): { place: string; code: string } {
  const code = airport.iata.trim().toUpperCase();
  const place = (airport.city || airport.name).trim();
  return { place: place.toUpperCase() === code ? "" : place, code };
}

export type PlainFeedState = "ok" | "connecting" | "limited" | "lost" | "offline";

/** What is wrong with the feed, said plainly; null while all is well. */
export function plainFeedNotice(feed: PlainFeedState): string | null {
  switch (feed) {
    case "connecting":
      return "Finding aircraft…";
    case "limited":
      return "Showing fewer aircraft for now";
    case "lost":
      return "Connection lost, trying again";
    case "offline":
      return "You are offline";
    case "ok":
      return null;
  }
}

/**
 * The feed's state from what the page knows of it, in the same order as
 * the controller view's status line: offline, limited, connecting, lost.
 * A source of "none" means every provider failed. Until the first aircraft
 * are drawn it is still connecting, whatever the source.
 */
export function plainFeedState(
  feed: { online: boolean; rateLimited: boolean; source: string | null },
  drawn = true,
): PlainFeedState {
  if (!feed.online) return "offline";
  if (feed.rateLimited) return "limited";
  if (feed.source === null) return "connecting";
  if (feed.source === "none") return "lost";
  return drawn ? "ok" : "connecting";
}

/* ── Top left: where you are ──────────────────────────────────────────── */

export function PlainPlaceControls({
  airport,
  backHref,
  open,
  onOpen,
}: {
  airport: PlainPlace;
  /** The Aeris map for this airport. */
  backHref: string;
  /** Whether the airport search is open. */
  open: boolean;
  onOpen: () => void;
}) {
  const { place, code } = plainPlaceName(airport);
  return (
    <div className="scope-plain-top-left flex min-w-0 items-center gap-2" data-scope-chrome="">
      <Link href={backHref} className={cn(ROUND_BUTTON, "shrink-0")} aria-label="Back to the Aeris map" title="Back to the map">
        <ArrowLeft className="size-4" aria-hidden="true" />
      </Link>
      <button
        type="button"
        className={cn(
          "aeris-press flex h-9 min-w-0 items-center gap-1.5 rounded-full pr-3 pl-4 text-foreground",
          SURFACE,
          TOUCH_REACH,
        )}
        data-opens="site"
        aria-label={`${place ? `${place} ` : ""}${code}, change airport`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Change airport"
        onClick={onOpen}
      >
        {place ? <span className="truncate font-medium">{place}</span> : null}
        <span className={place ? "text-muted-foreground" : "font-medium"}>{code}</span>
        <ChevronDown className="size-3.5 shrink-0 text-subtle" aria-hidden="true" />
      </button>
    </div>
  );
}

/* ── Top right: radio, layers, help ───────────────────────────────────── */

export type PlainLayerKey = "weather" | "airports" | "rings";

const LAYERS: readonly { key: PlainLayerKey; label: string }[] = [
  { key: "rings", label: "Distance rings" },
  { key: "airports", label: "Other airports" },
  { key: "weather", label: "Rain" },
];

export type PlainMenuProps = {
  radio: { available: boolean; playing: boolean; open: boolean };
  onRadio: () => void;
  onHelp: () => void;
  layers: Record<PlainLayerKey, boolean>;
  onLayer: (key: PlainLayerKey, on: boolean) => void;
  onControllerView: () => void;
};

export function PlainMenuControls({ radio, onRadio, onHelp, layers, onLayer, onControllerView }: PlainMenuProps) {
  return (
    <div className="flex items-center gap-1.5 sm:gap-2" data-scope-chrome="">
      {radio.available ? (
        <button
          type="button"
          className={cn(ROUND_BUTTON, radio.playing && "text-tint hover:text-tint")}
          data-opens="comm"
          aria-label={radio.playing ? "Air traffic control radio, playing" : "Listen to air traffic control"}
          aria-haspopup="dialog"
          aria-expanded={radio.open}
          title={radio.playing ? "The radio is on" : "Listen to air traffic control"}
          onClick={onRadio}
        >
          <Radio className="size-4" aria-hidden="true" />
        </button>
      ) : null}
      <LayersMenu layers={layers} onLayer={onLayer} onControllerView={onControllerView} />
      <button
        type="button"
        className={ROUND_BUTTON}
        data-opens="help"
        aria-label="How to read this"
        title="How to read this"
        onClick={onHelp}
      >
        <CircleQuestionMark className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}

function LayersMenu({
  layers,
  onLayer,
  onControllerView,
}: Pick<PlainMenuProps, "layers" | "onLayer" | "onControllerView">) {
  // From the keyboard it is simply there; from a press it opens out of its button.
  const [open, setOpen] = useState<false | "key" | "press">(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  // A press anywhere else closes it. Focus that was inside goes back to
  // the button, so the keyboard is never left on nothing.
  useEffect(() => {
    if (!open) return;
    if (open === "key") menuRef.current?.querySelector<HTMLElement>("button")?.focus();
    const onDown = (event: PointerEvent) => {
      const root = rootRef.current;
      if (!root || (event.target instanceof Node && root.contains(event.target))) return;
      const hadFocus = root.contains(document.activeElement);
      setOpen(false);
      if (hadFocus) buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      // The page's Escape would clear the selection too; this one only closes.
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>("button") ?? []);
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    event.preventDefault();
    event.stopPropagation();
    const step = event.key === "ArrowDown" ? 1 : -1;
    items[(at + step + items.length) % items.length].focus();
  };

  const row =
    "aeris-press flex min-h-10 w-full items-center justify-between gap-4 rounded-md px-2.5 text-left text-small text-foreground hover:bg-card pointer-coarse:min-h-11";

  return (
    <div
      ref={rootRef}
      className="relative"
      onKeyDown={open ? onKeyDown : undefined}
      onBlur={(event) => {
        // Tabbing out of the menu closes it.
        const to = event.relatedTarget;
        if (open && to instanceof Node && !rootRef.current?.contains(to)) setOpen(false);
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        className={cn(ROUND_BUTTON, open && "text-foreground")}
        aria-label="Map layers"
        aria-expanded={Boolean(open)}
        aria-controls={open ? menuId : undefined}
        title="Map layers"
        // A click from Enter or Space has no pointer detail.
        onClick={(event) => setOpen(open ? false : event.detail === 0 ? "key" : "press")}
      >
        <LayersIcon className="size-4" aria-hidden="true" />
      </button>
      {open ? (
        <div
          ref={menuRef}
          id={menuId}
          role="group"
          aria-label="Map layers"
          className={cn("scope-plain-pop absolute top-11 right-0 z-30 w-56 rounded-lg p-1.5 shadow-lift", SURFACE)}
          data-instant={open === "key" ? "" : undefined}
          data-scope-chrome=""
        >
          {LAYERS.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              role="switch"
              aria-checked={layers[key]}
              className={row}
              onClick={() => onLayer(key, !layers[key])}
            >
              {label}
              <span className="scope-plain-switch" aria-hidden="true" />
            </button>
          ))}
          <div className="mx-2.5 my-1.5 h-px bg-border" />
          <button type="button" className={row} onClick={onControllerView}>
            Controller view
            <ChevronRight className="size-4 text-subtle" aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  );
}

/* ── Bottom left: what the traffic is doing ───────────────────────────── */

export function PlainCounts({
  counts,
  filter,
  onFilter,
  feed,
  provider,
}: {
  /** null until the first sweep. */
  counts: ActivityCounts | null;
  filter: ActivityKind | null;
  onFilter: (kind: ActivityKind | null) => void;
  feed: PlainFeedState;
  provider: string | null;
}) {
  const notice = plainFeedNotice(feed);
  return (
    <div className="flex flex-col items-start gap-2">
      <p
        role="status"
        // Not through cn(), which takes a size and a colour for the same thing and drops one.
        className={
          notice
            ? `rounded-full px-3.5 py-2 text-label ${feed === "connecting" ? "text-muted-foreground" : "text-warning"} ${SURFACE}`
            : "sr-only"
        }
        data-scope-chrome={notice ? "" : undefined}
      >
        {notice}
      </p>
      {/* The counts are the colour key and a filter at once, so there is no separate legend to learn. */}
      <div
        role="group"
        aria-label="Show only"
        className={cn("flex h-9 items-center rounded-lg px-1.5 text-label pointer-coarse:h-11", SURFACE)}
        title={provider ? `Aircraft from ${provider}` : undefined}
        data-scope-chrome=""
      >
        {PLAIN_COUNT_WORDS.map(({ kind, word }, i) => {
          const n = counts ? counts[kind] : null;
          const pressed = filter === kind;
          return (
            <span key={kind} className="contents">
              {i > 0 ? <span className="h-3 w-px bg-border" aria-hidden="true" /> : null}
              <button
                type="button"
                className={cn(
                  "aeris-press flex h-full items-center gap-1.5 px-2 text-muted-foreground hover:text-foreground",
                  filter && !pressed && "opacity-45 hover:opacity-100",
                )}
                aria-pressed={pressed}
                aria-label={n === null ? word : `${n} ${word}`}
                onClick={() => onFilter(pressed ? null : kind)}
              >
                <MarkGlyph kind={kind} />
                <span className="font-medium text-foreground tabular-nums">{n === null ? PLAIN_COUNT_UNSET : n}</span>
                {word}
              </button>
            </span>
          );
        })}
      </div>
    </div>
  );
}

/* ── Bottom right: the camera ─────────────────────────────────────────── */

function CameraButton({
  label,
  disabled = false,
  onClick,
  children,
}: Pick<ComponentProps<"button">, "onClick"> & { label: string; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      className="aeris-press flex size-8 items-center justify-center text-subtle select-none hover:text-foreground aria-disabled:opacity-40 aria-disabled:hover:text-subtle pointer-coarse:size-11"
      aria-label={label}
      title={label}
      aria-disabled={disabled || undefined}
      onClick={disabled ? undefined : onClick}
    >
      {children}
    </button>
  );
}

export function PlainCamera({
  rangeNm,
  canWiden,
  canNarrow,
  onRange,
  offCentre,
  onRecentre,
}: {
  rangeNm: number;
  /** Zooming out is possible: the range can grow. */
  canWiden: boolean;
  /** Zooming in is possible: the range can shrink. */
  canNarrow: boolean;
  /** +1 zooms out (a wider range), -1 in. */
  onRange: (step: 1 | -1) => void;
  offCentre: boolean;
  onRecentre: () => void;
}) {
  return (
    <div
      role="group"
      aria-label="Map view"
      className={cn("flex flex-col items-center rounded-lg", SURFACE)}
      data-scope-chrome=""
    >
      <CameraButton label="Zoom in" disabled={!canNarrow} onClick={() => onRange(-1)}>
        <Plus className="size-3.5" aria-hidden="true" />
      </CameraButton>
      <span className="mx-auto h-px w-4 bg-card" aria-hidden="true" />
      <CameraButton label="Zoom out" disabled={!canWiden} onClick={() => onRange(1)}>
        <Minus className="size-3.5" aria-hidden="true" />
      </CameraButton>
      <span className="mx-auto my-0.5 h-px w-6 bg-border" aria-hidden="true" />
      <CameraButton label="Centre on the airport" disabled={!offCentre} onClick={onRecentre}>
        <Locate className="size-3.5" aria-hidden="true" />
      </CameraButton>
      <output className="sr-only" aria-live="polite">
        {`Showing ${Math.max(1, Math.round(rangeNm))} nautical miles around the airport`}
      </output>
    </div>
  );
}
