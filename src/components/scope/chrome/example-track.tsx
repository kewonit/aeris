// Scope lettering is typed in capitals, as real consoles are; no class does it.

import { formatBlock } from "@/lib/scope/format";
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

export function sampleBlock(preset: ScopePresetId, selected: boolean): DataBlock | null {
  // Reduced motion holds the time-shared field on the speed.
  return formatBlock(SAMPLES[preset], {
    preset,
    selected,
    nowMs: 0,
    reducedMotion: true,
    alert: "none",
  });
}

const SEGMENT_CLASS: Partial<Record<ScopeColorKey, string>> = {
  data: "scope-fg-data",
  dataSelected: "scope-fg-select",
  dataDim: "scope-fg-dim",
  alert: "scope-fg-alert",
  caution: "scope-fg-caution",
};

/** A target, its history and leader, and its block, as the scope draws them. */
export function ExampleTrack({ preset, block }: { preset: ScopePresetId; block: DataBlock }) {
  const palette = SCOPE_PALETTES[preset];
  const leader = block.level === "full" ? palette.dataSelected : palette.data;
  return (
    <figure className="flex items-center">
      <svg width="64" height="24" viewBox="0 0 64 24" aria-hidden="true" className="shrink-0">
        {[2, 1, 0].map((age, i) => (
          <circle key={age} cx={4 + i * 7} cy={12} r={1.5} fill={palette.history[age]} />
        ))}
        <circle cx={28} cy={12} r={4} fill={palette.target} />
        <line x1={34} y1={12} x2={63} y2={12} stroke={leader} strokeWidth={1} />
      </svg>
      <figcaption className="scope-text whitespace-pre text-label leading-tight">
        {block.lines.map((line, i) => (
          <div key={i}>
            {line.map((segment, j) => (
              <span key={j} className={SEGMENT_CLASS[segment.color] ?? "scope-fg-data"}>
                {segment.text}
              </span>
            ))}
          </div>
        ))}
      </figcaption>
    </figure>
  );
}
