/*
 * Where the plain view's labels go. A label sits right beside its
 * aircraft, so no line is needed to say whose it is, and it is drawn only
 * where nothing else is: never over another label, an aircraft, the
 * controls or the edge of the screen. One with no free side is left out,
 * and its aircraft keeps its mark.
 *
 * The aircraft a visitor picks or points at must always say its name. It
 * is placed first, looks further round itself for room, and is drawn on a
 * solid plate, so what it may have to cover never shows through it.
 */

export type TagRect = { x: number; y: number; w: number; h: number };

/** An aircraft's mark on screen. */
export type TagMark = { id: string; x: number; y: number; r: number };

export type TagInput = TagMark & {
  w: number;
  h: number;
  /** Always shown: picked, pointed at or in difficulty. */
  forced: boolean;
};

/** Beside, under or over its aircraft; or at a corner, lined up with it and reaching away to one side. */
export type TagSide =
  | "right"
  | "left"
  | "below"
  | "above"
  | "belowRight"
  | "aboveRight"
  | "belowLeft"
  | "aboveLeft";

export type TagPlace = {
  side: TagSide;
  /** The label's box, relative to its aircraft's position. */
  rect: TagRect;
};

/** Between a mark's edge and its label. */
export const TAG_GAP_PX = 5;
/** Kept clear round every label: aircraft move on between placings. */
export const TAG_CLEAR_PX = 5;
/** Kept clear inside the screen's edge. */
export const TAG_EDGE_PX = 8;
/** How much further out a forced label may look for room, a step at a time. */
const FORCED_REACH_STEPS = 6;
const FORCED_STEP_PX = 14;

/**
 * In the order tried. The corners come last, for aircraft in line to
 * land, where the labels either side leave no room straight over or under.
 */
const SIDES: readonly TagSide[] = [
  "right",
  "left",
  "below",
  "above",
  "belowRight",
  "aboveRight",
  "belowLeft",
  "aboveLeft",
];

function sideRect(input: TagInput, side: TagSide, out: number): TagRect {
  const { r, w, h } = input;
  const reach = r + TAG_GAP_PX + out;
  switch (side) {
    case "right":
      return { x: reach, y: -h / 2, w, h };
    case "left":
      return { x: -reach - w, y: -h / 2, w, h };
    case "below":
      return { x: -w / 2, y: reach, w, h };
    case "above":
      return { x: -w / 2, y: -reach - h, w, h };
    case "belowRight":
      return { x: -r, y: reach, w, h };
    case "aboveRight":
      return { x: -r, y: -reach - h, w, h };
    case "belowLeft":
      return { x: r - w, y: reach, w, h };
    case "aboveLeft":
      return { x: r - w, y: -reach - h, w, h };
  }
}

/** Which edge a label's lines keep to: the one nearest its aircraft. */
export function tagAlign(side: TagSide): "left" | "right" | "center" {
  if (side === "below" || side === "above") return "center";
  return side === "left" || side === "belowLeft" || side === "aboveLeft" ? "right" : "left";
}

export function rectsOverlap(a: TagRect, b: TagRect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Whether a mark's disc reaches into a rectangle. */
export function markInRect(mark: TagMark, rect: TagRect): boolean {
  const dx = mark.x - Math.max(rect.x, Math.min(mark.x, rect.x + rect.w));
  const dy = mark.y - Math.max(rect.y, Math.min(mark.y, rect.y + rect.h));
  return dx * dx + dy * dy < mark.r * mark.r;
}

function onScreen(rect: TagRect, inset: number): TagRect {
  return { x: rect.x + inset, y: rect.y + inset, w: rect.w - 2 * inset, h: rect.h - 2 * inset };
}

/**
 * Places labels in the order given, most important first, until `limit`
 * are down (forced ones don't count). `marks` is every aircraft drawn,
 * labelled or not; `keepClear` the controls, runways and anything else
 * labels stay off. `previous` holds each label's last side, tried first
 * so that labels don't hop about.
 */
export function placeTags(
  inputs: readonly TagInput[],
  marks: readonly TagMark[],
  keepClear: readonly TagRect[],
  view: { w: number; h: number },
  opts: { limit: number; previous?: ReadonlyMap<string, TagSide> },
): Map<string, TagPlace> {
  const places = new Map<string, TagPlace>();
  const taken: TagRect[] = [];
  const screen = onScreen({ x: 0, y: 0, w: view.w, h: view.h }, TAG_EDGE_PX);
  let left = opts.limit;

  const inside = (box: TagRect) =>
    box.x >= screen.x && box.y >= screen.y && box.x + box.w <= screen.x + screen.w && box.y + box.h <= screen.y + screen.h;
  const clearOfText = (box: TagRect) =>
    inside(box) && !taken.some((other) => rectsOverlap(other, box)) && !keepClear.some((other) => rectsOverlap(other, box));
  const covered = (input: TagInput, box: TagRect) => {
    let count = 0;
    for (const mark of marks) if (mark.id !== input.id && markInRect(mark, box)) count += 1;
    return count;
  };

  const ordered = [...inputs.filter((i) => i.forced), ...inputs.filter((i) => !i.forced)];
  for (const input of ordered) {
    if (!input.forced && left <= 0) break;
    if (!input.forced && (input.x < 0 || input.y < 0 || input.x > view.w || input.y > view.h)) continue;
    const last = opts.previous?.get(input.id);
    const sides = last ? [last, ...SIDES.filter((s) => s !== last)] : SIDES;

    let found: TagPlace | null = null;
    let fewest = Number.POSITIVE_INFINITY;
    const steps = input.forced ? FORCED_REACH_STEPS : 0;
    for (let step = 0; step <= steps && fewest > 0; step += 1) {
      for (const side of sides) {
        const rect = sideRect(input, side, step * FORCED_STEP_PX);
        const box = onScreen({ ...rect, x: input.x + rect.x, y: input.y + rect.y }, -TAG_CLEAR_PX);
        if (!clearOfText(box)) continue;
        const under = covered(input, box);
        if (under > 0 && !input.forced) continue;
        if (under < fewest) {
          fewest = under;
          found = { side, rect };
          if (under === 0) break;
        }
      }
    }
    if (!found) continue;
    places.set(input.id, found);
    taken.push({ ...found.rect, x: input.x + found.rect.x, y: input.y + found.rect.y });
    if (!input.forced) left -= 1;
  }
  return places;
}

/** One label for this much screen, in CSS pixels squared, within limits. */
const PX2_PER_TAG = 90_000;
export const MIN_TAGS = 6;
export const MAX_TAGS = 12;

/** How many labels a screen this size carries before it reads as a list. */
export function tagLimit(widthPx: number, heightPx: number): number {
  const area = widthPx * heightPx;
  if (!(area > 0) || !Number.isFinite(area)) return MIN_TAGS;
  return Math.min(MAX_TAGS, Math.max(MIN_TAGS, Math.round(area / PX2_PER_TAG)));
}
