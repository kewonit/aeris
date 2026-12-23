import { useSyncExternalStore } from "react";

import { MLAT_POSITION_ALPHA } from "@/lib/flight-utils";
import type { FlightState, FlightTrack } from "@/lib/opensky";
import type { Takeoff } from "@/lib/takeoff";

import {
  angleBetween,
  buildParts,
  isContinuous,
  mergeHistoryAndLive,
  offsetMeters,
  sampleFromFlight,
  trackToSamples,
} from "../geometry/trail-parts";
import { flyStraight } from "../geometry/flight-path";
import type {
  TrailHistoryState,
  TrailOutcome,
  TrailProviderId,
  TrailSample,
  TrailTrack,
} from "../types";
import { judgeReport, reportNoiseMeters } from "./report-filter";

type FindTakeoff = (track: FlightTrack) => Takeoff | null;

/*
 * Working out where a flight took off needs every airport in the world,
 * over a megabyte of script. It loads with the first track, so a page
 * where nobody selects an aircraft never downloads it.
 */
let findTakeoff: FindTakeoff | null = null;
let takeoffLoad: Promise<FindTakeoff> | null = null;

function loadFindTakeoff(): Promise<FindTakeoff> {
  takeoffLoad ??= import("@/lib/takeoff").then(
    (module) => (findTakeoff = module.findTakeoff),
    (error: unknown) => {
      takeoffLoad = null;
      throw error;
    },
  );
  return takeoffLoad;
}

/** Live samples kept per aircraft; the longest trail setting. */
const LIVE_WINDOW_MS = 30 * 60_000;
/** An aircraft missing from the feed this long loses its trail. */
const STALE_AIRCRAFT_MS = 60_000;
/** Live samples further apart than this were not watched in between. */
const LIVE_GAP_MS = 90_000;
/** A line across a gap is drawn only if it runs within this of the track. */
const STRAIGHT_ACROSS_GAP_RAD = (30 * Math.PI) / 180;

type Listener = () => void;

/** The signed change in longitude from `from` to `to`, the short way. */
function lngOffset(from: number, to: number): number {
  return ((((to - from) % 360) + 540) % 360) - 180;
}

type Entry = {
  live: TrailSample[];
  /** Reports that did not follow from the last, until the next settles them. */
  doubted: TrailSample[];
  history: TrailSample[];
  /** Local time the feed last included this aircraft. */
  lastSeenAt: number;
  track: TrailTrack | null;
  dirty: boolean;
};

export type TrailStoreSnapshot = {
  trails: TrailTrack[];
  history: TrailHistoryState;
};

function trackDirection(sample: TrailSample): [number, number] | null {
  if (sample.track == null) return null;
  const radians = (sample.track * Math.PI) / 180;
  return [Math.sin(radians), Math.cos(radians)];
}

/**
 * Whether the aircraft turned while no live samples arrived, so a straight
 * line across the gap would leave its track or the trail before the gap.
 */
function turnedDuringGap(live: TrailSample[], sample: TrailSample): boolean {
  const last = live[live.length - 1];
  const before = live[live.length - 2];
  const chord = offsetMeters(last, sample);
  const directions = [
    trackDirection(sample),
    before ? offsetMeters(before, last) : null,
  ].filter((direction) => direction != null);
  return (
    directions.length === 0 ||
    directions.some(
      (direction) => angleBetween(chord, direction) > STRAIGHT_ACROSS_GAP_RAD,
    )
  );
}

/** Adds a sample to the live ones, marking a gap and steadying MLAT. */
function addSample(
  live: TrailSample[],
  sample: TrailSample,
  mlat: boolean,
): void {
  const last = live[live.length - 1];
  if (
    last &&
    sample.t - last.t > LIVE_GAP_MS &&
    turnedDuringGap(live, sample)
  ) {
    sample.afterGap = true;
  }

  // MLAT positions scatter by 100 m or more. Each is blended with where
  // the last one, flown on at its speed and track, puts the aircraft now,
  // which steadies it without dragging it behind.
  if (last && mlat && isContinuous(last, sample)) {
    const expected = flyStraight(last, sample.t - last.t);
    sample.lng = lngOffset(
      0,
      expected.lng + lngOffset(expected.lng, sample.lng) * MLAT_POSITION_ALPHA,
    );
    sample.lat =
      expected.lat + (sample.lat - expected.lat) * MLAT_POSITION_ALPHA;
  }
  live.push(sample);
}

function createHistoryState(): TrailHistoryState {
  return {
    selectedIcao24: null,
    selectionGeneration: 0,
    loading: false,
    provider: null,
    outcome: null,
    cooldownUntil: 0,
    creditsRemaining: null,
    takeoff: null,
  };
}

export function createTrailStore() {
  const listeners = new Set<Listener>();
  const entries = new Map<string, Entry>();
  let revision = 0;
  let history = createHistoryState();
  let snapshot: TrailStoreSnapshot = { trails: [], history };

  function getEntry(icao24: string, now: number): Entry {
    let entry = entries.get(icao24);
    if (!entry) {
      entry = {
        live: [],
        doubted: [],
        history: [],
        lastSeenAt: now,
        track: null,
        dirty: true,
      };
      entries.set(icao24, entry);
    }
    return entry;
  }

  function trackFor(icao24: string, entry: Entry): TrailTrack {
    if (!entry.track || entry.dirty) {
      revision += 1;
      entry.track = {
        icao24,
        ...buildParts(mergeHistoryAndLive(entry.history, entry.live)),
        revision,
        hasHistory: entry.history.length > 0,
      };
      entry.dirty = false;
    }
    return entry.track;
  }

  function emit(): void {
    const trails: TrailTrack[] = [];
    for (const [icao24, entry] of entries) {
      if (entry.live.length > 0 || entry.history.length > 0) {
        trails.push(trackFor(icao24, entry));
      }
    }
    snapshot = { trails, history };
    for (const listener of listeners) {
      listener();
    }
  }

  function subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function getSnapshot(): TrailStoreSnapshot {
    return snapshot;
  }

  function ingestLiveFlights(
    flights: FlightState[],
    { now = Date.now() }: { now?: number } = {},
  ): void {
    // An empty poll is a failed fetch far more often than an empty sky.
    if (flights.length === 0 && entries.size > 0) {
      return;
    }

    let changed = false;
    for (const flight of flights) {
      const sample = sampleFromFlight(flight);
      if (!sample) continue;

      const entry = getEntry(flight.icao24.trim().toLowerCase(), now);
      entry.lastSeenAt = now;

      const verdict = judgeReport(
        entry.live,
        entry.doubted,
        sample,
        reportNoiseMeters(flight),
      );
      entry.doubted = verdict.doubted;
      if (verdict.add.length === 0) continue;
      entry.live.length = verdict.keep;
      for (const added of verdict.add) {
        addSample(entry.live, added, flight.positionSource === "mlat");
      }

      const cutoff = sample.t - LIVE_WINDOW_MS;
      let expired = 0;
      while (
        expired < entry.live.length - 1 &&
        entry.live[expired].t < cutoff
      ) {
        expired += 1;
      }
      if (expired > 0) {
        entry.live.splice(0, expired);
      }
      entry.dirty = true;
      changed = true;
    }

    for (const [icao24, entry] of entries) {
      if (
        icao24 !== history.selectedIcao24 &&
        now - entry.lastSeenAt > STALE_AIRCRAFT_MS
      ) {
        entries.delete(icao24);
        changed = true;
      }
    }

    if (changed) {
      emit();
    }
  }

  function selectAircraft(icao24: string | null): number {
    const normalized = icao24?.trim().toLowerCase() || null;
    if (history.selectedIcao24 === normalized) {
      return history.selectionGeneration;
    }

    const previous = history.selectedIcao24
      ? entries.get(history.selectedIcao24)
      : undefined;
    if (previous && previous.history.length > 0) {
      previous.history = [];
      previous.dirty = true;
    }

    history = {
      ...createHistoryState(),
      selectedIcao24: normalized,
      selectionGeneration: history.selectionGeneration + 1,
      loading: normalized !== null,
    };
    emit();
    return history.selectionGeneration;
  }

  function isCurrentSelection(icao24: string, selectionGeneration: number) {
    return (
      selectionGeneration === history.selectionGeneration &&
      icao24.trim().toLowerCase() === history.selectedIcao24
    );
  }

  function startHistoryLoad(selectionGeneration: number): void {
    if (
      selectionGeneration !== history.selectionGeneration ||
      !history.selectedIcao24
    ) {
      return;
    }
    history = { ...history, loading: true };
    emit();
  }

  function resolveHistory(params: {
    icao24: string;
    selectionGeneration: number;
    provider: TrailProviderId | null;
    outcome: TrailOutcome;
    creditsRemaining?: number | null;
    track: FlightTrack | null;
  }): void {
    if (!isCurrentSelection(params.icao24, params.selectionGeneration)) {
      return;
    }

    const entry = getEntry(history.selectedIcao24!, Date.now());
    let takeoff = history.takeoff;
    if (params.track) {
      entry.history = trackToSamples(params.track);
      entry.dirty = true;
      if (findTakeoff) {
        takeoff = findTakeoff(params.track);
      } else {
        const { icao24, selectionGeneration, track } = params;
        loadFindTakeoff().then(
          (find) => {
            if (!isCurrentSelection(icao24, selectionGeneration)) return;
            history = { ...history, takeoff: find(track) };
            emit();
          },
          () => {
            // No take-off airport: routes are checked without one.
          },
        );
      }
    } else if (
      params.outcome === "live-tail-only" &&
      entry.history.length > 0
    ) {
      entry.history = [];
      entry.dirty = true;
    }

    history = {
      ...history,
      loading: false,
      provider: params.provider,
      outcome: params.outcome,
      creditsRemaining: params.creditsRemaining ?? null,
      cooldownUntil: 0,
      takeoff,
    };
    emit();
  }

  function failHistory(params: {
    icao24: string;
    selectionGeneration: number;
    provider: TrailProviderId | null;
    outcome: TrailOutcome;
    cooldownUntil: number;
    creditsRemaining?: number | null;
  }): void {
    if (!isCurrentSelection(params.icao24, params.selectionGeneration)) {
      return;
    }

    history = {
      ...history,
      loading: false,
      provider: params.provider,
      outcome: params.outcome,
      creditsRemaining: params.creditsRemaining ?? null,
      cooldownUntil: params.cooldownUntil,
    };
    emit();
  }

  return {
    subscribe,
    getSnapshot,
    ingestLiveFlights,
    selectAircraft,
    startHistoryLoad,
    resolveHistory,
    failHistory,
  };
}

export const trailStore = createTrailStore();

export function useTrailStoreSnapshot<T>(
  selector: (snapshot: TrailStoreSnapshot) => T,
): T {
  return useSyncExternalStore(
    trailStore.subscribe,
    () => selector(trailStore.getSnapshot()),
    () => selector(trailStore.getSnapshot()),
  );
}
