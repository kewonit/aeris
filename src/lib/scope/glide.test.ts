import assert from "node:assert/strict";
import test from "node:test";

import {
  framePace,
  GLIDE_FRAME_PX,
  glideFrameMs,
  glides,
  mercatorVelocity,
  SETTLE_FRAME_PX,
  SETTLE_MS,
  settleRemaining,
  stepPx,
} from "./glide";

test("marks glide zoomed in and step zoomed out", () => {
  // 800 px tall: 40 nmi is 10 px a mile, 8 nmi is 50.
  assert.equal(glides(10, 1_000), false);
  assert.equal(glides(50, 1_000), true);
  // 250 kt for a second is about a fourteenth of a mile.
  assert.ok(Math.abs(stepPx(250, 1_000, 50) - 3.47) < 0.01);
});

test("no speed, sweep or scale means no step", () => {
  assert.equal(stepPx(0, 1_000, 50), 0);
  assert.equal(stepPx(250, 0, 50), 0);
  assert.equal(stepPx(250, 1_000, Number.NaN), 0);
  assert.equal(glides(Number.POSITIVE_INFINITY, Number.NaN), false);
});

test("a correction eases out from all of it to none, without a jolt either end", () => {
  assert.equal(settleRemaining(0), 1);
  assert.equal(settleRemaining(-5), 1);
  assert.equal(settleRemaining(Number.NaN), 1);
  assert.equal(settleRemaining(SETTLE_MS), 0);
  assert.equal(settleRemaining(SETTLE_MS * 3), 0);
  assert.ok(Math.abs(settleRemaining(SETTLE_MS / 2) - 0.5) < 1e-9);
  let last = 1;
  for (let ms = 10; ms <= SETTLE_MS; ms += 10) {
    const now = settleRemaining(ms);
    assert.ok(now <= last, `${ms}`);
    last = now;
  }
  // Smoothstep: barely moving just after the sweep and just before the end.
  assert.ok(1 - settleRemaining(SETTLE_MS * 0.02) < 0.002);
  assert.ok(settleRemaining(SETTLE_MS * 0.98) < 0.002);
});

test("a mark flies the way its track points, at its ground speed", () => {
  const east = mercatorVelocity(60, 90, 0);
  assert.ok(east);
  // 60 kt for an hour along the equator is one degree of longitude.
  assert.ok(Math.abs(east.vx * 3_600_000 - 1 / 360) < 1e-12);
  assert.ok(Math.abs(east.vy) < 1e-18);
  const north = mercatorVelocity(60, 0, 0);
  assert.ok(north && north.vy < 0 && Math.abs(north.vx) < 1e-18);
  const south = mercatorVelocity(60, 180, 0);
  assert.ok(south && south.vy > 0);
  // Mercator stretches toward the poles: the same speed covers more of the map.
  const far = mercatorVelocity(60, 90, 60);
  assert.ok(far && Math.abs(far.vx - east.vx * 2) < 1e-15);
});

test("without a speed or a track a mark stays where the sweep put it", () => {
  assert.equal(mercatorVelocity(null, 90, 40), null);
  assert.equal(mercatorVelocity(250, null, 40), null);
  assert.equal(mercatorVelocity(0, 90, 40), null);
  assert.equal(mercatorVelocity(Number.NaN, 90, 40), null);
});

test("frames come as often as the fastest mark needs, and not at all when still", () => {
  assert.equal(glideFrameMs(0), Number.POSITIVE_INFINITY);
  assert.equal(glideFrameMs(Number.NaN), Number.POSITIVE_INFINITY);
  assert.equal(glideFrameMs(GLIDE_FRAME_PX / 16), 16);
  assert.equal(framePace(0.01, 0), 0.01);
  // An easing correction asks for coarser steps than flight does.
  assert.equal(framePace(0, 0.06), (0.06 * GLIDE_FRAME_PX) / SETTLE_FRAME_PX);
  assert.equal(framePace(0.05, 0.06), Math.max(0.05, (0.06 * GLIDE_FRAME_PX) / SETTLE_FRAME_PX));
  assert.equal(framePace(-1, Number.NaN), 0);
});
