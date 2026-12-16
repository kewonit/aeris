// Scope lettering is typed in capitals, as real consoles are; no class does it.
"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { VoiceWave } from "@/components/atc/voice-wave";
import type { UseAtcStreamReturn } from "@/hooks/use-atc-stream";
import { ATC_PATH, atcTowerPath } from "@/lib/atc-seo";
import { commRowText, commStatus, isOnAir, radioIata, toAtcFeed } from "@/lib/scope/comm";
import type { ScopeAirport, ScopeFeed } from "@/lib/scope/types";

export type CommPanelProps = {
  airport: ScopeAirport;
  /** The page's one player, from useAtcStream(). */
  atc: UseAtcStreamReturn;
  onClose: () => void;
  className?: string;
};

const STATUS_TONE = {
  idle: "scope-tone-dim",
  loading: "scope-tone-list",
  playing: "scope-tone-list",
  blocked: "scope-tone-caution",
  error: "scope-tone-alert",
} as const;

const VOLUME_STEPS = 10;

/**
 * The radio: the airport's LiveATC feeds as a frequency list, with
 * LISTEN/STOP, volume and the voice on frequency. The player belongs to
 * the scope, so audio keeps playing when the panel closes.
 */
export function CommPanel({ airport, atc, onClose, className = "" }: CommPanelProps) {
  const panelRef = useRef<HTMLElement>(null);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const feeds = airport.feeds;
  const tuned = feeds.find((f) => f.id === atc.feed?.id) ?? null;
  const current = tuned ?? feeds.find((f) => f.id === pickedId) ?? feeds[0] ?? null;
  const onAir = isOnAir(atc);
  const level = Math.round(atc.volume * VOLUME_STEPS);
  const radio = radioIata(airport.iata, feeds);

  // Opened, it takes focus, so Escape closes it from the keyboard; closed,
  // focus goes back where it was unless the user has moved it since.
  useEffect(() => {
    const panel = panelRef.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel?.focus();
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

  return (
    <section
      ref={panelRef}
      tabIndex={-1}
      role="dialog"
      aria-label={`Radio, ${airport.iata}`}
      className={`scope-comm scope-panel scope-text text-label ${className}`}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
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
