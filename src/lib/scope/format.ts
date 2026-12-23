import { lookupAirline, lookupAirlineIata, parseFlightNumber } from "@/lib/airlines";
import type {
  BlockLevel,
  BlockLineStyle,
  BlockSegment,
  DataBlock,
  EmergencyKind,
  PlainTier,
  ScopeColorKey,
  ScopePresetId,
  ScopeTarget,
  VerticalTrend,
} from "./types";
import { terminalWakeSuffix } from "./wake";

/*
 * Data blocks: the text beside each target, in the three looks.
 *
 * Terminal follows STARS (vNAS CRC and vice reproductions; FAA figure
 * TC-TN-10/04): altitude in hundreds of feet, ground speed in tens of
 * knots time-shared with the aircraft type, a wake letter after the
 * speed, alerts on a line above. En route follows the EUROCONTROL
 * reference label (EEC Report 292): callsign, level with trend arrow,
 * then speed, wake and type.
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
  /** Plain look only: how much the label says. Default `full`; a selected target is always `full`. */
  plainTier?: PlainTier;
  /** Plain look only: the emergency has held long enough to be shown, calmly. */
  emergencyShown?: boolean;
};

/**
 * Trend arrows come on at this rate and go off below the lower one, so a
 * level-off does not flicker. A display choice: no ATC system's threshold
 * is published (Garmin traffic displays use 500 ft/min).
 */
export const TREND_ON_FPM = 500;
export const TREND_OFF_FPM = 200;

/** STARS time-share: speed for 2 s, then type for 1 s (vice's default rhythm). */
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
 * -454 ft at 1030 hPa. For the status line only: targets always show
 * pressure altitude, as broadcast.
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
 * when selected, limited without a callsign (squawk over altitude), else
 * standard.
 */
export function blockLevel(
  t: ScopeTarget,
  selected: boolean,
): BlockLevel | null {
  if (t.filtered && !selected) return null;
  if (selected) return "full";
  if (!t.callsign) return "limited";
  return "standard";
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

function bodyColor(t: ScopeTarget, selected: boolean): ScopeColorKey {
  if (t.status === "coast") return "dataDim";
  return selected ? "dataSelected" : "data";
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

/** Selected altitude in hundreds of feet, three digits, or null. */
function selectedHundreds(t: ScopeTarget): string | null {
  return t.selectedAltFt === null ? null : formatAltitude(t.selectedAltFt);
}

function terminalLines(
  t: ScopeTarget,
  level: BlockLevel,
  ctx: FormatContext,
  alerting: boolean,
): Line[] {
  const color = bodyColor(t, ctx.selected);
  const coast = t.status === "coast";
  const altitude = formatAltitude(t.altitudeFt) + trendChar(t.trend);
  const ident = t.ident ? seg(" ID", color, true) : null;
  const lines: Line[] = [];

  if (level === "limited" || !t.callsign) {
    // Squawk over altitude, as an unassociated STARS track.
    const first = beaconOrAddress(t);
    lines.push(ident ? [seg(first, color), ident] : [seg(first, color)]);
    if (level === "limited") {
      lines.push([seg(altitude.trimEnd(), color)]);
      return lines;
    }
    // Selected: the speed and the aircraft's address join it.
    const speed = coast ? "CST" : formatSpeedTens(t.groundSpeedKt);
    lines.push([seg(`${altitude} ${speed}`.trimEnd(), color)]);
    if (t.squawk !== null) lines.push([seg(t.id.toUpperCase(), color)]);
    return lines;
  }

  lines.push(
    ident
      ? [seg(acid(t.callsign, TERMINAL_ACID_CHARS), color), ident]
      : [seg(acid(t.callsign, TERMINAL_ACID_CHARS), color)],
  );

  const speed = coast
    ? "CST"
    : formatSpeedTens(t.groundSpeedKt) + (t.vfr ? "V" : "") + terminalWakeSuffix(t);
  const type = typeField(t);
  const timeShares = type !== null && !coast && !alerting && !ctx.reducedMotion;
  let right = speed;
  if (timeShares) {
    // Both halves padded alike, so the block keeps its width as it cycles.
    const width = Math.max(speed.length, type.length);
    right = (timeSharePhase(ctx.nowMs) === 0 ? speed : type).padEnd(width);
  }
  const second = `${altitude} ${right}`;
  lines.push([seg(timeShares ? second : second.trimEnd(), color)]);

  if (level === "full") {
    const selectedAlt = selectedHundreds(t);
    const third = [t.squawk, selectedAlt === null ? null : `S${selectedAlt}`]
      .filter((part) => part !== null)
      .join(" ");
    if (third) lines.push([seg(third, color)]);
  }
  return lines;
}

function enrouteLines(t: ScopeTarget, level: BlockLevel, ctx: FormatContext): Line[] {
  const color = bodyColor(t, ctx.selected);
  const coast = t.status === "coast";
  const altitude = `${formatAltitude(t.altitudeFt)} ${trendChar(t.trend)}`;
  const lines: Line[] = [];

  if (level === "limited") {
    lines.push([seg(beaconOrAddress(t), color)]);
    lines.push([seg(altitude.trimEnd(), color)]);
    return lines;
  }

  lines.push([
    seg(t.callsign ? acid(t.callsign, ENROUTE_ACID_CHARS) : beaconOrAddress(t), color),
  ]);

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
export const PLAIN_NAME_MAX_CHARS = 18;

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
 * The aircraft as a passenger would name it. Long is the airline as
 * people say it and the flight number ("JetBlue 309", "Delta 1523"),
 * short the code on a boarding pass ("B6 309"); a long name that would
 * crowd the scope takes the short form. With no airline it is the
 * callsign as broadcast, with no callsign the registration, and with
 * neither, nothing.
 */
export function plainName(
  t: Pick<ScopeTarget, "callsign" | "registration">,
  form: "long" | "short",
): string | null {
  const callsign = t.callsign?.trim() || null;
  if (!callsign) return t.registration?.trim() || null;
  if (form === "long") {
    const airline = lookupAirline(callsign);
    const number = parseFlightNumber(callsign);
    if (!airline || !number) return callsign;
    const long = `${SPOKEN_AIRLINE[airline] ?? airline} ${number}`;
    if (long.length <= PLAIN_NAME_MAX_CHARS) return long;
  }
  const iata = lookupAirlineIata(callsign);
  const number = parseFlightNumber(callsign);
  // Only a numeric flight number is the one on the ticket: BAW5L is not BA 5L.
  return iata && number && /^\d+$/.test(number) ? `${iata} ${number}` : callsign;
}

const grouped = (n: number) => n.toLocaleString("en-US");

/** "↓ 3,000 ft  160 kt": height to the hundred, speed to the ten, each left out when unknown. */
function plainMotion(t: ScopeTarget): string {
  const parts: string[] = [];
  if (t.altitudeFt !== null && Number.isFinite(t.altitudeFt)) {
    const feet = `${grouped(Math.max(0, Math.round(t.altitudeFt / 100) * 100))} ft`;
    parts.push(t.trend === 0 ? feet : `${trendChar(t.trend)} ${feet}`);
  }
  // A coasting aircraft's speed is a guess: its height stays, dimmed.
  if (t.status !== "coast" && t.groundSpeedKt !== null && Number.isFinite(t.groundSpeedKt)) {
    parts.push(`${grouped(Math.max(0, Math.round(t.groundSpeedKt / 10) * 10))} kt`);
  }
  return parts.join("  ");
}

/**
 * The plain label: the name over its height and speed, or the short name
 * alone when space is tight. Off-white throughout: what the aircraft is
 * doing is told by its mark's colour, and an emergency by one steady word.
 * A hijack code gets nothing, since a mis-set one would read as a hijacking.
 */
function plainBlock(t: ScopeTarget, ctx: FormatContext): DataBlock | null {
  if (t.filtered && !ctx.selected) return null;
  const tier = ctx.selected ? "full" : (ctx.plainTier ?? "full");
  const name = plainName(t, tier === "full" ? "long" : "short");
  if (name === null) return null;

  const coast = t.status === "coast";
  const lines: Line[] = [[seg(name, coast ? "dataDim" : ctx.selected ? "dataSelected" : "data")]];
  const styles: BlockLineStyle[] = ["lead"];
  if (tier === "full") {
    const motion = plainMotion(t);
    if (motion) {
      lines.push([seg(motion, "dataDim")]);
      styles.push("body");
    }
  }
  if (ctx.emergencyShown && t.emergency !== null && t.emergency !== "hijack") {
    lines.push([seg("priority", "alert")]);
    styles.push("body");
  }
  return {
    level: ctx.selected ? "full" : "standard",
    lines,
    styles,
    plaque: false,
    key: blockKey(lines, false, styles),
  };
}

/**
 * The sprite cache key: text, colour and blink of every segment, line by
 * line, the plaque, and the lettering of each line when it is given.
 * Nothing else, so equal keys draw identically and a key changes only
 * when the drawing does.
 */
function blockKey(
  lines: readonly (readonly BlockSegment[])[],
  plaque: boolean,
  styles?: readonly BlockLineStyle[],
): string {
  const body = lines
    .map((line) =>
      line
        .map((s) => `${s.text}\u001f${s.color}\u001f${s.blink ? 1 : 0}`)
        .join("\u001e"),
    )
    .join("\u001d");
  const lettered = styles ? `${styles.join(",")}\u001b${body}` : body;
  return plaque ? `P\u001c${lettered}` : lettered;
}

export function formatBlock(t: ScopeTarget, ctx: FormatContext): DataBlock | null {
  if (ctx.preset === "plain") return plainBlock(t, ctx);
  const level = blockLevel(t, ctx.selected);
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
