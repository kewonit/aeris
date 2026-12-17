// Scope lettering is typed in capitals, as real consoles are; no class does
// it. The plain view writes in sentence case.
"use client";

import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import Link from "next/link";
import { VoiceWave } from "@/components/atc/voice-wave";
import type { UseAtcStreamReturn } from "@/hooks/use-atc-stream";
import { usePrefersReducedMotion } from "@/hooks/use-prefers-reduced-motion";
import { useScopeSettings } from "@/hooks/use-scope-settings";
import { ATC_PATH, atcTowerPath } from "@/lib/atc-seo";
import {
  commRowText,
  commStatus,
  isOnAir,
  plainCommStatus,
  plainFeedDetail,
  plainFeedDoes,
  plainFeedFrom,
  plainFeedKind,
  plainListenLabel,
  radioIata,
  toAtcFeed,
} from "@/lib/scope/comm";
import { isControllerPreset, type ScopeAirport, type ScopeFeed } from "@/lib/scope/types";
import { plainPlaceName } from "./plain/plain-bar";

export type CommPanelProps = {
  airport: ScopeAirport;
  /** The page's one player, from useAtcStream(). */
  atc: UseAtcStreamReturn;
  onClose: () => void;
  className?: string;
  /** The look it speaks in; left out, the scope's own (plain, or a controller's). */
  variant?: "controller" | "plain";
};

const STATUS_TONE = {
  idle: "scope-tone-dim",
  loading: "scope-tone-list",
  playing: "scope-tone-list",
  blocked: "scope-tone-caution",
  error: "scope-tone-alert",
} as const;

const VOLUME_STEPS = 10;
/** The plain view's slider moves in twentieths, finer than the console's tenths. */
const PLAIN_VOLUME_STEP = 5;

function CloseGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** Three level bars beside the feed picked: flat until it is on air. */
function LevelGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className="scope-plain-comm-level">
      <rect x="1" y="2" width="2" height="9" />
      <rect x="5" y="2" width="2" height="9" />
      <rect x="9" y="2" width="2" height="9" />
    </svg>
  );
}

function ListenGlyph({ on }: { on: boolean }) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      {on ? (
        <rect x="2" y="2" width="8" height="8" rx="1" fill="currentColor" />
      ) : (
        <path d="M3 1.75v8.5L10.25 6Z" fill="currentColor" />
      )}
    </svg>
  );
}

function OnwardGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className="scope-plain-comm-onward">
      <path
        d="M4.5 2.5 8 6l-3.5 3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * The radio: the airport's LiveATC feeds as a frequency list, with
 * LISTEN/STOP, volume and the voice on frequency. The player belongs to
 * the scope, so audio keeps playing when the panel closes. The plain view
 * names each feed by the controller a visitor would hear on it.
 */
export function CommPanel({ airport, atc, onClose, className = "", variant }: CommPanelProps) {
  const { preset } = useScopeSettings();
  const plain = (variant ?? (isControllerPreset(preset) ? "controller" : "plain")) === "plain";
  const reducedMotion = usePrefersReducedMotion();
  const panelRef = useRef<HTMLElement>(null);
  const listenRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const doesId = useId();
  const volumeId = useId();
  const [pickedId, setPickedId] = useState<string | null>(null);
  const feeds = airport.feeds;
  const tuned = feeds.find((f) => f.id === atc.feed?.id) ?? null;
  const picked = feeds.find((f) => f.id === pickedId) ?? null;
  const onAir = isOnAir(atc);
  // The plain view's pick holds while the radio is off, so a visitor can
  // read what a position does before they listen to it.
  const current = plain
    ? ((onAir ? tuned : null) ?? picked ?? tuned ?? feeds[0] ?? null)
    : (tuned ?? picked ?? feeds[0] ?? null);
  const level = Math.round(atc.volume * VOLUME_STEPS);
  const radio = radioIata(airport.iata, feeds);

  // Opened, it takes focus, so Escape closes it from the keyboard; closed,
  // focus goes back where it was unless the user has moved it since. The
  // plain view's goes to Listen, the one thing to press.
  useEffect(() => {
    const panel = panelRef.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    (listenRef.current ?? panel)?.focus();
    return () => {
      const active = document.activeElement;
      const lost = !active || active === document.body || panel?.contains(active);
      if (lost && previous?.isConnected) previous.focus();
    };
  }, []);

  const tune = (feed: ScopeFeed) => {
    setPickedId(feed.id);
    atc.play(toAtcFeed(feed));
  };

  const toggle = () => {
    if (atc.status === "blocked") atc.resume();
    else if (onAir) atc.stop();
    else if (current) atc.play(toAtcFeed(current));
  };

  const setLevel = (next: number) => {
    atc.setVolume(Math.max(0, Math.min(VOLUME_STEPS, next)) / VOLUME_STEPS);
  };

  const onEscape = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  };

  if (plain) {
    const { place, code } = plainPlaceName(airport);
    const percent = Math.round((atc.volume * 100) / PLAIN_VOLUME_STEP) * PLAIN_VOLUME_STEP;

    // Off, a feed is only picked; on air, picking one moves the radio to it.
    const choose = (feed: ScopeFeed) => {
      setPickedId(feed.id);
      if (onAir && feed.id !== tuned?.id) atc.play(toAtcFeed(feed));
    };

    // A feed held back by the browser picks up where it was; any other starts afresh.
    const listen = () => {
      if (onAir) atc.stop();
      else if (atc.status === "blocked" && current && current.id === tuned?.id) atc.resume();
      else if (current) atc.play(toAtcFeed(current));
    };

    return (
      <section
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-labelledby={titleId}
        data-scope-chrome=""
        className="scope-plain-comm bg-card font-sans text-foreground"
        onKeyDown={onEscape}
      >
        <header className="scope-plain-comm-head">
          <h2 id={titleId} className="text-body font-medium">
            Live radio <span className="font-normal text-muted-foreground">{place ? `${place} ${code}` : code}</span>
          </h2>
          <button type="button" className="scope-plain-close" aria-label="Close the radio" onClick={onClose}>
            <CloseGlyph />
          </button>
        </header>

        {feeds.length === 0 ? (
          <p className="scope-plain-comm-none text-small text-muted-foreground">No live radio near this airport.</p>
        ) : (
          <>
            <ul aria-label="Channels" className="scope-plain-comm-feeds">
              {feeds.map((feed) => {
                const isCurrent = feed.id === current?.id;
                const kind = plainFeedKind(feed.type);
                const detail = plainFeedDetail(feed);
                const from = plainFeedFrom(feed, airport);
                return (
                  <li key={feed.id}>
                    <button
                      type="button"
                      aria-pressed={isCurrent}
                      aria-label={[kind, from, detail].filter(Boolean).join(", ")}
                      aria-describedby={isCurrent ? doesId : undefined}
                      data-on-air={isCurrent && onAir ? "" : undefined}
                      onClick={() => choose(feed)}
                      className="scope-plain-comm-feed"
                    >
                      <span className="scope-plain-comm-mark">{isCurrent ? <LevelGlyph /> : null}</span>
                      <span className="scope-plain-comm-kind text-small text-foreground">
                        {kind}
                        {from ? <span className="text-muted-foreground"> {from}</span> : null}
                      </span>
                      <span className="scope-plain-comm-detail scope-text text-label text-muted-foreground">
                        {detail}
                      </span>
                      {isCurrent ? (
                        <span id={doesId} className="scope-plain-comm-does text-small text-muted-foreground">
                          {plainFeedDoes(feed.type)}
                        </span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>

            <div className="scope-plain-comm-controls">
              <button
                ref={listenRef}
                type="button"
                onClick={listen}
                data-on={onAir ? "" : undefined}
                className="scope-plain-comm-listen text-small"
              >
                <ListenGlyph on={onAir} />
                {plainListenLabel(atc)}
              </button>
              <p role="status" className="scope-plain-comm-state text-small" data-status={atc.status}>
                {plainCommStatus(atc.status)}
              </p>
              {atc.status === "playing" && atc.usingProxy && !reducedMotion ? (
                <VoiceWave audioElement={atc.audioElement} active className="scope-plain-comm-wave" />
              ) : null}
            </div>

            <div className="scope-plain-comm-volume">
              <label htmlFor={volumeId} className="text-small text-muted-foreground">
                Volume
              </label>
              <span
                className="scope-plain-comm-slider"
                style={{ "--scope-plain-volume": percent / 100 } as CSSProperties}
              >
                <span className="scope-plain-comm-track" aria-hidden="true" />
                <input
                  id={volumeId}
                  type="range"
                  min={0}
                  max={100}
                  step={PLAIN_VOLUME_STEP}
                  value={percent}
                  aria-valuetext={`${percent}%`}
                  onChange={(event) => atc.setVolume(Number(event.target.value) / 100)}
                />
              </span>
            </div>
          </>
        )}

        <footer className="scope-plain-comm-foot">
          {feeds.length > 0 ? (
            <p className="text-caption text-muted-foreground">
              Audio from LiveATC.net volunteers. It can run behind the picture.
            </p>
          ) : null}
          <Link href={radio ? atcTowerPath(radio) : ATC_PATH} className="scope-plain-comm-link text-small">
            Open the radio page
            <OnwardGlyph />
          </Link>
        </footer>
      </section>
    );
  }

  return (
    <section
      ref={panelRef}
      tabIndex={-1}
      role="dialog"
      aria-label={`Radio, ${airport.iata}`}
      className={`scope-comm scope-panel scope-text text-label ${className}`}
      onKeyDown={onEscape}
    >
      <div className="scope-comm-head">
        <span className="scope-tone-list">RADIO {airport.iata}</span>
        <button type="button" onClick={onClose} aria-label="Close the radio" className="scope-strip-close">
          ×
        </button>
      </div>

      {feeds.length === 0 ? (
        <p className="scope-tone-dim">NO FEED NEAR {airport.iata}</p>
      ) : (
        <>
          <ul aria-label="Frequencies" className="scope-comm-feeds">
            {feeds.map((feed) => {
              const isCurrent = feed.id === current?.id;
              return (
                <li key={feed.id}>
                  <button
                    type="button"
                    aria-pressed={feed.id === tuned?.id && onAir}
                    aria-label={`${feed.name}${feed.frequency ? `, ${feed.frequency}` : ""}${
                      feed.from ? `, from ${feed.from}` : ""
                    }`}
                    onClick={() => tune(feed)}
                    className={`scope-comm-row ${isCurrent ? "scope-tone-select" : "scope-tone-list"}`}
                  >
                    {commRowText(feed, isCurrent)}
                  </button>
                </li>
              );
            })}
          </ul>

          <div className="scope-comm-controls">
            <button type="button" onClick={toggle} className="scope-dcb-btn scope-comm-listen">
              {onAir ? "STOP" : "LISTEN"}
            </button>
            <div className="scope-comm-vol">
              <span aria-hidden="true">VOL</span>
              <button
                type="button"
                onClick={() => setLevel(level - 1)}
                disabled={level <= 0}
                aria-label="Volume down"
                className="scope-comm-step"
              >
                −
              </button>
              <span
                role="spinbutton"
                tabIndex={0}
                aria-label="Volume"
                aria-valuemin={0}
                aria-valuemax={VOLUME_STEPS}
                aria-valuenow={level}
                className="scope-comm-level"
                onKeyDown={(event) => {
                  const step =
                    event.key === "ArrowUp" || event.key === "ArrowRight"
                      ? 1
                      : event.key === "ArrowDown" || event.key === "ArrowLeft"
                        ? -1
                        : 0;
                  if (event.key === "Home") setLevel(0);
                  else if (event.key === "End") setLevel(VOLUME_STEPS);
                  else if (step) setLevel(level + step);
                  else return;
                  event.preventDefault();
                  event.stopPropagation();
                }}
              >
                {String(level).padStart(2, "0")}
              </span>
              <button
                type="button"
                onClick={() => setLevel(level + 1)}
                disabled={level >= VOLUME_STEPS}
                aria-label="Volume up"
                className="scope-comm-step"
              >
                +
              </button>
            </div>
          </div>

          <div className="scope-comm-air">
            <VoiceWave
              audioElement={atc.audioElement}
              active={atc.status === "playing" && atc.usingProxy}
              className="scope-comm-wave"
            />
            <p role="status" className={STATUS_TONE[atc.status]}>
              {commStatus(atc.status)}
            </p>
          </div>
        </>
      )}

      <div className="scope-comm-foot scope-tone-dim">
        <span>AUDIO LIVEATC.NET</span>
        <Link href={radio ? atcTowerPath(radio) : ATC_PATH} className="scope-strip-link">
          OPEN RADIO ›
        </Link>
      </div>
    </section>
  );
}
