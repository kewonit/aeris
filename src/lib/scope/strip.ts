import { positionSourceLabel } from "@/lib/aircraft-sidebar";
import { lookupAirline } from "@/lib/airlines";
import type { FlightState } from "@/lib/opensky-types";
import { formatAltitude } from "./format";
import { typeNameForCode } from "./type-names";
import type { ScopePresetId, ScopeTarget } from "./types";

/*
 * The flight strip for the selected aircraft: what it is, how it flies,
 * and where it goes, in a strip's terse capitals. Only what the aircraft
 * broadcasts or a database knows: the altitude selected on its autopilot
 * is SEL (SFL en route), never an assigned one, and a route appears only
 * as far as it is known.
 */

export type StripRoute = { origin: string | null; destination: string | null };

export type StripModel = {
  /** Callsign, else registration, else the ICAO address. */
  name: string;
  /** The operator, when the callsign's prefix names one. */
  operator: string | null;
  /** Type, wake category, registration, squawk. */
  identity: string[];
  /** Altitude, selected altitude, ground speed, vertical speed. */
  motion: string[];
  /** "JFK → ATL", "JFK →", "→ ATL", or null when nothing is known. */
  route: string | null;
  /** Position source and the age of the newest report: "ADS-B 2S". */
  source: string;
  /** The type in words, when the registry knows it. */
  typeName: string | null;
  /** Everything that matters in one line, for a short screen. */
  compact: string;
  /** The strip as plain lines. */
  lines: string[];
};

const caps = (s: string) => s.toUpperCase();

/** Callsign, else registration, else the ICAO address: what to call the aircraft. */
export function stripName(
  target: Pick<ScopeTarget, "id" | "callsign" | "registration">,
  flight?: Pick<FlightState, "registration"> | null,
): string {
  const callsign = target.callsign?.trim();
  if (callsign) return caps(callsign);
  const registration = (target.registration ?? flight?.registration)?.trim();
  if (registration) return caps(registration);
  return caps(target.id);
}

/**
 * Feet per minute to the nearest hundred with its sign ("-1200", "+800"),
 * or "LVL" under 100 ft/min either way; null when unknown.
 */
export function formatVerticalSpeed(fpm: number | null | undefined): string | null {
  if (fpm === null || fpm === undefined || !Number.isFinite(fpm)) return null;
  const hundreds = Math.round(fpm / 100) * 100;
  if (Math.abs(fpm) < 100 || hundreds === 0) return "LVL";
  return hundreds > 0 ? `+${hundreds}` : String(hundreds);
}

/** Only the ends that are known: "JFK → ATL", "JFK →", "→ ATL", or null. */
export function formatRoute(route: StripRoute | null | undefined): string | null {
  const origin = route?.origin?.trim();
  const destination = route?.destination?.trim();
  if (origin && destination) return `${caps(origin)} → ${caps(destination)}`;
  if (origin) return `${caps(origin)} →`;
  if (destination) return `→ ${caps(destination)}`;
  return null;
}

/** "ADS-B 2S": where the position came from and how old the newest report is. */
export function formatPositionAge(target: Pick<ScopeTarget, "source" | "positionAgeMs">): string {
  const seconds = Math.max(0, Math.round(target.positionAgeMs / 1000));
  const label = positionSourceLabel(target.source ?? null);
  return label ? `${caps(label)} ${seconds}S` : `AGE ${seconds}S`;
}

/** The type by name: from the common-type table, else the feed's own description. */
export function typeNameOf(flight: FlightState | null, typeCode: string | null): string | null {
  const known = typeNameForCode(typeCode);
  if (known) return known;
  if (!flight) return null;
  const description = flight.typeDescription?.trim();
  if (description) return description;
  const parts = [flight.manufacturer, flight.model].map((p) => p?.trim()).filter(Boolean);
  return parts.length ? parts.join(" ") : null;
}

export function stripLines(
  target: ScopeTarget,
  flight: FlightState | null,
  route: StripRoute | null,
  preset: ScopePresetId,
): StripModel {
  const name = stripName(target, flight);
  const callsign = target.callsign?.trim() || null;
  const airline = lookupAirline(callsign);
  const operator = airline ? caps(airline) : null;

  const typeCode = (target.typeCode ?? flight?.typeCode)?.trim() || null;
  const registration = (target.registration ?? flight?.registration)?.trim() || null;
  const identity: string[] = [];
  if (typeCode) identity.push(caps(typeCode));
  if (target.wake) identity.push(`WTC ${target.wake}`);
  // Named by its registration already, the strip doesn't repeat it.
  if (registration && caps(registration) !== name) identity.push(caps(registration));
  if (target.squawk) identity.push(`SQ ${target.squawk}`);

  const enroute = preset === "enroute";
  const altitude = formatAltitude(target.altitudeFt);
  const motion: string[] = [`${enroute ? "AFL" : "ALT"} ${altitude}`];
  if (target.selectedAltFt !== null && Number.isFinite(target.selectedAltFt)) {
    motion.push(`${enroute ? "SFL" : "SEL"} ${formatAltitude(target.selectedAltFt)}`);
  }
  const gs = target.groundSpeedKt !== null && Number.isFinite(target.groundSpeedKt)
    ? String(Math.round(target.groundSpeedKt))
    : null;
  if (gs) motion.push(`GS ${gs}`);
  const vs = formatVerticalSpeed(target.verticalRateFpm);
  if (vs) motion.push(`VS ${vs}`);

  const routeText = formatRoute(route);
  const source = formatPositionAge(target);
  const compact = [name, typeCode ? caps(typeCode) : null, altitude, gs]
    .filter((part): part is string => Boolean(part))
    .join(" ");

  const lines = [
    [name, operator].filter(Boolean).join("  "),
    identity.join("  "),
    motion.join("  "),
    [routeText, source].filter(Boolean).join("   "),
  ].filter((line) => line.length > 0);

  return {
    name,
    operator,
    identity,
    motion,
    route: routeText,
    source,
    typeName: typeNameOf(flight, typeCode),
    compact,
    lines,
  };
}

/** The first-person view of this aircraft on the main map, around the scope's airport. */
export function fpvHref(siteIata: string, targetId: string): string {
  return `/city/${encodeURIComponent(siteIata.toLowerCase())}?fpv=${encodeURIComponent(targetId)}`;
}
