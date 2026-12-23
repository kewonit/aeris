import type { Activity } from "./activity";
import { controllerRole, pressureCorrectionFt } from "./format";
import type { ControllerPresetId, ScopeAlert, ScopeTarget } from "./types";

/*
 * What a controller's screen shows of the traffic round an airport. The
 * plain view draws everything; a controller's leaves out what the job has
 * no use for, which is why a real one looks so empty.
 */

/** Below this, an approach scope shows height above sea level, not pressure altitude. */
const TRANSITION_FT = 18_000;

/**
 * The targets as a controller look draws them. Aircraft on the ground are
 * left out: approach radar does not see them, and forty parked at the
 * gates would bury the runways. The altitude filter hides other people's
 * traffic, never the airport's own or one squawking an emergency. A terminal scope corrects altitude
 * for the airport's pressure, as the real one does below 18,000 ft, so a
 * landing aircraft counts down to the runway's height and not past it.
 */
export function controllerTargets(
  targets: readonly ScopeTarget[],
  activities: ReadonlyMap<string, Activity>,
  opts: { preset: ControllerPresetId; selectedId: string | null; qnhHpa: number | null },
): ScopeTarget[] {
  const correction =
    opts.preset === "terminal" && opts.qnhHpa !== null && opts.qnhHpa > 0 ? pressureCorrectionFt(opts.qnhHpa) : 0;
  const out: ScopeTarget[] = [];
  for (const t of targets) {
    const activity = activities.get(t.id);
    if (activity?.onGround && t.id !== opts.selectedId) continue;
    const distress = t.emergency !== null && t.emergency !== "minFuel" && t.emergency !== "medical";
    const filtered = t.filtered && !distress && controllerRole(activity) === null;
    const corrects = correction !== 0 && t.altitudeFt !== null && t.altitudeFt < TRANSITION_FT;
    if (filtered === t.filtered && !corrects) {
      out.push(t);
      continue;
    }
    out.push({ ...t, filtered, altitudeFt: corrects ? t.altitudeFt! - correction : t.altitudeFt });
  }
  return out;
}

/**
 * The alerts a controller here would get: the ones that involve the
 * airport's own traffic. Two sightseeing aircraft in formation miles away
 * are nobody's to separate.
 */
export function controllerAlerts(
  alerts: readonly ScopeAlert[],
  activities: ReadonlyMap<string, Activity>,
): ScopeAlert[] {
  const owned = (id: string) => {
    const activity = activities.get(id);
    return controllerRole(activity) !== null && !activity?.onGround;
  };
  return alerts.filter((alert) => owned(alert.a) || owned(alert.b));
}
