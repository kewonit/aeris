import type { FlightState } from "@/lib/opensky-types";
import type { RouteAirport } from "@/lib/route-lookup";
import type { ActivityKind } from "./activity";
import { emergencyPlainWords, sizeWords } from "./describe";
import { airlineFlightName, plainName } from "./format";
import { stripLines } from "./strip";
import type { ScopeTarget, VerticalTrend } from "./types";

/*
 * The plain view's flight panel, as words and positions: what to call the
 * aircraft, where its route is drawn, where its height sits on the scale.
 * The panel draws these; nothing here knows about the page.
 */

const grouped = (n: number) => n.toLocaleString("en-US");

function known(n: number | null | undefined): n is number {
  return n !== null && n !== undefined && Number.isFinite(n);
}

function squash(s: string): string {
  return s.replace(/\s+/g, "").toUpperCase();
}

/**
 * What a person calls the aircraft: "JetBlue 309". The panel has room for
 * an airline's whole name, so a long one is not cut to its code as it is
 * on the glass; without an airline it is named as plainName names it,
 * and with nothing at all by its address.
 */
export function panelName(t: Pick<ScopeTarget, "id" | "callsign" | "registration">): string {
  const callsign = t.callsign?.trim() || null;
  return airlineFlightName(callsign) ?? plainName(t, "long") ?? `Aircraft ${t.id.toUpperCase()}`;
}

/**
 * The callsign as broadcast ("JBU309"), when it is not already what the
 * aircraft is called on the glass or in the panel.
 */
export function panelCallsign(t: Pick<ScopeTarget, "id" | "callsign" | "registration">): string | null {
  const callsign = t.callsign?.trim().toUpperCase() || null;
  if (!callsign) return null;
  const short = plainName(t, "short");
  if (short !== null && squash(short) === callsign) return null;
  if (squash(panelName(t)) === callsign) return null;
  return callsign;
}

/** "Airbus A320, airliner": the type by name, then its size in everyday words. */
export function typeLine(
  typeName: string | null | undefined,
  t: Pick<ScopeTarget, "wake" | "rotorcraft">,
): string | null {
  const type = typeName?.trim() || null;
  const size = sizeWords(t);
  if (type && size) return `${type}, ${size}`;
  if (type) return type;
  return size ? size[0].toUpperCase() + size.slice(1) : null;
}

/* ── The route ───────────────────────────────────────────────────────── */

export type RouteEnd = {
  /** "New York", else the airport's name. */
  city: string;
  /** "JFK", else the ICAO code. */
  code: string;
  /** This end is the scope's own airport. */
  here: boolean;
};

/** Where the aircraft's mark sits on the drawn route. */
export type RouteMarkAt = "start" | "middle" | "end";

export type PanelRoute = {
  from: RouteEnd | null;
  to: RouteEnd | null;
  markAt: RouteMarkAt;
};

function routeEnd(airport: RouteAirport | null, hereIata: string, hereCity: string): RouteEnd | null {
  if (!airport) return null;
  const code = (airport.iata.trim() || airport.icao.trim()).toUpperCase();
  const here = code !== "" && code === hereIata.trim().toUpperCase();
  const city = airport.municipality.trim() || (here ? hereCity.trim() : "") || airport.name.trim() || code;
  if (!city) return null;
  return { city, code, here };
}

/**
 * The route to draw, or null when neither end is known. How far along it
 * the aircraft is, nobody here knows, so its mark never pretends to: it
 * sits by this airport's end, since an aircraft on this scope is near
 * this airport, and in the middle when neither end is here. A flight that
 * leaves and returns here is placed by what it is doing.
 */
export function panelRoute(
  origin: RouteAirport | null,
  destination: RouteAirport | null,
  hereIata: string,
  activity: ActivityKind | null,
  hereCity = "",
): PanelRoute | null {
  const from = routeEnd(origin, hereIata, hereCity);
  const to = routeEnd(destination, hereIata, hereCity);
  if (!from && !to) return null;
  const fromHere = from?.here ?? false;
  const toHere = to?.here ?? false;
  let markAt: RouteMarkAt = "middle";
  if (fromHere && toHere) {
    markAt = activity === "departing" ? "start" : activity === "arriving" ? "end" : "middle";
  } else if (fromHere) {
    markAt = "start";
  } else if (toHere) {
    markAt = "end";
  }
  return { from, to, markAt };
}

function endWords(end: RouteEnd): string {
  const code = end.code && end.code !== end.city ? ` (${end.code})` : "";
  return `${end.city}${code}${end.here ? ", this airport" : ""}`;
}

/**
 * The route in a sentence, for a screen reader, since the drawing says it
 * to everyone else: "From New York (JFK), this airport, to Atlanta (ATL)."
 */
export function routeWords(route: PanelRoute): string {
  const { from, to } = route;
  if (from && to) return `From ${endWords(from)}${from.here ? "," : ""} to ${endWords(to)}.`;
  if (from) return `From ${endWords(from)}. Destination not known.`;
  return to ? `To ${endWords(to)}. Origin not known.` : "";
}

/* ── Height and speed ────────────────────────────────────────────────── */

/** The top of the panel's height scale: above any airliner's cruise. */
export const HEIGHT_SCALE_TOP_FT = 40_000;

/** Where a height sits on the scale, 0 at sea level to 1 at the top; null when unknown. */
export function heightFraction(ft: number | null | undefined): number | null {
  if (!known(ft)) return null;
  return Math.min(1, Math.max(0, ft / HEIGHT_SCALE_TOP_FT));
}

/** "11,000": feet to the hundred, as the label on the glass gives it. Null when unknown. */
export function feetFigure(ft: number | null | undefined): string | null {
  if (!known(ft)) return null;
  return grouped(Math.max(0, Math.round(ft / 100) * 100));
}

/** "370": knots to the ten, as the label on the glass gives it. Null when unknown. */
export function knotsFigure(kt: number | null | undefined): string | null {
  if (!known(kt)) return null;
  return grouped(Math.max(0, Math.round(kt / 10) * 10));
}

export type ClimbLine = {
  verb: "Climbing" | "Descending";
  /** "1,300" feet a minute, to the hundred; null when the rate is unknown. */
  rate: string | null;
};

/**
 * Climbing or descending, and how fast, once the trend arrow on the glass
 * says so; null in level flight, so the panel and the label agree.
 */
export function climbLine(trend: VerticalTrend, rateFpm: number | null | undefined): ClimbLine | null {
  if (trend === 0) return null;
  const verb = trend > 0 ? "Climbing" : "Descending";
  if (!known(rateFpm)) return { verb, rate: null };
  const hundreds = Math.round(Math.abs(rateFpm) / 100) * 100;
  return { verb, rate: hundreds > 0 ? grouped(hundreds) : null };
}

/* ── Emergencies and the controller's codes ─────────────────────────── */

/** Said after every emergency line: most are routine, and the line should not alarm. */
export const EMERGENCY_REASSURANCE = "This is common and does not by itself mean danger.";

/**
 * The calm emergency lines, once the code has held long enough to show.
 * A hijack code gets none: a mis-set one would read as a hijacking.
 */
export function emergencyLines(
  t: Pick<ScopeTarget, "emergency">,
  shown: boolean,
): { what: string; reassurance: string } | null {
  if (!shown || !t.emergency) return null;
  const what = emergencyPlainWords(t.emergency);
  return what ? { what, reassurance: EMERGENCY_REASSURANCE } : null;
}

/**
 * The flight strip's rows, for a controller: callsign, then type, wake,
 * registration and squawk, then altitude, selected altitude, ground speed
 * and vertical speed, then where the position came from and its age.
 */
export function controllerRows(target: ScopeTarget, flight: FlightState | null): string[][] {
  const strip = stripLines(target, flight, null, "plain");
  return [[strip.name], strip.identity, strip.motion, [strip.source]].filter((row) => row.length > 0);
}
