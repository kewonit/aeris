"use client";

import { useId, useSyncExternalStore, type CSSProperties } from "react";
import type { Activity, ActivityKind } from "@/lib/scope/activity";
import { formatBlock } from "@/lib/scope/format";
import { keyLines, readKeySeen, writeKeySeen } from "@/lib/scope/live-key";
import { MARK_LENGTH_PX, planeOutline, ROTOR_MARK, type MarkSize } from "@/lib/scope/marks";
import type { ScopeTarget } from "@/lib/scope/types";
import { markSize } from "@/lib/scope/wake";

/*
 * The plain view's first-visit key: one real aircraft, on the radar now
 * and ringed there, taken apart into its mark, its trail and its label,
 * each named in a few words. It is not a dialog. It takes no focus and
 * blocks nothing, and it goes for good once closed.
 */

export type LiveKeyProps = {
  /** The real aircraft being explained; the canvas rings the same one. Null: show nothing. */
  example: { target: ScopeTarget; activity: Activity | null } | null;
  onClose: () => void;
};

/* ── Seen ─────────────────────────────────────────────────────────────── */

const listeners = new Set<() => void>();

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  window.addEventListener("storage", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
}

const seenNow = () => readKeySeen();
const seenOnServer = () => true;

/** Whether this visitor has closed the key before; the server renders as if they have. */
export function usePlainKeySeen(): boolean {
  return useSyncExternalStore(subscribe, seenNow, seenOnServer);
}

/** Closes the key for good: on this page, in other tabs, and on the next visit. */
export function markPlainKeySeen(): void {
  writeKeySeen();
  for (const listener of listeners) listener();
}

/* ── Drawn parts ──────────────────────────────────────────────────────── */

/** Stroke of a mark drawn from a position that is not ADS-B's, as the canvas strokes it. */
const OUTLINE_PX = 1.2;

/**
 * The canvas's own mark for an aircraft of this size, about its position
 * with the nose toward -y: filled from an ADS-B position, outlined from
 * any other, as the glass draws it (scope-renderer.ts, marks.ts).
 */
function MarkShape({ size, filled }: { size: MarkSize; filled: boolean }) {
  const paint = filled
    ? { fill: "currentColor" }
    : { fill: "none", stroke: "currentColor", strokeWidth: OUTLINE_PX, strokeLinejoin: "round" as const };
  if (size !== "rotor") {
    const d = planeOutline(size).map(([x, y], i) => `${i === 0 ? "M" : "L"}${x} ${y}`).join("") + "Z";
    return <path d={d} {...paint} />;
  }
  const { disc, body, boom, tailRotor } = ROTOR_MARK;
  return (
    <>
      <circle
        cx={0}
        cy={disc.cy}
        r={disc.r - disc.ring / 2}
        fill="none"
        stroke="currentColor"
        strokeWidth={filled ? disc.ring : OUTLINE_PX}
      />
      <ellipse cx={0} cy={body.cy} rx={body.rx} ry={body.ry} {...paint} />
      {filled ? (
        <>
          <rect x={-boom.halfW} y={boom.y0} width={boom.halfW * 2} height={boom.y1 - boom.y0} fill="currentColor" />
          <rect
            x={-tailRotor.halfW}
            y={tailRotor.y0}
            width={tailRotor.halfW * 2}
            height={tailRotor.y1 - tailRotor.y0}
            fill="currentColor"
          />
        </>
      ) : (
        <path
          d={`M0 ${body.cy + body.ry}V${boom.y1}M${-tailRotor.halfW} ${boom.y1}H${tailRotor.halfW}`}
          {...paint}
        />
      )}
    </>
  );
}

/** An aircraft's mark in the colour of what it is doing, nose to the right, as a legend shows it. */
export function PlaneMark({ kind, size = "medium", box = 16 }: { kind: ActivityKind; size?: MarkSize; box?: number }) {
  return (
    <svg
      width={box}
      height={box}
      viewBox={`0 0 ${box} ${box}`}
      aria-hidden="true"
      className="scope-plain-tone shrink-0"
      data-kind={kind}
    >
      <g transform={`translate(${box / 2} ${box / 2}) rotate(90)`}>
        <MarkShape size={size} filled />
      </g>
    </svg>
  );
}

export function CloseGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/*
 * The drawing's geometry, in CSS px from its left edge. Each part's leader
 * drops at its own x to its words below. The rightmost part's words come
 * first and every later leader passes left of the words above it, so no
 * line crosses text: the mark, then the trail, then the label.
 */
const LEADER_X = { mark: 68, trail: 36, label: 4 } as const;
const WORDS_X = { mark: 80, trail: 48, label: 16 } as const;
const DRAWING_W = 80;
const DRAWING_H = 36;
/** The trail's row, through the mark's middle. */
const TRAIL_Y = 12;
const TRAIL_STEP = 9;
/** Oldest first: the canvas's history strengths, 15 to 78 per cent. */
const TRAIL_STRENGTH = [0.15, 0.25, 0.38, 0.55, 0.78] as const;
const TRAIL_START = LEADER_X.trail + 0.5 - 2 * TRAIL_STEP;
/** Half the largest mark: the leaders start clear of any of them. */
const MARK_REACH = Math.ceil(MARK_LENGTH_PX.large / 2);

function leaderStyle(part: keyof typeof LEADER_X): CSSProperties {
  return { "--leader-x": `${LEADER_X[part]}px`, "--words-x": `${WORDS_X[part]}px` } as CSSProperties;
}

/** The trail and the mark as the glass draws them, and the leaders' first drop. */
function Drawing({ kind, target }: { kind: ActivityKind; target: ScopeTarget }) {
  const markX = LEADER_X.mark + 0.5;
  const trailEnd = TRAIL_START + (TRAIL_STRENGTH.length - 1) * TRAIL_STEP;
  // On a half pixel, so a 1 px line fills one row of pixels.
  const below = TRAIL_Y + MARK_REACH + 0.5;
  const leaders = [
    // The label's bracket, carried on down to its words.
    `M${LEADER_X.label + 0.5} 0V${DRAWING_H}`,
    // A bracket under the trail, dropping from its middle.
    `M${TRAIL_START} ${below - 3}V${below}H${trailEnd}V${below - 3}`,
    `M${LEADER_X.trail + 0.5} ${below}V${DRAWING_H}`,
    `M${markX} ${below + 0.5}V${DRAWING_H}`,
  ].join("");
  return (
    <svg
      width={DRAWING_W}
      height={DRAWING_H}
      viewBox={`0 0 ${DRAWING_W} ${DRAWING_H}`}
      aria-hidden="true"
      className="scope-plain-key-drawing"
    >
      <g className="scope-plain-tone" data-kind={kind}>
        {TRAIL_STRENGTH.map((strength, i) => (
          <circle
            key={i}
            cx={TRAIL_START + i * TRAIL_STEP}
            cy={TRAIL_Y}
            r={1.75}
            fill="currentColor"
            opacity={strength}
          />
        ))}
        <g transform={`translate(${markX} ${TRAIL_Y}) rotate(90)`}>
          <MarkShape size={markSize(target)} filled={target.source === "adsb" || target.source === null} />
        </g>
      </g>
      <path d={leaders} className="scope-plain-key-leader" />
    </svg>
  );
}

/* ── The key ──────────────────────────────────────────────────────────── */

/**
 * The key, built on the aircraft the canvas rings: its own mark colour,
 * and its own label from the formatter the canvas letters it with, so the
 * key and the glass say the same thing as the aircraft moves.
 */
export function LiveKey({ example, onClose }: LiveKeyProps) {
  const titleId = useId();
  if (!example) return null;
  const { target, activity } = example;
  const block = formatBlock(target, {
    preset: "plain",
    selected: false,
    nowMs: 0,
    reducedMotion: true,
    alert: "none",
    plainTier: "full",
  });
  if (!block) return null;
  const kind = activity?.kind ?? "passing";
  const lines = keyLines(target, activity);

  return (
    <section
      role="region"
      aria-labelledby={titleId}
      className="scope-plain-key bg-card font-sans text-small text-foreground"
      data-scope-chrome=""
    >
      <div className="scope-plain-key-head">
        <h2 id={titleId} className="text-body font-medium">
          {lines.heading}
        </h2>
        <button type="button" className="scope-plain-close" aria-label="Close the key" onClick={onClose}>
          <CloseGlyph />
        </button>
      </div>

      <figure className="scope-plain-key-figure">
        <figcaption className="text-caption text-muted-foreground">{lines.caption}</figcaption>
        <div className="scope-plain-key-label scope-text" style={{ marginLeft: LEADER_X.label }}>
          {block.lines.map((line, i) => (
            <div
              key={i}
              className={(block.styles?.[i] ?? "body") === "lead" ? "scope-plain-key-lead" : "scope-plain-key-body"}
            >
              {line.map((segment, j) => (
                <span key={j} data-tone={segment.color}>
                  {segment.text}
                </span>
              ))}
            </div>
          ))}
        </div>
        <Drawing kind={kind} target={target} />
        <ul className="scope-plain-key-notes">
          <li style={leaderStyle("mark")}>
            <p>{lines.mark}</p>
            <p className="scope-plain-key-colour">
              <span aria-hidden="true" className="scope-plain-swatch scope-plain-tone" data-kind={kind} />
              {lines.colour}
            </p>
          </li>
          <li style={leaderStyle("trail")}>
            <p>{lines.trail}</p>
          </li>
          <li style={leaderStyle("label")}>
            <p>{lines.label}</p>
          </li>
        </ul>
      </figure>

      {/* One of these shows, by what the visitor points with. */}
      <p className="scope-plain-key-pick text-muted-foreground">
        <span data-input="touch">{lines.pick.touch}</span>
        <span data-input="pointer">{lines.pick.pointer}</span>
        <span data-input="any">{lines.pick.any}</span>
      </p>
    </section>
  );
}
