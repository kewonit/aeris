// Scope lettering is typed in capitals, as real consoles are; no class does it.
"use client";

import { ALERT_LIST_ROWS, alertListRows, formatMore, listSizeClass } from "@/lib/scope/ssa";
import type { ScopeAlert, ScopePresetId, ScopeSettings, ScopeTarget } from "@/lib/scope/types";

export type AlertListProps = {
  preset: ScopePresetId;
  alerts: readonly ScopeAlert[];
  targets: readonly ScopeTarget[];
  acked: ReadonlySet<string>;
  /** Select an aircraft by id. */
  onSelect: (id: string) => void;
  /** Acknowledge an alert by id: a pair's alert id, or emergencyAlertId() for a special condition. */
  onAck: (alertId: string) => void;
  /** The LISTS size setting; the middle size when left out. */
  listSize?: ScopeSettings["listSize"];
  className?: string;
};

/** The STARS list of low altitude, conflict and Mode C intruder alerts; en route, plainly. */
const TITLE: Record<ScopePresetId, string> = { plain: "ALERTS", terminal: "LA/CA/MCI", enroute: "ALERTS" };

/**
 * The alert list: special conditions (7700 and the like) and predicted
 * proximity pairs. A new row blinks until it is pressed, which selects
 * the aircraft and acknowledges it, as slewing to a track does on STARS.
 */
export function AlertList({
  preset,
  alerts,
  targets,
  acked,
  onSelect,
  onAck,
  listSize = 1,
  className = "",
}: AlertListProps) {
  const rows = alertListRows(alerts, targets, preset);
  const empty = rows.length === 0;
  // An empty list keeps its heading on a US scope, where there is room for it.
  if (empty && preset !== "terminal") return null;
  const shown = rows.slice(0, ALERT_LIST_ROWS);

  return (
    <section
      aria-label={preset === "enroute" ? "Alerts" : "Conflict and special code alerts"}
      className={`scope-alerts scope-text ${empty ? "scope-alerts-empty" : ""} ${listSizeClass(listSize)} ${className}`}
    >
      <p className="scope-tone-list" aria-hidden="true">
        {TITLE[preset]}
      </p>
      <ul>
        {shown.map((row) => {
          const isAcked = acked.has(row.id);
          return (
            <li key={row.id}>
              <button
                type="button"
                className={`scope-alert-row scope-tone-alert ${isAcked ? "" : "scope-blink"}`}
                aria-label={`${row.label}${isAcked ? "" : ", unacknowledged"}`}
                onClick={() => {
                  onSelect(row.targetId);
                  onAck(row.id);
                }}
              >
                {row.text}
              </button>
            </li>
          );
        })}
      </ul>
      {rows.length > shown.length && (
        <p className="scope-tone-list">{formatMore(shown.length, rows.length)}</p>
      )}
    </section>
  );
}
