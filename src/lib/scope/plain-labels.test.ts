import assert from "node:assert/strict";
import test from "node:test";

import type { Activity, ActivityContext } from "./activity";
import { plainHeight, plainTags, type PlainLabelContext, type PlainTag } from "./plain-labels";
import type { ScopeTarget } from "./types";

const FIELD: ActivityContext = { origin: [-73.7789, 40.6398], fieldElevationFt: 13, runwayEnds: [] };

function target(id: string, over: Partial<ScopeTarget> = {}): ScopeTarget {
  return {
    id,
    callsign: `JBU${id.length}${id.charCodeAt(0)}`,
    registration: null,
    lng: -73.7,
    lat: 40.7,
    altitudeFt: 6_000,
    verticalRateFpm: 0,
    trend: 0,
    groundSpeedKt: 250,
    trackDeg: 90,
    squawk: "1234",
    typeCode: "A320",
    wake: "M",
    emergency: null,
    ident: false,
    vfr: false,
    selectedAltFt: null,
    source: "adsb",
    status: "tracked",
    positionAgeMs: 0,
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

/** The scope with every aircraft doing the same thing, unless told otherwise. */
function context(over: Partial<PlainLabelContext> & { doing?: Record<string, Activity> } = {}): PlainLabelContext {
  const { doing = {}, ...rest } = over;
  return {
    activities: new Map(Object.entries(doing)),
    queue: new Map(),
    held: new Set(),
    selectedId: null,
    hoverId: null,
    filter: null,
    shown: new Set(),
    field: FIELD,
    ...rest,
  };
}

const ids = (tags: readonly PlainTag[]) => tags.map((t) => t.id);
const only = (t: ScopeTarget, over: Parameters<typeof context>[0] = {}) => {
  const tags = plainTags([t], context({ doing: { [t.id]: ARRIVING }, ...over }));
  assert.equal(tags.length, 1);
  return tags[0];
};

test("a label is the flight's name over its height, with an arrow while that changes", () => {
  const t = target("a", { callsign: "JBU309", altitudeFt: 3_040, trend: -1 });
  assert.deepEqual(only(t), {
    id: "a",
    name: "JetBlue 309",
    detail: "3,000 ft",
    trend: -1,
    alert: false,
    forced: false,
  });
  assert.equal(only({ ...t, trend: 0 }).trend, 0);
  // An unknown height is left out, never guessed, and its arrow with it.
  const unknown = only({ ...t, altitudeFt: null });
  assert.equal(unknown.detail, null);
  assert.equal(unknown.trend, 0);
});

test("heights round to the hundred, and nothing in the air is at zero", () => {
  assert.equal(plainHeight(36_049), "36,000 ft");
  assert.equal(plainHeight(36_050), "36,100 ft");
  assert.equal(plainHeight(-250), "100 ft");
  assert.equal(plainHeight(25), "100 ft");
  assert.equal(plainHeight(null), null);
  assert.equal(plainHeight(Number.NaN), null);
});

test("an aircraft on the ground says so, with no height or arrow", () => {
  const t = target("a", { altitudeFt: -25, trend: -1, groundSpeedKt: 100 });
  const tag = only(t, { doing: { a: { ...ARRIVING, onGround: true } } });
  assert.equal(tag.detail, "On the ground");
  assert.equal(tag.trend, 0);
});

test("only airline flights landing or leaving here are named unasked", () => {
  const targets = [
    target("arr"),
    target("dep"),
    target("pass"),
    target("new"),
    target("private", { callsign: "N123AB" }),
    target("hidden", { filtered: true }),
    target("parked", { altitudeFt: 0, groundSpeedKt: 0 }),
  ];
  const doing = { arr: ARRIVING, dep: DEPARTING, pass: PASSING, private: ARRIVING, hidden: ARRIVING, parked: DEPARTING };
  assert.deepEqual(ids(plainTags(targets, context({ doing }))).sort(), ["arr", "dep"]);
});

test("a picked or pointed at aircraft is always named, whatever it is doing", () => {
  const targets = [target("arr"), target("pass", { callsign: "N123AB" }), target("low", { filtered: true })];
  const tags = plainTags(targets, context({ doing: { arr: ARRIVING }, selectedId: "pass", hoverId: "low" }));
  assert.deepEqual(ids(tags), ["pass", "low", "arr"]);
  assert.deepEqual(tags.map((t) => t.forced), [true, true, false]);
  // With nothing to call it there is nothing to letter.
  const nameless = target("x", { callsign: null, registration: null });
  assert.deepEqual(plainTags([nameless], context({ selectedId: "x" })), []);
});

test("a held emergency says so calmly, with no code; a hijack code says nothing", () => {
  const t = target("a", { squawk: "7700", emergency: "emergency", trend: -1 });
  const tag = only(t, { held: new Set(["a"]) });
  assert.equal(tag.detail, "Asked for priority");
  assert.equal(tag.alert, true);
  assert.equal(tag.forced, true);
  assert.equal(tag.trend, 0);
  // Not held yet, it is an ordinary label.
  assert.equal(only(t).alert, false);
  const hijack = only(target("a", { squawk: "7500", emergency: "hijack" }), { held: new Set(["a"]) });
  assert.equal(hijack.alert, false);
  assert.equal(hijack.detail, "6,000 ft");
});

test("a filter names only its own kind, passing aircraft included", () => {
  const targets = [target("arr"), target("dep"), target("pass")];
  const doing = { arr: ARRIVING, dep: DEPARTING, pass: PASSING };
  assert.deepEqual(ids(plainTags(targets, context({ doing, filter: "arriving" }))), ["arr"]);
  assert.deepEqual(ids(plainTags(targets, context({ doing, filter: "passing" }))), ["pass"]);
});

test("the nearest comes first, but a label already shown keeps its place against a close rival", () => {
  const held = target("held", { distanceNm: 10 });
  const rival = target("new", { distanceNm: 9.5 });
  const nearer = target("near", { distanceNm: 1 });
  const doing = { held: ARRIVING, new: ARRIVING, near: ARRIVING };
  assert.deepEqual(ids(plainTags([held, rival, nearer], context({ doing }))), ["near", "new", "held"]);
  const shown = new Set(["held"]);
  assert.deepEqual(ids(plainTags([held, rival, nearer], context({ doing, shown }))), ["near", "held", "new"]);
});
