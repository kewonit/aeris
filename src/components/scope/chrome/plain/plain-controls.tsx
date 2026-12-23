"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";

/*
 * The plain view's few controls, floating over the glass at the foot:
 * how far out the picture reaches, a way back to the airport, three
 * layers, and one sentence on how fresh the picture is. Styles live in
 * scope-plain-bar.css.
 */

export type PlainFeedState = "ok" | "connecting" | "limited" | "lost" | "offline";
export type PlainLayerKey = "weather" | "names" | "rings";

export type PlainStatus = {
  feed: PlainFeedState;
  /** How far the picture runs behind real time. */
  lagMs: number | null;
  provider: string | null;
};

export type PlainControlsProps = {
  rangeNm: number;
  /** Zooming out is possible: the range can grow. */
  canWiden: boolean;
  /** Zooming in is possible: the range can shrink. */
  canNarrow: boolean;
  /** +1 zooms out (a wider range), -1 in. */
  onRange: (step: 1 | -1) => void;
  offCentre: boolean;
  onRecentre: () => void;
  layers: Record<PlainLayerKey, boolean>;
  onLayer: (key: PlainLayerKey, on: boolean) => void;
  status: PlainStatus;
  /**
   * On a phone the bar has no room for the controller view switch, so it
   * sits at the foot of the layers menu instead. Desktop keeps it in the bar.
   */
  onControllerView?: () => void;
};

/* ── Words ────────────────────────────────────────────────────────────── */

/** Under this the delay is too small to be worth saying. */
const LAG_SAID_MS = 2_000;
/** From here the delay reads better in minutes. */
const LAG_MINUTES_MS = 120_000;

/** The feed's state in one plain sentence, with the delay when it is worth saying. */
export function plainStatusSentence(status: Pick<PlainStatus, "feed" | "lagMs">): string {
  switch (status.feed) {
    case "connecting":
      return "Connecting…";
    case "limited":
      return "Fewer aircraft than usual: the data source is limiting requests";
    case "lost":
      return "Connection lost. Trying again.";
    case "offline":
      return "You are offline.";
    case "ok": {
      const lag = status.lagMs;
      if (lag === null || !Number.isFinite(lag) || lag < LAG_SAID_MS) return "Live";
      if (lag >= LAG_MINUTES_MS) return `Live, ${Math.round(lag / 60_000)} min behind`;
      return `Live, ${Math.round(lag / 1000)} s behind`;
    }
  }
}

/**
 * The feed's state from what the page knows of it, in the same order as
 * the controller view's status line: offline, limited, connecting, lost.
 * A source of "none" means every provider failed.
 */
export function plainFeedState(feed: {
  online: boolean;
  rateLimited: boolean;
  source: string | null;
}): PlainFeedState {
  if (!feed.online) return "offline";
  if (feed.rateLimited) return "limited";
  if (feed.source === null) return "connecting";
  if (feed.source === "none") return "lost";
  return "ok";
}

/** The range as its readout shows it, in whole nautical miles. */
export function plainRangeText(rangeNm: number): string {
  return `${Math.max(1, Math.round(rangeNm))} nmi`;
}

const LAYERS: readonly { key: PlainLayerKey; label: string }[] = [
  { key: "weather", label: "Weather" },
  { key: "names", label: "Place names" },
  { key: "rings", label: "Distance rings" },
];

/* ── Glyphs ───────────────────────────────────────────────────────────── */

function Crosshair() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" className="shrink-0">
      <g fill="none" stroke="currentColor" strokeWidth={1.25} strokeLinecap="round">
        <circle cx="8" cy="8" r="4.5" />
        <path d="M8 1v2.5M8 12.5V15M1 8h2.5M12.5 8H15" />
      </g>
      <circle cx="8" cy="8" r="1" fill="currentColor" />
    </svg>
  );
}

/** A drawn minus or plus, so both sit on the same centre whatever the face. */
function StepGlyph({ plus = false }: { plus?: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" className="shrink-0">
      <path
        d={plus ? "M2.5 7h9M7 2.5v9" : "M2.5 7h9"}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
      />
    </svg>
  );
}

function LayersGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" className="shrink-0">
      <g fill="none" stroke="currentColor" strokeWidth={1.25} strokeLinejoin="round">
        <path d="M8 2.5 14 5.75 8 9 2 5.75Z" />
        <path d="M2 9 8 12.25 14 9" />
      </g>
    </svg>
  );
}

/* ── Layers menu ──────────────────────────────────────────────────────── */

function Layers({
  layers,
  onLayer,
  onControllerView,
}: Pick<PlainControlsProps, "layers" | "onLayer" | "onControllerView">) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const focusInRef = useRef(false);
  const menuId = useId();

  // A press anywhere else closes it. Focus that was inside goes back to
  // the button, so the keyboard is never left on nothing.
  useEffect(() => {
    if (!open) return;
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

  // Opened from the keyboard, focus moves to the first switch.
  useEffect(() => {
    if (!open || !focusInRef.current) return;
    focusInRef.current = false;
    menuRef.current?.querySelector<HTMLElement>("button")?.focus();
  }, [open]);

  const toggle = (event: ReactMouseEvent) => {
    // A click from Enter or Space has no pointer detail.
    if (!open && event.detail === 0) focusInRef.current = true;
    setOpen(!open);
  };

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
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>("button") ?? []).filter(
      (el) => el.getClientRects().length > 0,
    );
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    event.preventDefault();
    event.stopPropagation();
    const step = event.key === "ArrowDown" ? 1 : -1;
    items[(at + step + items.length) % items.length].focus();
  };

  return (
    <div
      ref={rootRef}
      className="scope-plain-layers"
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
        className="scope-plain-tool"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={toggle}
      >
        <LayersGlyph />
        <span>Layers</span>
      </button>
      {open ? (
        <div
          ref={menuRef}
          id={menuId}
          role="group"
          aria-label="Layers"
          className="scope-plain-controls scope-plain-menu bg-card text-small text-foreground"
          data-scope-chrome=""
        >
          {LAYERS.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              role="switch"
              aria-checked={layers[key]}
              className="scope-plain-menu-item"
              onClick={() => onLayer(key, !layers[key])}
            >
              <span>{label}</span>
              <span className="scope-plain-switch-track" aria-hidden="true">
                <span className="scope-plain-switch-knob" />
              </span>
            </button>
          ))}
          {onControllerView ? (
            <div className="scope-plain-menu-foot sm:hidden">
              <button type="button" className="scope-plain-menu-item" onClick={onControllerView}>
                Controller view
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/* ── The controls ─────────────────────────────────────────────────────── */

export function PlainControls({
  rangeNm,
  canWiden,
  canNarrow,
  onRange,
  offCentre,
  onRecentre,
  layers,
  onLayer,
  status,
  onControllerView,
}: PlainControlsProps) {
  const sentence = plainStatusSentence(status);
  const nm = Math.max(1, Math.round(rangeNm));

  return (
    <div className="scope-plain-foot font-sans font-normal">
      {/* The pieces over the glass are marked, so the canvas letters no aircraft under them. */}
      <p
        className="scope-plain-status text-label text-muted-foreground"
        data-scope-chrome=""
        data-feed={status.feed}
        title={status.provider ? `Aircraft data from ${status.provider}` : undefined}
      >
        {sentence}
      </p>
      {/* Changes of state are said once; the delay ticking over is not. */}
      <span role="status" className="sr-only">
        {plainStatusSentence({ feed: status.feed, lagMs: null })}
      </span>

      <div
        role="group"
        aria-label="Radar view"
        className="scope-plain-controls scope-plain-tools text-small text-foreground"
        data-scope-chrome=""
      >
        {offCentre ? (
          <button
            type="button"
            className="scope-plain-tool"
            aria-label="Recentre on the airport"
            title="Recentre on the airport (Home)"
            onClick={onRecentre}
          >
            <Crosshair />
            <span className="hidden sm:inline">Recentre</span>
          </button>
        ) : null}

        <Layers layers={layers} onLayer={onLayer} onControllerView={onControllerView} />

        {/* As on any map: + goes in closer, − out farther, as the keys do. */}
        <div className="scope-plain-range">
          <output className="scope-plain-range-value scope-text" aria-live="polite">
            <span aria-hidden="true">{plainRangeText(rangeNm)}</span>
            <span className="sr-only">{`Out to ${nm} nautical miles`}</span>
          </output>
          <button
            type="button"
            className="scope-plain-step"
            aria-label="Zoom out"
            title="Zoom out (−)"
            aria-disabled={canWiden ? undefined : true}
            onClick={() => {
              if (canWiden) onRange(1);
            }}
          >
            <StepGlyph />
          </button>
          <button
            type="button"
            className="scope-plain-step"
            aria-label="Zoom in"
            title="Zoom in (+)"
            aria-disabled={canNarrow ? undefined : true}
            onClick={() => {
              if (canNarrow) onRange(-1);
            }}
          >
            <StepGlyph plus />
          </button>
        </div>
      </div>
    </div>
  );
}
