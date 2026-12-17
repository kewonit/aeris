import assert from "node:assert/strict";
import test from "node:test";

import type { Activity, ActivityContext, ActivityKind } from "./activity";
import { forcedFull, letteredTier, plainLabelable, plainTiers, type PlainLabelContext } from "./plain-labels";
import type { PlainTier, ScopeTarget } from "./types";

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

function activity(kind: ActivityKind): Activity {
  return { kind } as Activity;
}

function context(over: Partial<PlainLabelContext> = {}): PlainLabelContext {
  return {
    activities: new Map(),
    queue: new Map(),
    held: new Set(),
    selectedId: null,
    hoverId: null,
    exampleId: null,
    field: FIELD,
    ...over,
  };
}

const everywhere = () => true;

test("the picked, pointed at, explained and distressed aircraft are lettered in full", () => {
  const ctx = context({ selectedId: "s", hoverId: "h", exampleId: "e", held: new Set(["m"]) });
  for (const id of ["s", "h", "e", "m"]) {
    assert.equal(forcedFull(id, ctx), true, id);
    assert.equal(letteredTier(id, new Map(), ctx), "full", id);
  }
  assert.equal(forcedFull("other", ctx), false);
});

test("otherwise an aircraft is lettered at the sweep's tier, or not at all", () => {
  const tiers = new Map<string, PlainTier>([
    ["a", "full"],
    ["b", "short"],
  ]);
  const ctx = context();
  assert.equal(letteredTier("a", tiers, ctx), "full");
  assert.equal(letteredTier("b", tiers, ctx), "short");
  assert.equal(letteredTier("c", tiers, ctx), null);
});

test("an aircraft with no name, or hidden by height, has no label unless picked", () => {
  assert.equal(plainLabelable(target("a"), false), true);
  assert.equal(plainLabelable(target("a", { callsign: null, registration: "N12345" }), false), true);
  assert.equal(plainLabelable(target("a", { callsign: null, registration: null }), false), false);
  assert.equal(plainLabelable(target("a", { filtered: true }), false), false);
  assert.equal(plainLabelable(target("a", { filtered: true }), true), true);
});

test("the deal spends the budget on aircraft on screen, the closest first", () => {
  const targets = [
    target("far", { distanceNm: 30 }),
    target("near", { distanceNm: 3 }),
    target("mid", { distanceNm: 12 }),
    target("off", { distanceNm: 1 }),
  ];
  const { tiers, priorities } = plainTiers(targets, (t) => t.id !== "off", context(), { full: 1, short: 1 });
  assert.equal(tiers.get("near"), "full");
  assert.equal(tiers.get("mid"), "short");
  assert.equal(tiers.has("far"), false);
  assert.equal(tiers.has("off"), false);
  assert.equal(priorities.has("off"), false);
});

test("a filter deals labels only to its own kind", () => {
  const targets = [target("arr", { distanceNm: 20 }), target("dep", { distanceNm: 2 })];
  const ctx = context({
    activities: new Map([
      ["arr", activity("arriving")],
      ["dep", activity("departing")],
    ]),
  });
  const { tiers } = plainTiers(targets, everywhere, ctx, { full: 5, short: 5 }, { filter: "arriving" });
  assert.equal(tiers.get("arr"), "full");
  assert.equal(tiers.has("dep"), false);
});

test("a label held last sweep keeps its place against a slightly closer newcomer", () => {
  const targets = [target("held", { distanceNm: 10 }), target("new", { distanceNm: 9.5 })];
  const previous = new Map<string, PlainTier>([["held", "full"]]);
  const { tiers } = plainTiers(targets, everywhere, context(), { full: 1, short: 0 }, { previous });
  assert.equal(tiers.get("held"), "full");
  assert.equal(tiers.has("new"), false);
});
