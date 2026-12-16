import { lookupAirline, parseFlightNumber } from "@/lib/airlines";
import { compassPoint } from "./geo";
import { emergencyWords } from "./ssa";
import type { ScopeAlert, ScopeTarget } from "./types";

/*
 * The scope in plain words, for a screen reader: a canvas of moving
 * symbols says nothing to one, so the page announces how much traffic is
 * there, the aircraft picked, and each new alert.
 */

const POINT_WORDS: Record<string, string> = {
  N: "north",
  NE: "north-east",
  E: "east",
  SE: "south-east",
  S: "south",
  SW: "south-west",
  W: "west",
  NW: "north-west",
};

/** A bearing as one of eight compass points, in words. */
export function compassWords(bearingDeg: number): string {
  const point = compassPoint(bearingDeg);
  return POINT_WORDS[point] ?? point;
}

const grouped = (n: number) => Math.round(n).toLocaleString("en-US");

/**
 * What a person would call the aircraft: "Delta Air Lines 1234" when the
 * callsign's prefix names an airline, else the callsign, registration, or
 * address.
 */
export function spokenName(target: Pick<ScopeTarget, "id" | "callsign" | "registration">): string {
  const callsign = target.callsign?.trim() || null;
  if (callsign) {
    const airline = lookupAirline(callsign);
    const number = parseFlightNumber(callsign);
    return airline && number ? `${airline} ${number}` : callsign;
  }
  const registration = target.registration?.trim();
  if (registration) return registration;
  return `aircraft ${target.id.toUpperCase()}`;
}

function altitudeWords(target: ScopeTarget): string {
  if (target.altitudeFt === null || !Number.isFinite(target.altitudeFt)) return "altitude unknown";
  const feet = `${grouped(Math.round(target.altitudeFt / 100) * 100)} feet`;
  if (target.trend > 0) return `${feet} climbing`;
  if (target.trend < 0) return `${feet} descending`;
  return feet;
}

function placeWords(target: ScopeTarget, airportIata: string): string {
  const nm = Math.round(target.distanceNm);
  if (nm < 1) return `over ${airportIata}`;
  return `${nm} ${nm === 1 ? "mile" : "miles"} ${compassWords(target.bearingDeg)} of ${airportIata}`;
}

/**
 * "Delta Air Lines 1234, Boeing 737-900, 4,500 feet descending, 250 knots,
 * 12 miles north-east of JFK". The type is named when the registry knows
 * it, else given as its code.
 */
export function describeTarget(target: ScopeTarget, airportIata: string, typeName?: string | null): string {
  const parts = [spokenName(target)];
  const type = typeName?.trim() || target.typeCode?.trim();
  if (type) parts.push(type);
  parts.push(altitudeWords(target));
  if (target.groundSpeedKt !== null && Number.isFinite(target.groundSpeedKt)) {
    parts.push(`${grouped(target.groundSpeedKt)} knots`);
  }
  parts.push(placeWords(target, airportIata));
  if (target.emergency) {
    const words = emergencyWords(target.emergency);
    parts.push(target.squawk ? `squawking ${target.squawk}, ${words}` : words);
  }
  return parts.join(", ");
}

/**
 * The strip's plain line, for anyone who doesn't read the codes under it:
 * "Airbus A321neo · 21,400 feet, descending · 427 knots · 34 miles
 * north-west of JFK". The name is on the strip already.
 */
export function plainSummary(target: ScopeTarget, airportIata: string, typeName?: string | null): string {
  const parts: string[] = [];
  const type = typeName?.trim();
  if (type) parts.push(type);
  parts.push(altitudeWords(target).replace(/ (climbing|descending)$/, ", $1"));
  if (target.groundSpeedKt !== null && Number.isFinite(target.groundSpeedKt)) {
    parts.push(`${grouped(target.groundSpeedKt)} knots`);
  }
  parts.push(placeWords(target, airportIata));
  return parts.join(" · ");
}

/** "143 aircraft within 40 nautical miles of JFK. Type a callsign and press Enter to select one." */
export function describeScope(count: number, rangeNm: number, airportIata: string): string {
  const range = Number.isInteger(rangeNm) ? String(rangeNm) : rangeNm.toFixed(1);
  const miles = rangeNm === 1 ? "nautical mile" : "nautical miles";
  if (count <= 0) return `No aircraft within ${range} ${miles} of ${airportIata}.`;
  return `${grouped(count)} aircraft within ${range} ${miles} of ${airportIata}. Type a callsign and press Enter to select one.`;
}

function milesWords(nm: number): string {
  const value = nm < 10 ? nm.toFixed(1) : String(Math.round(nm));
  return `${value} ${value === "1.0" ? "mile" : "miles"}`;
}

/**
 * A predicted-proximity alert in words: who, how far apart now, and how
 * close they are predicted to come, and when.
 */
export function describeAlert(alert: ScopeAlert, targets: readonly ScopeTarget[]): string {
  const byId = new Map(targets.map((t) => [t.id, t]));
  const name = (id: string) => {
    const t = byId.get(id);
    return t ? spokenName(t) : `aircraft ${id.toUpperCase()}`;
  };
  const vertical = `${grouped(Math.round(Math.abs(alert.vertAtCpaFt) / 100) * 100)} feet`;
  const seconds = Math.max(0, Math.round(alert.cpaS));
  const when = seconds < 5 ? "now" : `in ${seconds} seconds`;
  return (
    `Conflict alert: ${name(alert.a)} and ${name(alert.b)}, ${milesWords(alert.nowNm)} apart. ` +
    `Closest ${milesWords(alert.cpaNm)} and ${vertical} ${when}.`
  );
}

/** A special condition in words: "American Airlines 12 squawking 7700, emergency." */
export function describeEmergency(target: ScopeTarget): string | null {
  if (!target.emergency) return null;
  const words = emergencyWords(target.emergency);
  return target.squawk
    ? `${spokenName(target)} squawking ${target.squawk}, ${words}.`
    : `${spokenName(target)}, ${words}.`;
}
