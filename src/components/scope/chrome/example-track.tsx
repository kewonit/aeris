// Scope lettering is typed in capitals, as real consoles are; no class does it.

import { formatBlock, positionSymbol, type ControllerRole } from "@/lib/scope/format";
import { SCOPE_PALETTES } from "@/lib/scope/palette";
import type { DataBlock, ScopeColorKey, ScopePresetId, ScopeTarget } from "@/lib/scope/types";

/* ── The example blocks, drawn by the scope's own formatter ───────────── */

const SAMPLE_BASE: ScopeTarget = {
  id: "a1b2c3",
  callsign: "UAL899",
  registration: null,
  lng: 0,
  lat: 0,
  altitudeFt: 4_500,
  verticalRateFpm: 1_500,
  trend: 1,
  groundSpeedKt: 250,
  trackDeg: 90,
  squawk: "4521",
  typeCode: "B772",
  wake: "H",
  emergency: null,
  ident: false,
  vfr: false,
  selectedAltFt: 24_000,
  source: "adsb",
  status: "tracked",
  positionAgeMs: 0,
  filtered: false,
  distanceNm: 12,
  bearingDeg: 45,
  history: [],
};

const SAMPLES: Record<ScopePresetId, ScopeTarget> = {
  plain: SAMPLE_BASE,
  terminal: SAMPLE_BASE,
  enroute: {
    ...SAMPLE_BASE,
    callsign: "BAW2345",
    altitudeFt: 23_000,
    groundSpeedKt: 450,
    selectedAltFt: 31_000,
  },
};

/** The airport's own aircraft, one of anyone else's, or the one picked. */
export type SampleKind = "own" | "other" | "picked";

const ROLE: Record<SampleKind, ControllerRole | null> = { own: "A", other: null, picked: "A" };

export function sampleBlock(preset: ScopePresetId, kind: SampleKind): DataBlock | null {
  // Reduced motion holds the time-shared fields on altitude and speed.
  return formatBlock(SAMPLES[preset], {
    preset,
    selected: kind === "picked",
    nowMs: 0,
    reducedMotion: true,
    alert: "none",
    role: ROLE[kind],
  });
}

const SEGMENT_CLASS: Partial<Record<ScopeColorKey, string>> = {
  data: "scope-fg-data",
  dataSelected: "scope-fg-select",
  dataDim: "scope-fg-dim",
  highlight: "scope-fg-highlight",
  alert: "scope-fg-alert",
  caution: "scope-fg-caution",
};

/** A target, its trail and leader, and its block, as the scope draws them. */
export function ExampleTrack({ preset, kind }: { preset: ScopePresetId; kind: SampleKind }) {
  const palette = SCOPE_PALETTES[preset];
  const block = sampleBlock(preset, kind);
  if (!block) return null;
  const ink = palette[block.lines.at(-1)?.[0]?.color ?? "data"];
  const terminal = preset === "terminal";
  const target = terminal || kind !== "other" ? palette.target : palette.dataDim;
  return (
    <figure className="flex shrink-0 items-start">
      <svg width="42" height="40" viewBox="0 0 42 40" aria-hidden="true" className="shrink-0">
        {[4, 3, 2, 1, 0].map((age) => (
          <circle
            key={age}
            cx={terminal ? 30 - age * 5 : 29 - age * 6}
            cy={31}
            r={terminal ? 3.5 : 1.25}
            fill={palette.history[age]}
          />
        ))}
        <line x1={35.5} y1={7} x2={35.5} y2={31} stroke={ink} strokeWidth={1} />
        <circle cx={35.5} cy={31} r={terminal ? 6.5 : 3} fill={target} />
        {terminal ? (
          <text
            x={35.5}
            y={31}
            className="scope-text scope-sample-letter"
            textAnchor="middle"
            dominantBaseline="central"
            fill={ink}
          >
            {positionSymbol(SAMPLES[preset], ROLE[kind])}
          </text>
        ) : null}
      </svg>
      <figcaption className="scope-text whitespace-pre text-label leading-tight">
        {block.lines.map((line, i) => (
          <div key={i} className={block.plaque ? "scope-sample-plaque" : undefined}>
            {line.map((segment, j) => (
              <span key={j} className={block.plaque ? undefined : (SEGMENT_CLASS[segment.color] ?? "scope-fg-data")}>
                {segment.text}
              </span>
            ))}
          </div>
        ))}
      </figcaption>
    </figure>
  );
}
