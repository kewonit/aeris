import assert from "node:assert/strict";
import { test } from "node:test";
import { affineFromPoints, mercatorX, mercatorY, provisionalView } from "./scope-renderer";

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
