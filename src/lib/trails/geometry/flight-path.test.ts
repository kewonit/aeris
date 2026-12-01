import assert from "node:assert/strict";
import test from "node:test";

import type { TrailSample } from "../types";
import {
  flyStraight,
  maxTurnRateDegS,
  pathStateAt,
  segmentVertices,
  type PathVertex,
} from "./flight-path";

const METERS_PER_DEGREE = 111_320;
const LAT = 37.5;
const METERS_PER_LNG = METERS_PER_DEGREE * Math.cos((LAT * Math.PI) / 180);
const KNOT = 0.514444;
const T0 = 1_000_000;

function metersBetween(
  a: { lng: number; lat: number },
  b: { lng: number; lat: number },
): number {
  return Math.hypot(
    (b.lng - a.lng) * METERS_PER_LNG,
    (b.lat - a.lat) * METERS_PER_DEGREE,
  );
}

function angleDelta(a: number, b: number): number {
  return ((((b - a) % 360) + 540) % 360) - 180;
}

/**
 * A sample on a steady turn as a feed reports it: `rate` °/s to the right
 * at `speed` m/s, from heading east at the origin, every `everyMs`.
 */
function turn(
  index: number,
  { rate = 2, speed = 230, everyMs = 5_000, alt = 3_000 } = {},
): TrailSample {
  const radius = speed / ((rate * Math.PI) / 180);
  const seconds = (index * everyMs) / 1_000;
  const track = 90 + rate * seconds;
  const angle = ((track - 90) * Math.PI) / 180;
  return {
    t: T0 + index * everyMs,
    lng: -122 + (radius * Math.sin(angle)) / METERS_PER_LNG,
    lat: LAT + (radius * (Math.cos(angle) - 1)) / METERS_PER_DEGREE,
    alt,
    onGround: false,
    speed,
    track,
    climb: 0,
  };
}

function straight(
  index: number,
  { speed = 230, everyMs = 5_000, alt = 3_000, climb = 0 } = {},
): TrailSample {
  const seconds = (index * everyMs) / 1_000;
  return {
    t: T0 + index * everyMs,
    lng: -122 + (speed * seconds) / METERS_PER_LNG,
    lat: LAT,
    alt: alt + climb * seconds,
    onGround: false,
    speed,
    track: 90,
    climb,
  };
}

test("the path runs through every report exactly", () => {
  const samples = Array.from({ length: 8 }, (_, index) => turn(index));
  for (const sample of samples.slice(0, -1)) {
    const at = pathStateAt(samples, sample.t)!;
    assert.ok(metersBetween(at, sample) < 1e-6);
    assert.equal(at.alt, sample.alt);
    assert.equal(at.extrapolating, false);
  }
});

test("speed and direction carry on smoothly through every report", () => {
  const samples = Array.from({ length: 8 }, (_, index) =>
    turn(index, { rate: 3, speed: 70 }),
  );
  for (const sample of samples.slice(1, -1)) {
    const before = { ...pathStateAt(samples, sample.t - 1)! };
    const after = pathStateAt(samples, sample.t + 1)!;
    assert.ok(Math.abs(before.speed - after.speed) < 0.05);
    assert.ok(Math.abs(angleDelta(before.heading!, after.heading!)) < 0.05);
  }
});

test("a steady turn is flown at its reported speed and rate, along its track", () => {
  const samples = Array.from({ length: 12 }, (_, index) => turn(index));
  for (let t = samples[1].t; t < samples[10].t; t += 100) {
    const at = pathStateAt(samples, t)!;
    assert.ok(Math.abs(at.speed / 230 - 1) < 0.03, `${at.speed} m/s`);
    assert.ok(Math.abs(at.turnRate - 2) < 0.3, `${at.turnRate}°/s`);
    const expected = 90 + 2 * ((t - T0) / 1_000);
    assert.ok(Math.abs(angleDelta(expected, at.heading!)) < 0.5);
  }
});

test("straight and level flight is drawn straight, level and steady", () => {
  const samples = Array.from({ length: 6 }, (_, index) => straight(index));
  for (let t = T0; t < samples[5].t; t += 250) {
    const at = pathStateAt(samples, t)!;
    assert.ok(Math.abs(at.speed - 230) < 1e-6);
    assert.ok(Math.abs(at.heading! - 90) < 1e-6);
    assert.ok(Math.abs(at.lat - LAT) < 1e-12);
    assert.equal(at.alt, 3_000);
    assert.ok(Math.abs(at.turnRate) < 1e-9);
  }
});

test("a new report never moves the path already flown", () => {
  const samples = Array.from({ length: 10 }, (_, index) => turn(index));
  const before = samples.slice(0, 9);
  for (let t = samples[0].t; t <= samples[8].t; t += 500) {
    const was = { ...pathStateAt(before, t)! };
    const now = pathStateAt(samples, t)!;
    assert.equal(was.lng, now.lng);
    assert.equal(was.lat, now.lat);
    assert.equal(was.alt, now.alt);
  }
});

test("a hovering aircraft keeps its heading while its positions scatter", () => {
  // A helicopter reporting 1 m/s, its positions scattered by about 10 m.
  const scatter = [
    [0, 0],
    [8, -6],
    [-5, 9],
    [7, 4],
  ];
  const samples = scatter.map(([east, north], index) => ({
    t: T0 + index * 5_000,
    lng: -122 + east / METERS_PER_LNG,
    lat: LAT + north / METERS_PER_DEGREE,
    alt: 150,
    onGround: false,
    speed: 1,
    track: index * 90,
    climb: 0,
  }));
  for (let t = T0; t <= samples[3].t + 10_000; t += 250) {
    const at = pathStateAt(samples, t)!;
    assert.equal(at.heading, null, `turned to ${at.heading} at ${t}`);
    assert.equal(at.turnRate, 0);
  }
  // Flown on, it stays where it last was.
  const later = pathStateAt(samples, samples[3].t + 10_000)!;
  assert.ok(metersBetween(later, samples[3]) < 1e-6);
});

test("a track far off the way the aircraft went is not followed backwards", () => {
  const samples = Array.from({ length: 4 }, (_, index) => straight(index));
  // A stale track pointing back the way it came.
  samples[2] = { ...samples[2], track: 270 };
  for (let t = samples[1].t; t <= samples[3].t; t += 100) {
    const at = pathStateAt(samples, t)!;
    assert.ok(Math.abs(angleDelta(90, at.heading!)) < 90, `${at.heading}`);
  }
});

test("noisy speeds bend the curve no more than a third", () => {
  const samples = Array.from({ length: 4 }, (_, index) => straight(index));
  samples[1] = { ...samples[1], speed: 600 };
  samples[2] = { ...samples[2], speed: 20 };
  for (let t = samples[0].t; t <= samples[3].t; t += 100) {
    const at = pathStateAt(samples, t)!;
    assert.ok(at.speed > 0.5 * 230 && at.speed < 1.6 * 230, `${at.speed}`);
  }
});

test("a climb levels off without overshooting, and altitude steps do not bob", () => {
  // Climbing at 10 m/s, then level: the curve never passes the level.
  const samples = [0, 1, 2, 3, 4, 5].map((index) =>
    index < 3
      ? straight(index, { climb: 10 })
      : { ...straight(index), alt: 3_100, climb: 0 },
  );
  for (let t = T0; t <= samples[5].t; t += 100) {
    const at = pathStateAt(samples, t)!;
    assert.ok(at.alt! <= 3_100 + 1e-6, `${at.alt}`);
  }
  // A 25 ft flicker in level flight is held level at each report.
  const level = Array.from({ length: 5 }, (_, index) => ({
    ...straight(index),
    alt: index % 2 ? 3_007.62 : 3_000,
    climb: index % 2 ? 1.5 : -1.5,
  }));
  for (const sample of level.slice(0, -1)) {
    assert.equal(pathStateAt(level, sample.t)!.climb, 0);
  }
});

test("past the newest report the aircraft flies on, its turn easing out", () => {
  const samples = Array.from({ length: 6 }, (_, index) => turn(index));
  const last = samples[5];
  const start = pathStateAt(samples, last.t)!;
  const startHeading = start.heading!;
  const later = pathStateAt(samples, last.t + 10_000)!;
  assert.equal(later.extrapolating, true);
  assert.ok(Math.abs(later.speed - 230) < 1);
  // Turning right still, but more gently than the 2°/s it reported.
  const turned = angleDelta(startHeading, later.heading!);
  assert.ok(turned > 5 && turned < 20, `${turned}°`);
  assert.ok(later.turnRate > 0 && later.turnRate < 2);
});

test("flown on, no aircraft turns faster than its speed allows", () => {
  // Reports a fifth of a turn in 5 s at cruise: noise, not a manoeuvre.
  const samples = [straight(0, { speed: 240 }), straight(1, { speed: 240 })];
  samples[1] = { ...samples[1], track: 140 };
  const later = pathStateAt(samples, samples[1].t + 500)!;
  assert.ok(Math.abs(later.turnRate) <= maxTurnRateDegS(240) + 1e-9);
  assert.ok(maxTurnRateDegS(240) < 1.4);
});

test("turn limits fall with speed, as civil aircraft fly", () => {
  assert.ok(Math.abs(maxTurnRateDegS(450 * KNOT) - 1.4) < 0.01);
  assert.ok(Math.abs(maxTurnRateDegS(140 * KNOT) - 4.5) < 0.01);
  assert.equal(maxTurnRateDegS(60 * KNOT), 6);
});

test("flown on, a climb holds and then levels off gently", () => {
  const samples = [0, 1, 2].map((index) => straight(index, { climb: 10 }));
  const early = pathStateAt(samples, samples[2].t + 10_000)!;
  assert.ok(Math.abs(early.climb - 10) < 1e-6);
  const late = pathStateAt(samples, samples[2].t + 60_000)!;
  assert.equal(late.climb, 0);
  // It took ten seconds or more to level off, never snapping level.
  const levelling = pathStateAt(samples, samples[2].t + 20_000)!;
  assert.ok(levelling.climb > 5 && levelling.climb < 10);
});

test("a landing flown on touches down and brakes to taxi speed", () => {
  const samples = [0, 1].map((index) => ({
    ...straight(index, { speed: 70, climb: -3.5 }),
    alt: 60 - index * 17.5,
  }));
  // Down in about 12 s, then 48 s of braking from 70 m/s.
  const landed = pathStateAt(samples, samples[1].t + 75_000)!;
  assert.equal(landed.onGround, true);
  assert.equal(landed.alt, 0);
  assert.ok(Math.abs(landed.speed - 8) < 1e-6);
});

test("a taxiing aircraft with no newer report rolls to a stop", () => {
  const samples = [0, 1].map((index) => ({
    ...straight(index, { speed: 8 }),
    alt: 0,
    onGround: true,
    climb: 0,
  }));
  const stopped = pathStateAt(samples, samples[1].t + 30_000)!;
  assert.equal(stopped.speed, 0);
  assert.equal(stopped.onGround, true);
});

test("before its first report, a new aircraft runs in along its track", () => {
  const samples = [straight(0), straight(1)];
  const before = pathStateAt(samples, T0 - 4_000)!;
  assert.equal(before.extrapolating, true);
  assert.ok(Math.abs(metersBetween(before, samples[0]) - 920) < 1);
  assert.ok(before.lng < samples[0].lng);
});

test("a lone report flies on along its own track and speed", () => {
  const [sample] = [straight(0)];
  const later = pathStateAt([sample], T0 + 2_000)!;
  assert.ok(Math.abs(metersBetween(later, sample) - 460) < 1);
  assert.equal(flyStraight(sample, 2_000).lat, sample.lat);
  assert.ok(Math.abs(metersBetween(flyStraight(sample, 2_000), sample) - 460) < 1);
});

test("trail points are added only where the path bends, and lie on it", () => {
  const flat: PathVertex[] = [];
  const steady = Array.from({ length: 3 }, (_, index) => straight(index));
  segmentVertices(steady, 0, (vertex) => flat.push(vertex));
  assert.equal(flat.length, 0);

  const bent: PathVertex[] = [];
  const turning = Array.from({ length: 3 }, (_, index) => turn(index));
  segmentVertices(turning, 0, (vertex) => bent.push(vertex));
  assert.ok(bent.length >= 2);
  for (const vertex of bent) {
    const at = pathStateAt(turning, vertex.t)!;
    assert.ok(metersBetween(at, vertex) < 1e-6);
  }
});
