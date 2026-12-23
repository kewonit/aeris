"use client";

import { useCallback, useEffect, useEffectEvent, useMemo, useState, type RefObject } from "react";
import type { FlightRouteInfo } from "@/hooks/use-route-info";
import type { FlightState } from "@/lib/opensky-types";
import { countActivities, type Activity, type ActivityCounts, type ActivityKind } from "@/lib/scope/activity";
import { pickExample } from "@/lib/scope/live-key";
import { DEFAULT_SCOPE_SETTINGS, RANGE_LADDER, stepRange } from "@/lib/scope/settings";
import { providerName } from "@/lib/scope/ssa";
import { fpvHref, typeNameOf } from "@/lib/scope/strip";
import type { ScopeAirport, ScopeMapHandle, ScopeSettings, ScopeSweep, ScopeTarget } from "@/lib/scope/types";
import { wrapLngNear } from "../../scope-map-style";
import { FlightPanel } from "./flight-panel";
import { LiveKey, markPlainKeySeen, usePlainKeySeen } from "./live-key";
import { plainFeedState, PlainControls, type PlainLayerKey } from "./plain-controls";

/*
 * The plain view's state and the pieces it lays over the glass. The page
 * keeps what both views share (the selection, the panels, the keyboard);
 * this keeps what only the plain view has: the filter the counts set, and
 * the key with the aircraft it explains.
 */

/* ── State ────────────────────────────────────────────────────────────── */

export type PlainView = {
  /** The activity the counts are filtering by; null shows everything. */
  filter: ActivityKind | null;
  setFilter: (kind: ActivityKind | null) => void;
  /** The top bar's counts, null until the first sweep. */
  counts: ActivityCounts | null;
  /** The key is wanted: a first visit, or asked for. */
  keyOpen: boolean;
  /** The key is on the screen: wanted, with an aircraft to explain. */
  keyShowing: boolean;
  /** The aircraft the key explains, and the canvas rings. */
  example: { target: ScopeTarget; activity: Activity | null } | null;
  exampleId: string | null;
  /** This visit began before the key had ever been closed. */
  firstVisit: boolean;
  showKey: () => void;
  /** Closes the key for good: on this page and on later visits. */
  closeKey: () => void;
};

/**
 * The aircraft on the glass now, by the map's own projection, so the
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

/**
 * The plain view's own state. The key opens by itself until it is first
 * closed, and again whenever it is asked for; while open it explains one
 * aircraft, chosen afresh each sweep but kept while it stays a good example.
 */
export function usePlainView({
  active,
  sweep,
  rangeNm,
  map,
  airportLng,
}: {
  active: boolean;
  sweep: ScopeSweep | null;
  rangeNm: number;
  /** The counts take only the aircraft on the glass; without a map, all of them. */
  map: ScopeMapHandle | null;
  airportLng: number;
}): PlainView {
  const [filter, setFilter] = useState<ActivityKind | null>(null);
  const keySeen = usePlainKeySeen();
  const [keyAsked, setKeyAsked] = useState(false);
  // Closed here as well as in storage, so a key whose storage is blocked
  // or full still goes when it is closed.
  const [keyClosed, setKeyClosed] = useState(false);
  const [firstVisit, setFirstVisit] = useState(false);
  if (!keySeen && !firstVisit) setFirstVisit(true);
  const keyOpen = active && (keyAsked || (!keySeen && !keyClosed));

  // The example from the sweep before is kept while it still qualifies.
  const [example, setExample] = useState<{ from: ScopeSweep | null; id: string | null }>({
    from: null,
    id: null,
  });
  const from = keyOpen ? sweep : null;
  let exampleId = example.id;
  if (example.from !== from) {
    exampleId = from ? pickExample(from.targets, from.activities, from.queue, example.id, rangeNm) : null;
    setExample({ from, id: exampleId });
  }
  const exampleTarget = from && exampleId ? (from.targets.find((t) => t.id === exampleId) ?? null) : null;

  // Counted afresh each sweep, so a zoom or a pan shows within a second.
  const counts = useMemo(() => {
    if (!sweep) return null;
    const shown = map ? onGlass(map, sweep.targets, airportLng) : sweep.targets;
    return countActivities(shown, sweep.activities);
  }, [sweep, map, airportLng]);

  const showKey = useCallback(() => setKeyAsked(true), []);
  const closeKey = useCallback(() => {
    markPlainKeySeen();
    setKeyAsked(false);
    setKeyClosed(true);
  }, []);

  return {
    filter: active ? filter : null,
    setFilter,
    counts,
    keyOpen,
    keyShowing: exampleTarget !== null,
    example:
      from && exampleTarget ? { target: exampleTarget, activity: from.activities.get(exampleTarget.id) ?? null } : null,
    exampleId: exampleTarget ? exampleTarget.id : null,
    firstVisit,
    showKey,
    closeKey,
  };
}

/* ── Over the glass ───────────────────────────────────────────────────── */

/** On a phone the flight panel is a sheet along the bottom (scope-plain-panel.css). */
const SHEET_QUERY = "(max-width: 639px)";
/** Room kept above the sheet for the picked aircraft's mark and its two-line label. */
const SHEET_CLEARANCE_PX = 72;

export type PlainGlassProps = {
  /** The glass, which the flight panel and the map share as their frame. */
  glassRef: RefObject<HTMLDivElement | null>;
  map: ScopeMapHandle | null;
  airport: ScopeAirport;
  settings: ScopeSettings;
  onUpdate: <K extends keyof ScopeSettings>(key: K, value: ScopeSettings[K]) => void;
  offCentre: boolean;
  onRecentre: () => void;
  feed: { online: boolean; rateLimited: boolean; source: string | null };
  sweep: ScopeSweep | null;
  onControllerView: () => void;
  selected: { target: ScopeTarget; flight: FlightState | null } | null;
  route: FlightRouteInfo;
  onClosePanel: () => void;
  example: PlainView["example"];
  onCloseKey: () => void;
};

/**
 * The controls at the foot of the glass, the panel for the aircraft
 * picked, and the key. On a phone, an aircraft picked where its sheet
 * will cover it is brought up into view, just far enough.
 */
export function PlainGlass({
  glassRef,
  map,
  airport,
  settings,
  onUpdate,
  offCentre,
  onRecentre,
  feed,
  sweep,
  onControllerView,
  selected,
  route,
  onClosePanel,
  example,
  onCloseKey,
}: PlainGlassProps) {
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
    names: settings.maps.labels,
    rings: settings.ringSpacing !== 0,
  };
  const onLayer = (key: PlainLayerKey, on: boolean) => {
    if (key === "weather") onUpdate("wx", on);
    else if (key === "names") onUpdate("maps", { ...settings.maps, labels: on });
    else onUpdate("ringSpacing", on ? DEFAULT_SCOPE_SETTINGS.plain.ringSpacing : 0);
  };

  const state = plainFeedState(feed);
  const provider = feed.source && feed.source !== "none" ? providerName(feed.source).toLowerCase() : null;

  const target = selected?.target ?? null;
  const flight = selected?.flight ?? null;

  return (
    <>
      <PlainControls
        rangeNm={settings.range}
        canWiden={settings.range < RANGE_LADDER[RANGE_LADDER.length - 1]}
        canNarrow={settings.range > RANGE_LADDER[0]}
        onRange={(step) => onUpdate("range", stepRange(settings.range, step))}
        offCentre={offCentre}
        onRecentre={onRecentre}
        layers={layers}
        onLayer={onLayer}
        status={{ feed: state, lagMs: sweep?.lagMs ?? null, provider }}
        onControllerView={onControllerView}
      />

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

      <LiveKey example={example} onClose={onCloseKey} />
    </>
  );
}
