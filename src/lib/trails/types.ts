import type { Takeoff } from "@/lib/takeoff";

export type TrailProviderId =
  | "live"
  | "adsb-fi"
  | "adsb-lol"
  | "airplanes-live"
  | "opensky";

export type TrailOutcome =
  | "full-history"
  | "partial-history"
  | "live-tail-only"
  | "rate-limited"
  | "provider-unavailable";

/** One observed position. */
export type TrailSample = {
  /** Unix milliseconds of the observation. */
  t: number;
  lng: number;
  lat: number;
  /** Barometric altitude in meters, or null when unknown. */
  alt: number | null;
  onGround: boolean;
  /** Ground speed in metres per second, when reported. */
  speed?: number | null;
  /** Track over the ground in degrees, when reported. */
  track?: number | null;
  /** Climb rate in metres per second, when reported. */
  climb?: number | null;
  /**
   * True when the aircraft turned during a stretch nobody watched, such as
   * a hidden tab, so no straight line may be drawn up to this sample.
   */
  afterGap?: boolean;
};

/**
 * The trail of one aircraft as continuous parts, oldest first. A renderer
 * must never draw a line between two parts.
 */
export type TrailTrack = {
  icao24: string;
  parts: TrailSample[][];
  /**
   * The newest parts as the aircraft flies them, joined, when a landing at
   * an airfield far above sea level parts them (see trail-parts). The
   * aircraft flies down across that break, which no line is drawn over.
   * Unset, it flies the last part.
   */
  flown?: TrailSample[];
  /** Changes whenever `parts` changes, so geometry can be cached on it. */
  revision: number;
  /** True when the parts include fetched history. */
  hasHistory: boolean;
};

export type TrailHistoryState = {
  selectedIcao24: string | null;
  selectionGeneration: number;
  loading: boolean;
  provider: TrailProviderId | null;
  outcome: TrailOutcome | null;
  cooldownUntil: number;
  creditsRemaining: number | null;
  /** Where the selected aircraft took off, if its history shows it. */
  takeoff: Takeoff | null;
};
