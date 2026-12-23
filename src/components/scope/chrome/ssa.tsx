// Scope lettering is typed in capitals, as real consoles are; no class does it.
"use client";

import { useEffect, useState } from "react";
import {
  ENROUTE_CLOCK_UNSET,
  formatEnrouteClock,
  listSizeClass,
  ssaLines,
  type SsaFeed,
  type SsaLine,
  type SsaTone,
} from "@/lib/scope/ssa";
import type { ScopeAirport, ScopePresetId, ScopeSettings, ScopeSweep } from "@/lib/scope/types";

export type SsaProps = {
  preset: ScopePresetId;
  airport: ScopeAirport;
  settings: ScopeSettings;
  sweep: ScopeSweep | null;
  feed: SsaFeed;
  /** The airport's METAR altimeter in hectopascals, or null when unknown. */
  altimeterHpa: number | null;
  className?: string;
};

const TONE: Record<SsaTone, string> = {
  list: "scope-tone-list",
  caution: "scope-tone-caution",
  alert: "scope-tone-alert",
};

/**
 * Wall-clock time, ticking on each second. Null until mounted, so the
 * server and the first client render agree.
 */
function useSecondClock(): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const t = Date.now();
      setNow(t);
      // Land just past the next second, so the seconds never skip.
      timer = setTimeout(tick, 1000 - (t % 1000) + 5);
    };
    // A hidden tab's clock stops, and catches up the moment it is seen.
    const onVisibility = () => {
      clearTimeout(timer);
      if (document.visibilityState === "visible") timer = setTimeout(tick, 0);
    };
    timer = setTimeout(tick, 0);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
  return now;
}

function Line({ line }: { line: SsaLine }) {
  // On a short screen the block folds to its first lines, but a warning
  // always stays: a lost feed is never hidden.
  const warns = line.segments.some((s) => s.tone !== "list");
  const fold = !line.keepShort && !warns;
  return (
    <p className={`scope-ssa-line ${fold ? "scope-ssa-fold" : ""}`} title={line.title}>
      {line.segments.map((segment, i) => (
        <span key={i} className={TONE[segment.tone]}>
          {i > 0 ? " " : ""}
          {segment.text}
        </span>
      ))}
    </p>
  );
}

/**
 * The system status area. Terminal: STARS's green block at the top left,
 * clock and altimeter first. En route: a QNH block, and a yellow clock at
 * the top right.
 */
export function Ssa({ preset, airport, settings, sweep, feed, altimeterHpa, className = "" }: SsaProps) {
  const now = useSecondClock();
  const lines = ssaLines(preset, {
    airport,
    settings,
    sweep,
    feed,
    altimeterHpa,
    nowMs: now,
  });
  const enroute = preset === "enroute";

  return (
    <>
      <section
        aria-label="System status"
        className={`scope-ssa scope-text ${listSizeClass(settings.listSize)} ${className}`}
      >
        {!enroute && (
          // STARS heads its status area with a red triangle in a box; while
          // it's there, the system is up.
          <svg className="scope-ssa-mark" viewBox="0 0 11 11" aria-hidden="true">
            <path className="scope-ssa-box" d="M.5.5h10v10H.5z" />
            <path className="scope-ssa-up" d="M2 3h7L5.5 8.5z" />
          </svg>
        )}
        {lines.map((line) => (
          <Line key={line.key} line={line} />
        ))}
      </section>
      {enroute && (
        <time
          className="scope-ssa-clock scope-text text-value"
          dateTime={now === null ? undefined : new Date(now).toISOString()}
          aria-label="UTC time"
        >
          {now === null ? ENROUTE_CLOCK_UNSET : formatEnrouteClock(now)}
        </time>
      )}
    </>
  );
}
