"use client";

import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
  useSyncExternalStore,
  useMemo,
  type ReactNode,
} from "react";

import type { AltitudeDisplayMode } from "@/lib/altitude-display-mode";
import { clamp } from "@/lib/utils";

export type OrbitDirection = "clockwise" | "counter-clockwise";
export type UnitSystem = "aviation" | "metric" | "imperial";

export type Settings = {
  autoOrbit: boolean;
  orbitSpeed: number;
  orbitDirection: OrbitDirection;
  showTrails: boolean;
  trailThickness: number;
  /** How many minutes of each aircraft's path to draw. */
  trailMinutes: number;
  /** Whether aircraft flying above `trailCeilingFt` are drawn without trails. */
  hideHighTrails: boolean;
  trailCeilingFt: number;
  showShadows: boolean;
  showAltitudeColors: boolean;
  altitudeDisplayMode: AltitudeDisplayMode;
  unitSystem: UnitSystem;
  globeMode: boolean;
  showAirspace: boolean;
  airspaceOpacity: number;
  showAtcPanel: boolean;
  showWeatherRadar: boolean;
  weatherRadarOpacity: number;
  showDebugData: boolean;
};

export const TRAIL_THICKNESS_MIN = 0.5;
export const TRAIL_THICKNESS_MAX = 8;
export const TRAIL_MINUTES_MIN = 1;
export const TRAIL_MINUTES_MAX = 10;
export const TRAIL_CEILING_FT_MIN = 1_000;
export const TRAIL_CEILING_FT_MAX = 45_000;
export const TRAIL_CEILING_FT_STEP = 1_000;
const METERS_PER_FOOT = 0.3048;
export const AIRSPACE_OPACITY_MIN = 0.25;
export const AIRSPACE_OPACITY_MAX = 1.0;
export const WEATHER_RADAR_OPACITY_MIN = 0.15;
export const WEATHER_RADAR_OPACITY_MAX = 0.9;

export function normalizeSettings(input: Settings): Settings {
  return {
    ...input,
    orbitSpeed: Number.isFinite(input.orbitSpeed)
      ? clamp(input.orbitSpeed, 0.02, 0.5)
      : DEFAULT_SETTINGS.orbitSpeed,
    trailThickness: Number.isFinite(input.trailThickness)
      ? clamp(
          input.trailThickness,
          TRAIL_THICKNESS_MIN,
          TRAIL_THICKNESS_MAX,
        )
      : DEFAULT_SETTINGS.trailThickness,
    trailMinutes: Number.isFinite(input.trailMinutes)
      ? Math.round(
          clamp(input.trailMinutes, TRAIL_MINUTES_MIN, TRAIL_MINUTES_MAX),
        )
      : DEFAULT_SETTINGS.trailMinutes,
    trailCeilingFt: Number.isFinite(input.trailCeilingFt)
      ? Math.round(
          clamp(
            input.trailCeilingFt,
            TRAIL_CEILING_FT_MIN,
            TRAIL_CEILING_FT_MAX,
          ) / TRAIL_CEILING_FT_STEP,
        ) * TRAIL_CEILING_FT_STEP
      : DEFAULT_SETTINGS.trailCeilingFt,
    airspaceOpacity: Number.isFinite(input.airspaceOpacity)
      ? clamp(
          input.airspaceOpacity,
          AIRSPACE_OPACITY_MIN,
          AIRSPACE_OPACITY_MAX,
        )
      : DEFAULT_SETTINGS.airspaceOpacity,
    weatherRadarOpacity: Number.isFinite(input.weatherRadarOpacity)
      ? clamp(
          input.weatherRadarOpacity,
          WEATHER_RADAR_OPACITY_MIN,
          WEATHER_RADAR_OPACITY_MAX,
        )
      : DEFAULT_SETTINGS.weatherRadarOpacity,
  };
}

/** The height above which aircraft get no trail, in metres, or null. */
export function trailCeilingMeters(settings: Settings): number | null {
  return settings.hideHighTrails
    ? settings.trailCeilingFt * METERS_PER_FOOT
    : null;
}

/** The flight layers' props that come straight from settings. */
export function flightLayerSettings(settings: Settings) {
  return {
    showTrails: settings.showTrails,
    trailThickness: settings.trailThickness,
    trailMinutes: settings.trailMinutes,
    trailCeilingMeters: trailCeilingMeters(settings),
    showShadows: settings.showShadows,
    showAltitudeColors: settings.showAltitudeColors,
    altitudeDisplayMode: settings.altitudeDisplayMode,
    globeMode: settings.globeMode,
  };
}

export const DEFAULT_SETTINGS: Settings = {
  autoOrbit: false,
  orbitSpeed: 0.06,
  orbitDirection: "clockwise",
  showTrails: true,
  trailThickness: 1.0,
  trailMinutes: 3,
  hideHighTrails: true,
  trailCeilingFt: 20_000,
  showShadows: true,
  showAltitudeColors: true,
  altitudeDisplayMode: "presentation",
  unitSystem: "aviation",
  globeMode: false,
  showAirspace: false,
  airspaceOpacity: 0.78,
  showAtcPanel: false,
  showWeatherRadar: false,
  weatherRadarOpacity: 0.5,
  showDebugData: false,
};

const STORAGE_KEY = "aeris:settings";
const STORAGE_VERSION = 8;
const WRITE_DEBOUNCE_MS = 300;

const LEGACY_TRAIL_THICKNESS_DEFAULT = 1.3;
const LEGACY_TRAIL_DISTANCE_DEFAULT = 80;
const PREVIOUS_TRAIL_THICKNESS_DEFAULT = 0.5;
const PREVIOUS_TRAIL_DISTANCE_DEFAULT = 48;

type StorageEnvelope = {
  v: number;
  data: Settings;
};

/**
 * @param legacyTrailDistance The trail length in points that settings before
 *   version 7 stored; it only decides whether the old thickness default was
 *   left untouched.
 */
export function migrateSettingsDefaults(
  input: Settings,
  fromVersion: number,
  legacyTrailDistance?: number,
): Settings {
  if (fromVersion >= STORAGE_VERSION) {
    return input;
  }

  const next = { ...input };

  // Auto-orbit previously defaulted on and continuously drove both map
  // renderers. We cannot distinguish an inherited v5 default from an explicit
  // choice, so migrate every older installation to the safe default once.
  // A user who opts back in will persist that preference in the v6 envelope.
  if (fromVersion < 6) {
    next.autoOrbit = false;
  }

  // High trails are hidden by default from version 8. Earlier saves stored
  // the old default with everything else, so it is switched on once.
  if (fromVersion < 8) {
    next.hideHighTrails = true;
  }

  if (
    fromVersion < 4 &&
    next.trailThickness === LEGACY_TRAIL_THICKNESS_DEFAULT &&
    legacyTrailDistance === LEGACY_TRAIL_DISTANCE_DEFAULT
  ) {
    next.trailThickness = DEFAULT_SETTINGS.trailThickness;
  }

  if (
    fromVersion < 5 &&
    next.trailThickness === PREVIOUS_TRAIL_THICKNESS_DEFAULT &&
    legacyTrailDistance === PREVIOUS_TRAIL_DISTANCE_DEFAULT
  ) {
    next.trailThickness = DEFAULT_SETTINGS.trailThickness;
  }

  return next;
}

function isValidSettings(obj: unknown): obj is Settings {
  if (typeof obj !== "object" || obj === null) return false;
  const s = obj as Record<string, unknown>;
  return (
    typeof s.autoOrbit === "boolean" &&
    typeof s.orbitSpeed === "number" &&
    Number.isFinite(s.orbitSpeed) &&
    (s.orbitDirection === "clockwise" ||
      s.orbitDirection === "counter-clockwise") &&
    typeof s.showTrails === "boolean" &&
    typeof s.trailThickness === "number" &&
    Number.isFinite(s.trailThickness) &&
    s.trailThickness >= TRAIL_THICKNESS_MIN &&
    s.trailThickness <= TRAIL_THICKNESS_MAX &&
    typeof s.trailMinutes === "number" &&
    Number.isFinite(s.trailMinutes) &&
    s.trailMinutes >= TRAIL_MINUTES_MIN &&
    s.trailMinutes <= TRAIL_MINUTES_MAX &&
    typeof s.hideHighTrails === "boolean" &&
    typeof s.trailCeilingFt === "number" &&
    Number.isFinite(s.trailCeilingFt) &&
    s.trailCeilingFt >= TRAIL_CEILING_FT_MIN &&
    s.trailCeilingFt <= TRAIL_CEILING_FT_MAX &&
    typeof s.showShadows === "boolean" &&
    typeof s.showAltitudeColors === "boolean" &&
    (s.altitudeDisplayMode === "presentation" ||
      s.altitudeDisplayMode === "realistic") &&
    (s.unitSystem === "aviation" ||
      s.unitSystem === "metric" ||
      s.unitSystem === "imperial") &&
    typeof s.globeMode === "boolean" &&
    typeof s.showAirspace === "boolean" &&
    typeof s.airspaceOpacity === "number" &&
    Number.isFinite(s.airspaceOpacity) &&
    s.airspaceOpacity >= AIRSPACE_OPACITY_MIN &&
    s.airspaceOpacity <= AIRSPACE_OPACITY_MAX &&
    typeof s.showAtcPanel === "boolean" &&
    typeof s.showWeatherRadar === "boolean" &&
    typeof s.weatherRadarOpacity === "number" &&
    Number.isFinite(s.weatherRadarOpacity) &&
    s.weatherRadarOpacity >= WEATHER_RADAR_OPACITY_MIN &&
    s.weatherRadarOpacity <= WEATHER_RADAR_OPACITY_MAX &&
    typeof s.showDebugData === "boolean"
  );
}

function loadSettings(): Settings {
  if (typeof window === "undefined") return DEFAULT_SETTINGS;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const envelope: StorageEnvelope = JSON.parse(raw);
    if (envelope.v !== STORAGE_VERSION || !isValidSettings(envelope.data)) {
      const merged = { ...DEFAULT_SETTINGS };
      let legacyTrailDistance: number | undefined;
      if (typeof envelope.data === "object" && envelope.data !== null) {
        const d = envelope.data as Record<string, unknown>;
        for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
          if (key in d && typeof d[key] === typeof DEFAULT_SETTINGS[key]) {
            (merged as Record<string, unknown>)[key] = d[key];
          }
        }
        if (typeof d.trailDistance === "number") {
          legacyTrailDistance = d.trailDistance;
        }
      }
      const version = Number.isFinite(envelope.v) ? envelope.v : 0;
      return normalizeSettings(
        migrateSettingsDefaults(merged, version, legacyTrailDistance),
      );
    }
    return normalizeSettings(
      migrateSettingsDefaults(
        { ...DEFAULT_SETTINGS, ...envelope.data },
        envelope.v,
      ),
    );
  } catch {
    // Corrupted or unreadable localStorage - fall back to defaults
    return DEFAULT_SETTINGS;
  }
}

function saveSettings(settings: Settings): void {
  if (typeof window === "undefined") return;
  try {
    const envelope: StorageEnvelope = { v: STORAGE_VERSION, data: settings };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(envelope));
  } catch {
    // localStorage may be full or unavailable (private browsing)
  }
}

type SettingsContextValue = {
  settings: Settings;
  update: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  reset: () => void;
};

const SettingsContext = createContext<SettingsContextValue | null>(null);

const subscribeNoop = () => () => {};
let settingsCache: Settings | undefined;

function getSettingsSnapshot(): Settings {
  if (!settingsCache) settingsCache = loadSettings();
  return settingsCache;
}

export function useSettings() {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error("useSettings must be used within SettingsProvider");
  return ctx;
}

export function SettingsProvider({
  children,
  overrides,
  pageDefaults,
}: {
  children: ReactNode;
  /** Settings a page fixes for itself, over the visitor's saved ones. Keep it stable. */
  overrides?: Partial<Settings>;
  /**
   * Settings a page starts with instead of the visitor's saved ones, which
   * the visitor can still change there. Those changes last the visit and
   * aren't saved, so they don't carry over to other pages. Keep it stable.
   */
  pageDefaults?: Partial<Settings>;
}) {
  const hydrated = useSyncExternalStore(
    subscribeNoop,
    getSettingsSnapshot,
    () => DEFAULT_SETTINGS,
  );

  const [override, setOverride] = useState<Settings | undefined>();
  const [page, setPage] = useState<Partial<Settings> | undefined>(pageDefaults);
  const saved = override ?? hydrated;
  const settings = useMemo(
    () =>
      overrides || page ? { ...saved, ...page, ...overrides } : saved,
    [saved, page, overrides],
  );
  const pageKeys = useMemo(
    () => new Set(Object.keys(pageDefaults ?? {})),
    [pageDefaults],
  );
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!override) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(
      () => saveSettings(override),
      WRITE_DEBOUNCE_MS,
    );
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [override]);

  const update = useCallback(
    <K extends keyof Settings>(key: K, value: Settings[K]) => {
      if (pageKeys.has(key)) {
        setPage((prev) => ({ ...prev, [key]: value }));
        return;
      }
      setOverride((prev) => {
        const base = prev ?? getSettingsSnapshot();
        return normalizeSettings({ ...base, [key]: value });
      });
    },
    [pageKeys],
  );

  const reset = useCallback(() => {
    setOverride({ ...DEFAULT_SETTINGS });
    setPage(pageDefaults);
  }, [pageDefaults]);

  return (
    <SettingsContext.Provider value={{ settings, update, reset }}>
      {children}
    </SettingsContext.Provider>
  );
}
