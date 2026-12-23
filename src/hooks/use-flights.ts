"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import type { FlightState } from "@/lib/opensky";
import {
  fetchFlightsByPoint,
  PROVIDER_CHANGE_EVENT,
} from "@/lib/flight-api";
import type { City } from "@/lib/cities";

/** Normal polling interval - readsb allows 1 req/s; 5s gives 2× data density at 0.2 req/s. */
const POLL_INTERVAL_MS = 5_000;

/** Backoff on rate limit (429). */
const RATE_LIMIT_BACKOFF_MS = 15_000;

/** If tab was hidden longer than this, fetch immediately on resume. */
const VISIBILITY_RESUME_STALE_MS = 15_000;

/** Radius (degrees) for FPV point queries - ~120 nautical miles. */
const FPV_POINT_RADIUS = 2;

/**
 * Number of consecutive empty API responses before we accept that the area
 * genuinely has zero flights. Protects against transient API failures that
 * return valid JSON with an empty aircraft list - without this guard,
 * a single empty response would wipe all flights and trigger mass-teleport
 * artifacts when data returns on the next poll.
 */
const MAX_EMPTY_STREAK = 3;

function positionOf(
  flights: FlightState[],
  icao24: string,
): { lng: number; lat: number } | null {
  const flight = flights.find((f) => f.icao24.toLowerCase() === icao24);
  return flight?.longitude != null && flight.latitude != null
    ? { lng: flight.longitude, lat: flight.latitude }
    : null;
}

/**
 * Fetches flights from whichever provider answers quickest.
 * In FPV mode the query center moves with the tracked aircraft.
 * City changes are ignored while in FPV.
 *
 * @param followIcao24 The aircraft the map follows, which the city's area
 *   moves along with, or it would leave the results and end its own follow.
 */
export function useFlights(
  city: City | null,
  fpvIcao24: string | null = null,
  fpvSeedCenter: { lng: number; lat: number } | null = null,
  followIcao24: string | null = null,
) {
  const [flights, setFlights] = useState<FlightState[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rateLimited, setRateLimited] = useState(false);
  const [retryIn, setRetryIn] = useState(0);
  const [source, setSource] = useState<string | null>(null);
  // The provider of the flights on the map, which the map's credit names.
  // `source` follows every poll, even one whose flights are not kept.
  const [shownSource, setShownSource] = useState<string | null>(null);

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const lastFetchRef = useRef(0);
  const emptyStreakRef = useRef(0);
  const fpvCenterRef = useRef<{ lng: number; lat: number } | null>(null);
  const fpvSeedCenterRef = useRef<{ lng: number; lat: number } | null>(
    fpvSeedCenter,
  );
  const fpvIcao24Ref = useRef<string | null>(fpvIcao24);
  /** Where the followed aircraft last was, while there is one. */
  const followCenterRef = useRef<{ lng: number; lat: number } | null>(null);
  const fpvSeedRef = useRef<string | null>(null);
  const fetchDataRef = useRef<(target: City) => void>(() => {});

  useEffect(() => {
    fpvIcao24Ref.current = fpvIcao24;
    fpvSeedCenterRef.current = fpvSeedCenter;
  }, [fpvIcao24, fpvSeedCenter]);

  useEffect(() => {
    if (!followIcao24) {
      followCenterRef.current = null;
      return;
    }
    // Missing from a poll or two, it is looked for where it last was.
    const position = positionOf(flights, followIcao24);
    if (position) followCenterRef.current = position;
  }, [followIcao24, flights]);

  useEffect(() => {
    if (!fpvIcao24) {
      fpvCenterRef.current = null;
      fpvSeedRef.current = null;
      return;
    }
    if (fpvSeedRef.current === fpvIcao24) return;

    const position = positionOf(flights, fpvIcao24);
    if (position) fpvCenterRef.current = position;
    fpvSeedRef.current = fpvIcao24;
  }, [fpvIcao24, flights]);

  const stopCountdown = useCallback(() => {
    if (countdownRef.current) {
      clearInterval(countdownRef.current);
      countdownRef.current = null;
    }
  }, []);

  const clearCountdown = useCallback(() => {
    stopCountdown();
    setRetryIn(0);
  }, [stopCountdown]);

  const startCountdown = useCallback(
    (ms: number) => {
      clearCountdown();
      const endTime = Date.now() + ms;
      setRetryIn(Math.ceil(ms / 1000));
      countdownRef.current = setInterval(() => {
        const remaining = Math.max(0, Math.ceil((endTime - Date.now()) / 1000));
        setRetryIn(remaining);
        if (remaining <= 0) clearCountdown();
      }, 1000);
    },
    [clearCountdown],
  );

  const clearSchedule = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const scheduleNext = useCallback(
    (target: City, delayMs: number) => {
      clearSchedule();
      if (
        typeof document !== "undefined" &&
        document.visibilityState !== "visible"
      ) {
        return;
      }

      timerRef.current = setTimeout(() => {
        fetchDataRef.current(target);
      }, delayMs);
    },
    [clearSchedule],
  );

  const fetchData = useCallback(
    async (target: City) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      try {
        setLoading(true);
        setError(null);

        const inFpv = fpvIcao24Ref.current !== null;
        let lat: number;
        let lon: number;
        let radiusDeg: number;

        if (inFpv && fpvCenterRef.current) {
          lat = fpvCenterRef.current.lat;
          lon = fpvCenterRef.current.lng;
          radiusDeg = FPV_POINT_RADIUS;
        } else if (inFpv && fpvSeedCenterRef.current) {
          fpvCenterRef.current = fpvSeedCenterRef.current;
          lat = fpvSeedCenterRef.current.lat;
          lon = fpvSeedCenterRef.current.lng;
          radiusDeg = FPV_POINT_RADIUS;
        } else if (inFpv) {
          fpvCenterRef.current = {
            lng: target.coordinates[0],
            lat: target.coordinates[1],
          };
          lat = target.coordinates[1];
          lon = target.coordinates[0];
          radiusDeg = FPV_POINT_RADIUS;
        } else {
          lat = followCenterRef.current?.lat ?? target.coordinates[1];
          lon = followCenterRef.current?.lng ?? target.coordinates[0];
          radiusDeg = target.radius;
        }

        const result = await fetchFlightsByPoint(
          lat,
          lon,
          radiusDeg,
          controller.signal,
          // The FPV aircraft stays after it lands, so its roll-out is seen.
          inFpv ? { keepOnGround: fpvIcao24Ref.current } : undefined,
        );

        setSource(result.source ?? null);

        if (result.rateLimited) {
          setRateLimited(true);
          startCountdown(RATE_LIMIT_BACKOFF_MS);
          scheduleNext(target, RATE_LIMIT_BACKOFF_MS);
          return;
        }

        setRateLimited(false);
        clearCountdown();

        // All circuits open - preserve last-known flights
        if (result.source === "none" && result.flights.length === 0) {
          scheduleNext(target, POLL_INTERVAL_MS);
          return;
        }

        // ── Guard against transient empty API responses ─────────────
        // If we previously had flights but this response is empty, it's
        // likely a transient API failure. Keep last-known state to avoid
        // mass-teleport artifacts when real data returns next poll.
        if (result.flights.length === 0) {
          emptyStreakRef.current += 1;
          // After MAX_EMPTY_STREAK consecutive empties, accept it as
          // genuinely empty (e.g. user panned to an empty ocean area).
          if (emptyStreakRef.current < MAX_EMPTY_STREAK) {
            // Preserve existing flights - schedule next poll normally.
            lastFetchRef.current = Date.now();
            scheduleNext(target, POLL_INTERVAL_MS);
            return;
          }
        } else {
          emptyStreakRef.current = 0;
        }

        setFlights(result.flights);
        setShownSource(result.flights.length > 0 ? (result.source ?? null) : null);
        lastFetchRef.current = Date.now();

        // Update FPV center to follow tracked aircraft
        if (inFpv && fpvIcao24Ref.current) {
          const position = positionOf(result.flights, fpvIcao24Ref.current);
          if (position) fpvCenterRef.current = position;
        }

        scheduleNext(target, POLL_INTERVAL_MS);
      } catch (err) {
        // Only this fetch's own abort is a cancel: a newer fetch or the hook
        // winding down replaced it and owns the schedule. Anything else,
        // such as every provider timing out, must not stop polling.
        if (controller.signal.aborted) return;
        setSource("none");
        setError(err instanceof Error ? err.message : "Unknown error");
        scheduleNext(target, POLL_INTERVAL_MS);
      } finally {
        if (abortRef.current === controller) setLoading(false);
      }
    },
    [scheduleNext, startCountdown, clearCountdown],
  );

  useEffect(() => {
    fetchDataRef.current = (target: City) => {
      void fetchData(target);
    };
  }, [fetchData]);

  useEffect(() => {
    if (!city) return;

    const activeCity = city;

    function resumePollingIfNeeded() {
      if (document.visibilityState !== "visible") {
        clearSchedule();
        abortRef.current?.abort();
        return;
      }

      const elapsed = Date.now() - lastFetchRef.current;

      if (elapsed >= VISIBILITY_RESUME_STALE_MS) {
        clearSchedule();
        fetchData(activeCity);
      } else {
        const remaining = Math.max(1_000, POLL_INTERVAL_MS - elapsed);
        clearSchedule();
        scheduleNext(activeCity, remaining);
      }
    }

    function onVisibilityChange() {
      resumePollingIfNeeded();
    }

    function onWindowFocus() {
      if (document.visibilityState === "visible") {
        resumePollingIfNeeded();
      }
    }

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", onWindowFocus);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", onWindowFocus);
    };
  }, [city, fetchData, scheduleNext, clearSchedule]);

  useEffect(() => {
    if (fpvIcao24Ref.current !== null) {
      // In FPV mode, the FPV effect handles fetching. Clear any stale
      // old-city timer that might still be pending to prevent concurrent
      // fetches from different regions.
      clearSchedule();
      return;
    }

    clearSchedule();

    if (!city) {
      abortRef.current?.abort();
      abortRef.current = null;
      stopCountdown();
      return;
    }

    const deferred = setTimeout(() => {
      setRateLimited(false);
      clearCountdown();
      fetchData(city);
    }, 0);

    return () => {
      clearTimeout(deferred);
      clearSchedule();
      abortRef.current?.abort();
      abortRef.current = null;
      clearCountdown();
    };
  }, [city, fetchData, clearCountdown, clearSchedule, stopCountdown]);

  useEffect(() => {
    if (typeof window === "undefined" || !city) return;

    const activeCity = city;
    const onProviderChange = () => {
      clearSchedule();
      clearCountdown();
      setRateLimited(false);
      emptyStreakRef.current = 0;
      void fetchData(activeCity);
    };

    window.addEventListener(PROVIDER_CHANGE_EVENT, onProviderChange);
    return () =>
      window.removeEventListener(PROVIDER_CHANGE_EVENT, onProviderChange);
  }, [city, fetchData, clearCountdown, clearSchedule]);

  const prevFpvRef = useRef<string | null>(fpvIcao24);
  useEffect(() => {
    const wasInFpv = prevFpvRef.current !== null;
    const isInFpv = fpvIcao24 !== null;
    prevFpvRef.current = fpvIcao24;
    let deferred: ReturnType<typeof setTimeout> | null = null;

    if (!wasInFpv && isInFpv) {
      clearSchedule();
      if (city) deferred = setTimeout(() => fetchData(city), 0);
    } else if (wasInFpv && !isInFpv && city) {
      fpvCenterRef.current = null;
      clearSchedule();
      deferred = setTimeout(() => fetchData(city), 0);
    }

    return () => {
      if (deferred) clearTimeout(deferred);
    };
  }, [fpvIcao24, city, clearSchedule, fetchData]);

  // Trigger immediate fetch on network reconnect
  useEffect(() => {
    if (typeof window === "undefined" || !city) return;
    const activeCity = city;
    const onOnline = () => {
      clearSchedule();
      fetchData(activeCity);
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [city, fetchData, clearSchedule]);

  useEffect(() => {
    return () => {
      clearSchedule();
      abortRef.current?.abort();
      clearCountdown();
    };
  }, [clearSchedule, clearCountdown]);

  return {
    flights: city ? flights : [],
    loading: city ? loading : false,
    error: city ? error : null,
    rateLimited: city ? rateLimited : false,
    retryIn: city ? retryIn : 0,
    source: city ? source : null,
    shownSource: city ? shownSource : null,
  };
}
