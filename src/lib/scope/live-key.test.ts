import assert from "node:assert/strict";
import test from "node:test";

import type { Activity, QueuePlace } from "./activity";
import {
  colourWords,
  KEY_STORAGE_KEY,
  keyLines,
  pickExample,
  readKeySeen,
  writeKeySeen,
} from "./live-key";
import type { ScopeTarget } from "./types";

function target(id: string, over: Partial<ScopeTarget> = {}): ScopeTarget {
  return {
    id,
    callsign: "JBU309",
    registration: null,
    lng: 0,
    lat: 0,
    altitudeFt: 3_000,
    verticalRateFpm: -700,
    trend: -1,
    groundSpeedKt: 160,
    trackDeg: 220,
    squawk: "1234",
    typeCode: "A320",
    wake: "M",
    emergency: null,
    ident: false,
    vfr: false,
    selectedAltFt: null,
    source: "adsb",
    status: "tracked",
    positionAgeMs: 1_000,
    filtered: false,
    distanceNm: 10,
    bearingDeg: 45,
    history: [],
    ...over,
  };
}

const ARRIVING: Activity = { kind: "arriving", runway: null, toThresholdNm: null };
const DEPARTING: Activity = { kind: "departing", runway: null, toThresholdNm: null };
const PASSING: Activity = { kind: "passing", runway: null, toThresholdNm: null };
const linedUp = (nm: number, runway = "22L"): Activity => ({ kind: "arriving", runway, toThresholdNm: nm });

const NO_QUEUE: ReadonlyMap<string, QueuePlace> = new Map();

function pick(
  entries: readonly (readonly [ScopeTarget, Activity | null])[],
  previousId: string | null = null,
  queue: ReadonlyMap<string, QueuePlace> = NO_QUEUE,
  withinNm?: number,
): string | null {
  const activities = new Map<string, Activity>();
  for (const [t, a] of entries) if (a) activities.set(t.id, a);
  return pickExample(
    entries.map(([t]) => t),
    activities,
    queue,
    previousId,
    withinNm,
  );
}

const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

/* ── pickExample ──────────────────────────────────────────────────────── */

test("an arrival lined up 3 to 12 nmi from its runway comes first", () => {
  const chosen = pick([
    [target("pass", { distanceNm: 2 }), PASSING],
    [target("dep", { distanceNm: 3 }), DEPARTING],
    [target("arr", { distanceNm: 4 }), ARRIVING],
    [target("final", { distanceNm: 9 }), linedUp(8)],
  ]);
  assert.equal(chosen, "final");
});

test("a lined-up arrival too close in or too far out is just another arrival", () => {
  // Both are outside the 3 to 12 nmi window, so the nearer one wins on distance.
  assert.equal(
    pick([
      [target("short", { distanceNm: 2 }), linedUp(1.5)],
      [target("long", { distanceNm: 15 }), linedUp(14)],
    ]),
    "short",
  );
  // In the window beats nearer.
  assert.equal(
    pick([
      [target("short", { distanceNm: 2 }), linedUp(1.5)],
      [target("final", { distanceNm: 7 }), linedUp(6)],
    ]),
    "final",
  );
});

test("a queue place for another runway means the runway has not settled", () => {
  const queue = new Map<string, QueuePlace>([["final", { runway: "22R", place: 1, of: 1, minutes: 3 }]]);
  assert.equal(
    pick(
      [
        [target("final", { distanceNm: 7 }), linedUp(6, "22L")],
        [target("other", { distanceNm: 8 }), linedUp(7, "22L")],
      ],
      null,
      queue,
    ),
    "other",
  );
});

test("any arrival, then a departure, then anything else", () => {
  assert.equal(
    pick([
      [target("pass", { distanceNm: 1 }), PASSING],
      [target("dep", { distanceNm: 2 }), DEPARTING],
      [target("arr", { distanceNm: 30 }), ARRIVING],
    ]),
    "arr",
  );
  assert.equal(
    pick([
      [target("pass", { distanceNm: 1 }), PASSING],
      [target("dep", { distanceNm: 20 }), DEPARTING],
    ]),
    "dep",
  );
  assert.equal(pick([[target("pass", { distanceNm: 20 }), PASSING]]), "pass");
  // No activity yet counts as anything else.
  assert.equal(pick([[target("new", { distanceNm: 20 }), null]]), "new");
});

test("within a group: an airline's name, then a known height and speed, then nearer", () => {
  // A bare callsign loses to an airline's flight, even nearer the field.
  assert.equal(
    pick([
      [target("bare", { callsign: "XYZ999", distanceNm: 2 }), ARRIVING],
      [target("airline", { callsign: "DAL2510", distanceNm: 20 }), ARRIVING],
    ]),
    "airline",
  );
  // A registration is a name, but not an airline's.
  assert.equal(
    pick([
      [target("private", { callsign: null, registration: "N123AB", distanceNm: 2 }), ARRIVING],
      [target("airline", { distanceNm: 20 }), ARRIVING],
    ]),
    "airline",
  );
  assert.equal(
    pick([
      [target("nospeed", { groundSpeedKt: null, distanceNm: 2 }), ARRIVING],
      [target("full", { distanceNm: 20 }), ARRIVING],
    ]),
    "full",
  );
  assert.equal(
    pick([
      [target("far", { distanceNm: 20 }), ARRIVING],
      [target("near", { distanceNm: 5 }), ARRIVING],
    ]),
    "near",
  );
});

test("the example stays put while it is there, named and not coasting", () => {
  const better: [ScopeTarget, Activity] = [target("final", { distanceNm: 7 }), linedUp(6)];
  assert.equal(pick([better, [target("old", { distanceNm: 30 }), PASSING]], "old"), "old");
  // Coasting, gone, or nameless: a fresh pick.
  assert.equal(pick([better, [target("old", { status: "coast" }), PASSING]], "old"), "final");
  assert.equal(pick([better], "old"), "final");
  assert.equal(pick([better, [target("old", { callsign: null }), PASSING]], "old"), "final");
});

test("an aircraft with no name is never chosen, and nothing at all is null", () => {
  assert.equal(pick([[target("anon", { callsign: null, registration: null }), linedUp(6)]]), null);
  assert.equal(pick([[target("blank", { callsign: "  ", registration: null }), ARRIVING]]), null);
  assert.equal(pick([]), null);
  assert.equal(pick([], "gone"), null);
});

test("hidden by the altitude filter, or in an emergency, it is not a fresh example", () => {
  assert.equal(
    pick([
      [target("filtered", { filtered: true, distanceNm: 7 }), linedUp(6)],
      [target("pass", { distanceNm: 20 }), PASSING],
    ]),
    "pass",
  );
  assert.equal(
    pick([
      [target("mayday", { emergency: "emergency", distanceNm: 7 }), linedUp(6)],
      [target("pass", { distanceNm: 20 }), PASSING],
    ]),
    "pass",
  );
  // Alone, an emergency still beats an empty key.
  assert.equal(pick([[target("mayday", { emergency: "emergency" }), linedUp(6)]]), "mayday");
});

test("given a range, nothing beyond it is chosen or kept", () => {
  const entries: [ScopeTarget, Activity][] = [
    [target("far", { distanceNm: 60 }), linedUp(6)],
    [target("near", { distanceNm: 20 }), PASSING],
  ];
  assert.equal(pick(entries, null, NO_QUEUE, 40), "near");
  assert.equal(pick(entries, "far", NO_QUEUE, 40), "near");
  assert.equal(pick(entries, null), "far");
});

/* ── keyLines ─────────────────────────────────────────────────────────── */

test("the label's line quotes this aircraft's speed, rounded as its label rounds it", () => {
  assert.equal(
    keyLines(target("a", { groundSpeedKt: 157, trend: 0 }), ARRIVING).label,
    "Its height, and speed in knots: 160 kt is about 185 mph.",
  );
  assert.equal(
    keyLines(target("a", { groundSpeedKt: 251, trend: 1 }), DEPARTING).label,
    "Its height, going up, and speed in knots: 250 kt is about 290 mph.",
  );
  assert.equal(
    keyLines(target("a", { groundSpeedKt: 160, trend: -1 }), ARRIVING).label,
    "Its height, going down, and speed in knots: 160 kt is about 185 mph.",
  );
});

test("with no speed to quote, the label's line uses a generic one", () => {
  assert.equal(
    keyLines(target("a", { groundSpeedKt: null, trend: 0 }), PASSING).label,
    "Its height, and speed in knots, when known: 160 kt is about 185 mph.",
  );
  // Coasting, its label drops the speed.
  assert.match(keyLines(target("a", { status: "coast", groundSpeedKt: 300 }), null).label, /160 kt is about 185 mph/);
  assert.equal(
    keyLines(target("a", { altitudeFt: null, groundSpeedKt: 420 }), PASSING).label,
    "Its speed in knots: 420 kt is about 485 mph.",
  );
});

test("each activity's colour is named beside its meaning", () => {
  assert.equal(keyLines(target("a"), linedUp(6)).colour, "Green: landing here.");
  assert.equal(keyLines(target("a"), DEPARTING).colour, "Amber: leaving here.");
  assert.equal(keyLines(target("a"), PASSING).colour, "Grey: passing over.");
  assert.equal(keyLines(target("a"), null).colour, "Grey: passing over.");
  assert.equal(colourWords("arriving"), "Green: landing here.");
});

test("the key says it all in 50 words or fewer, with no middle dots", () => {
  // The longest it gets: a climb or descent, and no speed of its own.
  const lines = keyLines(target("a", { groundSpeedKt: null, trend: -1 }), ARRIVING);
  const longestPick = Math.max(...Object.values(lines.pick).map(words));
  const total =
    words(lines.heading) +
    words(lines.caption) +
    words(lines.mark) +
    words(lines.colour) +
    words(lines.trail) +
    words(lines.label) +
    longestPick;
  assert.ok(total <= 50, `${total} words`);
  assert.doesNotMatch(JSON.stringify(lines), /·/);
  assert.equal(lines.heading, "Reading the radar");
  assert.equal(lines.pick.touch, "Tap any plane for its story.");
  assert.equal(lines.pick.pointer, "Click any plane for its story.");
  assert.equal(lines.pick.any, "Pick any plane for its story.");
});

/* ── Seen ─────────────────────────────────────────────────────────────── */

test("the seen flag is kept, and storage that fails counts as seen", () => {
  const kept = new Map<string, string>();
  const store = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
  assert.equal(readKeySeen(store), false);
  writeKeySeen(store);
  assert.equal(kept.get(KEY_STORAGE_KEY), "seen");
  assert.equal(readKeySeen(store), true);

  const blocked = {
    getItem: (): string | null => {
      throw new Error("SecurityError");
    },
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
  };
  assert.equal(readKeySeen(blocked), true);
  assert.doesNotThrow(() => writeKeySeen(blocked));
  // No storage at all, as on the server.
  assert.equal(readKeySeen(null), true);
  assert.doesNotThrow(() => writeKeySeen(null));
  assert.equal(readKeySeen(), true);
});
