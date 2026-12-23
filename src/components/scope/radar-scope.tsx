"use client";

// Scope lettering is typed in capitals, as real consoles are; no class does it.

import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import dynamic from "next/dynamic";
import { useFlights } from "@/hooks/use-flights";
import { useTrailSystem } from "@/hooks/use-trail-system";
import { useAtcStream } from "@/hooks/use-atc-stream";
import { useRouteInfo } from "@/hooks/use-route-info";
import { useScopeSettings } from "@/hooks/use-scope-settings";
import { useScopeVideoMap } from "@/hooks/use-scope-video-map";
import { usePrefersReducedMotion } from "@/hooks/use-prefers-reduced-motion";
import { useMetar } from "@/components/ui/airport-info-card/use-airport-data";
import type { City } from "@/lib/cities";
import { paletteCssVars, SCOPE_PALETTES, scopePalette } from "@/lib/scope/palette";
import { scopeKeyAction } from "@/lib/scope/keys";
import { parsePreviewCommand } from "@/lib/scope/preview";
import { PTL_STEPS, queryRadiusNm, stepIn, stepRange } from "@/lib/scope/settings";
import { scopeDocumentTitle, scopePath } from "@/lib/scope/seo";
import {
  describeAlert,
  describeEmergency,
  describePlainScope,
  describeScope,
  describeTarget,
  emergencyPlainWords,
  spokenName,
} from "@/lib/scope/describe";
import { bearingDeg, distanceNm } from "@/lib/scope/geo";
import { commLabel, isOnAir, toAtcFeed } from "@/lib/scope/comm";
import { typeNameForCode } from "@/lib/scope/type-names";
import { emergencyAlertId } from "@/lib/scope/ssa";
import {
  runwayEnds as endsOfRunways,
  kindForRoute,
  type ActivityKind,
  type NeighbourField,
  type RunwayEnd,
} from "@/lib/scope/activity";
import {
  isControllerPreset,
  type ControllerPresetId,
  type RblEnd,
  type ScopeAirport,
  type ScopeAirportRef,
  type ScopeMapHandle,
  type ScopePick,
  type ScopeRbl,
  type LeaderDirection,
  type ScopeSweep,
  type ScopeTarget,
} from "@/lib/scope/types";
import { scopeConsole, scopeMono } from "./scope-font";
import { Dcb, type DcbMenu, type DcbPanel } from "./chrome/dcb";
import { Ssa } from "./chrome/ssa";
import { AlertList } from "./chrome/alert-list";
import { PreviewArea, type PreviewAreaHandle } from "./chrome/preview-area";
import { FlightStrip } from "./chrome/flight-strip";
import { LiveRegion } from "./chrome/live-region";
import { ScopeCredits } from "./chrome/scope-credits";
import { markScopeKeySeen, ScopeKey, useScopeKeySeen } from "./chrome/scope-key";
import { ScopeLists } from "./chrome/scope-lists";
import { PlainChrome, usePlainView } from "./chrome/plain/plain-chrome";
import { PLAIN_COUNT_WORDS } from "./chrome/plain/plain-controls";

// MapLibre and the canvas engine only run in the browser.
const ScopeMap = dynamic(() => import("./scope-map"), { ssr: false });
const ScopeCanvas = dynamic(() => import("./scope-canvas"), { ssr: false });
// Panels load when first opened: most visits never open them.
const CommPanel = dynamic(() => import("./chrome/comm-panel").then((m) => m.CommPanel));
const SitePanel = dynamic(() => import("./chrome/site-panel").then((m) => m.SitePanel));
const HelpSheet = dynamic(() => import("./chrome/help-sheet").then((m) => m.HelpSheet));
const PlainHelp = dynamic(() => import("./chrome/plain/plain-help").then((m) => m.PlainHelp));

// The page re-renders on every sweep; these only need to when their own props change.
const MemoDcb = memo(Dcb);
const MemoScopeCredits = memo(ScopeCredits);

const EMPTY_RBL: ScopeRbl = { lines: [], pending: null, armed: false };
/** What focus goes back to in the plain bar when a panel it opened closes. */
const PLAIN_OPENER: Record<DcbPanel, string> = {
  site: "[data-opens='site']",
  comm: "[data-opens='comm']",
  help: "[data-opens='help']",
};
const METAR_REFRESH_MS = 10 * 60_000;
const NO_RUNWAY_ENDS: readonly RunwayEnd[] = [];
const NO_KNOWN_KINDS: ReadonlyMap<string, ActivityKind> = new Map();

/** The video map's entry for the scope's own airport, by ICAO or IATA code. */
function isScopeAirport(ref: ScopeAirportRef, airport: Pick<ScopeAirport, "icao" | "iata">): boolean {
  const icao = airport.icao.trim().toUpperCase();
  const iata = airport.iata.trim().toUpperCase();
  if (icao && ref.ident.toUpperCase() === icao) return true;
  return Boolean(iata && ref.iata && ref.iata.toUpperCase() === iata);
}

/** What the plain view's counts now show, said once the filter changes. */
function filterWords(kind: ActivityKind | null, counts: Record<ActivityKind, number> | null): string {
  if (!kind) return "Showing every aircraft.";
  const word = PLAIN_COUNT_WORDS.find((w) => w.kind === kind)?.word ?? kind;
  const n = counts ? counts[kind] : null;
  if (n === null) return `Showing only aircraft ${word}.`;
  if (n === 0) return `Showing only aircraft ${word}: none at the moment.`;
  return `Showing the ${n} aircraft ${word}. The rest are faded.`;
}

type ScopeLeaderCommand = { id: string; dir: "auto" | LeaderDirection; seq: number };

/** A range and bearing line in words, for the screen reader. */
function describeRbl(from: RblEnd, to: RblEnd, targets: readonly ScopeTarget[]): string | null {
  const resolve = (end: RblEnd) => {
    if (end.kind === "point") return { lat: end.lat, lng: end.lng, name: "a point" };
    const t = targets.find((target) => target.id === end.id);
    return t ? { lat: t.lat, lng: t.lng, name: spokenName(t) } : null;
  };
  const a = resolve(from);
  const b = resolve(to);
  if (!a || !b) return null;
  const nm = distanceNm(a.lat, a.lng, b.lat, b.lng);
  const brg = Math.round(bearingDeg(a.lat, a.lng, b.lat, b.lng)) % 360 || 360;
  return `From ${a.name} to ${b.name}: bearing ${String(brg).padStart(3, "0")}, ${nm.toFixed(1)} nautical miles.`;
}

function subscribeOnline(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/**
 * The radar scope: a controller's display of the live traffic around one
 * airport. The map draws the video map, the canvas the targets, and the
 * controls sit over both. Everything here is wiring; each part lives in
 * its own module.
 */
export function RadarScope({
  airport: initialAirport,
  featured,
  airspaceAvailable,
}: {
  airport: ScopeAirport;
  featured: { iata: string; city: string }[];
  airspaceAvailable: boolean;
}) {
  const [airport, setAirport] = useState(initialAirport);
  const { preset, settings, update, setPreset } = useScopeSettings();
  const isPlain = preset === "plain";
  // Where "Controller view" goes: the controller look used last, US to begin with.
  const [lastController, setLastController] = useState<ControllerPresetId>("terminal");
  if (isControllerPreset(preset) && preset !== lastController) setLastController(preset);
  const reducedMotion = usePrefersReducedMotion();
  const online = useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );

  /* ── Data ─────────────────────────────────────────────────────────── */

  // The live query reaches past the screen's corners, in a few steps so
  // zooming does not refetch on every notch.
  const radiusNm = queryRadiusNm(settings.range);
  const city = useMemo<City>(
    () => ({
      id: airport.iata.toLowerCase(),
      name: airport.city,
      country: airport.country,
      iata: airport.iata,
      coordinates: [airport.lng, airport.lat],
      radius: radiusNm / 60,
    }),
    [airport, radiusNm],
  );
  const { flights, loading, rateLimited, retryIn, source, shownSource } = useFlights(city);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { trails } = useTrailSystem({ flights, selectedIcao24: null, historyEnabled: false });
  const videoMap = useScopeVideoMap({ lat: airport.lat, lng: airport.lng }, settings.range);
  const { metar } = useMetar(airport.icao || null, { refreshMs: METAR_REFRESH_MS });
  const atc = useAtcStream();

  const palette = useMemo(() => scopePalette(preset, settings.brite), [preset, settings.brite]);
  const rootStyle = useMemo(
    () => ({ ...paletteCssVars(palette, SCOPE_PALETTES[preset]) }) as CSSProperties,
    [palette, preset],
  );
  const runwayHeadings = useMemo(
    () =>
      airport.runways.flatMap((r) =>
        [r.le_heading_degT, r.he_heading_degT].filter((h): h is number => h !== null),
      ),
    [airport.runways],
  );
  const canvasAirport = useMemo(
    () => ({
      lat: airport.lat,
      lng: airport.lng,
      elevationFt: airport.elevationFt,
      runwayHeadings,
    }),
    [airport.lat, airport.lng, airport.elevationFt, runwayHeadings],
  );
  const mapAirport = useMemo(
    () => ({ lat: airport.lat, lng: airport.lng, icao: airport.icao, iata: airport.iata }),
    [airport.lat, airport.lng, airport.icao, airport.iata],
  );
  // Runway ends arrive with the video map: the scope's own, and those of
  // the large and medium airports round it.
  const homeRef = useMemo(
    () => videoMap.airports.find((ref) => isScopeAirport(ref, airport)) ?? null,
    [videoMap.airports, airport],
  );
  const homeRunwayEnds = useMemo(() => (homeRef ? endsOfRunways(homeRef.runways) : NO_RUNWAY_ENDS), [homeRef]);
  const neighbours = useMemo(
    (): NeighbourField[] =>
      videoMap.airports
        .filter((ref) => ref.size <= 1 && !isScopeAirport(ref, airport))
        .map((ref) => ({
          code: ref.iata ?? ref.ident,
          major: ref.size === 0,
          lng: ref.lng,
          lat: ref.lat,
          runwayEnds: endsOfRunways(ref.runways),
        })),
    [videoMap.airports, airport],
  );
  const availability = useMemo(
    () => ({
      fix: videoMap.fixes.length > 0,
      nav: videoMap.navaids.length > 0,
      awy: videoMap.airways.length > 0,
    }),
    [videoMap],
  );

  /* ── Scope state ──────────────────────────────────────────────────── */

  const [map, setMap] = useState<ScopeMapHandle | null>(null);
  const [offCentre, setOffCentre] = useState(false);
  const [sweep, setSweep] = useState<ScopeSweep | null>(null);
  const [rbl, setRbl] = useState<ScopeRbl>(EMPTY_RBL);
  const [leaderCommand, setLeaderCommand] = useState<ScopeLeaderCommand | null>(null);
  const rblIdRef = useRef(0);
  const [acked, setAcked] = useState<ReadonlySet<string>>(() => new Set());
  const [menu, setMenu] = useState<DcbMenu | null>(null);
  const [panel, setPanel] = useState<DcbPanel | null>(null);
  const [response, setResponse] = useState<string | null>(null);
  const [siteStatus, setSiteStatus] = useState<string | null>(null);
  const [epoch, setEpoch] = useState(0);
  const [announce, setAnnounce] = useState({ message: "", alert: "" });
  const previewRef = useRef<PreviewAreaHandle>(null);
  const seenAlertsRef = useRef<ReadonlySet<string>>(new Set());

  const targets = useMemo(() => sweep?.targets ?? [], [sweep]);
  // The key goes for good once an aircraft is picked or HELP is opened.
  const keySeen = useScopeKeySeen();
  useEffect(() => {
    if (!isPlain && !keySeen && (selectedId !== null || panel === "help")) markScopeKeySeen();
  }, [isPlain, keySeen, selectedId, panel]);
  const plain = usePlainView({ active: isPlain, sweep, map, airportLng: airport.lng });

  const selectedTarget = useMemo(
    () => (selectedId ? (targets.find((t) => t.id === selectedId) ?? null) : null),
    [targets, selectedId],
  );
  // In the plain view the panel goes with its aircraft when it leaves the picture.
  if (isPlain && selectedId && sweep && !selectedTarget) setSelectedId(null);
  const selectedFlight = useMemo(
    () => (selectedId ? (flights.find((f) => f.icao24 === selectedId) ?? null) : null),
    [flights, selectedId],
  );
  const routeInfo = useRouteInfo(selectedFlight);
  // A picked aircraft's route settles what it is doing here, better than its flying can.
  const [knownKinds, setKnownKinds] = useState<ReadonlyMap<string, ActivityKind>>(NO_KNOWN_KINDS);
  const pickedKind = kindForRoute(airport.iata, routeInfo.origin?.iata, routeInfo.destination?.iata);
  if (selectedFlight && pickedKind && knownKinds.get(selectedFlight.icao24) !== pickedKind) {
    setKnownKinds(new Map(knownKinds).set(selectedFlight.icao24, pickedKind));
  }
  const route = useMemo(
    () =>
      routeInfo.origin || routeInfo.destination
        ? {
            origin: routeInfo.origin?.iata || routeInfo.origin?.icao || null,
            destination: routeInfo.destination?.iata || routeInfo.destination?.icao || null,
          }
        : null,
    [routeInfo.origin, routeInfo.destination],
  );

  const feeds = useMemo(() => airport.feeds.map(toAtcFeed), [airport.feeds]);
  const comm = useMemo(
    () => ({ label: commLabel(atc, airport.feeds), available: airport.feeds.length > 0 }),
    [atc, airport.feeds],
  );

  /* ── Selection and tools ──────────────────────────────────────────── */

  const select = useCallback(
    (id: string | null) => {
      setSelectedId(id);
      if (!id) return;
      const target = targets.find((t) => t.id === id);
      if (target) {
        const activity = isPlain ? (sweep?.activities.get(id) ?? null) : undefined;
        setAnnounce((a) => ({
          ...a,
          message: describeTarget(target, airport.iata, typeNameForCode(target.typeCode), activity),
        }));
      }
      // Selecting an aircraft acknowledges its alerts, as a controller's
      // click on a blinking block does.
      const alertIds = (sweep?.alerts ?? [])
        .filter((alert) => alert.a === id || alert.b === id)
        .map((alert) => alert.id);
      setAcked((prev) => {
        const next = new Set(prev);
        if (target?.emergency) next.add(emergencyAlertId(id, target.emergency));
        for (const alertId of alertIds) next.add(alertId);
        return next;
      });
    },
    [targets, sweep, airport.iata, isPlain],
  );

  const addRblEnd = useCallback(
    (end: RblEnd) => {
      if (!rbl.pending) {
        setRbl({ ...rbl, pending: end });
        return;
      }
      rblIdRef.current += 1;
      const line = { id: rblIdRef.current, from: rbl.pending, to: end };
      setRbl({ lines: [...rbl.lines, line], pending: null, armed: false });
      // The readout is drawn on the canvas; say it too.
      const words = describeRbl(line.from, line.to, targets);
      if (words) setAnnounce((a) => ({ ...a, message: words }));
    },
    [rbl, targets],
  );

  const handlePick = useCallback(
    (pick: ScopePick) => {
      if (rbl.armed) {
        addRblEnd(
          pick.targetId
            ? { kind: "target", id: pick.targetId }
            : { kind: "point", lng: pick.lngLat.lng, lat: pick.lngLat.lat },
        );
        return;
      }
      if (pick.targetId) {
        select(pick.targetId === selectedId && !pick.double ? null : pick.targetId);
        return;
      }
      if (pick.double) map?.recentre();
      else setSelectedId(null);
    },
    [rbl.armed, addRblEnd, select, selectedId, map],
  );

  // The sweep handler is made once; it reads the look on screen from here.
  const plainRef = useRef(isPlain);
  useLayoutEffect(() => {
    plainRef.current = isPlain;
  }, [isPlain]);
  const heardRef = useRef<ReadonlySet<string>>(new Set());

  const handleSweep = useCallback(
    (next: ScopeSweep) => {
      // An empty scope stays empty: nothing on the page needs to change.
      setSweep((prev) =>
        prev && prev.targets.length === 0 && next.targets.length === 0 && next.alerts.length === 0
          ? prev
          : next,
      );
      // Announce conflict alerts and emergencies once, when they first appear.
      const emergencies = next.targets.filter((t) => t.emergency);
      const ids = new Set([
        ...next.alerts.map((a) => a.id),
        ...emergencies.map((t) => emergencyAlertId(t.id, t.emergency!)),
      ]);
      const freshAlert = next.alerts.find((a) => !seenAlertsRef.current.has(a.id));
      const freshEmergency = emergencies.find(
        (t) => !seenAlertsRef.current.has(emergencyAlertId(t.id, t.emergency!)),
      );
      seenAlertsRef.current = ids;
      // An acknowledgement lasts as long as its alert: a pair that alerts
      // again later, or a second emergency, comes up blinking.
      setAcked((prev) => {
        if (prev.size === 0) return prev;
        const kept = new Set([...prev].filter((id) => ids.has(id)));
        return kept.size === prev.size ? prev : kept;
      });
      // The plain view says an emergency once its code has held, calmly
      // and without interrupting, and never a hijack code.
      const held = next.targets.filter(
        (t) => t.emergency && t.emergency !== "hijack" && next.heldEmergencies.has(t.id),
      );
      const heard = new Set(held.map((t) => `${t.id}|${t.emergency}`));
      const freshHeld = held.find((t) => !heardRef.current.has(`${t.id}|${t.emergency}`));
      heardRef.current = heard;
      if (plainRef.current) {
        const calm = freshHeld?.emergency ? emergencyPlainWords(freshHeld.emergency) : null;
        if (freshHeld && calm) setAnnounce((prev) => ({ ...prev, message: `${spokenName(freshHeld)}: ${calm}` }));
        return;
      }
      const words = freshEmergency
        ? describeEmergency(freshEmergency)
        : freshAlert
          ? describeAlert(freshAlert, next.targets)
          : null;
      if (words) setAnnounce((prev) => ({ ...prev, alert: words }));
    },
    [],
  );

  const handleAck = useCallback((alertId: string) => {
    setAcked((prev) => new Set(prev).add(alertId));
  }, []);

  const handleSubmit = useCallback(
    (text: string) => {
      const result = parsePreviewCommand(text, targets, { selectedId });
      if (result.kind === "select" && rbl.armed) {
        // With the range and bearing line armed, a typed aircraft is its next end.
        addRblEnd({ kind: "target", id: result.id });
        setResponse(null);
      } else if (result.kind === "select") {
        select(result.id);
        setResponse(null);
      } else if (result.kind === "leader" && selectedId) {
        // With an aircraft selected, the digit turns its label alone.
        setLeaderCommand((prev) => ({ id: selectedId, dir: result.dir, seq: (prev?.seq ?? 0) + 1 }));
        setResponse(null);
      } else if (result.kind === "leader") {
        update("leaderDir", result.dir);
        setResponse(null);
      } else {
        setResponse(result.message || null);
      }
    },
    [targets, selectedId, select, update, rbl.armed, addRblEnd],
  );

  const toggleRadio = useCallback(() => {
    if (atc.status === "playing" || atc.status === "loading") {
      atc.stop();
      return;
    }
    if (atc.status === "blocked") {
      atc.resume();
      return;
    }
    const feed = atc.feed ?? feeds[0];
    if (feed) atc.play(feed);
  }, [atc, feeds]);

  const plainFilter = plain.filter;
  const cycleTarget = useCallback(
    (dir: 1 | -1) => {
      // With the plain view's counts filtering, only the aircraft still shown.
      const shown = (t: ScopeTarget) =>
        !plainFilter || (sweep?.activities.get(t.id)?.kind ?? "passing") === plainFilter;
      const list = targets.filter((t) => (!t.filtered && shown(t)) || t.id === selectedId);
      if (list.length === 0) return;
      const order = [...list].sort((a, b) => a.distanceNm - b.distanceNm);
      const at = order.findIndex((t) => t.id === selectedId);
      const next = at < 0 ? (dir > 0 ? 0 : order.length - 1) : (at + dir + order.length) % order.length;
      select(order[next].id);
    },
    [targets, selectedId, select, plainFilter, sweep],
  );

  const escape = useCallback(() => {
    if (panel) setPanel(null);
    else if (menu) setMenu(null);
    else if (rbl.armed || rbl.pending) setRbl((prev) => ({ ...prev, armed: false, pending: null }));
    else if (response) setResponse(null);
    else setSelectedId(null);
  }, [panel, menu, rbl.armed, rbl.pending, response]);

  /* ── The plain view ───────────────────────────────────────────────── */

  const { counts: plainCounts, setFilter: setPlainFilterState } = plain;
  const setPlainFilter = useCallback(
    (kind: ActivityKind | null) => {
      setPlainFilterState(kind);
      setAnnounce((a) => ({ ...a, message: filterWords(kind, plainCounts) }));
    },
    [setPlainFilterState, plainCounts],
  );

  // Escape backs out one step at a time: a panel, the filter, the pick.
  const plainEscape = useCallback(() => {
    if (panel) setPanel(null);
    else if (plainFilter) setPlainFilter(null);
    else setSelectedId(null);
  }, [panel, plainFilter, setPlainFilter]);

  const toControllerView = useCallback(() => {
    if (panel === "help") setPanel(null);
    setPreset(lastController);
  }, [panel, lastController, setPreset]);

  const toPlainView = useCallback(() => {
    setMenu(null);
    if (panel === "help") setPanel(null);
    // A half-drawn measuring line has no way to finish in the plain view.
    setRbl((prev) => (prev.armed || prev.pending ? { ...prev, armed: false, pending: null } : prev));
    setPreset("plain");
  }, [panel, setPreset]);

  /* ── Site ─────────────────────────────────────────────────────────── */

  // Only the last site asked for may land: an earlier answer arriving late is dropped.
  const siteRequestRef = useRef<AbortController | null>(null);
  useEffect(() => () => siteRequestRef.current?.abort(), []);

  const switchSite = useCallback(
    async (iata: string) => {
      const code = iata.trim().toUpperCase();
      siteRequestRef.current?.abort();
      siteRequestRef.current = null;
      if (code === airport.iata) {
        setSiteStatus(null);
        setPanel(null);
        return;
      }
      const request = new AbortController();
      siteRequestRef.current = request;
      setSiteStatus("LOADING …");
      try {
        const res = await fetch(`/api/scope/airport?code=${encodeURIComponent(code)}`, {
          signal: request.signal,
        });
        if (request.signal.aborted) return;
        if (!res.ok) {
          setSiteStatus("NO SCOPE FOR THAT AIRPORT");
          return;
        }
        const next = (await res.json()) as ScopeAirport;
        if (request.signal.aborted) return;
        siteRequestRef.current = null;
        setAirport(next);
        setSelectedId(null);
        setKnownKinds(NO_KNOWN_KINDS);
        setSweep(null);
        setRbl(EMPTY_RBL);
        setAcked(new Set());
        setResponse(null);
        setSiteStatus(null);
        setPanel(null);
        setEpoch((e) => e + 1);
        // The radio keeps playing: this is the same page with a new centre.
        window.history.replaceState(
          window.history.state,
          "",
          `${scopePath(next.iata)}${window.location.search}`,
        );
        document.title = scopeDocumentTitle(next);
      } catch {
        if (!request.signal.aborted) setSiteStatus("LOAD FAILED");
      }
    },
    [airport.iata],
  );

  /* ── Keyboard ─────────────────────────────────────────────────────── */

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    const inEditable =
      !!target &&
      (target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA");
    // Other fields (the site search) type freely; only Escape reaches the scope.
    if (inEditable && !target?.closest(".scope-preview") && event.key !== "Escape") return;
    const onControl =
      !!target && !inEditable && !!target.closest("button, a, [role='spinbutton']");
    const action = scopeKeyAction({
      key: event.key,
      shiftKey: event.shiftKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      altKey: event.altKey,
      inEditable,
      onControl,
    });
    if (!action) return;
    switch (action.type) {
      case "type":
        // Focus moves before the key lands, so the letter types into the
        // preview area as a controller's keyboard would. The plain view
        // has no preview area: a callsign is typed only in controller view.
        if (panel === "site" || isPlain) return;
        previewRef.current?.focus();
        return;
      case "escape":
        if (isPlain) plainEscape();
        else escape();
        break;
      case "radio":
        toggleRadio();
        break;
      case "range":
        update("range", stepRange(settings.range, action.dir, action.fine));
        break;
      case "cycle":
        cycleTarget(action.dir);
        break;
      case "ptl":
        // Lines ahead, like measuring, are controller tools.
        if (isPlain) return;
        update("ptl", stepIn(PTL_STEPS[preset], settings.ptl, action.dir));
        break;
      case "pan":
        map?.panBy(action.dx, action.dy);
        break;
      case "recentre":
        map?.recentre();
        break;
      case "rbl":
        if (isPlain) return;
        setRbl((prev) => ({ ...prev, armed: true }));
        break;
      case "site":
        setPanel("site");
        break;
      case "help":
        setPanel("help");
        break;
    }
    event.preventDefault();
  });

  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  /* ── Focus ────────────────────────────────────────────────────────── */

  const rootRef = useRef<HTMLElement>(null);
  const glassRef = useRef<HTMLDivElement>(null);
  // A panel opened from the keyboard had nothing focused to hand focus back
  // to; in the plain view, it goes to the bar's button for that panel.
  const openPanelRef = useRef<DcbPanel | null>(null);
  useEffect(() => {
    const closed = openPanelRef.current;
    openPanelRef.current = panel;
    if (!isPlain || panel !== null || closed === null) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    rootRef.current?.querySelector<HTMLElement>(PLAIN_OPENER[closed])?.focus();
  }, [panel, isPlain]);

  // The flight panel gone, focus that was in it goes back to the radar
  // picture, whose label sums the scope up, and not to the page.
  const hadSelectionRef = useRef(false);
  useEffect(() => {
    const had = hadSelectionRef.current;
    hadSelectionRef.current = selectedId !== null;
    if (!isPlain || !had || selectedId !== null) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    glassRef.current?.querySelector<HTMLElement>(".scope-canvas")?.focus({ preventScroll: true });
  }, [selectedId, isPlain]);

  /* ── Render ───────────────────────────────────────────────────────── */

  const recentre = useCallback(() => map?.recentre(), [map]);
  const armRbl = useCallback(() => setRbl((prev) => ({ ...prev, armed: true })), []);
  const clearRbl = useCallback(() => setRbl(EMPTY_RBL), []);
  const rangeChange = useCallback((range: number) => update("range", range), [update]);
  const rblSummary = useMemo(
    () => ({ count: rbl.lines.length, armed: rbl.armed }),
    [rbl.lines.length, rbl.armed],
  );

  const shownCount = targets.filter((t) => !t.filtered).length;
  const ariaLabel =
    isPlain && plainCounts
      ? describePlainScope(plainCounts, airport.iata)
      : describeScope(shownCount, settings.range, airport.iata);
  const armedHint = rbl.armed ? (rbl.pending ? "RBL: PICK THE SECOND POINT" : "RBL: PICK THE FIRST POINT") : null;
  const featuredSites = useMemo(() => featured, [featured]);
  const toggleSitePanel = useCallback(() => setPanel((p) => (p === "site" ? null : "site")), []);
  const toggleCommPanel = useCallback(() => setPanel((p) => (p === "comm" ? null : "comm")), []);
  const openHelp = useCallback(() => setPanel("help"), []);
  const closePanel = useCallback(() => setPanel(null), []);
  const clearSelection = useCallback(() => setSelectedId(null), []);

  return (
    <main
      ref={rootRef}
      // The plain view is a page of the app, in its dark tokens and type; a controller's is its own console.
      className={`scope-root ${isPlain ? "dark font-sans" : "scope-text"} fixed inset-0 flex flex-col overflow-hidden ${scopeMono.variable} ${scopeConsole.variable}`}
      data-preset={preset}
      style={rootStyle}
      aria-label={`${airport.iata} radar scope`}
    >
      <h1 className="sr-only">{scopeDocumentTitle(airport)}</h1>
      {isPlain ? null : (
        <MemoDcb
          preset={preset}
          settings={settings}
          siteIata={airport.iata}
          backHref={`/city/${airport.iata.toLowerCase()}`}
          airspaceAvailable={airspaceAvailable}
          availability={availability}
          offCentre={offCentre}
          rbl={rblSummary}
          comm={comm}
          menu={menu}
          onMenu={setMenu}
          panel={panel}
          onPanel={setPanel}
          onUpdate={update}
          onPreset={setPreset}
          onPlainView={toPlainView}
          onRecentre={recentre}
          onRblArm={armRbl}
          onRblClear={clearRbl}
        />
      )}

      <div ref={glassRef} className="relative min-h-0 flex-1">
        <ScopeMap
          airport={mapAirport}
          preset={preset}
          settings={settings}
          palette={palette}
          data={videoMap}
          airspaceAvailable={airspaceAvailable}
          onReady={setMap}
          onRangeChange={rangeChange}
          onOffCentreChange={setOffCentre}
          className="absolute inset-0"
        />
        <ScopeCanvas
          map={map}
          flights={flights}
          trails={trails}
          preset={preset}
          settings={settings}
          palette={palette}
          airport={canvasAirport}
          runwayEnds={homeRunwayEnds}
          major={homeRef?.size === 0}
          neighbours={neighbours}
          knownKinds={knownKinds}
          qnhHpa={metar?.altim ?? null}
          activityFilter={plainFilter}
          selectedId={selectedId}
          rbl={isPlain ? EMPTY_RBL : rbl}
          ackedAlertIds={acked}
          fontFamily={(preset === "terminal" ? scopeConsole : scopeMono).style.fontFamily}
          reducedMotion={reducedMotion}
          epoch={epoch}
          ariaLabel={ariaLabel}
          leaderCommand={leaderCommand}
          onPick={handlePick}
          onSweep={handleSweep}
        />

        {isPlain ? (
          <PlainChrome
            glassRef={glassRef}
            map={map}
            airport={airport}
            backHref={`/city/${airport.iata.toLowerCase()}`}
            airportOpen={panel === "site"}
            onOpenAirport={toggleSitePanel}
            radio={{ available: comm.available, playing: isOnAir(atc), open: panel === "comm" }}
            onRadio={toggleCommPanel}
            onHelp={openHelp}
            onControllerView={toControllerView}
            settings={settings}
            onUpdate={update}
            offCentre={offCentre}
            onRecentre={recentre}
            feed={{ online, rateLimited, source: shownSource ?? source }}
            airspaceShown={settings.maps.airspace && airspaceAvailable}
            sweep={sweep}
            counts={plainCounts}
            filter={plainFilter}
            onFilter={setPlainFilter}
            selected={selectedTarget ? { target: selectedTarget, flight: selectedFlight } : null}
            route={routeInfo}
            onClosePanel={clearSelection}
          />
        ) : (
          <>
            <div className="scope-west">
              <Ssa
                preset={preset}
                airport={airport}
                settings={settings}
                sweep={sweep}
                feed={{
                  source: shownSource ?? source,
                  loading,
                  rateLimited,
                  retryIn,
                  online,
                  total: flights.length,
                }}
                altimeterHpa={metar?.altim ?? null}
              />
              <PreviewArea
                ref={previewRef}
                response={response}
                armedHint={armedHint}
                onSubmit={handleSubmit}
                onEscape={escape}
              />
              <AlertList
                preset={preset}
                alerts={sweep?.alerts ?? []}
                targets={targets}
                acked={acked}
                listSize={settings.listSize}
                onSelect={select}
                onAck={handleAck}
              />
            </div>

            <ScopeLists
              preset={preset}
              airport={airport}
              settings={settings}
              sweep={sweep}
              selectedId={selectedId}
              onSelect={select}
            />

            {!keySeen && !selectedTarget && (
              <ScopeKey preset={preset} iata={airport.iata} onClose={markScopeKeySeen} />
            )}

            {selectedTarget && (
              <FlightStrip
                preset={preset}
                target={selectedTarget}
                flight={selectedFlight}
                route={route}
                siteIata={airport.iata}
                onClose={() => setSelectedId(null)}
              />
            )}

            <MemoScopeCredits
              showAirspace={settings.maps.airspace && airspaceAvailable}
              showWeatherRadar={settings.wx}
              flightSource={shownSource ?? null}
              showGeography={settings.maps.geo}
            />
          </>
        )}

        {panel === "site" && (
          <SitePanel
            airport={airport}
            featured={featuredSites}
            status={siteStatus}
            onPick={(iata) => void switchSite(iata)}
            onClose={() => setPanel(null)}
          />
        )}
        {panel === "comm" && (
          <CommPanel airport={airport} atc={atc} onClose={() => setPanel(null)} />
        )}
        {panel === "help" &&
          (isPlain ? (
            <PlainHelp
              onClose={closePanel}
              onControllerView={toControllerView}
              radioAvailable={comm.available}
            />
          ) : (
            <HelpSheet preset={preset} onClose={() => setPanel(null)} />
          ))}
      </div>

      <LiveRegion message={announce.message} alert={announce.alert} />
    </main>
  );
}
