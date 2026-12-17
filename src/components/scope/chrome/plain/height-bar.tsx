import {
  HEIGHT_SCALE_TOP_FT,
  climbLine,
  feetFigure,
  heightFraction,
  knotsFigure,
} from "@/lib/scope/panel";
import type { VerticalTrend } from "@/lib/scope/types";
import { PlaneMark } from "./route-line";

/*
 * Height and speed, the two figures the panel gives weight to. Height is
 * drawn on a scale from the ground to 40,000 ft, with the aircraft's mark
 * on it pointing up, down or level; speed is one figure. Values change
 * every second and are drawn where they are, with nothing moving between.
 */

export type HeightBarProps = {
  altitudeFt: number | null;
  verticalRateFpm: number | null;
  /** The trend arrow on the glass, so the panel says climbing exactly when the label does. */
  trend: VerticalTrend;
  groundSpeedKt: number | null;
  /** The scope airport's elevation: the scale's ground is drawn there. */
  groundFt: number | null;
  /** No report for a while: the figures are the last known, and dim. */
  stale?: boolean;
};

/** Scale marks every 10,000 ft; the labelled ones carry their height. */
const TICKS = [10_000, 20_000, 30_000, 40_000] as const;
const LABELLED: Record<number, string> = { 20_000: "20,000", 40_000: "40,000 ft" };

/** Ground this close to sea level is not worth a band of its own. */
const GROUND_BAND_MIN = 0.01;

const pct = (fraction: number) => `${(fraction * 100).toFixed(2)}%`;

/** A unit read out in full: "ft" on screen is "feet" to a screen reader. */
function Unit({ short, long }: { short: string; long: string }) {
  return (
    <span className="scope-plain-figure-unit text-small">
      <span aria-hidden="true">{short}</span>
      <span className="sr-only">{long}</span>
    </span>
  );
}

function Figure({ value, short, long }: { value: string | null; short: string; long: string }) {
  if (value === null) return <p className="scope-plain-figure text-small text-muted-foreground">Not known</p>;
  return (
    <p className="scope-plain-figure">
      <span className="scope-plain-figure-value scope-text">{value}</span> <Unit short={short} long={long} />
    </p>
  );
}

export function HeightBar({ altitudeFt, verticalRateFpm, trend, groundSpeedKt, groundFt, stale = false }: HeightBarProps) {
  const at = heightFraction(altitudeFt);
  const ground = heightFraction(groundFt) ?? 0;
  const climb = climbLine(trend, verticalRateFpm);
  const rotate = trend > 0 ? 0 : trend < 0 ? 180 : 90;

  return (
    <div className="scope-plain-height" data-stale={stale ? "" : undefined}>
      <div className="scope-plain-height-scale" aria-hidden="true">
        <span className="scope-plain-height-track">
          {ground >= GROUND_BAND_MIN && <span className="scope-plain-height-ground" style={{ height: pct(ground) }} />}
          {at !== null && at > ground && (
            <span className="scope-plain-height-fill" style={{ bottom: pct(ground), height: pct(at - ground) }} />
          )}
        </span>
        {TICKS.map((ft) => (
          <span key={ft} className="scope-plain-height-tick" style={{ bottom: pct(ft / HEIGHT_SCALE_TOP_FT) }} />
        ))}
        {TICKS.filter((ft) => LABELLED[ft]).map((ft) => (
          <span
            key={ft}
            className="scope-plain-height-label scope-text"
            style={{ bottom: pct(ft / HEIGHT_SCALE_TOP_FT) }}
          >
            {LABELLED[ft]}
          </span>
        ))}
        <span className="scope-plain-height-label" data-ground="" style={{ bottom: pct(ground) }}>
          Ground
        </span>
        {at !== null && (
          <span className="scope-plain-height-mark" style={{ bottom: pct(at) }}>
            <PlaneMark rotate={rotate} />
          </span>
        )}
      </div>

      <div className="scope-plain-height-figures">
        <div>
          <p className="text-label text-subtle">Height</p>
          <Figure value={feetFigure(altitudeFt)} short="ft" long="feet" />
          <p className="scope-plain-height-rate text-small text-muted-foreground">
            {climb && (
              <>
                <span aria-hidden="true">{climb.verb === "Climbing" ? "↑ " : "↓ "}</span>
                {climb.verb}
                {climb.rate && (
                  <>
                    {" "}
                    <span className="scope-text">{climb.rate}</span> <span aria-hidden="true">ft</span>
                    <span className="sr-only">feet</span> a minute
                  </>
                )}
              </>
            )}
          </p>
        </div>
        <div>
          <p className="text-label text-subtle">Speed</p>
          <Figure value={knotsFigure(groundSpeedKt)} short="kt" long="knots" />
        </div>
      </div>
    </div>
  );
}
