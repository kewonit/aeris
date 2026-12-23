"use client";

import { useEffect, useEffectEvent, useMemo, useState, type RefObject } from "react";
import type { FlightRouteInfo } from "@/hooks/use-route-info";
import type { FlightState } from "@/lib/opensky-types";
import { countActivities, type ActivityCounts, type ActivityKind } from "@/lib/scope/activity";
import { DEFAULT_SCOPE_SETTINGS, RANGE_LADDER, stepRange } from "@/lib/scope/settings";
import { providerName } from "@/lib/scope/ssa";
import { fpvHref, typeNameOf } from "@/lib/scope/strip";
import type { ScopeAirport, ScopeMapHandle, ScopeSettings, ScopeSweep, ScopeTarget } from "@/lib/scope/types";
import { wrapLngNear } from "../../scope-map-style";
import { FlightPanel } from "./flight-panel";
import {
  PlainCamera,
  PlainCounts,
  plainFeedState,
  PlainMenuControls,
  PlainPlaceControls,
  type PlainLayerKey,
  type PlainMenuProps,
} from "./plain-controls";
import { PlainCredits } from "./plain-credits";

/*
 * The plain view's state and the pieces it lays over the map. The page
 * keeps what both views share (the selection, the panels, the keyboard);
 * this keeps what only the plain view has: the filter the counts set.
 */

/* ── State ────────────────────────────────────────────────────────────── */

export type PlainView = {
  /** The activity the counts are filtering by; null shows everything. */
  filter: ActivityKind | null;
  setFilter: (kind: ActivityKind | null) => void;
  /** Null until the first sweep. */
  counts: ActivityCounts | null;
};

/**
 * The aircraft on the screen now, by the map's own projection, so the
 * counts say what the picture shows: not the far traffic the feed also
 * sends, and whatever the shape of the screen or wherever it is panned.
 */
export function onGlass(
  map: Pick<ScopeMapHandle, "project" | "getSize">,
  targets: readonly ScopeTarget[],
  nearLng: number,
): ScopeTarget[] {
  const { width, height } = map.getSize();
  if (!(width > 0 && height > 0)) return [];
  return targets.filter((t) => {
    const { x, y } = map.project(wrapLngNear(t.lng, nearLng), t.lat);
    return x >= 0 && y >= 0 && x <= width && y <= height;
  });
}

export function usePlainView({
  active,
  sweep,
  map,
  airportLng,
}: {
  active: boolean;
  sweep: ScopeSweep | null;
  /** The counts take only the aircraft on the screen; without a map, all of them. */
  map: ScopeMapHandle | null;
  airportLng: number;
}): PlainView {
  const [filter, setFilter] = useState<ActivityKind | null>(null);
  // Counted afresh each sweep, so a zoom or a pan shows within a second.
  const counts = useMemo(() => {
    if (!sweep) return null;
    const shown = map ? onGlass(map, sweep.targets, airportLng) : sweep.targets;
    return countActivities(shown, sweep.activities);
  }, [sweep, map, airportLng]);
  return { filter: active ? filter : null, setFilter, counts };
}

/* ── Over the map ─────────────────────────────────────────────────────── */

/** On a phone the flight panel is a sheet along the bottom (scope-plain-panel.css). */
const SHEET_QUERY = "(max-width: 639px)";
/** Room kept above the sheet for the picked aircraft's mark and its label. */
const SHEET_CLEARANCE_PX = 72;

export type PlainChromeProps = {
  /** The frame the flight panel and the map share. */
  glassRef: RefObject<HTMLDivElement | null>;
  map: ScopeMapHandle | null;
  airport: ScopeAirport;
  backHref: string;
  airportOpen: boolean;
  onOpenAirport: () => void;
  settings: ScopeSettings;
  onUpdate: <K extends keyof ScopeSettings>(key: K, value: ScopeSettings[K]) => void;
  offCentre: boolean;
  onRecentre: () => void;
  feed: { online: boolean; rateLimited: boolean; source: string | null };
  airspaceShown: boolean;
  sweep: ScopeSweep | null;
  counts: ActivityCounts | null;
  filter: ActivityKind | null;
  onFilter: (kind: ActivityKind | null) => void;
  selected: { target: ScopeTarget; flight: FlightState | null } | null;
  route: FlightRouteInfo;
  onClosePanel: () => void;
} & Pick<PlainMenuProps, "radio" | "onRadio" | "onHelp" | "onControllerView">;

/**
 * The controls round the edge and the panel for the aircraft picked. On a
 * phone, an aircraft picked where its sheet will cover it is brought up
 * into view, just far enough.
 */
export function PlainChrome({
  glassRef,
  map,
  airport,
  backHref,
  airportOpen,
  onOpenAirport,
  settings,
  onUpdate,
  offCentre,
  onRecentre,
  feed,
  airspaceShown,
  sweep,
  counts,
  filter,
  onFilter,
  selected,
  route,
  onClosePanel,
  radio,
  onRadio,
  onHelp,
  onControllerView,
}: PlainChromeProps) {
  const selectedId = selected?.target.id ?? null;

  const bringIntoView = useEffectEvent(() => {
    if (!map || !selected || !window.matchMedia(SHEET_QUERY).matches) return;
    const sheet = glassRef.current?.querySelector<HTMLElement>(".scope-plain-panel");
    if (!sheet) return;
    // Layout position, not the sliding one: the sheet is still on its way in.
    const clear = Math.max(sheet.offsetTop - SHEET_CLEARANCE_PX, sheet.offsetTop / 2);
    const { y } = map.project(selected.target.lng, selected.target.lat);
    if (y > clear) map.panBy(0, y - clear);
  });
  useEffect(() => {
    if (selectedId) bringIntoView();
  }, [selectedId]);

  const layers = {
    weather: settings.wx,
    airports: settings.maps.labels,
    rings: settings.ringSpacing !== 0,
  };
  const onLayer = (key: PlainLayerKey, on: boolean) => {
    if (key === "weather") onUpdate("wx", on);
    else if (key === "airports") onUpdate("maps", { ...settings.maps, labels: on });
    else onUpdate("ringSpacing", on ? DEFAULT_SCOPE_SETTINGS.plain.ringSpacing : 0);
  };

  const target = selected?.target ?? null;
  const flight = selected?.flight ?? null;

  return (
    <>
      <div className="scope-plain-corner absolute top-3 left-3 z-20 max-w-[calc(100%-9.5rem)] sm:top-4 sm:left-4">
        <PlainPlaceControls airport={airport} backHref={backHref} open={airportOpen} onOpen={onOpenAirport} />
      </div>
      <div className="absolute top-3 right-3 z-20 sm:top-4 sm:right-4">
        <PlainMenuControls
          radio={radio}
          onRadio={onRadio}
          onHelp={onHelp}
          layers={layers}
          onLayer={onLayer}
          onControllerView={onControllerView}
        />
      </div>
      <div className="absolute bottom-[env(safe-area-inset-bottom,0px)] left-3 z-10 mb-3 sm:bottom-4 sm:left-4 sm:mb-0">
        <PlainCounts
          counts={counts}
          filter={filter}
          onFilter={onFilter}
          feed={plainFeedState(feed, counts !== null)}
          provider={feed.source && feed.source !== "none" ? providerName(feed.source).toLowerCase() : null}
        />
      </div>
      <div className="absolute right-3 bottom-[env(safe-area-inset-bottom,0px)] z-10 mb-3 flex flex-col items-end gap-2 sm:right-4 sm:bottom-4 sm:mb-0">
        <PlainCamera
          rangeNm={settings.range}
          canWiden={settings.range < RANGE_LADDER[RANGE_LADDER.length - 1]}
          canNarrow={settings.range > RANGE_LADDER[0]}
          onRange={(step) => onUpdate("range", stepRange(settings.range, step))}
          offCentre={offCentre}
          onRecentre={onRecentre}
        />
        <PlainCredits
          showGeography={settings.maps.geo}
          showWeatherRadar={settings.wx}
          showAirspace={airspaceShown}
          flightSource={feed.source}
        />
      </div>

      {target && sweep ? (
        <FlightPanel
          target={target}
          flight={flight}
          activity={sweep.activities.get(target.id) ?? null}
          queue={sweep.queue.get(target.id) ?? null}
          emergencyShown={sweep.heldEmergencies.has(target.id)}
          airport={{ iata: airport.iata, city: airport.city, elevationFt: airport.elevationFt }}
          route={{ origin: route.origin, destination: route.destination, loading: route.loading }}
          typeName={typeNameOf(flight, (target.typeCode ?? flight?.typeCode)?.trim() || null)}
          followHref={fpvHref(airport.iata, target.id)}
          onClose={onClosePanel}
        />
      ) : null}
    </>
  );
}
