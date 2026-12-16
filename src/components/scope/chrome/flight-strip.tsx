// Scope lettering is typed in capitals, as real consoles are; no class does it.
"use client";

import type { FlightState } from "@/lib/opensky-types";
import { plainSummary } from "@/lib/scope/describe";
import { fpvHref, stripLines, type StripRoute } from "@/lib/scope/strip";
import type { ScopePresetId, ScopeTarget } from "@/lib/scope/types";

export type FlightStripProps = {
  preset: ScopePresetId;
  target: ScopeTarget;
  /** The aircraft's newest state from the feed, for what the target doesn't carry. */
  flight: FlightState | null;
  /** Airport codes from the route lookup, as far as they are known. */
  route: StripRoute | null;
  /** The scope's airport, for the first-person view link. */
  siteIata: string;
  onClose: () => void;
  className?: string;
};

function Close({ name, onClose }: { name: string; onClose: () => void }) {
  return (
    <button
      type="button"
      onClick={onClose}
      aria-label={`Close the strip for ${name}`}
      className="scope-strip-close"
    >
      ×
    </button>
  );
}

/**
 * The selected aircraft's flight strip: a panel at the bottom left, a
 * sheet on a phone, one line on a short screen. En route, the callsign
 * line is a filled plaque, as a European selected label is.
 */
export function FlightStrip({ preset, target, flight, route, siteIata, onClose, className = "" }: FlightStripProps) {
  const strip = stripLines(target, flight, route, preset);
  const plaque = preset === "enroute";

  return (
    <section
      aria-label={`Flight strip, ${strip.name}`}
      className={`scope-strip scope-panel scope-text text-label ${className}`}
    >
      <div className="scope-strip-full">
        <div className={`scope-strip-head ${plaque ? "scope-strip-plaque" : ""}`}>
          <span className="scope-strip-name">{strip.name}</span>
          {strip.operator && <span className="scope-strip-operator">{strip.operator}</span>}
          <Close name={strip.name} onClose={onClose} />
        </div>
        <p className="scope-strip-plain">{plainSummary(target, siteIata, strip.typeName)}</p>
        {strip.identity.length > 0 && (
          <p className="scope-fields" title={strip.typeName ?? undefined}>
            {strip.identity.map((field, i) => (
              <span key={`${i}${field}`}>{field}</span>
            ))}
          </p>
        )}
        <p className="scope-fields">
          {strip.motion.map((field, i) => (
            <span key={`${i}${field}`}>{field}</span>
          ))}
        </p>
        <p className="scope-fields">
          {strip.route && <span>{strip.route}</span>}
          <span>{strip.source}</span>
          <a
            href={fpvHref(siteIata, target.id)}
            target="_blank"
            rel="noopener"
            className="scope-strip-link"
            aria-label={`Fly with ${strip.name} in first person on the Aeris map, opens in a new tab`}
          >
            FPV IN AERIS ›
          </a>
        </p>
      </div>
      <div className={`scope-strip-compact ${plaque ? "scope-strip-plaque" : ""}`}>
        <span className="scope-strip-name">{strip.compact}</span>
        <Close name={strip.name} onClose={onClose} />
      </div>
    </section>
  );
}
