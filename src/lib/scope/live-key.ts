import type { Activity, ActivityKind, QueuePlace } from "./activity";
import { knotsAsMph } from "./describe";
import { plainName } from "./format";
import type { ScopeTarget, VerticalTrend } from "./types";

/*
 * The plain view's first-visit key. It explains the radar on one real
 * aircraft that is on the screen now, not on a drawing: its mark, its
 * trail and its label, a few words each, and then it gets out of the way.
 * Here are which aircraft it explains, the words it uses, and whether
 * this visitor has closed it before.
 */

/* ── The example ──────────────────────────────────────────────────────── */

/*
 * A lined-up arrival this far from its threshold is settled on final and
 * will stay on the screen for a few minutes yet: the clearest example.
 */
const FINAL_MIN_NM = 3;
const FINAL_MAX_NM = 12;

/** Lined up for a runway, as far as the activity and the queue agree, and how far it has to run. */
function finalNm(t: ScopeTarget, activity: Activity | null, queue: ReadonlyMap<string, QueuePlace>): number | null {
  if (activity?.kind !== "arriving" || activity.runway === null) return null;
  const nm = activity.toThresholdNm;
  if (nm === null || !Number.isFinite(nm)) return null;
  // A queue place for another runway is from a sweep before the runway settled.
  const place = queue.get(t.id);
  if (place && place.runway !== activity.runway) return null;
  return nm;
}

/**
 * Whether the key can explain this aircraft: it is drawn with a label the
 * key can match, and its position is not a guess.
 */
function explainable(t: ScopeTarget, withinNm: number | undefined): boolean {
  if (t.status === "coast" || t.filtered) return false;
  if (plainName(t, "long") === null) return false;
  return withinNm === undefined || t.distanceNm <= withinNm;
}

/** The label names an airline, not just the callsign as broadcast. */
function airlineNamed(t: ScopeTarget): boolean {
  const callsign = t.callsign?.trim();
  if (!callsign) return false;
  const name = plainName(t, "long");
  return name !== null && name !== callsign;
}

const known = (value: number | null) => value !== null && Number.isFinite(value);

type Candidate = { t: ScopeTarget; tier: number; airline: boolean; known: number; nm: number };

function candidate(
  t: ScopeTarget,
  activity: Activity | null,
  queue: ReadonlyMap<string, QueuePlace>,
): Candidate {
  const final = finalNm(t, activity, queue);
  let tier = 3;
  if (final !== null && final >= FINAL_MIN_NM && final <= FINAL_MAX_NM) tier = 0;
  else if (activity?.kind === "arriving") tier = 1;
  else if (activity?.kind === "departing") tier = 2;
  // An emergency is explained by its own words, not used to teach the label.
  if (t.emergency !== null) tier += 4;
  return {
    t,
    tier,
    airline: airlineNamed(t),
    known: Number(known(t.altitudeFt)) + Number(known(t.groundSpeedKt)),
    nm: Number.isFinite(t.distanceNm) ? t.distanceNm : Infinity,
  };
}

function compare(a: Candidate, b: Candidate): number {
  return (
    a.tier - b.tier ||
    Number(b.airline) - Number(a.airline) ||
    b.known - a.known ||
    a.nm - b.nm ||
    (a.t.id < b.t.id ? -1 : a.t.id > b.t.id ? 1 : 0)
  );
}

/**
 * The aircraft the key explains. The one it already explains stays while
 * it is still there, named, and not coasting, so the example does not
 * jump about. Otherwise, in order: an arrival lined up for a runway 3 to
 * 12 nmi from its threshold, any arrival, a departure, anything else;
 * within each, an airline's flight over a bare callsign, then a known
 * height and speed, then nearer the field. An aircraft with no name has
 * no label to point at and is never chosen; one in an emergency only when
 * nothing else is there. With `withinNm`, nothing further out than that
 * is chosen or kept. Null when nothing qualifies.
 */
export function pickExample(
  targets: readonly ScopeTarget[],
  activities: ReadonlyMap<string, Activity>,
  queue: ReadonlyMap<string, QueuePlace>,
  previousId: string | null,
  withinNm?: number,
): string | null {
  let best: Candidate | null = null;
  for (const t of targets) {
    if (!explainable(t, withinNm)) continue;
    if (t.id === previousId) return t.id;
    const c = candidate(t, activities.get(t.id) ?? null, queue);
    if (best === null || compare(c, best) < 0) best = c;
  }
  return best === null ? null : best.t.id;
}

/* ── The words ────────────────────────────────────────────────────────── */

/** What each mark colour says, the colour named so the words carry it too. */
const COLOUR_WORDS: Record<ActivityKind, string> = {
  arriving: "Green: landing here.",
  departing: "Amber: leaving here.",
  passing: "Grey: passing over.",
};

/** "Green: landing here.": an activity's colour and its meaning. No activity reads as passing over. */
export function colourWords(kind: ActivityKind | null | undefined): string {
  return COLOUR_WORDS[kind ?? "passing"];
}

/** The speed the key converts when the aircraft's own is not known. */
export const KEY_EXAMPLE_KT = 160;

export type KeyLines = {
  heading: string;
  /** Over the drawing: which aircraft on the radar it is. */
  caption: string;
  mark: string;
  colour: string;
  trail: string;
  label: string;
  /** The closing line, by what the visitor points with: a finger, a mouse, or either. */
  pick: Record<"touch" | "pointer" | "any", string>;
};

const TREND_WORDS: Record<VerticalTrend, string> = { 1: ", going up", 0: "", [-1]: ", going down" };

/**
 * The key's words for one aircraft. The label's line is decoded with this
 * aircraft's own speed, rounded as its label rounds it, so the numbers
 * match what is on the radar.
 */
export function keyLines(
  target: Pick<ScopeTarget, "altitudeFt" | "groundSpeedKt" | "trend" | "status">,
  activity: Activity | null,
): KeyLines {
  // A coasting aircraft's label drops its speed, so the key cannot quote it.
  const speed = target.status === "coast" ? null : target.groundSpeedKt;
  const ownSpeed = speed !== null && Number.isFinite(speed);
  const kt = ownSpeed ? Math.max(0, Math.round(speed / 10) * 10) : KEY_EXAMPLE_KT;
  const subject = known(target.altitudeFt) ? `Its height${TREND_WORDS[target.trend]}, and speed` : "Its speed";
  return {
    heading: "Reading the radar",
    caption: "The ringed plane",
    mark: "A plane, pointing where it is heading.",
    colour: colourWords(activity?.kind),
    trail: "Where it has been. Wider gaps mean faster.",
    label: `${subject} in knots${ownSpeed ? "" : ", when known"}: ${kt} kt is about ${knotsAsMph(kt)} mph.`,
    pick: {
      touch: "Tap any plane for its story.",
      pointer: "Click any plane for its story.",
      any: "Pick any plane for its story.",
    },
  };
}

/* ── Seen ─────────────────────────────────────────────────────────────── */

export const KEY_STORAGE_KEY = "aeris:scope-plain-key";

type SeenStore = Pick<Storage, "getItem" | "setItem">;

function localStore(): SeenStore | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    // Where storage is blocked, even reaching for it throws.
    return null;
  }
}

/**
 * Whether this visitor has closed the key before. Storage that cannot be
 * read counts as seen: a key on every visit would nag. So does the server.
 */
export function readKeySeen(store: SeenStore | null = localStore()): boolean {
  if (!store) return true;
  try {
    return store.getItem(KEY_STORAGE_KEY) === "seen";
  } catch {
    return true;
  }
}

/** Remembers the key as seen; where storage is blocked it closes for this page only. */
export function writeKeySeen(store: SeenStore | null = localStore()): void {
  try {
    store?.setItem(KEY_STORAGE_KEY, "seen");
  } catch {
    // Full or blocked: there is nowhere to keep it.
  }
}
