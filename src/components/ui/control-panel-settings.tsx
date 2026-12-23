"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { motion } from "motion/react";
import { SLIDE } from "@/lib/motion";
import {
  ArrowUpToLine,
  RotateCw,
  Route,
  Layers,
  Palette,
  Globe,
  ArrowLeftRight,
  Ruler,
  Shield,
  Eye,
  CloudRain,
  Cpu,
  ChevronRight,
  Radar,
  Radio,
} from "lucide-react";
import {
  useSettings,
  AIRSPACE_OPACITY_MIN,
  AIRSPACE_OPACITY_MAX,
  WEATHER_RADAR_OPACITY_MIN,
  WEATHER_RADAR_OPACITY_MAX,
  TRAIL_THICKNESS_MIN,
  TRAIL_THICKNESS_MAX,
  TRAIL_MINUTES_MIN,
  TRAIL_MINUTES_MAX,
  TRAIL_CEILING_FT_MIN,
  TRAIL_CEILING_FT_MAX,
  TRAIL_CEILING_FT_STEP,
  type OrbitDirection,
  type UnitSystem,
  type Settings,
} from "@/hooks/use-settings";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Slider } from "@/components/ui/slider";
import { exploreLinks } from "@/lib/explore-links";
import { formatAltitude } from "@/lib/unit-formatters";

const SHORTCUTS = [
  { key: "N", description: "North up" },
  { key: "R", description: "Reset view" },
  { key: "O", description: "Toggle orbit" },
  { key: "/", description: "Open search" },
  { key: "⌘K", description: "Open search (anywhere)" },
  { key: "F", description: "Follow aircraft" },
  { key: "V", description: "First person view" },
  { key: "?", description: "Shortcuts help" },
  { key: "A", description: "Toggle ATC panel" },
  { key: "T", description: "Toggle trails" },
  { key: "Esc", description: "Close / Deselect" },
] as const;

const ORBIT_SPEED_PRESETS = [
  { label: "Slow", value: 0.06 },
  { label: "Normal", value: 0.15 },
  { label: "Fast", value: 0.35 },
];

const ORBIT_SPEED_MIN = 0.02;
const ORBIT_SPEED_MAX = 0.5;
const ORBIT_SNAP_THRESHOLD = 0.025;
const ORBIT_DIRECTIONS: { label: string; value: OrbitDirection }[] = [
  { label: "Clockwise", value: "clockwise" },
  { label: "Counter", value: "counter-clockwise" },
];

const ALTITUDE_DISPLAY_MODES: {
  label: string;
  value: Settings["altitudeDisplayMode"];
}[] = [
  { label: "Presentation", value: "presentation" },
  { label: "Realistic", value: "realistic" },
];

const UNIT_SYSTEMS: { label: string; value: UnitSystem }[] = [
  { label: "Aviation", value: "aviation" },
  { label: "Metric", value: "metric" },
  { label: "Imperial", value: "imperial" },
];

export function SettingsContent({
  airspaceAvailable = true,
  airportIata,
}: {
  airspaceAvailable?: boolean;
  /** The airport on the map, which the pages under Explore open on. */
  airportIata: string;
}) {
  const { settings, update, reset } = useSettings();
  const explore = exploreLinks(airportIata);
  const showAirspace = airspaceAvailable && settings.showAirspace;

  return (
    <ScrollArea className="h-full">
      <div className="space-y-0.5 p-3 pt-1">
        {/* ── Explore ── */}
        <SectionHeader title="Explore" />

        <SettingLink
          icon={<Radar className="h-4 w-4" />}
          title="Radar scope"
          description={explore.scope.description}
          href={explore.scope.href}
        />
        <SettingLink
          icon={<Radio className="h-4 w-4" />}
          title="Live ATC radio"
          description={explore.radio.description}
          href={explore.radio.href}
        />

        {/* ── Camera ── */}
        <SectionHeader title="Camera" />

        <SettingRow
          icon={<RotateCw className="h-4 w-4" />}
          title="Auto-orbit"
          description="Camera rotation with higher battery and GPU usage"
          checked={settings.autoOrbit}
          onChange={(v) => update("autoOrbit", v)}
        />

        {settings.autoOrbit && (
          <>
            <OrbitSpeedSlider
              value={settings.orbitSpeed}
              onChange={(v) => update("orbitSpeed", v)}
            />
            <SegmentRow
              icon={<ArrowLeftRight className="h-4 w-4" />}
              title="Direction"
              options={ORBIT_DIRECTIONS}
              value={settings.orbitDirection}
              onChange={(v) => update("orbitDirection", v)}
            />
          </>
        )}

        {/* ── Visuals ── */}
        <SectionHeader title="Visuals" />

        <SettingRow
          icon={<Route className="h-4 w-4" />}
          title="Flight trails"
          description="Altitude-colored trails behind aircraft"
          checked={settings.showTrails}
          onChange={(v) => update("showTrails", v)}
        />
        {settings.showTrails && (
          <>
            <TrailThicknessSlider
              value={settings.trailThickness}
              onChange={(v) => update("trailThickness", v)}
            />
            <TrailLengthSlider
              value={settings.trailMinutes}
              onChange={(v) => update("trailMinutes", v)}
            />
            <SettingRow
              icon={<ArrowUpToLine className="h-4 w-4" />}
              title="Hide high trails"
              description="No trails for aircraft above a set height"
              checked={settings.hideHighTrails}
              onChange={(v) => update("hideHighTrails", v)}
            />
            {settings.hideHighTrails && (
              <TrailCeilingSlider
                value={settings.trailCeilingFt}
                unitSystem={settings.unitSystem}
                onChange={(v) => update("trailCeilingFt", v)}
              />
            )}
          </>
        )}
        <SettingRow
          icon={<Layers className="h-4 w-4" />}
          title="Ground shadows"
          description="Shadow projections on the map surface"
          checked={settings.showShadows}
          onChange={(v) => update("showShadows", v)}
        />
        <SettingRow
          icon={<Palette className="h-4 w-4" />}
          title="Altitude colors"
          description="Color aircraft and trails by altitude"
          checked={settings.showAltitudeColors}
          onChange={(v) => update("showAltitudeColors", v)}
        />
        <SegmentRow
          icon={<Eye className="h-4 w-4" />}
          title="Altitude mode"
          options={ALTITUDE_DISPLAY_MODES}
          value={settings.altitudeDisplayMode}
          onChange={(v) => update("altitudeDisplayMode", v)}
        />

        {/* ── Units ── */}
        <SectionHeader title="Units" />

        <SegmentRow
          icon={<Ruler className="h-4 w-4" />}
          title="Unit system"
          options={UNIT_SYSTEMS}
          value={settings.unitSystem}
          onChange={(v) => update("unitSystem", v)}
        />

        {/* ── Airspace ── */}
        <SectionHeader title="Airspace" />

        <SettingRow
          icon={<Shield className="h-4 w-4" />}
          title="Airspace overlay"
          description={
            airspaceAvailable
              ? "Show classified airspace boundaries (OpenAIP)"
              : "Unavailable on this deployment until OPENAIP_API_KEY is configured"
          }
          checked={showAirspace}
          onChange={(v) => update("showAirspace", v)}
          disabled={!airspaceAvailable}
          badge={airspaceAvailable ? undefined : "Setup"}
        />

        {showAirspace && (
          <AirspaceOpacitySlider
            value={settings.airspaceOpacity}
            onChange={(v) => update("airspaceOpacity", v)}
          />
        )}

        {/* ── Weather ── */}
        <SectionHeader title="Weather" />

        <SettingRow
          icon={<CloudRain className="h-4 w-4" />}
          title="Weather radar"
          description="Live precipitation radar overlay (RainViewer)"
          checked={settings.showWeatherRadar}
          onChange={(v) => update("showWeatherRadar", v)}
        />

        {settings.showWeatherRadar && (
          <WeatherRadarOpacitySlider
            value={settings.weatherRadarOpacity}
            onChange={(v) => update("weatherRadarOpacity", v)}
          />
        )}

        {/* ── Performance ── */}
        <SectionHeader title="Performance" />

        <SettingRow
          icon={<Globe className="h-4 w-4" />}
          title="Globe mode"
          description="Display earth as a 3D sphere when zoomed out"
          checked={settings.globeMode}
          onChange={(v) => update("globeMode", v)}
          badge="Beta"
        />

        {/* ── Advanced ── */}
        <SectionHeader title="Advanced" />

        <SettingRow
          icon={<Cpu className="h-4 w-4" />}
          title="Show debug data"
          description="Display raw receiver metrics and route source"
          checked={settings.showDebugData}
          onChange={(v) => update("showDebugData", v)}
        />

        <div className="mx-3 my-2 h-px bg-accent" />

        <div className="px-3 pt-2">
          <button
            type="button"
            onClick={reset}
            className="inline-flex h-8 items-center justify-center rounded-md px-3 text-label text-muted-foreground ring-1 ring-border transition-colors hover:bg-card hover:text-foreground"
          >
            Reset to defaults
          </button>
        </div>

        <div className="mx-3 my-2 h-px bg-accent" />
      </div>
    </ScrollArea>
  );
}

export function ShortcutsContent() {
  return (
    <ScrollArea className="h-full">
      <div className="p-3 pt-1">
        <div className="space-y-1">
          {SHORTCUTS.map(({ key, description }) => (
            <div
              key={key}
              className="flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-card"
            >
              <span className="text-small font-medium text-muted-foreground">
                {description}
              </span>
              <kbd className="flex h-7 min-w-7 items-center justify-center rounded-sm bg-card px-2 font-mono text-caption text-foreground ring-1 ring-border">
                {key}
              </kbd>
            </div>
          ))}
        </div>
      </div>
    </ScrollArea>
  );
}

function OrbitSpeedSlider({
  value,
  onChange,
}: {
  value: number;
  onChange: (v: number) => void;
}) {
  const activeLabel =
    ORBIT_SPEED_PRESETS.find(
      (p) => Math.abs(p.value - value) < ORBIT_SNAP_THRESHOLD,
    )?.label ?? `${value.toFixed(2)}×`;

  function handleChange(vals: number[]) {
    let raw = vals[0];
    for (const preset of ORBIT_SPEED_PRESETS) {
      if (Math.abs(raw - preset.value) < ORBIT_SNAP_THRESHOLD) {
        raw = preset.value;
        break;
      }
    }
    onChange(raw);
  }

  return (
    <div className="flex w-full items-center gap-3.5 rounded-lg px-3 py-2.5 text-left">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-card text-muted-foreground ring-1 ring-border">
        <RotateCw className="h-4 w-4" />
      </div>
      <div className="flex flex-1 min-w-0 flex-col gap-2">
        <div className="flex items-center justify-between">
          <p className="text-small font-medium text-foreground">
            Orbit speed
          </p>
          <span className="text-caption text-muted-foreground">
            {activeLabel}
          </span>
        </div>
        <div className="relative">
          <Slider
            min={ORBIT_SPEED_MIN}
            max={ORBIT_SPEED_MAX}
            step={0.01}
            value={[value]}
            onValueChange={handleChange}
            aria-label="Orbit speed"
          />
          <div className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 flex justify-between px-0.5">
            {ORBIT_SPEED_PRESETS.map((preset) => {
              const pct =
                ((preset.value - ORBIT_SPEED_MIN) /
                  (ORBIT_SPEED_MAX - ORBIT_SPEED_MIN)) *
                100;
              const isActive =
                Math.abs(preset.value - value) < ORBIT_SNAP_THRESHOLD;
              return (
                <span
                  key={preset.label}
                  className={`absolute h-1.5 w-1.5 rounded-full -translate-x-1/2 -translate-y-1/2 transition-colors ${
                    isActive ? "bg-subtle" : "bg-border"
                  }`}
                  style={{ left: `${pct}%` }}
                />
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function TrailThicknessSlider({
  value,
  onChange,
}: {
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex w-full items-center gap-3.5 rounded-lg px-3 py-2.5 text-left">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-card text-muted-foreground ring-1 ring-border">
        <Layers className="h-4 w-4" />
      </div>
      <div className="flex flex-1 min-w-0 flex-col gap-2">
        <div className="flex items-center justify-between">
          <p className="text-small font-medium text-foreground">
            Trail thickness
          </p>
          <span className="text-caption text-muted-foreground">
            {value.toFixed(1)} px
          </span>
        </div>
        <Slider
          min={TRAIL_THICKNESS_MIN}
          max={TRAIL_THICKNESS_MAX}
          step={0.1}
          value={[value]}
          onValueChange={(vals) => onChange(vals[0])}
          aria-label="Trail thickness"
        />
      </div>
    </div>
  );
}

function TrailLengthSlider({
  value,
  onChange,
}: {
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex w-full items-center gap-3.5 rounded-lg px-3 py-2.5 text-left">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-card text-muted-foreground ring-1 ring-border">
        <Route className="h-4 w-4" />
      </div>
      <div className="flex flex-1 min-w-0 flex-col gap-2">
        <div className="flex items-center justify-between">
          <p className="text-small font-medium text-foreground">
            Trail length
          </p>
          <span className="text-caption text-muted-foreground">
            {value} min
          </span>
        </div>
        <Slider
          min={TRAIL_MINUTES_MIN}
          max={TRAIL_MINUTES_MAX}
          step={1}
          value={[value]}
          onValueChange={(vals) => onChange(vals[0])}
          aria-label="Trail length"
        />
      </div>
    </div>
  );
}

function TrailCeilingSlider({
  value,
  unitSystem,
  onChange,
}: {
  value: number;
  unitSystem: UnitSystem;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex w-full items-center gap-3.5 rounded-lg px-3 py-2.5 text-left">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-card text-muted-foreground ring-1 ring-border">
        <ArrowUpToLine className="h-4 w-4" />
      </div>
      <div className="flex flex-1 min-w-0 flex-col gap-2">
        <div className="flex items-center justify-between">
          <p className="text-small font-medium text-foreground">Hide above</p>
          <span className="text-caption text-muted-foreground">
            {formatAltitude(value * 0.3048, unitSystem)}
          </span>
        </div>
        <Slider
          min={TRAIL_CEILING_FT_MIN}
          max={TRAIL_CEILING_FT_MAX}
          step={TRAIL_CEILING_FT_STEP}
          value={[value]}
          onValueChange={(vals) => onChange(vals[0])}
          aria-label="Hide trails above"
        />
      </div>
    </div>
  );
}

function AirspaceOpacitySlider({
  value,
  onChange,
}: {
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex w-full items-center gap-3.5 rounded-lg px-3 py-2.5 text-left">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-card text-muted-foreground ring-1 ring-border">
        <Eye className="h-4 w-4" />
      </div>
      <div className="flex flex-1 min-w-0 flex-col gap-2">
        <div className="flex items-center justify-between">
          <p className="text-small font-medium text-foreground">
            Airspace opacity
          </p>
          <span className="text-caption text-muted-foreground">
            {Math.round(value * 100)}%
          </span>
        </div>
        <Slider
          min={AIRSPACE_OPACITY_MIN}
          max={AIRSPACE_OPACITY_MAX}
          step={0.05}
          value={[value]}
          onValueChange={(vals) => onChange(vals[0])}
          aria-label="Airspace opacity"
        />
      </div>
    </div>
  );
}

function WeatherRadarOpacitySlider({
  value,
  onChange,
}: {
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex w-full items-center gap-3.5 rounded-lg px-3 py-2.5 text-left">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-card text-muted-foreground ring-1 ring-border">
        <CloudRain className="h-4 w-4" />
      </div>
      <div className="flex flex-1 min-w-0 flex-col gap-2">
        <div className="flex items-center justify-between">
          <p className="text-small font-medium text-foreground">
            Radar opacity
          </p>
          <span className="text-caption text-muted-foreground">
            {Math.round(value * 100)}%
          </span>
        </div>
        <Slider
          min={WEATHER_RADAR_OPACITY_MIN}
          max={WEATHER_RADAR_OPACITY_MAX}
          step={0.05}
          value={[value]}
          onValueChange={(vals) => onChange(vals[0])}
          aria-label="Weather radar opacity"
        />
      </div>
    </div>
  );
}

function SectionHeader({ title }: { title: string }) {
  return (
    <div className="flex items-center gap-2 px-3 pt-3 pb-1">
      <span className="text-micro text-subtle">
        {title}
      </span>
      <div className="h-px flex-1 bg-accent" />
    </div>
  );
}

function SettingRow({
  icon,
  title,
  description,
  checked,
  onChange,
  disabled = false,
  badge,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  badge?: string;
}) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-disabled={disabled}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      className={`flex w-full items-center gap-3.5 rounded-lg px-3 py-3 text-left transition-colors ${
        disabled
          ? "cursor-not-allowed opacity-60"
          : "hover:bg-card active:bg-card"
      }`}
    >
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-card text-muted-foreground ring-1 ring-border">
        {icon}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <p className="text-small font-medium text-foreground">{title}</p>
          {badge && (
            <span className="text-label text-tint">{badge}</span>
          )}
        </div>
        <p className="mt-0.5 text-caption leading-relaxed text-subtle">
          {description}
        </p>
      </div>
      <Toggle checked={checked} />
    </button>
  );
}

/** A row that opens another part of Aeris, laid out like the settings around it. */
function SettingLink({
  icon,
  title,
  description,
  href,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  href: string;
}) {
  return (
    <Link
      href={href}
      className="flex w-full items-center gap-3.5 rounded-lg px-3 py-3 text-left transition-colors hover:bg-card active:bg-card"
    >
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-card text-muted-foreground ring-1 ring-border">
        {icon}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-small font-medium text-foreground">{title}</p>
        <p className="mt-0.5 text-caption leading-relaxed text-subtle">
          {description}
        </p>
      </div>
      <ChevronRight className="size-4 shrink-0 text-subtle" aria-hidden="true" />
    </Link>
  );
}

function SegmentRow<T extends string | number>({
  icon,
  title,
  options,
  value,
  onChange,
}: {
  icon: ReactNode;
  title: string;
  options: { label: string; value: T }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex w-full items-center gap-3.5 rounded-lg px-3 py-2.5 text-left">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-card text-muted-foreground ring-1 ring-border">
        {icon}
      </div>
      <p className="flex-1 min-w-0 text-small font-medium text-foreground">
        {title}
      </p>
      <div
        role="radiogroup"
        aria-label={title}
        className="flex shrink-0 rounded-sm bg-card p-0.5 ring-1 ring-border"
      >
        {options.map((opt) => {
          const isActive = opt.value === value;
          return (
            <button
              key={String(opt.value)}
              role="radio"
              aria-checked={isActive}
              onClick={() => onChange(opt.value)}
              className={`relative rounded-sm px-2 py-1 text-caption font-medium transition-colors ${
                isActive
                  ? "text-foreground"
                  : "text-subtle hover:text-muted-foreground"
              }`}
            >
              {isActive && (
                <motion.div
                  layoutId={`seg-${title}`}
                  className="absolute inset-0 rounded-sm bg-accent"
                  transition={SLIDE}
                />
              )}
              <span className="relative">{opt.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Toggle({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
        checked ? "bg-tint" : "bg-border"
      }`}
    >
      <span
        className={`absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow-lift transition-transform ${
          checked ? "translate-x-4" : ""
        }`}
      />
    </span>
  );
}

export const CHANGELOG: {
  version: string;
  date: string;
  entries: { title: string; description: string }[];
}[] = [
  {
    version: "0.9.0",
    date: "Nov 16, 2026",
    entries: [
      {
        title: "Radar scope",
        description:
          "Watch any airport's traffic on a radar scope at /scope. Each aircraft is a small plane, green if it is landing there, amber if it is leaving and grey if it is only passing. Flights using the airport carry their name and height, wherever there is clear space for it. Pick any aircraft for its photo, its route and a sentence about what it is doing, and listen to the airport's controllers while you watch. Controller view shows the same traffic as a US approach scope or a European en-route display: the airport's own flights in full labels, everyone else's in short ones, arrivals listed next to land first, and the control bar a real scope has. It is public ADS-B data a few seconds behind, not radar, so it is not for navigation.",
      },
      {
        title: "Live ATC radio",
        description:
          "Aeris now has a radio at /atc: listen to air traffic control live from nearly 580 towers in 65 countries, over the live map of the traffic around each one. Pick a tower by country, from the popular ones or on a map of every tower, or press / to search. Streams start in a second or two instead of up to half a minute, on the map's ATC player too.",
      },
      {
        title: "Realistic motion",
        description:
          "Aircraft are drawn a few seconds behind the feed, on the path through their reports: they fly at their reported speed, turn as gently as real aircraft do, and climb and level off without steps. A late report no longer parks traffic in mid-air or sends it racing to catch up: it flies on, turning no faster than it could, and eases onto the new report. New aircraft move from the moment they appear, and an aircraft never flies or points backwards.",
      },
      {
        title: "A real globe",
        description:
          "With the globe on, aircraft and trails sit on the sphere at every zoom, point along their track and stay drawn when you zoom all the way out. The globe is on from the first frame, and there is no backwards step where the map hands over from the globe to the flat map.",
      },
      {
        title: "Steady trails",
        description:
          "Each trail is the path its aircraft flies, so the aircraft is always on it and turns are drawn as the arcs they were. A new position only adds to the trail and never reshapes it, and the trail stops at the aircraft and flows into its tail in one unbroken curve. Trails and aircraft have smooth edges, and trails no longer flicker where they meet.",
      },
      {
        title: "True climbs and descents",
        description:
          "Presentation heights are drawn twice as high at every height, so traffic still separates clearly by level while climbs and descents keep their true shape: an approach no longer looks like a dive, and aircraft come down onto the map instead of dropping onto it.",
      },
      {
        title: "Altitude colours for light maps",
        description:
          "Altitude colours were rebuilt so every height reads clearly on light maps as well as dark ones, and the altitude key shows exactly the colours the map draws.",
      },
      {
        title: "Your aircraft keeps its trail",
        description:
          "With flight trails off, the aircraft you open still shows where it has been. T turns trails on and off.",
      },
      {
        title: "Follow",
        description:
          "Follow aircraft, on the card or with F, keeps the aircraft in the middle of the map as it flies. Zooming and turning the map stay yours; drag or tap the map, press F again or close the card to stop. On a phone the card steps aside while you follow and comes back when you stop. First person view moves to V, and F in first person leaves the cockpit to follow the same aircraft.",
      },
      {
        title: "Every airliner its own shape",
        description:
          "Airliners are drawn as their own type: an A320, a 737-800, a 787, a 777 or an A380 each has its own model, from Flightradar24's open models, instead of one shape for every narrowbody or widebody. The models are a tenth of their old weight and only the ones in view download, so the map draws and loads faster.",
      },
      {
        title: "First person in detail",
        description:
          "In first person view the aircraft you fly is drawn in finer detail, and it holds still in front of the camera instead of flickering.",
      },
      {
        title: "Instrument Sans everywhere",
        description:
          "Aeris now shows its own typeface, Instrument Sans, on every device, as ui.edbn.me does; it had been falling back to each system's own font. Labels are in sentence case rather than capitals: the altitude key, the first person instruments and the phone card say Altitude, Speed and Heading in full, and ATC feeds say Tower, Ground and Approach.",
      },
      {
        title: "Quicker, calmer motion",
        description:
          "Menus, panels and sheets open quickly and settle without bouncing, and go a little faster than they came. Search and the shortcuts list open and close at once from the keyboard. The map's buttons give a small press instead of growing under the pointer, the controls are ready sooner after the page loads, and with reduced motion turned on in your system, panels fade in place instead of sliding or growing.",
      },
      {
        title: "Fixes",
        description:
          "The airspace and weather radar overlays load again. The airport board no longer lists aircraft passing high overhead as arrivals, or steep departures as overflights. Opening an aircraft moves the camera straight to it, and double-clicking one opens it and zooms in. In search, Enter looks up what you typed and × clears the results. The map's credits name the map and the flight feed in use, and the map meets the sidebar cleanly at its corners. Analytics loads after the map, so flights appear sooner. On the Satellite map, aircraft are drawn solid with a dark outline, so they stand out from the ground. Aeris now runs on Next.js 16.4.6, deck.gl 9.4 and MapLibre 6.20, which closes a security hole in MapLibre's handling of map credits.",
      },
    ],
  },
  {
    version: "0.8.9",
    date: "Oct 18, 2026",
    entries: [
      {
        title: "More accurate routes",
        description:
          "Routes now come first from Virtual Radar Server's community route data, updated daily, and a flight with stops shows the leg it is flying. When the aircraft's history shows its take-off, the card says when it took off and shows only a route from that airport, or the departure on its own when no source reports one. When sources disagree, it shows the route the aircraft is actually flying, never one it is flying backwards, has overflown or is too high to land at. Airports are named by the city travellers know.",
      },
      {
        title: "Realistic flight",
        description:
          "Aircraft pitch and bank as real ones do, so an ordinary approach no longer looks like a nose dive, and every model faces and banks the right way. Traffic glides at a steady speed between reports instead of surging and slowing, and turns onto each new course rather than snapping.",
      },
      {
        title: "First person view rebuilt",
        description:
          "The camera follows close behind the aircraft, looking along its track with the aircraft always in view: nearer on an approach, further back at cruise. It moves smoothly on the aircraft's own path between reports, and when reports drop out it flies on and says the signal is lost. You can drag, zoom and turn the map, and it eases back to following when you stop. Runways stand out on the approach, and however it ends, the view pulls back out to the aircraft.",
      },
      {
        title: "Steadier flight trails",
        description:
          "Trails follow each aircraft's reported positions in time order, run cleanly into the aircraft's tail in its own colour, and keep their shape as new positions arrive. A selected flight's history no longer folds back on itself or steps where it meets the live trail. Trail length is set in minutes, three by default, and high trails can be hidden.",
      },
      {
        title: "Better-proportioned aircraft",
        description:
          "Aircraft are centred on their position and sized from their wingspan on one gentle scale, so large jets no longer dwarf the map or grow as they climb. Zoomed out, they keep shrinking, so busy skies no longer turn into a carpet of aircraft. Zoomed in to an airport, they appear at their real size, and their heights stay the same as you zoom.",
      },
      {
        title: "Quicker receivers",
        description:
          "The map asks whichever receiver has been answering fastest first, and when one is slow it asks the next after about a second and takes the first answer, so a slow receiver never holds the map up. It remembers which was fast across reloads and checks the others about once a minute, so a receiver that recovers is picked up again on its own.",
      },
      {
        title: "Quick toolbar",
        description:
          "A toolbar on the left switches trails, high trails, altitude colours and exaggerated heights. Every toolbar button has a tooltip, and the sidebars scroll without shifting their content.",
      },
      {
        title: "One design system",
        description:
          "Sidebars, panels and cards share one type scale, palette and set of surfaces in light and dark, and the aircraft and airport panels follow one flight-card layout. The phone's aircraft card shows the same route and details as the sidebar.",
      },
      {
        title: "Simpler aircraft details",
        description:
          "Restored the aircraft photo header and flight summary. The sidebar names the aircraft, such as Boeing 767-332, and hides unsupported labels. The map keeps the selected aircraft centred while panels open and close.",
      },
      {
        title: "Airport cards",
        description:
          "Airport cards show how many runways the airport has, in place of the viewer's own clock, which was labelled as local time.",
      },
      {
        title: "Aircraft data trust",
        description:
          "Added aircraft provenance, selected-aircraft fusion and local registry metadata, so the details shown for an aircraft say where they came from.",
      },
      {
        title: "Open aviation data updates",
        description:
          "Added deterministic refresh and validation commands for open aircraft and registration data. Scheduled source checks can open a weekly review PR when generated data changes.",
      },
      {
        title: "Map style previews",
        description:
          "The map style picker shows a still of each style instead of CARTO's API key notice, and no longer loads preview tiles from other sites.",
      },
      {
        title: "Fixes",
        description:
          "The rotate buttons turn the map the way their labels say. The map keeps animating when the window loses focus, and polling recovers when every provider times out. The app name, GitHub star count and altitude key are back.",
      },
    ],
  },
  {
    version: "0.8.8",
    date: "Aug 23, 2026",
    entries: [
      {
        title: "airplanes.live API 2.0.0 compatibility",
        description:
          "Updated readsb response handling for the airplanes.live 2.0.0 contract, including optional timing and aircraft fields, stricter validation, stale-position filtering, and support for point-query distance and direction values.",
      },
      {
        title: "Consistent provider fallback",
        description:
          "Map polling, flight lookup, FPV monitoring, and global search now share the adsb.lol, adsb.fi, airplanes.live, and OpenSky fallback order. Provider-specific search caching and point-only sticky selection prevent one-off lookups from changing the live map source.",
      },
      {
        title: "Production provider controls",
        description:
          "airplanes.live and adsb.fi are now selectable in production through the server proxy. Access denials open the provider circuit immediately, failed requests preserve last-known aircraft, and unavailable providers are reported clearly.",
      },
      {
        title: "adsb.fi public fallback",
        description:
          "Added the adsb.fi open-data API with its v3 point-query format, one-request-per-second pacing, shared readsb parsing, provider controls, and required linked attribution for personal, non-commercial use.",
      },
      {
        title: "Immediate provider switching",
        description:
          "Changing providers now cancels the previous request and refreshes the map immediately instead of waiting for the next polling cycle. Last-known aircraft remain visible while the selected provider responds.",
      },
    ],
  },
  {
    version: "0.8.7",
    date: "Jul 18, 2026",
    entries: [
      {
        title: "Web app identity and discovery",
        description:
          "Added complete favicon and install-icon sets, expanded manifest metadata, and improved canonical city pages, structured data, sitemap output, and social previews.",
      },
    ],
  },
  {
    version: "0.8.6",
    date: "Jul 11, 2026",
    entries: [
      {
        title: "Rendering performance",
        description:
          "Removed per-frame map state updates, capped animation work at 20–30 FPS, paused inactive render loops, and made auto-orbit opt-in. In the JFK production profile, renderer CPU fell from ~173% to ~24% and the shared GPU process from ~71% to ~18%.",
      },
    ],
  },
  {
    version: "0.8.5",
    date: "Jun 24, 2026",
    entries: [
      {
        title: "React script warning cleanup",
        description:
          "Removed inline script injection from the settings panel text renderer so opening Settings, About, or Changelog no longer triggers React's client-side script tag warning.",
      },
    ],
  },
  {
    version: "0.8.4",
    date: "May 12, 2026",
    entries: [
      {
        title: "Global flight & location search",
        description:
          "New client-side search modules: `searchFlightsGlobal` searches live flights by callsign or ICAO24 hex with caching and AbortController support; `searchLocationClient` unifies local airport, featured city, and Nominatim geocode searches into a single interface. IATA↔ICAO flight query translation with lazy-loaded full-database fallback for over 8,000 airports.",
      },
      {
        title: "Route lookup & resolver with caching",
        description:
          "Server-side route resolver fetches origin/destination from flight-plan databases with caching and transient-failure handling. Legacy city query proxy for backward-compatible deep links. Security headers tests ensure proper cache-control directives.",
      },
      {
        title: "Trail settings migration & aircraft model interpolation",
        description:
          "Enhanced trail settings with new defaults and migration logic. Improved aircraft model handling and interpolation for more stable rendering across frame updates.",
      },
      {
        title: "Light Annotated map style",
        description:
          "Added new 'Light Annotated' basemap using CARTO Voyager with full label layers — a light-themed alternative to the label-less Voyager style. Perfect for users who want readable place names on a clean, bright background.",
      },
      {
        title: "Control panel contrast & readability",
        description:
          "Systematically increased text contrast ratios across all control panel tabs. Sidebar now has a subtle `bg-card/60` shade to differentiate it from the main content area. Dark mode popover background lightened from oklch(0.055) to oklch(0.07) for improved readability.",
      },
    ],
  },
  {
    version: "0.8.3",
    date: "Apr 21, 2026",
    entries: [
      {
        title: "Scoped airspace overlay + FPV follow",
        description:
          "OpenAIP airspace tiles now load only within ~2× the flight fetch radius of the active city instead of the entire globe, cutting tile bandwidth sharply. In FPV mode the bounding box follows the tracked aircraft with 0.5° grid-snap hysteresis so the source only rebuilds every ~30 NM of travel. Fixed two console errors in the airspace renderer: opacity expressions no longer break when composed with zoom interpolations, and tile URLs are now absolute so MapLibre's worker can construct requests.",
      },
      {
        title: "Weather radar: crisper tiles & scoped fetches",
        description:
          "RainViewer radar now uses nearest-neighbour sampling instead of bilinear, preserving the discrete precipitation bins and getting rid of the blurry over-zoomed smear at higher zoom levels. Tile fetches are now scoped to the same active-city / FPV bounding box as airspace (no more pulling global radar when looking at one airport), and the tile URL is absolute so MapLibre's worker no longer fails to parse it.",
      },
      {
        title: "Map overlays no longer randomly disappear",
        description:
          "Reworked the airspace and weather radar lifecycle so layers no longer get eagerly torn down on every dependency change. Adds are now atomic (remove + add inside one tick instead of straddling a React boundary), stale async sprite-load and fetch promises are cancelled with a token, and a fallback to MapLibre's `idle` event guarantees the layer comes back even when the style is briefly busy after a city tap. End result: tapping airports rapidly, swapping basemaps mid-flight, or panning during FPV mode no longer leaves the overlays stuck invisible.",
      },
      {
        title: "Airport info card with arrivals, departures, weather & photos",
        description:
          "Unified tabbed airport card replaces the separate board/info panes on both desktop and mobile. Arrivals and departures tiles, current METAR plus TAF forecast via a new NOAA proxy, runway layout, ATC frequencies, and a Wikipedia photo banner via a new Wikimedia-compliant proxy. Full-database IATA↔ICAO fallback for airports that aren't in the curated LiveATC list, with lazy-loaded and cached lookup tables. 3D building extrusions added to the map on style load.",
      },
      {
        title: "Configurable unit system",
        description:
          "New Unit system setting with Aviation (ft, kts, fpm, NM, °C, hPa), Metric (m, km/h, m/s, km, °C, hPa), and Imperial (ft, mph, fpm, mi, °F, inHg) modes, persisted across sessions. Unit conversions and formatting centralised in shared helpers; flight card, mobile toast, search chips, airport board, FPV HUD, altitude legend, weather card, and vertical profile all respect the selected system. Internal thresholds unchanged - this is a display-layer toggle only.",
      },
    ],
  },
  {
    version: "0.8.2",
    date: "Apr 12, 2026",
    entries: [
      {
        title: "Route accuracy & React 19 fixes",
        description:
          "Origin/destination now prioritises flight-plan database lookups over heuristic trace matching, fixing incorrect airport assignments. Eliminated fallback airports at 0°/0° when hexdb lookups fail. Replaced next-themes with @wrksz/themes to resolve React 19 script-tag rendering warning. Fixed fullscreen button hydration mismatch. Updated Next.js to 16.2.3.",
      },
    ],
  },
  {
    version: "0.8.1",
    date: "Apr 13, 2026",
    entries: [
      {
        title: "Geolocation & fullscreen controls",
        description:
          "New 'Fly to Me' button uses browser geolocation to center the map on your current location. Fullscreen toggle button for distraction-free viewing. Both controls added to the camera control panel.",
      },
      {
        title: "Aircraft type & registration display",
        description:
          "Flight cards now show the specific aircraft type description (e.g. 'AIRBUS A-320') when available from ADS-B data, instead of the generic category hint. Registration numbers displayed with ICAO type codes on both desktop and mobile views.",
      },
    ],
  },
  {
    version: "0.8.0",
    date: "Apr 12, 2026",
    entries: [
      {
        title: "Trail system v2 - rendering, geometry & data pipeline",
        description:
          "Complete trail overhaul: server trace service with multi-provider fallback, sealed-segment display geometry that keeps the fixed trail body stable across live appends, cusp and backtrack removal, needle-kink filtering, and holding-pattern preservation. Connector rendering follows the recent tail arc. Live trail retention raised beyond 120 points. Altitude-aware color caching, opacity fading, and zoom-linked elevation smoothing.",
      },
      {
        title: "Route detection, aircraft photos & metadata",
        description:
          "New route detection system identifies departure airports from trail data. hexdb API integration provides aircraft metadata (type, registration, owner). Aircraft photo fetching with negative-cache backoff. Improved flight card and mobile toast UI.",
      },
      {
        title: "Altitude calibration and trace fallback hardening",
        description:
          "Refined altitude presentation so realistic mode recovers to full height sooner at operational zoom levels, while presentation mode maintains a clearer vertical lift. Reduced 3D aircraft model size with zoom-compensated scaling for more balanced on-map proportions. Browser-direct readsb trace fetching now treats malformed JSON responses as provider failures and falls back to the next candidate URL instead of aborting the request.",
      },
    ],
  },
  {
    version: "0.7.0",
    date: "Mar 29, 2026",
    entries: [
      {
        title: "Weather radar & airspace overlays",
        description:
          "Live precipitation radar from RainViewer with adjustable opacity. Classified airspace boundaries from OpenAIP with thermal hotspot indicators for glider and paraglider activity. ATC audio spectrum visualizer and airport board hook for departure/arrival data.",
      },
      {
        title: "UI theming overhaul",
        description:
          "Refactored color schemes across FPV HUD, hero banner, keyboard shortcuts, mobile toast, provider panel, scroll area, and slider to use foreground/background theme variables for consistent dark mode support. Improved readability and accessibility throughout.",
      },
      {
        title: "Flight data parsing & trail quality",
        description:
          "Extended FlightState with avionics data (IAS, TAS, Mach, roll, track rate, magnetic heading) and navigation intent fields. Improved GPS outlier filtering and loop cleaning in trail history. Last-leg trimming and nearest airport search for better route context.",
      },
    ],
  },
  {
    version: "0.6.2",
    date: "Mar 25, 2026",
    entries: [
      {
        title: "SEO & discoverability",
        description:
          "Added robots.txt, XML sitemap, and web app manifest. OpenGraph and Twitter card images generated server-side. Custom 404 page. Enhanced metadata across all routes for better search engine indexing.",
      },
    ],
  },
  {
    version: "0.6.1",
    date: "Mar 24, 2026",
    entries: [
      {
        title: "635 ATC feeds worldwide",
        description:
          "Expanded the static ATC feed database from a handful of airports to 635 across all continents with verified LiveATC mount points. Coverage now spans North America, Europe, Asia-Pacific, South America, Africa, and the Middle East.",
      },
    ],
  },
  {
    version: "0.6.0",
    date: "Mar 22, 2026",
    entries: [
      {
        title: "3D aircraft models & smoother trails",
        description:
          "14 distinct 3D aircraft silhouettes assigned by ADS-B category and ICAO type code - from wide-bodies to helicopters. Models hosted on Cloudinary CDN with lazy loading and prefetch. Trail smoothing overhauled: 5-pass kernel filter, tighter corner rounding (15\u00B0), denser Catmull\u2013Rom splines, and wider junction blending between historical and live data. Aircraft rendered 12% smaller for better proportions.",
      },
      {
        title: "Multi-source flight data & circuit breaker",
        description:
          "Switched from OpenSky-only to a 2-tier fallback: adsb.lol \u2192 OpenSky (airplanes.live available via override). Each provider has its own parser normalising into a shared FlightState format. Circuit breaker tracks failures per provider and temporarily disables broken ones. Empty-response guard prevents data wipe-outs during transient failures, and an immediate re-fetch fires on network reconnect.",
      },
      {
        title: "ATC feed lookup & GPU memory monitor",
        description:
          "New ATC lookup module \u2014 converts IATA to ICAO codes, finds nearby feeds by geographic proximity, and looks up feeds by airport or centre code. GPU memory monitor tracks WebGL resource allocations (textures, buffers, framebuffers) for debugging resource leaks.",
      },
      {
        title: "Reliability & polish",
        description:
          "Serialised rate limiting in the flight API client. Logo cache with size limits and eviction. Registration country lookup via pre-built O(1) maps. Keyboard shortcuts focus trapping fix. SessionStorage guard for incognito mode. Airspace display toggle in map attribution.",
      },
      {
        title: "Flight API client refactor",
        description:
          "New flight-api-client, flight-api-parsing, and flight-api-types modules. useFlights refactored to use the multi-source client \u2014 removed legacy credit management. useFlightMonitors switched to hex-based lookups.",
      },
      {
        title: "Code review fixes",
        description:
          "Fixed GPU memory monitor (duplicate WebGL enum cases, wrong byte sizes). Selection pulse halos now match aircraft height at all zoom levels. ATC stream properly cancels upstream on timeout. Airspace tile rate-limiter enforces spacing for queued requests. Photo fetch errors now surface to the UI. Spline cache clearing moved from useMemo to useEffect for React strict mode safety.",
      },
    ],
  },
  {
    version: "0.5.0",
    date: "Mar 10, 2026",
    entries: [
      {
        title: "Globe mode & aircraft photos",
        description:
          "Zoom out to see the entire earth as a 3D sphere with altitude-colored dots for every flight. Trails are now interpolated with centripetal Catmull\u2013Rom splines \u2014 a C\u00B9-continuous piecewise cubic that passes through every waypoint without overshooting, using \u03B1\u2009=\u20090.5 parameterization for natural curvature. Dark terrain, aircraft photo banners in flight cards, and a hard dot-to-flight cutover with zero overlap. Globe mode is in beta \u2014 find it in Settings.",
      },
    ],
  },
  {
    version: "0.4.1",
    date: "Feb 22, 2026",
    entries: [
      {
        title: "Flight history tracking",
        description:
          "Full trail rendering for every tracked flight. Airline logo caching so they actually load.",
      },
    ],
  },
  {
    version: "0.4.0",
    date: "Feb 21, 2026",
    entries: [
      {
        title: "First person view",
        description:
          "FPV mode \u2014 pick any plane and ride along with a HUD. Also added flight search by callsign.",
      },
    ],
  },
  {
    version: "0.3.0",
    date: "Feb 17, 2026",
    entries: [
      {
        title: "Airline logos & attribution",
        description:
          "Proper logos for airlines, and attribution for OSM, OpenSky, CARTO, Esri, and everyone whose data makes this work.",
      },
    ],
  },
  {
    version: "0.2.0",
    date: "Feb 15, 2026",
    entries: [
      {
        title: "9,000+ airports",
        description:
          "Went from a handful of cities to every airport we could find. Copilot helped build the dataset. Added keyboard shortcuts and click-to-select.",
      },
    ],
  },
  {
    version: "0.1.0",
    date: "Feb 14, 2026",
    entries: [
      {
        title: "Day one",
        description:
          "Basic map, flight cards, trail rendering, orbit camera. Spent most of the day fighting Vercel timeouts and OpenSky IP blocks before realizing the API just supports CORS.",
      },
    ],
  },
];

export function AboutContent() {
  return (
    <ScrollArea className="h-full">
      <div className="flex flex-col gap-5 p-5 pt-3">
        <h3 className="text-value font-medium text-foreground">
          Aeris
        </h3>

        <div className="space-y-3 text-small leading-relaxed text-muted-foreground">
          <p>
            Live flight tracking in 3D. The planes you see are real. Position
            data comes from adsb.lol, adsb.fi, airplanes.live, and OpenSky
            Network, updated every few seconds via ADS-B receivers people run
            on their roofs worldwide.
          </p>
          <p>
            You can search through 9,000+ airports, jump into first-person view
            to ride along with any plane, or just leave it on a screen and watch
            things move. Trails change color with altitude so you can tell
            who&apos;s cruising at 35,000ft and who&apos;s on approach.
          </p>
          <p>
            To hear them, the{" "}
            <Link href="/atc" className="text-muted-foreground underline decoration-foreground/20 underline-offset-2 hover:text-foreground transition-colors">
              Live ATC radio
            </Link>{" "}
            plays air traffic control from towers around the world over the
            traffic around them, and the{" "}
            <Link href="/scope" className="text-muted-foreground underline decoration-foreground/20 underline-offset-2 hover:text-foreground transition-colors">
              radar scope
            </Link>{" "}
            shows any airport&apos;s traffic on a live radar scope.
          </p>
        </div>

        <div className="h-px w-full bg-accent" />

        <p className="text-label leading-relaxed text-subtle">
          OpenSky Network data: Matthias Schäfer, Martin Strohmeier, Vincent
          Lenders, Ivan Martinovic and Matthias Wilhelm,{" "}
          <a
            href="https://doi.org/10.1109/IPSN.2014.6846743"
            target="_blank"
            rel="noopener noreferrer"
            className="text-muted-foreground underline decoration-foreground/20 underline-offset-2 hover:text-foreground transition-colors"
          >
            “Bringing up OpenSky: A large-scale ADS-B sensor network for
            research”
          </a>
          , ACM/IEEE IPSN, April 2014.
        </p>

        <p className="text-label leading-relaxed text-subtle">
          Built by a human, not just LLMs.{" "}
          <a
            href="https://github.com/kewonit"
            target="_blank"
            rel="noopener noreferrer"
            className="text-muted-foreground underline decoration-foreground/20 underline-offset-2 hover:text-foreground transition-colors"
          >
            kewonit
          </a>
          . Open to internships —{" "}
          <a
            href="mailto:kew@edbn.me"
            className="text-muted-foreground underline decoration-foreground/20 underline-offset-2 hover:text-foreground transition-colors"
          >
            kew@edbn.me
          </a>
        </p>
        <p className="text-label leading-relaxed text-subtle">
          Source is on{" "}
          <a
            href="https://github.com/kewonit/aeris"
            target="_blank"
            rel="noopener noreferrer"
            className="text-muted-foreground underline decoration-foreground/20 underline-offset-2 hover:text-foreground transition-colors"
          >
            GitHub
          </a>
          . Got a question or just wanna say hi?{" "}
          <a
            href="mailto:aeris@edbn.me"
            className="text-muted-foreground underline decoration-foreground/20 underline-offset-2 hover:text-foreground transition-colors"
          >
            aeris@edbn.me
          </a>
        </p>
      </div>
    </ScrollArea>
  );
}

export function ChangelogContent() {
  return (
    <ScrollArea className="h-full">
      <div className="flex flex-col gap-5 py-5 pl-5 pr-10 pt-3">
        {CHANGELOG.map((release, i) => (
          <div key={release.version}>
            {i > 0 && <div className="mb-5 h-px w-full bg-accent" />}
            <div className="mb-3 flex items-baseline gap-2">
              <span className="text-small font-medium text-foreground">
                v{release.version}
              </span>
              <span className="text-caption text-subtle">
                {release.date}
              </span>
            </div>
            <div className="flex flex-col gap-3 pl-0.5">
              {release.entries.map((entry, j) => (
                <div key={j} className="min-w-0">
                  <p className="text-small font-medium text-foreground">
                    {entry.title}
                  </p>
                  <p className="mt-0.5 text-label leading-relaxed text-muted-foreground text-justify">
                    {entry.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </ScrollArea>
  );
}
