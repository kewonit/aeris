import type { Activity, ActivityKind, ActivityCounts, QueuePlace } from "./activity";
import { airlineFlightName } from "./format";
import { compassPoint } from "./geo";
import { emergencyWords } from "./ssa";
import type { EmergencyKind, ScopeAlert, ScopeTarget } from "./types";

/*
 * The scope in plain words, for a screen reader: a canvas of moving
 * symbols says nothing to one, so the page announces how much traffic is
 * there, the aircraft picked, and each new alert. The plain view's
 * sentences come from here too.
 *
 * Every sentence is an observation. Public ADS-B carries no flight plan
 * and no reason, so nothing here says where an aircraft means to go or
 * why something happened.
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
  if (callsign) return airlineFlightName(callsign) ?? callsign;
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

const COLOUR_WORDS: Record<ActivityKind, string> = {
  arriving: "Green is landing here",
  departing: "Amber is leaving here",
  passing: "Grey is passing by, or using another airport",
};

/** What a mark's colour says, the colour named so the words carry it too. */
export function colourWords(kind: ActivityKind): string {
  return COLOUR_WORDS[kind];
}

/** What the aircraft is doing, in a word or three, for the announcement. */
function activityWords(activity: Activity): string {
  if (activity.kind === "arriving") {
    return activity.runway ? `lined up for runway ${activity.runway}` : "arriving";
  }
  if (activity.kind === "departing") return "departing";
  return activity.elsewhere ? `using ${activity.elsewhere}` : "passing";
}

/**
 * "Delta Air Lines 1234, Boeing 737-900, 4,500 feet descending, 250 knots,
 * 12 miles north-east of JFK". The type is named when the registry knows
 * it, else given as its code. Given what the aircraft is doing, that
 * follows its name: "Delta Air Lines 1234, lined up for runway 22L, …".
 */
export function describeTarget(
  target: ScopeTarget,
  airportIata: string,
  typeName?: string | null,
  activity?: Activity | null,
): string {
  const parts = [spokenName(target)];
  if (activity) parts.push(activityWords(activity));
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
 * "Airbus A321neo, 21,400 feet, descending, 427 knots, 34 miles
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
  return parts.join(", ");
}

/** 1st, 2nd, 3rd, 4th, … 11th, 12th, 13th, … 21st. */
export function ordinal(n: number): string {
  const whole = Math.round(n);
  const tens = Math.abs(whole) % 100;
  if (tens >= 11 && tens <= 13) return `${whole}th`;
  switch (Math.abs(whole) % 10) {
    case 1:
      return `${whole}st`;
    case 2:
      return `${whole}nd`;
    case 3:
      return `${whole}rd`;
    default:
      return `${whole}th`;
  }
}

/** An aircraft on the ground this close is at the airport, whose far runways can be miles from its centre. */
const ON_FIELD_NM = 4;
/** Within this, an aircraft is over the airport rather than some way from it. */
const OVER_AIRPORT_NM = 1;

function nauticalMiles(nm: number): string {
  const whole = Math.max(1, Math.round(nm));
  return `${whole} ${whole === 1 ? "nautical mile" : "nautical miles"}`;
}

function feetWords(ft: number): string {
  return `${grouped(Math.max(0, Math.round(ft / 100) * 100))} feet`;
}

function knownAltitude(target: Pick<ScopeTarget, "altitudeFt">): number | null {
  return target.altitudeFt !== null && Number.isFinite(target.altitudeFt) ? target.altitudeFt : null;
}

/** "next to land, about 2 minutes out", "3rd to land", for a lined-up arrival. */
function queueWords(place: QueuePlace): string {
  const order = place.place <= 1 ? "next to land" : `${ordinal(place.place)} to land`;
  if (place.minutes === null || !Number.isFinite(place.minutes)) return order;
  const minutes = Math.max(1, Math.round(place.minutes));
  return `${order}, about ${minutes} ${minutes === 1 ? "minute" : "minutes"} out`;
}

/**
 * One sentence on what the aircraft is doing, as seen from the ground:
 * "Lined up for runway 22L, 3rd to land, about 6 minutes out.", "Heading
 * in to JFK, 18 nautical miles to the north-east.", "Climbing away from
 * JFK, 9 nautical miles to the south.", "Passing over at 36,000 feet, 22
 * nautical miles north of JFK." Without an activity it says only where
 * the aircraft is.
 */
export function activitySentence(
  target: Pick<ScopeTarget, "altitudeFt" | "trend" | "distanceNm" | "bearingDeg">,
  activity: Activity | null | undefined,
  queuePlace: QueuePlace | null | undefined,
  airportIata: string,
): string {
  const over = target.distanceNm < OVER_AIRPORT_NM;
  const direction = compassWords(target.bearingDeg);
  const away = `${nauticalMiles(target.distanceNm)} to the ${direction}`;
  const of = `${nauticalMiles(target.distanceNm)} ${direction} of ${airportIata}`;
  const altitude = knownAltitude(target);
  const height = altitude === null ? null : feetWords(altitude);
  if (activity?.onGround && target.distanceNm < ON_FIELD_NM) return `On the ground at ${airportIata}.`;

  switch (activity?.kind) {
    case "arriving": {
      if (activity.runway) {
        const queue = queuePlace?.runway === activity.runway ? `, ${queueWords(queuePlace)}` : "";
        return `Lined up for runway ${activity.runway}${queue}.`;
      }
      return over ? `Heading in, over ${airportIata}.` : `Heading in to ${airportIata}, ${away}.`;
    }
    case "departing": {
      const verb = target.trend > 0 ? "Climbing away" : "Heading away";
      return over ? `${verb}, over ${airportIata}.` : `${verb} from ${airportIata}, ${away}.`;
    }
    case "passing":
      if (activity.elsewhere) return `Flying to or from ${activity.elsewhere}, ${of}.`;
      if (over) return height ? `Passing over ${airportIata} at ${height}.` : `Passing over ${airportIata}.`;
      return height ? `Passing over at ${height}, ${of}.` : `Passing over, ${of}.`;
    default:
      if (over) return height ? `At ${height}, over ${airportIata}.` : `Over ${airportIata}.`;
      return height ? `At ${height}, ${of}.` : `${of}.`;
  }
}

/** "6 landing, 4 leaving, 48 passing": the counts, read aloud. */
export function countsWords(counts: ActivityCounts): string {
  return `${grouped(counts.arriving)} landing, ${grouped(counts.departing)} leaving, ${grouped(counts.passing)} passing`;
}

/*
 * An emergency, said calmly and only as far as it is known: what the
 * crew or the transponder has told controllers, never why. A hijack code
 * gets nothing, since a mis-set one would otherwise be announced as a
 * hijacking.
 */
const EMERGENCY_PLAIN_WORDS: Record<EmergencyKind, string | null> = {
  emergency: "This crew has asked controllers for priority.",
  radio: "This aircraft has signalled a radio problem.",
  minFuel: "This crew has told controllers it is low on fuel.",
  medical: "This crew has reported a medical situation on board.",
  lostLink: "This aircraft has signalled a lost control link.",
  hijack: null,
};

export function emergencyPlainWords(kind: EmergencyKind): string | null {
  return EMERGENCY_PLAIN_WORDS[kind];
}

/** Statute miles in a nautical mile, and so mph in a knot. */
const MILES_PER_NMI = 1.150_779;

/** A speed in knots as miles per hour, to the nearest 5: 160 kt is about 185 mph. */
export function knotsAsMph(kt: number): number {
  return Math.round((kt * MILES_PER_NMI) / 5) * 5;
}

/** Nautical miles as statute miles: one decimal under 10, whole from there. */
export function nmiAsMiles(nmi: number): number {
  const miles = nmi * MILES_PER_NMI;
  const tenths = Math.round(miles * 10) / 10;
  return tenths < 10 ? tenths : Math.round(miles);
}

/**
 * The aircraft's size in everyday words, from its wake category: light
 * is a small plane, medium an airliner, heavy a wide-body, super the
 * A380. Null when nothing is known.
 */
export function sizeWords(target: Pick<ScopeTarget, "wake" | "rotorcraft">): string | null {
  if (target.rotorcraft) return "helicopter";
  switch (target.wake) {
    case "L":
      return "small plane";
    case "M":
      return "airliner";
    case "H":
      return "wide-body";
    case "J":
      return "superjumbo";
    default:
      return null;
  }
}

/** "143 aircraft within 40 nautical miles of JFK. Type a callsign and press Enter to select one." */
export function describeScope(count: number, rangeNm: number, airportIata: string): string {
  const range = Number.isInteger(rangeNm) ? String(rangeNm) : rangeNm.toFixed(1);
  const miles = rangeNm === 1 ? "nautical mile" : "nautical miles";
  if (count <= 0) return `No aircraft within ${range} ${miles} of ${airportIata}.`;
  return `${grouped(count)} aircraft within ${range} ${miles} of ${airportIata}. Type a callsign and press Enter to select one.`;
}

/**
 * "48 aircraft on the radar around JFK: 6 landing, 4 leaving, 38
 * passing." The plain view's summary of what is on the glass, as its counts
 * are, with no word of typing: it has no field to type into.
 */
export function describePlainScope(counts: ActivityCounts, airportIata: string): string {
  const count = counts.arriving + counts.departing + counts.passing;
  if (count <= 0) return `No aircraft on the radar around ${airportIata}.`;
  return `${grouped(count)} aircraft on the radar around ${airportIata}: ${countsWords(counts)}.`;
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
