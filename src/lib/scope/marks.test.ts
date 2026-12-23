import assert from "node:assert/strict";
import test from "node:test";

import {
  MARK_LENGTH_PX,
  MARK_SIZES,
  markRadiusPx,
  outlineArea2,
  planeOutline,
  ROTOR_MARK,
  rotorBlades,
  rotorOutlines,
  type PlaneSize,
} from "./marks";
import { markSize } from "./wake";

const PLANES: readonly PlaneSize[] = ["small", "medium", "large"];

const span = (size: PlaneSize) => Math.max(...planeOutline(size).map(([x]) => Math.abs(x))) * 2;

test("every plane is mirrored about its nose to tail line", () => {
  for (const size of PLANES) {
    const points = planeOutline(size);
    for (const [x, y] of points) {
      if (x === 0) continue;
      assert.ok(
        points.some(([mx, my]) => Math.abs(mx + x) < 1e-9 && Math.abs(my - y) < 1e-9),
        `${size}: (${x}, ${y}) has no mirror`,
      );
    }
  }
});

test("the nose points up the screen and the plane is as long as its size says", () => {
  for (const size of PLANES) {
    const points = planeOutline(size);
    const ys = points.map(([, y]) => y);
    const nose = points.find(([, y]) => y === Math.min(...ys));
    assert.deepEqual(nose, [0, -MARK_LENGTH_PX[size] / 2], size);
    assert.ok(Math.abs(Math.max(...ys) - MARK_LENGTH_PX[size] / 2) < 1e-9, size);
  }
});

test("outlines wind clockwise, so fills and strokes agree", () => {
  for (const size of PLANES) assert.ok(outlineArea2(planeOutline(size)) > 0, size);
  // The same square both ways round.
  const square = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ] as const;
  assert.equal(outlineArea2(square), 2);
  assert.equal(outlineArea2([...square].reverse()), -2);
});

test("a heavier class is a longer and wider mark", () => {
  assert.ok(MARK_LENGTH_PX.small < MARK_LENGTH_PX.medium && MARK_LENGTH_PX.medium < MARK_LENGTH_PX.large);
  assert.ok(span("small") < span("medium") && span("medium") < span("large"));
  // Wings much wider than the fuselage is long read as a cross, not a plane.
  for (const size of PLANES) assert.ok(span(size) <= MARK_LENGTH_PX[size] * 1.1, size);
});

test("a mark's radius reaches its edge, the helicopter's rotor included", () => {
  for (const size of PLANES) assert.equal(markRadiusPx(size), MARK_LENGTH_PX[size] / 2);
  const reach = markRadiusPx("rotor");
  for (const points of rotorOutlines()) {
    for (const [x, y] of points) assert.ok(Math.hypot(x, y) <= reach + 1e-9, `(${x}, ${y})`);
  }
  const { cabin } = ROTOR_MARK;
  assert.ok(reach >= Math.abs(cabin.cy) + cabin.ry);
});

test("the helicopter's parts wind clockwise, so they fill as one shape", () => {
  const outlines = rotorOutlines();
  assert.equal(outlines.length, 4);
  for (const points of outlines) assert.ok(outlineArea2(points) > 0);
});

test("the helicopter's blades cross at the hub, and it is no bigger than an airliner", () => {
  const { hub } = ROTOR_MARK;
  for (const [[x0, y0], [x1, y1]] of rotorBlades()) {
    assert.ok(Math.abs((x0 + x1) / 2 - hub.x) < 1e-9 && Math.abs((y0 + y1) / 2 - hub.y) < 1e-9);
  }
  const ys = rotorOutlines().flatMap((points) => points.map(([, y]) => y));
  assert.ok(Math.max(...ys) - Math.min(...ys) <= MARK_LENGTH_PX.medium);
});

test("every size the wake table gives has a mark", () => {
  const sizes = new Set(
    (["L", "M", "H", "J", null] as const).flatMap((wake) => [
      markSize({ wake, rotorcraft: false }),
      markSize({ wake, rotorcraft: true }),
    ]),
  );
  for (const size of sizes) assert.ok(MARK_SIZES.includes(size), size);
});
