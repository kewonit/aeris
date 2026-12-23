import assert from "node:assert/strict";
import { test } from "node:test";
import { markRadiusPx } from "@/lib/scope/marks";
import type { DataBlock } from "@/lib/scope/types";
import {
  affineFromPoints,
  blockMetrics,
  firstClearBox,
  hitsLine,
  lineOffset,
  measureScopeFont,
  mercatorX,
  mercatorY,
  PLAIN_COMMA_CELLS,
  PLAIN_HISTORY_DOTS,
  PLAIN_NARROW_PX,
  PLAIN_TRAIL_DOTS,
  PLAIN_TRAIL_MAX_STRIDE,
  plainAlign,
  plainCells,
  plainCompassLayout,
  plainLeadSizePx,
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

/** A monospaced face whose bold is wider, as B612 Mono's is not, so a mix-up shows. */
const measure = (spec: string, text: string) => {
  const size = Number(/(\d+(?:\.\d+)?)px/.exec(spec)?.[1] ?? 0);
  const bold = spec.startsWith("700");
  return text.length * size * (bold ? 0.7 : 0.6);
};
const FONT = measureScopeFont(measure, "mono", 12, 14);

function plainBlock(lead: string, body: string): DataBlock {
  return {
    level: "full",
    lines: [[{ text: lead, color: "data" }], [{ text: body, color: "dataDim" }]],
    styles: ["lead", "body"],
    plaque: false,
    key: `${lead}|${body}`,
  };
}

test("the name line is lettered bold and a step larger than the line under it", () => {
  assert.equal(FONT.leadSizePx, 14);
  assert.equal(FONT.leadCharW, 14 * 0.7);
  assert.equal(FONT.charW, 12 * 0.6);
  assert.ok(FONT.leadLineH > FONT.lineH);
  assert.equal(plainLeadSizePx(12, 1280), 14);
  assert.equal(plainLeadSizePx(12, PLAIN_NARROW_PX - 1), 13);
  assert.equal(plainLeadSizePx(16, 1280), 18);
});

test("each line of a plain label is measured in its own lettering", () => {
  const m = blockMetrics(plainBlock("JetBlue 1888", "↓ 2,600 ft  160 kt"), FONT);
  assert.equal(m.lines.length, 2);
  assert.equal(m.lines[0].style, "lead");
  assert.equal(m.lines[0].w, 12 * FONT.leadCharW);
  // "↓ 2,600 ft  160 kt" is 18 characters, its comma in half a cell.
  assert.equal(m.lines[1].w, 17.5 * FONT.charW);
  assert.equal(m.lines[1].y, FONT.leadLineH);
  assert.equal(m.w, Math.max(m.lines[0].w, m.lines[1].w));
  assert.equal(m.h, FONT.leadLineH + FONT.lineH);
  // A block with no styles is all body, as the controller looks draw it.
  const bare = blockMetrics({ ...plainBlock("AB", "CDE"), styles: undefined }, FONT);
  assert.deepEqual(
    bare.lines.map((l) => l.w),
    [2 * FONT.charW, 3 * FONT.charW],
  );
});

test("a plain label keeps its lines to the side its leader meets", () => {
  const rect = { x: 20, y: -10, w: 100, h: 30 };
  assert.equal(plainAlign({ rect, leaderEnd: { x: 20, y: 0 } }), "left");
  assert.equal(plainAlign({ rect, leaderEnd: { x: 120, y: 0 } }), "right");
  assert.equal(plainAlign({ rect, leaderEnd: { x: 70, y: 20 } }), "center");
  assert.equal(lineOffset("left", 100, 60), 0);
  assert.equal(lineOffset("right", 100, 60), 40);
  assert.equal(lineOffset("center", 100, 60), 20);
});

test("a pick lands on a label's lettering, not the empty corner beside a short line", () => {
  const metrics = { w: 100, h: 30, lines: [{ style: "lead" as const, w: 40, y: 0, h: 16 }, { style: "body" as const, w: 100, y: 16, h: 14 }] };
  const right = { x: 0, y: 0, w: 100, align: "right" as const };
  // The short name sits at the right: its left end is empty glass.
  assert.equal(hitsLine(right, metrics, 80, 8), true);
  assert.equal(hitsLine(right, metrics, 20, 8), false);
  assert.equal(hitsLine(right, metrics, 20, 22), true);
  const left = { ...right, align: "left" as const };
  assert.equal(hitsLine(left, metrics, 20, 8), true);
  assert.equal(hitsLine(left, metrics, 80, 8), false);
  // A little slop round the lettering, no more.
  assert.equal(hitsLine(left, metrics, 41, 8), true);
  assert.equal(hitsLine(left, metrics, 50, 8), false);
});

test("a plain mark's reach follows its size; the controller looks keep their symbol", () => {
  assert.equal(targetRadiusPx("plain", { wake: "L", rotorcraft: false }, 50), 5.5);
  assert.equal(targetRadiusPx("plain", { wake: "H", rotorcraft: false }, 50), 9);
  assert.equal(targetRadiusPx("plain", { wake: "M", rotorcraft: true }, 50), markRadiusPx("rotor"));
  assert.equal(targetRadiusPx("enroute", { wake: "H", rotorcraft: false }, 50), targetRadiusPx("enroute", { wake: "L", rotorcraft: false }, 50));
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

test("the plain compass is four letters at the middle of each edge, stepping out from under panels", () => {
  const text = { charW: 7, lineH: 13 };
  const labels = plainCompassLayout(400, 300, text);
  assert.deepEqual(
    labels.map((l) => l.text),
    ["N", "E", "S", "W"],
  );
  const n = labels[0];
  assert.ok(Math.abs(n.x + n.w / 2 - 200) < 1e-9);
  // A bar across the top: N moves down below it, the others stay.
  const bar = { x: 0, y: 0, w: 400, h: 40 };
  const moved = plainCompassLayout(400, 300, text, [bar]);
  assert.ok(moved[0].y >= 40);
  assert.deepEqual(moved.slice(1), labels.slice(1));
  assert.deepEqual(plainCompassLayout(0, 300, text), []);
});

test("a plain label's comma takes half a cell, so 2,800 does not read as 2, 800", () => {
  assert.equal(PLAIN_COMMA_CELLS, 0.5);
  assert.equal(plainCells("2,800 ft"), 7.5);
  assert.equal(plainCells("12,345,678"), 9);
  assert.equal(plainCells("JetBlue 309"), 11);
  // A controller's block, with no line styles, keeps its strict grid.
  const bare = blockMetrics({ ...plainBlock("1,000", "2,000"), styles: undefined }, FONT);
  assert.deepEqual(
    bare.lines.map((l) => l.w),
    [5 * FONT.charW, 5 * FONT.charW],
  );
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
