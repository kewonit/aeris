import assert from "node:assert/strict";
import test from "node:test";

import {
  LEADER_LENGTHS_PX,
  nearestPlacement,
  pin,
  placeAt,
  segmentHitsBox,
  segmentsCross,
  solveLabels,
  type LabelConfig,
  type LabelInput,
  type LabelPlacement,
  type LabelState,
} from "./labels";

function input(id: string, x: number, y: number, over: Partial<LabelInput> = {}): LabelInput {
  return { id, x, y, w: 60, h: 42, trackDeg: null, priority: 0, symbolRadius: 4, ...over };
}

function config(now: number, over: Partial<LabelConfig> = {}): LabelConfig {
  return {
    preset: "terminal",
    viewport: { w: 1200, h: 800 },
    leaderLen: 2,
    prefDir: "auto",
    lineH: 14,
    now,
    ...over,
  };
}

/** The block's box in screen pixels. */
function screenRect(i: LabelInput, p: LabelPlacement) {
  return { x: i.x + p.rect.x, y: i.y + p.rect.y, w: p.rect.w, h: p.rect.h };
}

function overlaps(a: { x: number; y: number; w: number; h: number }, b: typeof a): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function stepsHome(p: LabelPlacement, pref: number, base: number): number {
  const d = (((p.dir - pref) % 8) + 8) % 8;
  return Math.min(d, 8 - d) + Math.abs(p.len - base);
}

test("a lone label takes its preferred place", () => {
  const a = input("a", 400, 300);
  const placed = solveLabels([a], new Map(), config(0));
  assert.deepEqual(placed.get("a"), placeAt(a, 0, 2, config(0)));

  const east = solveLabels([a], new Map(), config(0, { prefDir: 2, leaderLen: 4 }));
  assert.equal(east.get("a")?.dir, 2);
  assert.equal(east.get("a")?.len, 4);
});

test("a label that gives way hangs closer in, and never takes another's place", () => {
  // Its own priority is the higher, and still the other label is placed first.
  const own = input("own", 400, 300, { priority: 1 });
  const other = input("other", 420, 320, { priority: 2, yields: true });
  const placed = solveLabels([own, other], new Map(), config(0));
  assert.deepEqual(placed.get("own"), placeAt(own, 0, 2, config(0)));
  assert.ok(!overlaps(screenRect(own, placed.get("own")!), screenRect(other, placed.get("other")!)));
  const alone = solveLabels([other], new Map(), config(0)).get("other");
  assert.equal(alone?.len, 1);
  // It never sits on its own target, however short the scope's leaders are.
  assert.equal(solveLabels([other], new Map(), config(0, { leaderLen: 0 })).get("other")?.len, 1);
});

test("lines are known to cross each other or a box", () => {
  const box = { x: 10, y: 10, w: 20, h: 10 };
  assert.ok(segmentHitsBox(0, 15, 40, 15, box));
  assert.ok(segmentHitsBox(15, 15, 16, 16, box));
  assert.ok(!segmentHitsBox(0, 0, 40, 5, box));
  const down = { x0: 5, y0: 0, x1: 5, y1: 10 };
  assert.ok(segmentsCross(down, { x0: 0, y0: 5, x1: 10, y1: 5 }));
  assert.ok(!segmentsCross(down, { x0: 6, y0: 5, x1: 10, y1: 5 }));
  assert.ok(!segmentsCross(down, { x0: 8, y0: 0, x1: 8, y1: 10 }));
});

test("of two overlapping labels the lower-priority one moves", () => {
  // At their preferred north place the two blocks overlap by 40 x 22 px.
  const high = input("z", 400, 300, { priority: 2 });
  const low = input("a", 420, 320, { priority: 1 });
  const cfg = config(0);
  assert.ok(overlaps(screenRect(high, placeAt(high, 0, 2, cfg)), screenRect(low, placeAt(low, 0, 2, cfg))));

  const placed = solveLabels([low, high], new Map(), cfg);
  const h = placed.get("z");
  const l = placed.get("a");
  assert.ok(h && l);
  assert.equal(h.dir, 0);
  assert.equal(h.len, 2);
  assert.ok(l.dir !== 0 || l.len !== 2);
  assert.ok(!overlaps(screenRect(high, h), screenRect(low, l)));

  // Swap the priorities and the other one gives way.
  const swapped = solveLabels([{ ...low, priority: 3 }, high], new Map(), cfg);
  assert.equal(swapped.get("a")?.dir, 0);
  assert.notEqual(swapped.get("z")?.dir, 0);
});

test("a moved label holds 3 s unless it conflicts twice", () => {
  const state = new Map<string, LabelState>();
  const high = input("z", 400, 300, { priority: 5 });
  const low = input("a", 420, 320, { priority: 1 });
  const first = solveLabels([low, high], state, config(0)).get("a");
  assert.ok(first);
  assert.notEqual(first.dir, 0);

  // A hand-placed block lands exactly on the moved label's new place.
  const moved = screenRect(low, first);
  const rel = placeAt(input("c", 0, 0), 0, 2, config(0)).rect;
  const blocker = input("c", moved.x - rel.x, moved.y - rel.y, { priority: 9 });
  pin(state, "c", 0, 2);

  const held = solveLabels([low, high, blocker], state, config(1_000)).get("a");
  assert.deepEqual(held, first);
  const freed = solveLabels([low, high, blocker], state, config(2_000)).get("a");
  assert.ok(freed);
  assert.ok(freed.dir !== first.dir || freed.len !== first.len);
});

test("a label steps home after 5 s clear", () => {
  const state = new Map<string, LabelState>();
  const high = input("z", 400, 300, { priority: 5 });
  const low = input("a", 420, 320, { priority: 1 });
  const away = solveLabels([low, high], state, config(0)).get("a");
  assert.ok(away);
  const before = stepsHome(away, 0, 2);
  assert.ok(before > 0);

  // The neighbour leaves; the way home is clear from 10 s.
  assert.deepEqual(solveLabels([low], state, config(10_000)).get("a"), away);
  assert.deepEqual(solveLabels([low], state, config(14_000)).get("a"), away);
  const step = solveLabels([low], state, config(15_000)).get("a");
  assert.ok(step);
  assert.equal(stepsHome(step, 0, 2), before - 1);

  // Each later step waits its own 5 s, until the label is home.
  let now = 15_000;
  let last = step;
  while (stepsHome(last, 0, 2) > 0 && now < 60_000) {
    now += 1_000;
    const next = solveLabels([low], state, config(now)).get("a");
    assert.ok(next);
    if (next.dir !== last.dir || next.len !== last.len) {
      assert.equal(stepsHome(next, 0, 2), stepsHome(last, 0, 2) - 1);
    }
    last = next;
  }
  assert.equal(stepsHome(last, 0, 2), 0);
});

test("a pinned label never moves", () => {
  const state = new Map<string, LabelState>();
  const high = input("z", 400, 300, { priority: 9 });
  const low = input("a", 420, 320, { priority: 1 });
  pin(state, "a", 0, 2);
  for (const now of [0, 1_000, 5_000, 20_000]) {
    const placed = solveLabels([low, high], state, config(now));
    assert.equal(placed.get("a")?.dir, 0);
    assert.equal(placed.get("a")?.len, 2);
    // The higher-priority label gives way to the hand-placed one.
    assert.notEqual(placed.get("z")?.dir, 0);
  }
});

test("the result does not depend on input order", () => {
  let seed = 11;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const inputs = Array.from({ length: 80 }, (_, i) =>
    input(`t${i}`, 100 + rand() * 500, 100 + rand() * 350, {
      priority: Math.floor(rand() * 3),
      trackDeg: rand() * 360,
    }),
  );
  const shuffled = [...inputs].sort(() => rand() - 0.5);
  for (const preset of ["terminal", "enroute", "plain"] as const) {
    const solve = (list: LabelInput[]) => {
      const state = new Map<string, LabelState>();
      solveLabels(list, state, config(0, { preset }));
      const out = solveLabels(list, state, config(4_000, { preset }));
      return [...out.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
    };
    const expected = solve(inputs);
    assert.deepEqual(solve([...inputs].reverse()), expected);
    assert.deepEqual(solve(shuffled), expected);
  }
});

test("en route a label trails its aircraft", () => {
  const cfg = config(0, { preset: "enroute" });
  for (const track of [0, 90, 200, 315]) {
    const a = input("a", 600, 400, { trackDeg: track });
    const p = solveLabels([a], new Map(), cfg).get("a");
    assert.ok(p);
    assert.equal(p.dir, Math.round((track + 135) / 45) % 8);
    // The block's centre lies behind the aircraft.
    const cx = p.rect.x + p.rect.w / 2;
    const cy = p.rect.y + p.rect.h / 2;
    const rad = (track * Math.PI) / 180;
    assert.ok(cx * Math.sin(rad) - cy * Math.cos(rad) < 0, `track ${track}`);
  }

  // The leader stops 3 px short of the block's nearest edge.
  const e = placeAt(input("a", 0, 0), 2, 3, cfg);
  assert.equal(e.leaderEnd.x, LEADER_LENGTHS_PX.enroute[3]);
  assert.equal(e.rect.x - e.leaderEnd.x, 3);
  assert.equal(e.rect.y + e.rect.h / 2, e.leaderEnd.y);
});

test("the plain view places labels as en route does, behind the aircraft", () => {
  assert.deepEqual(LEADER_LENGTHS_PX.plain, [0, 26, 38, 50, 62, 76, 92, 110]);
  const plain = config(0, { preset: "plain" });
  const enroute = config(0, { preset: "enroute" });

  for (const track of [0, 45, 90, 200, 315]) {
    const a = input("a", 600, 400, { trackDeg: track });
    const p = solveLabels([a], new Map(), plain).get("a");
    const e = solveLabels([a], new Map(), enroute).get("a");
    assert.ok(p && e);
    assert.equal(p.dir, e.dir, `track ${track}`);
    assert.equal(p.len, e.len, `track ${track}`);
    assert.equal(p.align, "left");
  }
  // No track: the same fallback side as en route.
  const still = input("a", 600, 400);
  assert.equal(solveLabels([still], new Map(), plain).get("a")?.dir, solveLabels([still], new Map(), enroute).get("a")?.dir);

  // The same block geometry, on the plain view's own leader lengths.
  for (let dir = 0; dir < 8; dir++) {
    const p = placeAt(input("a", 0, 0), dir, 3, plain);
    const e = placeAt(input("a", 0, 0), dir, 3, enroute);
    const scale = LEADER_LENGTHS_PX.plain[3] / LEADER_LENGTHS_PX.enroute[3];
    assert.ok(Math.abs(p.leaderEnd.x - e.leaderEnd.x * scale) <= 1, `dir ${dir}`);
    assert.equal(p.rect.x - p.leaderEnd.x, e.rect.x - e.leaderEnd.x, `dir ${dir}`);
    assert.equal(p.rect.y - p.leaderEnd.y, e.rect.y - e.leaderEnd.y, `dir ${dir}`);
  }

  // Pushed off its place, a label would rather go aside than ahead of the
  // aircraft: here west, not north, in a corner with a northbound track.
  const cornered = input("a", 1150, 760, { trackDeg: 0 });
  const moved = solveLabels([cornered], new Map(), plain).get("a");
  assert.equal(moved?.dir, 6);
  assert.equal(solveLabels([cornered], new Map(), enroute).get("a")?.dir, 6);
});

test("west-side terminal blocks are right-justified", () => {
  const a = input("a", 0, 0);
  const cfg = config(0);
  for (let dir = 0; dir < 8; dir++) {
    const p = placeAt(a, dir, 3, cfg);
    const west = dir >= 5;
    assert.equal(p.align, west ? "right" : "left", `dir ${dir}`);
    if (west) assert.equal(p.rect.x + p.rect.w, p.leaderEnd.x - 4);
    else assert.equal(p.rect.x, p.leaderEnd.x + 4);
    // Line 1 is centred on the leader end, and the leader starts at the symbol's edge.
    assert.equal(p.rect.y, p.leaderEnd.y - 7);
    assert.ok(Math.abs(Math.hypot(p.leaderStart.x, p.leaderStart.y) - 4) < 0.8);
    assert.ok(Math.abs(Math.hypot(p.leaderEnd.x, p.leaderEnd.y) - LEADER_LENGTHS_PX.terminal[3]) < 0.8);
  }
});

test("a dragged block snaps to the nearest direction and length", () => {
  const a = input("a", 300, 300);
  const cfg = config(0);
  const p = placeAt(a, 3, 4, cfg);
  assert.deepEqual(nearestPlacement(a, p.rect.x + 3, p.rect.y - 2, cfg), { dir: 3, len: 4 });
  const q = placeAt(a, 6, 6, cfg);
  assert.deepEqual(nearestPlacement(a, q.rect.x - 5, q.rect.y + 4, cfg), { dir: 6, len: 6 });
});

test("300 labels solve within 20 ms", () => {
  let seed = 3;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const make = () =>
    Array.from({ length: 300 }, (_, i) =>
      input(`t${i}`, rand() * 1280, rand() * 800, {
        w: 50 + Math.round(rand() * 30),
        priority: rand() < 0.05 ? 2 : 0,
        trackDeg: rand() * 360,
      }),
    );
  solveLabels(make(), new Map(), config(0)); // warm up

  const inputs = make();
  const state = new Map<string, LabelState>();
  for (const preset of ["terminal", "enroute"] as const) {
    let t0 = performance.now();
    solveLabels(inputs, state, config(0, { preset }));
    const cold = performance.now() - t0;
    t0 = performance.now();
    const placed = solveLabels(inputs, state, config(1_000, { preset }));
    const warm = performance.now() - t0;
    assert.equal(placed.size, 300);
    assert.ok(cold < 20, `${preset} first solve ${cold.toFixed(1)} ms`);
    assert.ok(warm < 20, `${preset} second solve ${warm.toFixed(1)} ms`);
  }
});
