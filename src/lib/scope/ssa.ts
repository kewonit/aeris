import { emergencyLabel } from "./format";
import type {
  EmergencyKind,
  ScopeAlert,
  ScopePresetId,
  ScopeSettings,
  ScopeTarget,
} from "./types";

/*
 * The status area and the alert list, as lines of text. A terminal scope
 * follows STARS's system status area (clock and altimeter, feed, range
 * and track line, altitude filters, airport altimeter); an en-route one a
 * smaller block with QNH, after the European habit. What the picture
 * can't know is said: a lost feed, a missing altimeter, the delay behind
 * real time, conflict alerts off.
 */

export type SsaTone = "list" | "caution" | "alert";
export type SsaSegment = { text: string; tone: SsaTone };
export type SsaLine = {
  key: string;
  segments: readonly SsaSegment[];
  /** Still shown on a short screen, where the rest folds away. */
  keepShort: boolean;
  /** A longer reading for a pointer hover. */
  title?: string;
};

export type SsaFeed = {
  /** Provider id from the flight feed ("adsb", "adsbfi", …), "none" when every provider failed. */
  source: string | null;
  loading: boolean;
  rateLimited: boolean;
  /** Seconds until the next try while limited. */
  retryIn: number;
  online: boolean;
  /** Aircraft the provider returned around the airport. */
  total: number;
};

export type SsaInput = {
  airport: { iata: string; icao: string };
  settings: Pick<ScopeSettings, "range" | "ptl" | "ringSpacing" | "altFilter" | "conflictAlert">;
  sweep: { lagMs: number; targets: readonly Pick<ScopeTarget, "filtered">[] } | null;
  feed: SsaFeed;
  altimeterHpa: number | null;
  /** Wall clock, or null before the page has mounted. */
  nowMs: number | null;
};

const pad = (n: number, width: number) => String(Math.trunc(n)).padStart(width, "0");

const LIST_SIZES: Record<ScopeSettings["listSize"], string> = {
  0: "text-caption",
  1: "text-label",
  2: "text-small",
};

/** The text size class for the status area and lists, from the LISTS size setting. */
export function listSizeClass(size: ScopeSettings["listSize"]): string {
  return LIST_SIZES[size] ?? LIST_SIZES[1];
}

/* ── Clocks ───────────────────────────────────────────────────────────── */

/** The terminal clock before it has a time: drawn the same width. */
export const SSA_CLOCK_UNSET = "----/--";
export const ENROUTE_CLOCK_UNSET = "--:--:--";

/** "1504/05": UTC hours and minutes, a slash, then seconds, as STARS prints it. */
export function formatSsaClock(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getUTCHours(), 2)}${pad(d.getUTCMinutes(), 2)}/${pad(d.getUTCSeconds(), 2)}`;
}

/** "16:03:19": the six-digit UTC clock of a European toolbox. */
export function formatEnrouteClock(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getUTCHours(), 2)}:${pad(d.getUTCMinutes(), 2)}:${pad(d.getUTCSeconds(), 2)}`;
}

/* ── Altimeter ────────────────────────────────────────────────────────── */

const INHG_PER_HPA = 0.02953;

function validHpa(hPa: number | null | undefined): hPa is number {
  return typeof hPa === "number" && Number.isFinite(hPa) && hPa > 0;
}

/** Hectopascals as inches of mercury to two places ("29.92"), or null when unknown. */
export function formatAltimeterInHg(hPa: number | null | undefined): string | null {
  return validHpa(hPa) ? (hPa * INHG_PER_HPA).toFixed(2) : null;
}

/**
 * "Q1013": QNH in whole hectopascals, cut down and never rounded up, as
 * a METAR reports it; "Q----" when there is none.
 */
export function formatQnh(hPa: number | null | undefined): string {
  return validHpa(hPa) ? `Q${pad(Math.floor(hPa), 4)}` : "Q----";
}

/** The airport's altimeter line: "JFK 29.92A", or "JFK ALTM NA" when unknown. */
export function airportAltimeterLine(code: string, hPa: number | null | undefined): string {
  const inHg = formatAltimeterInHg(hPa);
  return inHg ? `${code} ${inHg}A` : `${code} ALTM NA`;
}

/* ── Counts, range and filters ────────────────────────────────────────── */

/** "96/143" when the altitude filter hides some aircraft, else just "143". */
export function formatTargetCount(shown: number, total: number): string {
  return shown < total ? `${shown}/${total}` : String(total);
}

function formatRange(nm: number): string {
  return Number.isInteger(nm) ? String(nm) : nm.toFixed(1);
}

/** Hundreds of feet in three digits; below zero as "N" and two digits, as STARS does. */
export function formatFilterLevel(hundreds: number): string {
  const v = Math.round(hundreds);
  return v < 0 ? `N${pad(Math.min(99, -v), 2)}` : pad(v, 3);
}

function formatDelay(lagMs: number): string {
  return `DELAY ${Math.max(0, Math.round(lagMs / 1000))}S`;
}

/* ── The feed ─────────────────────────────────────────────────────────── */

const PROVIDER_NAMES: Record<string, string> = {
  adsb: "ADSB.LOL",
  adsbfi: "ADSB.FI",
  airplanes: "AIRPLANES.LIVE",
  opensky: "OPENSKY",
};

/** A flight provider's id as the scope names it: "adsb" is ADSB.LOL. */
export function providerName(id: string): string {
  return PROVIDER_NAMES[id] ?? id.toUpperCase();
}

/**
 * The feed's state in a few words: which provider answers, or that it is
 * still acquiring, limited (with the wait), lost, or the device offline.
 */
export function sourceLine(feed: SsaFeed): SsaSegment {
  if (!feed.online) return { text: "SRC OFFLINE", tone: "alert" };
  if (feed.rateLimited) {
    return { text: `SRC LIMITED ${Math.max(0, Math.round(feed.retryIn))}`, tone: "caution" };
  }
  if (feed.source === null) return { text: "SRC CONNECTING", tone: "list" };
  if (feed.source === "none") return { text: "SRC LOST", tone: "alert" };
  return { text: `SRC ${providerName(feed.source)} OK`, tone: "list" };
}

function targetCount(input: SsaInput): { text: string; title: string } {
  const { sweep, feed } = input;
  const received = `${feed.total} received from the provider`;
  if (!sweep) return { text: "AIRCRAFT ---", title: received };
  const total = sweep.targets.length;
  const shown = sweep.targets.filter((t) => !t.filtered).length;
  return {
    text: `AIRCRAFT ${formatTargetCount(shown, total)}`,
    title: `${shown} labelled of ${total} in range; ${received}`,
  };
}

const list = (text: string): SsaSegment => ({ text, tone: "list" });

/** "60NM RINGS 10 VECTOR 1": range, then ring spacing and the speed vector when they are on. */
function rangeLine(settings: Pick<ScopeSettings, "range" | "ptl" | "ringSpacing">): string {
  const parts = [`${formatRange(settings.range)}NM`];
  if (settings.ringSpacing) parts.push(`RINGS ${settings.ringSpacing}`);
  if (settings.ptl > 0) parts.push(`VECTOR ${settings.ptl}`);
  return parts.join(" ");
}

/** The feed as a STARS site: "ADSB.LOL FUSED" while it answers, else what is wrong. */
function siteLine(feed: SsaFeed): SsaSegment {
  const source = sourceLine(feed);
  if (feed.source !== null && source.tone === "list") {
    return { text: `${providerName(feed.source)} FUSED`, tone: "list" };
  }
  return { ...source, text: source.text.replace(/^SRC /, "FEED ") };
}

/* ── The two status areas ─────────────────────────────────────────────── */

/** A terminal (STARS) system status area, top to bottom. */
export function terminalSsaLines(input: SsaInput): SsaLine[] {
  const { airport, settings, sweep, altimeterHpa, nowMs } = input;
  const clock = nowMs === null ? SSA_CLOCK_UNSET : formatSsaClock(nowMs);
  const inHg = formatAltimeterInHg(altimeterHpa);
  const { lo, hi } = settings.altFilter;
  const lines: SsaLine[] = [
    { key: "time", segments: [list(inHg ? `${clock} ${inHg}` : clock)], keepShort: true },
    { key: "src", segments: [siteLine(input.feed)], keepShort: true, title: targetCount(input).title },
    {
      key: "range",
      segments: [list(`${formatRange(settings.range)}NM PTL: ${settings.ptl.toFixed(1)}`)],
      keepShort: false,
    },
    {
      // U, everyone else's traffic, is filtered; A, the airport's own, never is.
      key: "filter",
      segments: [list(`${formatFilterLevel(lo)} ${formatFilterLevel(hi)} U  000 999 A`)],
      keepShort: false,
      title: `Other traffic from ${lo * 100} to ${hi * 100} feet; the airport's own at any height`,
    },
    {
      key: "altm",
      segments: [{ text: airportAltimeterLine(airport.iata, altimeterHpa), tone: inHg ? "list" : "caution" }],
      keepShort: false,
    },
  ];
  if (!settings.conflictAlert) {
    lines.push({ key: "ca", segments: [{ text: "CA OFF", tone: "caution" }], keepShort: false });
  }
  if (sweep) {
    lines.push({
      key: "dly",
      segments: [list(formatDelay(sweep.lagMs))],
      keepShort: false,
      title: "How far the picture runs behind real time",
    });
  }
  return lines;
}

/** An en-route status block; its clock is drawn apart, at the top right. */
export function enrouteSsaLines(input: SsaInput): SsaLine[] {
  const { airport, settings, sweep, altimeterHpa } = input;
  const count = targetCount(input);
  const code = airport.icao || airport.iata;
  const lines: SsaLine[] = [
    {
      key: "qnh",
      segments: [{ text: `${code} ${formatQnh(altimeterHpa)}`, tone: validHpa(altimeterHpa) ? "list" : "caution" }],
      keepShort: true,
    },
    {
      key: "range",
      segments: [list(rangeLine(settings))],
      keepShort: true,
    },
    {
      key: "src",
      segments: [sourceLine(input.feed), list(count.text)],
      keepShort: false,
      title: count.title,
    },
    {
      key: "filter",
      segments: [
        list(`LVL ${formatFilterLevel(settings.altFilter.lo)}-${formatFilterLevel(settings.altFilter.hi)}`),
      ],
      keepShort: false,
    },
  ];
  if (!settings.conflictAlert) {
    lines.push({ key: "ca", segments: [{ text: "STCA OFF", tone: "caution" }], keepShort: false });
  }
  if (sweep) {
    lines.push({
      key: "dly",
      segments: [list(formatDelay(sweep.lagMs))],
      keepShort: false,
      title: "How far the picture runs behind real time",
    });
  }
  return lines;
}

export function ssaLines(preset: ScopePresetId, input: SsaInput): SsaLine[] {
  return preset === "enroute" ? enrouteSsaLines(input) : terminalSsaLines(input);
}

/** A line's plain text, segments joined by a space. */
export function ssaLineText(line: SsaLine): string {
  return line.segments.map((s) => s.text).join(" ");
}

/* ── The alert list ───────────────────────────────────────────────────── */

const SPC_WORDS: Record<EmergencyKind, string> = {
  emergency: "emergency",
  radio: "radio failure",
  hijack: "hijack",
  lostLink: "lost link",
  minFuel: "minimum fuel",
  medical: "medical",
};

/** A special condition in words, for a screen reader. */
export function emergencyWords(kind: EmergencyKind): string {
  return SPC_WORDS[kind];
}

/**
 * The id under which an aircraft's special condition is acknowledged.
 * A different condition on the same aircraft is a new alert.
 */
export function emergencyAlertId(targetId: string, kind: EmergencyKind): string {
  return `spc:${targetId}:${kind}`;
}

export const ALERT_LIST_ROWS = 5;

export type AlertRow = {
  /** The id acknowledged when the row is pressed. */
  id: string;
  kind: "ca" | "spc";
  /** The aircraft selected when the row is pressed. */
  targetId: string;
  text: string;
  /** The row read aloud. */
  label: string;
};

/** Callsign, else the address, as a list names an aircraft. */
export function listName(target: Pick<ScopeTarget, "id" | "callsign"> | undefined, id: string): string {
  return target?.callsign?.trim() || id.toUpperCase();
}

/**
 * Rows for the alert list, special conditions first: "AAL12        7700 EM"
 * and "DAL123*UAL456      CA", the codes lined up in one column as the
 * STARS LA/CA/MCI list prints them.
 */
export function alertListRows(
  alerts: readonly ScopeAlert[],
  targets: readonly ScopeTarget[],
  preset: ScopePresetId,
): AlertRow[] {
  const byId = new Map(targets.map((t) => [t.id, t]));
  const rows: AlertRow[] = [];
  for (const t of targets) {
    if (!t.emergency) continue;
    const name = listName(t, t.id);
    const code = emergencyLabel(t.emergency, preset);
    const words = emergencyWords(t.emergency);
    rows.push({
      id: emergencyAlertId(t.id, t.emergency),
      kind: "spc",
      targetId: t.id,
      text: `${name.padEnd(13)}${(t.squawk ?? "").padStart(4)} ${code}`,
      label: t.squawk ? `${name} squawking ${t.squawk}, ${words}` : `${name}, ${words}`,
    });
  }
  for (const alert of alerts) {
    const a = listName(byId.get(alert.a), alert.a);
    const b = listName(byId.get(alert.b), alert.b);
    rows.push({
      id: alert.id,
      kind: "ca",
      targetId: alert.a,
      text: `${`${a}*${b}`.padEnd(17)} CA`,
      label: `Conflict alert, ${a} and ${b}`,
    });
  }
  return rows;
}

/** The overflow line: "MORE: 5/8", rows shown of rows waiting. */
export function formatMore(shown: number, total: number): string {
  return `MORE: ${shown}/${total}`;
}
