import { lookupAirline, lookupAirlineIata, parseFlightNumber } from "@/lib/airlines";
import type { Activity } from "./activity";
import type {
  BlockLevel,
  BlockSegment,
  DataBlock,
  EmergencyKind,
  ScopeColorKey,
  ScopePresetId,
  ScopeTarget,
  VerticalTrend,
} from "./types";
import { terminalWakeSuffix } from "./wake";

/*
 * Data blocks: the text beside each target, in the three looks.
 *
 * A controller's screen is quiet because it letters in full only the
 * traffic that is theirs. The scope plays the controllers of one airport,
 * so the aircraft landing at and leaving it are its own, and the rest are
 * other people's: drawn, but shortened.
 *
 * Terminal follows STARS (vNAS CRC and vice reproductions; FAA figure
 * TC-TN-10/04). Its own aircraft have a white full block: callsign, then
 * altitude in hundreds of feet and speed in tens of knots, which give way
 * for a second in three to the runway and the type. Anyone else's is a
 * green partial block, altitude and speed alone, and a VFR aircraft's a
 * limited one, altitude alone. Alerts go on a line above.
 *
 * En route follows the EUROCONTROL reference label (EEC Report 292):
 * callsign, level with trend arrow, then speed, wake and type for its own
 * traffic, and callsign over level in grey for the rest.
 *
 * The plain look is for someone who has never seen a scope: the flight
 * as a passenger would name it, over its height and speed in full units.
 * Nothing in it flips, blinks or needs decoding.
 *
 * Only what ADS-B carries is shown. There is no assigned altitude, no
 * destination, no scratchpad; the altitude the crew selected on the
 * autopilot is marked S, never A, which would read as an ATC clearance.
 */

export type FormatContext = {
  preset: ScopePresetId;
  selected: boolean;
  nowMs: number;
  reducedMotion: boolean;
  /** This target's conflict alert: none, unacknowledged, or acknowledged. */
  alert: "none" | "active" | "acked";
  /** The target's emergency has been acknowledged, so its label stops blinking. */
  emergencyAcked?: boolean;
  /** Which of the airport's controllers has it; null for traffic that is not the airport's. */
  role?: ControllerRole | null;
  /** The runway it is lined up to land on, for the terminal block's scratchpad. */
  runway?: string | null;
  /** Under the pointer: its block is written out in full. */
  hovered?: boolean;
};

/**
 * The letter on an aircraft the scope's own controllers have: A for
 * approach, bringing it in to land, D for departure, taking it away.
 */
export type ControllerRole = "A" | "D";

export function controllerRole(activity: Pick<Activity, "kind"> | null | undefined): ControllerRole | null {
  if (activity?.kind === "arriving") return "A";
  return activity?.kind === "departing" ? "D" : null;
}

/** The position symbol over a terminal target: whose it is, V for VFR, or an asterisk. */
export function positionSymbol(t: Pick<ScopeTarget, "vfr">, role: ControllerRole | null): string {
  return role ?? (t.vfr ? "V" : "*");
}

/**
 * Trend arrows come on at this rate and go off below the lower one, so a
 * level-off does not flicker. A display choice: no ATC system's threshold
 * is published (Garmin traffic displays use 500 ft/min).
 */
export const TREND_ON_FPM = 500;
export const TREND_OFF_FPM = 200;

/** STARS time-share: altitude and speed for 2 s, then runway and type for 1 s (vice's default rhythm). */
export const TIME_SHARE_PERIOD_MS = 3_000;
const TIME_SHARE_SPEED_MS = 2_000;
/** Blinking text: on for 500 ms, off for 500 ms, as vice draws it. */
const BLINK_PERIOD_MS = 1_000;

/** En route, a selected level this far from the actual one is worth showing. */
export const SELECTED_LEVEL_MIN_DIFF_FT = 300;

const TERMINAL_ACID_CHARS = 7;
const ENROUTE_ACID_CHARS = 8;
const TYPE_CHARS = 4;

export const TREND_UP = "↑";
export const TREND_DOWN = "↓";

/** STARS special-purpose-code labels. */
const STARS_EMERGENCY_LABELS: Record<EmergencyKind, string> = {
  hijack: "HJ",
  radio: "RF",
  emergency: "EM",
  lostLink: "LL",
  minFuel: "MF",
  medical: "ME",
};

// The plain label prints none of these; it borrows the terminal's so that
// anything else asking for a code still gets one.
const EMERGENCY_LABELS: Record<ScopePresetId, Record<EmergencyKind, string>> = {
  plain: STARS_EMERGENCY_LABELS,
  terminal: STARS_EMERGENCY_LABELS,
  // TopSky's emergency field for the squawks; the rest as terminal.
  enroute: {
    hijack: "HI",
    radio: "CF",
    emergency: "EM",
    lostLink: "LL",
    minFuel: "MF",
    medical: "ME",
  },
};

const CONFLICT_LABELS: Record<ScopePresetId, string> = {
  plain: "CA",
  terminal: "CA",
  enroute: "STCA",
};

/** Declared by the crew, not a squawk: shown in caution yellow, steady. */
const CAUTION_KINDS: ReadonlySet<EmergencyKind> = new Set(["minFuel", "medical"]);

function positiveModulo(value: number, period: number): number {
  return ((value % period) + period) % period;
}

export function timeSharePhase(nowMs: number): 0 | 1 {
  return positiveModulo(nowMs, TIME_SHARE_PERIOD_MS) < TIME_SHARE_SPEED_MS
    ? 0
    : 1;
}

export function blinkOn(nowMs: number): boolean {
  return positiveModulo(nowMs, BLINK_PERIOD_MS) < BLINK_PERIOD_MS / 2;
}

/**
 * How far pressure altitude reads above true altitude at a QNH, in feet:
 * the ISA pressure-altitude equation. About +281 ft at 1003 hPa and
 * -454 ft at 1030 hPa. A terminal scope takes it off what aircraft
 * broadcast (controllerTargets); elsewhere they read as broadcast.
 */
export function pressureCorrectionFt(qnhHpa: number): number {
  return 145_366.45 * (1 - Math.pow(qnhHpa / 1013.25, 0.190284));
}

/** Hundreds of feet as three digits: "045"; below zero "N02"; unknown "XXX". */
export function formatAltitude(ft: number | null): string {
  if (ft === null || !Number.isFinite(ft)) return "XXX";
  const hundreds = Math.round(ft / 100);
  if (hundreds < 0) return `N${String(Math.min(-hundreds, 99)).padStart(2, "0")}`;
  return String(Math.min(hundreds, 999)).padStart(3, "0");
}

/** Ground speed in tens of knots as two digits: 254 kt → "25"; unknown, two spaces. */
export function formatSpeedTens(kt: number | null): string {
  if (kt === null || !Number.isFinite(kt)) return "  ";
  const tens = Math.max(0, Math.min(99, Math.round(kt / 10)));
  return String(tens).padStart(2, "0");
}

/** Climb or descent arrow with hysteresis: on at 500 ft/min, off below 200. */
export function nextTrend(
  prev: VerticalTrend,
  rateFpm: number | null,
): VerticalTrend {
  if (rateFpm === null || !Number.isFinite(rateFpm)) return 0;
  if (rateFpm >= TREND_ON_FPM) return 1;
  if (rateFpm <= -TREND_ON_FPM) return -1;
  if (prev === 1 && rateFpm >= TREND_OFF_FPM) return 1;
  if (prev === -1 && rateFpm <= -TREND_OFF_FPM) return -1;
  return 0;
}

function trendChar(trend: VerticalTrend): string {
  return trend === 1 ? TREND_UP : trend === -1 ? TREND_DOWN : " ";
}

/**
 * The emergency a target declares: by squawk first, then by the ADS-B
 * emergency status, which also carries minimum fuel and medical flights.
 * 7777 (military intercept) is not an aircraft's emergency.
 */
export function emergencyKind(
  squawk: string | null,
  status: string | null | undefined,
): EmergencyKind | null {
  switch (squawk?.trim()) {
    case "7500":
      return "hijack";
    case "7600":
    case "7601":
      return "radio";
    case "7700":
      return "emergency";
    case "7400":
      return "lostLink";
  }
  switch (status?.trim().toLowerCase()) {
    case "unlawful":
      return "hijack";
    case "nordo":
      return "radio";
    case "general":
    case "downed":
      return "emergency";
    case "minfuel":
      return "minFuel";
    case "lifeguard":
      return "medical";
    default:
      return null;
  }
}

export function emergencyLabel(
  kind: EmergencyKind,
  preset: ScopePresetId,
): string {
  return EMERGENCY_LABELS[preset][kind];
}

/**
 * Which block a target gets: none when the altitude filter hides it, full
 * when selected, standard for the scope's own traffic and whatever is
 * under the pointer, partial for anyone else's, and limited without a
 * callsign or for a VFR aircraft, which no controller here has.
 */
export function blockLevel(
  t: ScopeTarget,
  selected: boolean,
  role: ControllerRole | null = null,
  hovered = false,
): BlockLevel | null {
  if (t.filtered && !selected && !hovered) return null;
  if (selected) return "full";
  if (!t.callsign) return "limited";
  if (role !== null || hovered) return "standard";
  return t.vfr ? "limited" : "partial";
}

type Line = BlockSegment[];

function seg(text: string, color: ScopeColorKey, blink = false): BlockSegment {
  return blink ? { text, color, blink: true } : { text, color };
}

/** Line 0: the emergency label, then the conflict alert, if any. */
function alertLine(t: ScopeTarget, ctx: FormatContext): Line | null {
  const line: Line = [];
  if (t.emergency) {
    const caution = CAUTION_KINDS.has(t.emergency);
    line.push(
      seg(
        emergencyLabel(t.emergency, ctx.preset),
        caution ? "caution" : "alert",
        !caution && !ctx.emergencyAcked,
      ),
    );
  }
  if (ctx.alert !== "none") {
    if (line.length > 0) line.push(seg(" ", "alert"));
    line.push(seg(CONFLICT_LABELS[ctx.preset], "alert", ctx.alert === "active"));
  }
  return line.length > 0 ? line : null;
}

/**
 * Terminal: cyan for the selected block, white for the scope's own, green
 * for the rest. En route: a white plaque for the selected one, the label
 * colour for its own and grey for the rest.
 */
function bodyColor(t: ScopeTarget, ctx: FormatContext): ScopeColorKey {
  if (ctx.preset === "terminal") {
    if (ctx.selected) return "highlight";
    if (ctx.role) return "dataSelected";
    return t.status === "coast" ? "dataDim" : "data";
  }
  if (ctx.selected) return "dataSelected";
  if (t.status === "coast") return "dataDim";
  return ctx.role || ctx.hovered ? "data" : "dataDim";
}

function acid(callsign: string, chars: number): string {
  return callsign.trim().slice(0, chars);
}

function typeField(t: ScopeTarget): string | null {
  const type = t.typeCode?.trim().toUpperCase().slice(0, TYPE_CHARS);
  return type ? type : null;
}

/** The squawk, or the ICAO address when no code is received. */
function beaconOrAddress(t: ScopeTarget): string {
  return t.squawk ?? t.id.toUpperCase();
}

/** The width of the terminal's second field: "28 H" and "B772" alike. */
const TERMINAL_FIELD_CHARS = 4;

function terminalLines(t: ScopeTarget, level: BlockLevel, ctx: FormatContext, alerting: boolean): Line[] {
  const color = bodyColor(t, ctx);
  const coast = t.status === "coast";
  const altitude = formatAltitude(t.altitudeFt);
  const ident = t.ident ? seg(" ID", color, true) : null;
  const speed = coast ? "CST" : formatSpeedTens(t.groundSpeedKt);

  // Someone else's: altitude and speed. VFR: altitude alone.
  if (level === "partial" || (level === "limited" && t.callsign)) {
    const only = level === "partial" ? `${altitude}  ${speed}`.trimEnd() : altitude;
    return [ident ? [seg(only, color), ident] : [seg(only, color)]];
  }

  // With neither a name nor a code there is only the height to give.
  if (level === "limited" && !t.squawk) return [ident ? [seg(altitude, color), ident] : [seg(altitude, color)]];

  const first = t.callsign ? acid(t.callsign, TERMINAL_ACID_CHARS) : beaconOrAddress(t);
  const lines: Line[] = [ident ? [seg(first, color), ident] : [seg(first, color)]];
  if (level === "limited") {
    // Beacon code over altitude, as an unassociated STARS track.
    lines.push([seg(altitude, color)]);
    return lines;
  }

  const suffix = terminalWakeSuffix(t);
  const right = coast ? speed : `${speed}${suffix ? ` ${suffix}` : ""}`;
  const type = typeField(t);
  const timeShares = !coast && !alerting && !ctx.reducedMotion && (type !== null || Boolean(ctx.runway));
  if (!timeShares) {
    lines.push([seg(`${altitude}  ${right}`.trimEnd(), color)]);
    return lines;
  }
  // Both halves padded alike, so the block keeps its width as it cycles.
  const fields =
    timeSharePhase(ctx.nowMs) === 0
      ? [altitude, right]
      : [(ctx.runway ?? altitude).slice(0, 3).padEnd(3), type ?? right];
  lines.push([seg(`${fields[0]}  ${fields[1].padEnd(TERMINAL_FIELD_CHARS)}`, color)]);
  return lines;
}

function enrouteLines(t: ScopeTarget, level: BlockLevel, ctx: FormatContext): Line[] {
  const color = bodyColor(t, ctx);
  const coast = t.status === "coast";
  const altitude = `${formatAltitude(t.altitudeFt)} ${trendChar(t.trend)}`;
  const name = t.callsign ? acid(t.callsign, ENROUTE_ACID_CHARS) : beaconOrAddress(t);
  const lines: Line[] = [[seg(name, color)]];

  if (level === "limited" || level === "partial") {
    lines.push([seg(altitude.trimEnd(), color)]);
    return lines;
  }

  // The selected level only where it says something: the aircraft is
  // climbing or descending to it, not sitting on it.
  const showSelected =
    t.selectedAltFt !== null &&
    t.altitudeFt !== null &&
    Math.abs(t.selectedAltFt - t.altitudeFt) >= SELECTED_LEVEL_MIN_DIFF_FT;
  const second = showSelected
    ? `${altitude} ${formatAltitude(t.selectedAltFt)}`
    : altitude;
  lines.push([seg(second.trimEnd(), color)]);

  const speed = coast
    ? "CST"
    : formatSpeedTens(t.groundSpeedKt) + (t.wake ?? " ");
  const type = typeField(t);
  lines.push([seg((type ? `${speed} ${type}` : speed).trimEnd(), color)]);

  if (level === "full" && t.squawk !== null) {
    // Without a callsign the squawk is already on top: add the address.
    lines.push([seg(t.callsign ? t.squawk : t.id.toUpperCase(), color)]);
  }
  return lines;
}

/**
 * Past this many characters an airline's name gives way to its code: a
 * label that long would reach across a phone's glass.
 */
export const PLAIN_NAME_MAX_CHARS = 20;

/**
 * The name people use for an airline whose full one is long: the board
 * and the gate say "Delta 1523", not "Delta Air Lines 1523". Only names
 * nobody would mistake for another airline or a place.
 */
const SPOKEN_AIRLINE: Readonly<Record<string, string>> = {
  "American Airlines": "American",
  "Delta Air Lines": "Delta",
  "United Airlines": "United",
  "Southwest Airlines": "Southwest",
  "Alaska Airlines": "Alaska",
  "Spirit Airlines": "Spirit",
  "Frontier Airlines": "Frontier",
  "Hawaiian Airlines": "Hawaiian",
  "Republic Airways": "Republic",
  "SkyWest Airlines": "SkyWest",
  "Sun Country Airlines": "Sun Country",
  "Breeze Airways": "Breeze",
  "Porter Airlines": "Porter",
  "Turkish Airlines": "Turkish",
  "Qatar Airways": "Qatar",
  "Etihad Airways": "Etihad",
  "Ethiopian Airlines": "Ethiopian",
  "Singapore Airlines": "Singapore",
  "Swiss Int'l Air Lines": "Swiss",
  "Austrian Airlines": "Austrian",
  "Brussels Airlines": "Brussels",
  "Scandinavian Airlines": "SAS",
  "All Nippon Airways": "ANA",
  "FedEx Express": "FedEx",
  "UPS Airlines": "UPS",
  "Aerolíneas Argentinas": "Aerolíneas",
  "Garuda Indonesia": "Garuda",
  "Lufthansa CityLine": "CityLine",
  "Norwegian Air Int'l": "Norwegian",
  "Norwegian Air Shuttle": "Norwegian",
  "Norwegian Air Sweden": "Norwegian",
  "TAP Air Portugal": "TAP",
};

/**
 * "Delta Air Lines 1234": the airline the callsign's prefix names, and
 * its flight number. Null when either is unknown.
 */
export function airlineFlightName(callsign: string | null): string | null {
  const airline = lookupAirline(callsign);
  const number = parseFlightNumber(callsign);
  return airline && number ? `${airline} ${number}` : null;
}

/**
 * The aircraft as a passenger would name it: the airline as people say it
 * and the flight as it is called on the radio ("JetBlue 309", "easyJet
 * 92AG"). A long one drops its "Airlines", and one still too long for a
 * label gives way to the code on a boarding pass. With no airline it is the callsign as broadcast, with
 * no callsign the registration, and with neither, nothing.
 */
export function plainName(t: Pick<ScopeTarget, "callsign" | "registration">): string | null {
  const callsign = t.callsign?.trim().toUpperCase() || null;
  if (!callsign) return t.registration?.trim() || null;
  const airline = lookupAirline(callsign);
  const flight = callsign.slice(3).replace(/^0+(?=.)/, "");
  if (!airline || !/^\d[0-9A-Z]{0,3}$/.test(flight)) return callsign;
  const spoken = SPOKEN_AIRLINE[airline] ?? airline;
  for (const short of [spoken, spoken.replace(/ (Airlines|Airways)$/, "")]) {
    const name = `${short} ${flight}`;
    if (name.length <= PLAIN_NAME_MAX_CHARS) return name;
  }
  const iata = lookupAirlineIata(callsign);
  // Only a numeric flight number is the one on the ticket: BAW5L is not BA 5L.
  return iata && /^\d+$/.test(flight) ? `${iata} ${flight}` : callsign;
}

/**
 * The sprite cache key: text, colour and blink of every segment, line by
 * line, and the plaque. Nothing else, so equal keys draw identically and
 * a key changes only when the drawing does.
 */
function blockKey(
  lines: readonly (readonly BlockSegment[])[],
  plaque: boolean,
): string {
  const body = lines
    .map((line) =>
      line
        .map((s) => `${s.text}\u001f${s.color}\u001f${s.blink ? 1 : 0}`)
        .join("\u001e"),
    )
    .join("\u001d");
  return plaque ? `P\u001c${body}` : body;
}

export function formatBlock(t: ScopeTarget, ctx: FormatContext): DataBlock | null {
  // The plain view writes its own labels (plain-labels.ts).
  if (ctx.preset === "plain") return null;
  const level = blockLevel(t, ctx.selected, ctx.role ?? null, ctx.hovered);
  if (level === null) return null;
  const alert = alertLine(t, ctx);
  const body =
    ctx.preset === "terminal"
      ? terminalLines(t, level, ctx, alert !== null)
      : enrouteLines(t, level, ctx);
  const lines = alert ? [alert, ...body] : body;
  // The en-route selected label is an infilled plaque (EEC Report 292).
  const plaque = ctx.preset === "enroute" && level === "full";
  return { level, lines, plaque, key: blockKey(lines, plaque) };
}
