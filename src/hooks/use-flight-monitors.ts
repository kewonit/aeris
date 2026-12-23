"use client";

import { useEffect, useRef, useState } from "react";
import type { FlightState } from "@/lib/opensky";
import { fetchFlightByHex } from "@/lib/flight-api";
import { cityFromFlight } from "@/components/flight-tracker-random";
import {
  syncFpvToUrl,
  GITHUB_REPO_API,
} from "@/components/flight-tracker-utils";
import type { City } from "@/lib/cities";
import { landingHasPlayedOut } from "@/lib/fpv-landing";

// ── Types ──────────────────────────────────────────────────────────────

export interface UseFlightMonitorsOptions {
  pendingFpvRef: React.MutableRefObject<string | null>;
  fpvIcao24: string | null;
  fpvFlight: FlightState | null;
  /** The first person aircraft as drawn, some seconds behind its reports. */
  fpvDrawnRef: React.RefObject<{
    onGround: boolean;
    speed: number | null;
  } | null>;
  followIcao24: string | null;
  followFlight: FlightState | null;
  selectedIcao24: string | null;
  selectedFlight: FlightState | null;
  displayFlights: FlightState[];
  activeCity: City;
  rateLimited: boolean;
  setSelectedIcao24: (v: string | null) => void;
  setFpvIcao24: (v: string | null) => void;
  setFollowIcao24: (v: string | null) => void;
  setCityOverride: (v: City) => void;
  setFpvSeedCenter: (v: { lng: number; lat: number } | null) => void;
  /** Ends FPV: after a landing, or when the feed has lost the aircraft. */
  endFpv: (how: "landed" | "lost") => void;
}

export interface UseFlightMonitorsResult {
  repoStars: number | null;
}

// ── Hook ───────────────────────────────────────────────────────────────

export function useFlightMonitors(
  opts: UseFlightMonitorsOptions,
): UseFlightMonitorsResult {
  const {
    pendingFpvRef,
    fpvIcao24,
    fpvFlight,
    fpvDrawnRef,
    followIcao24,
    followFlight,
    selectedIcao24,
    selectedFlight,
    displayFlights,
    activeCity,
    rateLimited,
    setSelectedIcao24,
    setFpvIcao24,
    setFollowIcao24,
    setCityOverride,
    setFpvSeedCenter,
    endFpv,
  } = opts;

  const [repoStars, setRepoStars] = useState<number | null>(null);

  // ── Pending FPV resolution ───────────────────────────────────────

  const fpvLookupDoneRef = useRef(false);
  useEffect(() => {
    const pending = pendingFpvRef.current;
    if (!pending || fpvIcao24) return;

    const match = displayFlights.find(
      (f) => f.icao24.toLowerCase() === pending,
    );
    if (match && match.longitude != null && match.latitude != null) {
      if (match.onGround) {
        pendingFpvRef.current = null;
        syncFpvToUrl(null, activeCity);
        setSelectedIcao24(match.icao24);
        return;
      }
      pendingFpvRef.current = null;
      fpvLookupDoneRef.current = false;
      setFpvSeedCenter({ lng: match.longitude, lat: match.latitude });
      setFpvIcao24(pending);
      setFollowIcao24(null);
      return;
    }

    if (!fpvLookupDoneRef.current && displayFlights.length > 0) {
      fpvLookupDoneRef.current = true;
      const controller = new AbortController();
      fetchFlightByHex(pending, controller.signal)
        .then((result) => {
          if (
            result.flight &&
            result.flight.longitude != null &&
            result.flight.latitude != null &&
            !result.flight.onGround &&
            pendingFpvRef.current === pending
          ) {
            const focusCity = cityFromFlight(result.flight);
            if (focusCity) {
              setCityOverride(focusCity);
            }
            setFpvSeedCenter({
              lng: result.flight.longitude,
              lat: result.flight.latitude,
            });
            pendingFpvRef.current = null;
            setFpvIcao24(pending);
            setFollowIcao24(null);
          } else if (pendingFpvRef.current === pending) {
            pendingFpvRef.current = null;
            syncFpvToUrl(null, activeCity);
            if (result.flight) {
              setSelectedIcao24(result.flight.icao24);
            }
          }
        })
        .catch(() => {
          // Flight lookup failed (network error, timeout, or abort) - reset pending state
          if (pendingFpvRef.current === pending) {
            pendingFpvRef.current = null;
          }
        });
      return () => controller.abort();
    }
  }, [
    displayFlights,
    fpvIcao24,
    activeCity,
    pendingFpvRef,
    setSelectedIcao24,
    setFpvIcao24,
    setFollowIcao24,
    setCityOverride,
    setFpvSeedCenter,
  ]);

  // ── FPV landing and miss counting ────────────────────────────────

  const fpvMissCountRef = useRef(0);
  const fpvActivatedAtRef = useRef(0);
  // When the FPV aircraft was first reported on the ground.
  const fpvGroundSinceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!fpvIcao24) {
      fpvMissCountRef.current = 0;
      fpvActivatedAtRef.current = 0;
      fpvGroundSinceRef.current = null;
      return;
    }

    if (fpvActivatedAtRef.current === 0) {
      fpvActivatedAtRef.current = Date.now();
    }

    let ended: "landed" | "lost" | null = null;
    if (fpvFlight) {
      fpvMissCountRef.current = 0;
      if (fpvFlight.onGround) {
        // The landing roll plays out first.
        const now = Date.now();
        fpvGroundSinceRef.current ??= now;
        const landed = landingHasPlayedOut({
          drawn: fpvDrawnRef.current,
          reportedSpeed: fpvFlight.velocity,
          groundMs: now - fpvGroundSinceRef.current,
        });
        if (landed) ended = "landed";
      } else {
        fpvGroundSinceRef.current = null;
      }
    } else {
      // Grace period: don't count misses for the first 30s after FPV
      // activation. This allows time for city changes and initial polls
      // to complete when entering FPV from a deep-link.
      const elapsed = Date.now() - fpvActivatedAtRef.current;
      if (!rateLimited && elapsed > 30_000) {
        fpvMissCountRef.current += 1;
      }
      if (fpvMissCountRef.current >= 3) ended = "lost";
    }
    if (!ended) return;
    const how = ended;
    const timer = setTimeout(() => endFpv(how), 0);
    return () => clearTimeout(timer);
  }, [
    fpvIcao24,
    fpvFlight,
    fpvDrawnRef,
    rateLimited,
    displayFlights,
    endFpv,
  ]);

  // ── Follow miss counting ─────────────────────────────────────────

  const followMissCountRef = useRef(0);
  const followActivatedAtRef = useRef(0);
  useEffect(() => {
    if (!followIcao24) {
      followMissCountRef.current = 0;
      followActivatedAtRef.current = 0;
      return;
    }

    if (followActivatedAtRef.current === 0) {
      followActivatedAtRef.current = Date.now();
    }

    if (followFlight) {
      followMissCountRef.current = 0;
    } else {
      // Grace period: don't count misses for the first 15s after follow
      // activation or during rate limiting. Prevents auto-deselection
      // during city transitions or transient API failures.
      const elapsed = Date.now() - followActivatedAtRef.current;
      if (!rateLimited && elapsed > 15_000) {
        followMissCountRef.current += 1;
      }
      if (followMissCountRef.current >= 3) {
        const timer = setTimeout(() => setFollowIcao24(null), 0);
        return () => clearTimeout(timer);
      }
    }
  }, [
    followIcao24,
    followFlight,
    rateLimited,
    displayFlights,
    setFollowIcao24,
  ]);

  // ── Selected flight missing timeout ──────────────────────────────

  const missingSinceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!selectedIcao24) {
      missingSinceRef.current = null;
      return;
    }
    if (selectedFlight) {
      missingSinceRef.current = null;
      return;
    }
    const now = Date.now();
    if (missingSinceRef.current == null) {
      missingSinceRef.current = now;
      return;
    }
    if (now - missingSinceRef.current >= 60_000) {
      const timer = setTimeout(() => setSelectedIcao24(null), 0);
      missingSinceRef.current = null;
      return () => clearTimeout(timer);
    }
  }, [selectedIcao24, selectedFlight, displayFlights, setSelectedIcao24]);

  // ── Repo stars ───────────────────────────────────────────────────

  useEffect(() => {
    let mounted = true;

    async function loadRepoStars() {
      try {
        const res = await fetch(GITHUB_REPO_API);
        if (!res.ok) return;
        const data = (await res.json()) as { stargazers_count?: number };
        if (mounted && typeof data.stargazers_count === "number") {
          setRepoStars(data.stargazers_count);
        }
      } catch {
        // GitHub API failures are non-critical - star count is cosmetic
      }
    }

    loadRepoStars();
    return () => {
      mounted = false;
    };
  }, []);

  return { repoStars };
}
