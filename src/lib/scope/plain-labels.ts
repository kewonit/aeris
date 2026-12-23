import { lookupAirline } from "@/lib/airlines";

import { heightAboveFieldFt, type Activity, type ActivityContext, type ActivityKind, type QueuePlace } from "./activity";
import { FORCED_PRIORITY, plainPriority, standing, STICKY_BONUS } from "./declutter";
import { plainName } from "./format";
import type { ScopeTarget, VerticalTrend } from "./types";

/*
 * What the plain view's labels say, and which aircraft may have one. A
 * visitor wants to know which flights are landing and leaving, so those
 * are the ones named; everyone else keeps a mark, and says its name when
 * picked or pointed at. Where the labels go, and so how many of them are
 * drawn, is tags.ts's business.
 */

export type PlainLabelContext = {
  activities: ReadonlyMap<string, Activity>;
  queue: ReadonlyMap<string, QueuePlace>;
  /** Emergencies that have held long enough to show. */
  held: ReadonlySet<string>;
  selectedId: string | null;
  hoverId: string | null;
  /** Only aircraft doing this are named, unless picked or pointed at. */
  filter: ActivityKind | null;
  /** Labels on screen now: they keep their place ahead of close rivals. */
  shown: ReadonlySet<string>;
  /** For heights above the field. */
  field: ActivityContext;
};

export type PlainTag = {
  id: string;
  /** "Delta 1523". */
  name: string;
  /** "2,700 ft", or what an emergency has asked for; null when there is nothing to add. */
  detail: string | null;
  /** The arrow before the height. */
  trend: VerticalTrend;
  /** The detail is an emergency's. */
  alert: boolean;
  /** Placed wherever there is room, however crowded: picked, pointed at or in difficulty. */
  forced: boolean;
};

/** "2,700 ft", to the hundred; one just off the runway is never at "0 ft". */
export function plainHeight(altitudeFt: number | null): string | null {
  if (altitudeFt === null || !Number.isFinite(altitudeFt)) return null;
  return `${Math.max(100, Math.round(altitudeFt / 100) * 100).toLocaleString("en-US")} ft`;
}

function plainTag(t: ScopeTarget, forced: boolean, held: boolean, onGround: boolean): PlainTag | null {
  const name = plainName(t);
  if (name === null) return null;
  // A mis-set hijack code would be announced as a hijacking, so it says nothing.
  if (held && t.emergency !== null && t.emergency !== "hijack") {
    return { id: t.id, name, detail: "Asked for priority", trend: 0, alert: true, forced };
  }
  if (onGround) return { id: t.id, name, detail: "On the ground", trend: 0, alert: false, forced };
  const detail = plainHeight(t.altitudeFt);
  return { id: t.id, name, detail, trend: detail ? t.trend : 0, alert: false, forced };
}

/** An aircraft's place in the plain view's label order (declutter.ts). */
export function plainPriorityOf(t: ScopeTarget, ctx: PlainLabelContext): number {
  return plainPriority({
    selected: t.id === ctx.selectedId,
    hovered: t.id === ctx.hoverId,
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

/** Whether an aircraft is worth naming unasked: an airline flight landing or leaving here. */
function named(t: ScopeTarget, ctx: PlainLabelContext): boolean {
  if (t.filtered || lookupAirline(t.callsign) === null) return false;
  if (standing({ groundSpeedKt: t.groundSpeedKt, rotorcraft: t.rotorcraft, heightAboveFieldFt: null })) return false;
  const kind = ctx.activities.get(t.id)?.kind ?? "passing";
  return ctx.filter ? kind === ctx.filter : kind !== "passing";
}

/** The labels to try, most important first. */
export function plainTags(targets: readonly ScopeTarget[], ctx: PlainLabelContext): PlainTag[] {
  const ranked: { tag: PlainTag; rank: number }[] = [];
  for (const t of targets) {
    const priority = plainPriorityOf(t, ctx);
    const forced = priority >= FORCED_PRIORITY;
    if (!forced && !named(t, ctx)) continue;
    const tag = plainTag(t, forced, ctx.held.has(t.id), ctx.activities.get(t.id)?.onGround === true);
    if (tag) ranked.push({ tag, rank: priority + (ctx.shown.has(t.id) ? STICKY_BONUS : 0) });
  }
  ranked.sort((a, b) => b.rank - a.rank || (a.tag.id < b.tag.id ? -1 : 1));
  return ranked.map(({ tag }) => tag);
}
