// Scope lettering is typed in capitals, as real consoles are; no class does it.
"use client";

import { arrivalList, coastList, type ScopeList } from "@/lib/scope/lists";
import { formatMore, listSizeClass } from "@/lib/scope/ssa";
import type { ScopeAirport, ScopePresetId, ScopeSettings, ScopeSweep } from "@/lib/scope/types";

function List({
  title,
  name,
  list,
  selectedId,
  onSelect,
  className,
}: {
  title: string;
  /** The list's name read aloud. */
  name: string;
  list: ScopeList;
  selectedId: string | null;
  onSelect: (id: string) => void;
  className: string;
}) {
  return (
    <section aria-label={name} className={`scope-list scope-text ${className}`}>
      <p className="scope-list-title">{title}</p>
      {list.total > list.rows.length && (
        <p className="scope-list-more">{formatMore(list.rows.length, list.total)}</p>
      )}
      <ul>
        {list.rows.map((row) => (
          <li key={row.id}>
            <button
              type="button"
              className="scope-list-row"
              aria-label={row.label}
              aria-pressed={row.id === selectedId}
              onClick={() => onSelect(row.id)}
            >
              {row.text}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The lists at the side of the glass, on screens with room for them. A US
 * approach scope has the tower list, next to land first, and the coast
 * list, there with its heading even when it is empty; a European sector
 * has its arrivals in a small window.
 */
export function ScopeLists({
  preset,
  airport,
  settings,
  sweep,
  selectedId,
  onSelect,
}: {
  preset: ScopePresetId;
  airport: Pick<ScopeAirport, "iata" | "icao">;
  settings: Pick<ScopeSettings, "listSize">;
  sweep: ScopeSweep | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const targets = sweep?.targets ?? [];
  const activities = sweep?.activities ?? new Map();
  const enroute = preset === "enroute";
  const size = listSizeClass(settings.listSize);
  const arrivals = arrivalList(targets, activities, enroute);
  const shared = { selectedId, onSelect };
  if (enroute) {
    return (
      <List
        {...shared}
        title={`${airport.icao || airport.iata} ARR`}
        name={`Arrivals at ${airport.iata}`}
        list={arrivals}
        className={`scope-list-sector ${size}`}
      />
    );
  }
  return (
    <>
      <List
        {...shared}
        title={`${airport.iata} TOWER`}
        name={`Arrivals at ${airport.iata}, next to land first`}
        list={arrivals}
        className={`scope-list-tower ${size}`}
      />
      <List
        {...shared}
        title="COAST/SUSPEND"
        name="Aircraft whose reports have stopped"
        list={coastList(targets)}
        className={`scope-list-coast ${size}`}
      />
    </>
  );
}
