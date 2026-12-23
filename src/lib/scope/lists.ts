import type { Activity } from "./activity";
import { formatAltitude } from "./format";
import { listName } from "./ssa";
import type { ScopeTarget } from "./types";

/*
 * The lists a controller keeps at the side of the glass, filled only with
 * what the feed can say. A tower list is the traffic on its way in, next
 * to land first; a coast list is the aircraft whose reports have stopped.
 */

export const LIST_ROWS = 10;
const NAME_CHARS = 8;
const TYPE_CHARS = 4;

export type ListRow = {
  /** The aircraft selected when the row is pressed. */
  id: string;
  text: string;
  /** The row read aloud. */
  label: string;
};

export type ScopeList = { rows: ListRow[]; total: number };

function listOf(rows: ListRow[]): ScopeList {
  return { rows: rows.slice(0, LIST_ROWS), total: rows.length };
}

/** How far an arrival has to run: to its runway once lined up, else to the airport. */
function toRun(t: ScopeTarget, activity: Activity | undefined): number {
  return activity?.toThresholdNm ?? t.distanceNm;
}

/**
 * Arrivals, nearest first: "AAL506  A319" as the STARS tower list has
 * them, with the level as well for an en-route sector's list.
 */
export function arrivalList(
  targets: readonly ScopeTarget[],
  activities: ReadonlyMap<string, Activity>,
  withLevel = false,
): ScopeList {
  const arrivals = targets
    .filter((t) => activities.get(t.id)?.kind === "arriving" && !activities.get(t.id)?.onGround)
    .sort((a, b) => toRun(a, activities.get(a.id)) - toRun(b, activities.get(b.id)) || (a.id < b.id ? -1 : 1));
  return listOf(
    arrivals.map((t) => {
      const name = listName(t, t.id);
      const type = t.typeCode?.trim().toUpperCase().slice(0, TYPE_CHARS) ?? "";
      const level = withLevel ? `  ${formatAltitude(t.altitudeFt)}` : "";
      const miles = Math.round(toRun(t, activities.get(t.id)));
      return {
        id: t.id,
        text: `${name.slice(0, NAME_CHARS).padEnd(NAME_CHARS)}${type.padEnd(TYPE_CHARS)}${level}`.trimEnd(),
        label: `${name}${type ? `, ${type}` : ""}, ${miles} nautical miles to run`,
      };
    }),
  );
}

/** Aircraft whose reports have stopped, by name: "AAL506  037". */
export function coastList(targets: readonly ScopeTarget[]): ScopeList {
  const coasting = targets
    .filter((t) => t.status === "coast" && !t.filtered)
    .map((t) => ({ t, name: listName(t, t.id) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return listOf(
    coasting.map(({ t, name }) => ({
      id: t.id,
      text: `${name.slice(0, NAME_CHARS).padEnd(NAME_CHARS)}${formatAltitude(t.altitudeFt)}`,
      label: `${name}, no reports for ${Math.round(t.positionAgeMs / 1000)} seconds`,
    })),
  );
}
