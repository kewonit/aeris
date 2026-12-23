import { Fragment } from "react";
import { getAttributions } from "@/lib/map-styles";

type ScopeCreditsProps = {
  /** Coastline and borders are drawn (OSM and CARTO). */
  showGeography: boolean;
  showWeatherRadar: boolean;
  showAirspace: boolean;
  /** The provider the aircraft come from. */
  flightSource: string | null;
};

/**
 * What the scope's map owes credit for, on one quiet line in the scope's
 * own lettering: always there, nothing to open. The credits are set apart
 * by space, with an ordinary space between them for a screen reader.
 */
export function ScopeCredits({
  showGeography,
  showWeatherRadar,
  showAirspace,
  flightSource,
}: ScopeCreditsProps) {
  const credits = getAttributions("scope", {
    showGeography,
    showWeatherRadar,
    showAirspace,
    flightSource,
  });
  if (credits.length === 0) return null;
  return (
    <p className="scope-credits scope-text text-micro">
      {credits.map((credit, i) => (
        <Fragment key={credit.label}>
          {i > 0 ? " " : null}
          <span className="scope-credit">
            {credit.url ? (
              <a href={credit.url} target="_blank" rel="noopener noreferrer">
                {credit.label}
              </a>
            ) : (
              credit.label
            )}
          </span>
        </Fragment>
      ))}
    </p>
  );
}
