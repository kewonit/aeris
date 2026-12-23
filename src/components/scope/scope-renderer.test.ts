import assert from "node:assert/strict";
import { test } from "node:test";
import { markRadiusPx } from "@/lib/scope/marks";
import {
  affineFromPoints,
  compassLayout,
  contains,
  firstClearBox,
  labelPriority,
  mercatorX,
  mercatorY,
  PLAIN_HISTORY_DOTS,
  PLAIN_TRAIL_DOTS,
  PLAIN_TRAIL_MAX_STRIDE,
  provisionalView,
  ringLabelText,
  runwayClearBoxes,
  runwayLabelCentre,
  plainTrailStride,
  targetRadiusPx,
} from "./scope-renderer";

test("a target across the antimeridian projects next to the airport, not a world away", () => {
  const airport = 178.56; // Nausori, Fiji
  const here = mercatorX(airport, airport);
  const across = mercatorX(-179.5, airport);
  // 1.94° east, not 358° west.
  assert.ok(Math.abs((across - here) * 360 - 1.94) < 1e-9);
  // Away from the antimeridian, wrapping changes nothing.
  assert.ok(Math.abs(mercatorX(-73.78, -73.78) - mercatorX(-73.78)) < 1e-12);
  assert.ok(Math.abs(mercatorX(-70, -73.78) - mercatorX(-70)) < 1e-12);
});

test("the screen transform through two points maps both of them back", () => {
  const a = { mx: mercatorX(10), my: mercatorY(50), x: 100, y: 200 };
  const b = { mx: mercatorX(10.5), my: mercatorY(50.5), x: 300, y: 20 };
  const t = affineFromPoints(a, b);
  assert.ok(t);
  assert.ok(Math.abs(t.ax * a.mx + t.bx - a.x) < 1e-6);
  assert.ok(Math.abs(t.ay * b.my + t.by - b.y) < 1e-6);
});

test("before the map loads, aircraft are placed where the map will open", () => {
  // JFK at 40 nm on a 1200 × 800 screen: the airport sits in the middle and
  // a point 40 nm north sits on the top edge, as MapLibre's opening view has it.
  const view = provisionalView([-73.7789, 40.6398], 40, 1200, 800);
  const centre = view.project(-73.7789, 40.6398);
  assert.ok(Math.abs(centre.x - 600) < 1e-6 && Math.abs(centre.y - 400) < 1e-6);
  const north = view.project(-73.7789, 40.6398 + 40 / 60);
  assert.ok(Math.abs(north.y) < 4, `${north.y}`);
  assert.deepEqual(view.getLabelPoints(), []);
});

/* The plain view. */

test("a plain mark's reach follows its size; the controller looks keep their symbol", () => {
  assert.equal(targetRadiusPx("plain", { wake: "L", rotorcraft: false }), 5.5);
  assert.equal(targetRadiusPx("plain", { wake: "H", rotorcraft: false }), 9);
  assert.equal(targetRadiusPx("plain", { wake: "M", rotorcraft: true }), markRadiusPx("rotor"));
  assert.equal(targetRadiusPx("enroute", { wake: "H", rotorcraft: false }), targetRadiusPx("enroute", { wake: "L", rotorcraft: false }));
});

test("a runway number sits short of its threshold, on the side aircraft land from", () => {
  const box = { w: 20, h: 12 };
  // Landing north: the number is south of the threshold, below it on screen.
  const north = runwayLabelCentre({ x: 100, y: 100 }, 0, box, 4);
  assert.ok(Math.abs(north.x - 100) < 1e-9);
  assert.ok(Math.abs(north.y - (100 + 4 + 6)) < 1e-9);
  // Landing east: west of it, clear by half the box's width.
  const east = runwayLabelCentre({ x: 100, y: 100 }, 90, box, 4);
  assert.ok(Math.abs(east.x - (100 - 4 - 10)) < 1e-9);
  assert.ok(Math.abs(east.y - 100) < 1e-9);
});

test("a ring says its distance in whole miles where it can", () => {
  assert.equal(ringLabelText(10), "10 nmi");
  assert.equal(ringLabelText(2.5), "2.5 nmi");
});

test("a ring's distance goes at the first spot on screen and clear of the panels", () => {
  const view = { w: 400, h: 300 };
  const panel = { x: 250, y: 0, w: 150, h: 100 };
  const spots = [
    { x: 300, y: 50 },
    { x: 395, y: 200 },
    { x: 100, y: 250 },
  ];
  // The first is under the panel, the second hangs off the edge.
  assert.deepEqual(firstClearBox(spots, 40, 14, view, [panel]), { x: 80, y: 243, w: 40, h: 14 });
  assert.equal(firstClearBox(spots.slice(0, 2), 40, 14, view, [panel]), null);
  assert.deepEqual(firstClearBox(spots, 40, 14, view, []), { x: 280, y: 43, w: 40, h: 14 });
});

test("a plain trail spreads its dots out as the map zooms out, up to a limit", () => {
  // Close in, every report; at 40 nmi on a desktop (about 9 px a mile), every third.
  assert.equal(plainTrailStride(47), 1);
  assert.equal(plainTrailStride(9.4), 3);
  assert.equal(plainTrailStride(4.7), PLAIN_TRAIL_MAX_STRIDE);
  assert.equal(plainTrailStride(0.5), PLAIN_TRAIL_MAX_STRIDE);
  for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(plainTrailStride(bad), PLAIN_TRAIL_MAX_STRIDE);
  }
  // Zooming out never brings the dots closer together.
  let last = 0;
  for (const ppn of [60, 40, 20, 12, 8, 5, 2]) {
    const stride = plainTrailStride(ppn);
    assert.ok(stride >= last);
    last = stride;
  }
  // The history kept is enough for a whole trail at the widest stride.
  assert.ok(PLAIN_HISTORY_DOTS >= (PLAIN_TRAIL_DOTS - 1) * PLAIN_TRAIL_MAX_STRIDE + 1);
});

test("labels keep off the home runways, from end to end and past each number", () => {
  // One runway, 04 at the bottom left and 22 at the top right, 100 px apart.
  const d = 100 * Math.SQRT1_2;
  const ends = [
    { x: 100, y: 200, headingDeg: 45 },
    { x: 100 + d, y: 200 - d, headingDeg: 225 },
  ];
  const boxes = runwayClearBoxes(ends, 6, 20);
  const covered = (x: number, y: number) =>
    boxes.some((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
  for (let t = 0; t <= 1; t += 0.05) assert.ok(covered(100 + d * t, 200 - d * t), `along ${t}`);
  // Past both thresholds, where the numbers are.
  assert.ok(covered(100 - 14, 200 + 14));
  assert.ok(covered(100 + d + 14, 200 - d - 14));
  // Not the glass beside it.
  assert.ok(!covered(100 + d / 2 + 20, 200 - d / 2 + 20));
  // An end with no partner keeps a square of its own; no ends, no boxes.
  assert.equal(runwayClearBoxes([{ x: 0, y: 0, headingDeg: 90 }], 6, 0).length, 1);
  assert.deepEqual(runwayClearBoxes([], 6, 20), []);
});

/* The controller looks. */

test("the compass has a bearing every ten degrees, and none lie on each other", () => {
  const cell = { charW: 9, lineH: 13 };
  const wide = compassLayout(1500, 860, cell);
  assert.equal(wide.ticks.length, 72);
  assert.equal(wide.labels.length, 36);
  assert.ok(wide.labels.every((l) => l.x >= 0 && l.y >= 0 && l.x + l.w <= 1500 && l.y + l.h <= 860));
  // On a phone the ones that would touch are left out.
  for (const [w, h] of [[375, 700], [1500, 860], [700, 320]]) {
    const { labels } = compassLayout(w, h, cell);
    assert.ok(labels.length > 12);
    for (const a of labels) {
      for (const b of labels) {
        if (a === b) continue;
        assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.text} ${b.text}`);
      }
    }
  }
});

test("a crowded spot goes to the picked, the alerting, the emergency, then the airport's own", () => {
  const near = { distanceNm: 1, emergency: null } as Parameters<typeof labelPriority>[0];
  const far = { ...near, distanceNm: 90 };
  const order = [
    labelPriority(far, true, false),
    labelPriority(far, false, true),
    labelPriority({ ...far, emergency: "radio" }, false, false),
    labelPriority(near, false, false, true),
    labelPriority(far, false, false, true),
    labelPriority(near, false, false),
    labelPriority(far, false, false),
  ];
  assert.deepEqual(order, [...order].sort((a, b) => b - a));
  assert.equal(new Set(order).size, order.length);
  // The airport's own still wins over a passing block that is already lettered (+0.4).
  assert.ok(labelPriority(far, false, false, true) > labelPriority(near, false, false) + 0.4);
});

test("a target under a list, or cut by its edge, counts as covered", () => {
  const box = { x: 100, y: 100, w: 50, h: 20 };
  assert.ok(contains(box, 120, 110));
  assert.ok(!contains(box, 96, 110));
  assert.ok(contains(box, 96, 110, 6));
});
