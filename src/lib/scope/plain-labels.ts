import { heightAboveFieldFt, type Activity, type ActivityContext, type ActivityKind, type QueuePlace } from "./activity";
import { assignTiers, plainPriority, type LabelBudget, type TierCandidate } from "./declutter";
import { plainName } from "./format";
import type { PlainTier, ScopeTarget } from "./types";

/*
 * Which aircraft the plain view letters this sweep, and how fully: the
 * engine's side of declutter.ts. Tiers are dealt once a sweep, so a
 * picture does not reshuffle while the pointer moves; the aircraft a
 * visitor is pointing at, has picked, or is being shown by the key are
 * lettered in full on top of that at once.
 */

export type PlainLabelContext = {
  activities: ReadonlyMap<string, Activity>;
  queue: ReadonlyMap<string, QueuePlace>;
  /** Emergencies that have held long enough to show. */
  held: ReadonlySet<string>;
  selectedId: string | null;
  hoverId: string | null;
  /** The aircraft the key is explaining. */
  exampleId: string | null;
  /** For heights above the field. */
  field: ActivityContext;
};

/** Lettered in full whatever the budget: picked, pointed at, explained, or in difficulty. */
export function forcedFull(id: string, ctx: PlainLabelContext): boolean {
  return id === ctx.selectedId || id === ctx.hoverId || id === ctx.exampleId || ctx.held.has(id);
}

/** Whether the plain label has anything to say: a name, or the aircraft is hidden by height. */
export function plainLabelable(t: ScopeTarget, selected: boolean): boolean {
  if (t.filtered && !selected) return false;
  return plainName(t, "short") !== null;
}

/** An aircraft's place in the plain view's label order (declutter.ts). */
export function plainPriorityOf(t: ScopeTarget, ctx: PlainLabelContext): number {
  const forcedExample = t.id === ctx.exampleId;
  return plainPriority({
    selected: t.id === ctx.selectedId,
    // The key's example ranks with the aircraft under the pointer.
    hovered: t.id === ctx.hoverId || forcedExample,
    emergencyShown: ctx.held.has(t.id),
    activity: ctx.activities.get(t.id),
    queue: ctx.queue.get(t.id),
    distanceNm: t.distanceNm,
    heightAboveFieldFt: heightAboveFieldFt(t, ctx.field),
    coasting: t.status === "coast",
    groundSpeedKt: t.groundSpeedKt,
    rotorcraft: t.rotorcraft === true,
  });
}

/**
 * Each on-screen aircraft's tier for this sweep, and its priority. Those
 * off screen, hidden by height or without a name spend no budget.
 */
export function plainTiers(
  targets: readonly ScopeTarget[],
  onScreen: (t: ScopeTarget) => boolean,
  ctx: PlainLabelContext,
  budget: LabelBudget,
  opts: { previous?: ReadonlyMap<string, PlainTier>; filter?: ActivityKind | null } = {},
): { tiers: Map<string, PlainTier>; priorities: Map<string, number> } {
  const candidates: TierCandidate[] = [];
  const priorities = new Map<string, number>();
  for (const t of targets) {
    const selected = t.id === ctx.selectedId;
    if (!plainLabelable(t, selected)) continue;
    if (!selected && !onScreen(t)) continue;
    const priority = plainPriorityOf(t, ctx);
    priorities.set(t.id, priority);
    candidates.push({ id: t.id, priority, kind: ctx.activities.get(t.id)?.kind ?? "passing" });
  }
  return {
    tiers: assignTiers(candidates, budget, { previous: opts.previous, filter: opts.filter ?? null }),
    priorities,
  };
}

/** The tier an aircraft is lettered at now: full when forced, else the sweep's, else none. */
export function letteredTier(
  id: string,
  tiers: ReadonlyMap<string, PlainTier>,
  ctx: PlainLabelContext,
): PlainTier | null {
  if (forcedFull(id, ctx)) return "full";
  return tiers.get(id) ?? null;
}
