import assert from "node:assert/strict";
import test from "node:test";

import type { FlightState } from "@/lib/opensky";
import { pathStateAt } from "@/lib/trails/geometry/flight-path";
import type { TrailSample, TrailTrack } from "@/lib/trails/types";

import {
  createDrawnFlights,
  createTrafficMotion,
  newestPart,
  normalizeBearing,
  placeTraffic,
} from "./flight-interpolation";
import { horizontalDistanceFromLngLat } from "./flight-math";

const LAT = 37.5;
const METERS_PER_LNG = 111_320 * Math.cos((LAT * Math.PI) / 180);
const T0 = 1_000_000;

function flight(overrides: Partial<FlightState> = {}): FlightState {
  return {
    icao24: "abc123",
    longitude: -122,
    latitude: LAT,
    baroAltitude: 3_000,
    onGround: false,
    velocity: 230,
    trueTrack: 90,
    ...overrides,
  } as FlightState;
}

/** Eastbound at 230 m/s, a report every 5 s, as the trail store keeps them. */
function sample(index: number, overrides: Partial<TrailSample> = {}): TrailSample {
  return {
    t: T0 + index * 5_000,
    lng: -122 + (230 * index * 5) / METERS_PER_LNG,
    lat: LAT,
    alt: 3_000,
    onGround: false,
    speed: 230,
    track: 90,
    climb: 0,
    ...overrides,
  };
}

function trackOf(parts: TrailSample[][], revision = 1): TrailTrack {
  return { icao24: "abc123", parts, revision, hasHistory: false };
}

function drawnAt(
  tracks: Map<string, TrailTrack>,
  time: number,
  motion: ReturnType<typeof createTrafficMotion>,
  reported = [flight()],
): FlightState {
  const drawn = createDrawnFlights(reported);
  placeTraffic(drawn, reported, tracks, time, motion);
  return drawn[0];
}

function metres(a: FlightState, b: { lng: number; lat: number }): number {
  return horizontalDistanceFromLngLat(a.longitude!, a.latitude!, b.lng, b.lat);
}

test("bearings wrap into 0–360", () => {
  assert.equal(normalizeBearing(-90), 270);
  assert.equal(normalizeBearing(450), 90);
});

test("an aircraft is drawn on its trail's newest part, at the playback time", () => {
  const part = [sample(0), sample(1), sample(2), sample(3)];
  const tracks = new Map([["abc123", trackOf([[sample(-30)], part])]]);
  assert.equal(newestPart(tracks.get("abc123")), part);

  const time = T0 + 7_500;
  const drawn = drawnAt(tracks, time, createTrafficMotion());
  const expected = pathStateAt(part, time)!;
  assert.equal(drawn.longitude, expected.lng);
  assert.equal(drawn.latitude, expected.lat);
  assert.equal(drawn.baroAltitude, 3_000);
  assert.ok(Math.abs(drawn.trueTrack! - 90) < 1e-9);
});

test("an aircraft with no report time is drawn as reported", () => {
  const reported = flight({ longitude: -121.5, trueTrack: 45 });
  const drawn = drawnAt(new Map(), T0, createTrafficMotion(), [reported]);
  assert.equal(drawn.longitude, -121.5);
  assert.equal(drawn.trueTrack, 45);
  assert.notEqual(drawn, reported);
});

test("a new aircraft is drawn where its trail will put it, before the trail has it", () => {
  const reported = flight({
    provenance: {
      responseTime: T0 + 500,
      observationTime: T0,
      positionAgeSeconds: 0.5,
      contributingSources: [],
      positionProvider: "adsb.lol",
    },
  });
  const motion = createTrafficMotion();
  // Drawn 8 s behind its report: back along its track, at its speed.
  const early = drawnAt(new Map(), T0 - 8_000, motion, [reported]);
  assert.ok(Math.abs(metres(early, { lng: -122, lat: LAT }) - 230 * 8) < 1);
  assert.ok(early.longitude! < -122);

  // A frame later the trail has the same report: no jump.
  const tracks = new Map([["abc123", trackOf([[sample(0)]])]]);
  const later = drawnAt(tracks, T0 - 8_000 + 33, motion, [reported]);
  assert.ok(Math.abs(metres(later, { lng: early.longitude!, lat: early.latitude! }) - 230 * 0.033) < 0.1);
});

test("an aircraft without a position is passed through untouched", () => {
  const reported = flight({ longitude: null, latitude: null });
  const [drawn] = createDrawnFlights([reported]);
  placeTraffic([drawn], [reported], new Map(), T0, createTrafficMotion());
  assert.equal(drawn, reported);
  assert.equal(drawn.longitude, null);
});

test("a landing is drawn touching down when its path does, not when reported", () => {
  const part = [
    sample(0, { alt: 35, climb: -3.5 }),
    sample(1, { alt: 17.5, climb: -3.5 }),
    sample(2, { alt: 0, onGround: true, climb: 0 }),
  ];
  const tracks = new Map([["abc123", trackOf([part])]]);
  const motion = createTrafficMotion();
  // The feed already says it is down; the drawn aircraft is still flying.
  const landed = [flight({ onGround: true, baroAltitude: null })];
  const flying = drawnAt(tracks, T0 + 6_000, motion, landed);
  assert.equal(flying.onGround, false);
  assert.ok(flying.baroAltitude! > 0);
  assert.equal(drawnAt(tracks, T0 + 10_000, motion, landed).onGround, true);
});

test("a late report folds in without a jump or a lurch, and settles on the path", () => {
  // Flown on past its newest report, the aircraft keeps going east; the
  // late report shows it began a gentle right turn.
  const early = [sample(0), sample(1), sample(2)];
  const late = [
    ...early,
    sample(3, {
      lat: LAT - 120 / 111_320,
      track: 100,
    }),
  ];
  const motion = createTrafficMotion();
  const before = new Map([["abc123", trackOf([early])]]);
  const after = new Map([["abc123", trackOf([late], 2)]]);

  const changeAt = T0 + 12_000;
  const frame = 1_000 / 30;
  const positions: FlightState[] = [];
  for (let time = changeAt - 10 * frame; time < changeAt + 25_000; time += frame) {
    positions.push({
      ...drawnAt(time < changeAt ? before : after, time, motion),
    });
  }
  const speeds = positions
    .slice(1)
    .map((now, index) => metres(now, { lng: positions[index].longitude!, lat: positions[index].latitude! }) / (frame / 1_000));
  for (let index = 1; index < speeds.length; index += 1) {
    // Never more than a few m/s different from one frame to the next...
    assert.ok(Math.abs(speeds[index] - speeds[index - 1]) < 2, `frame ${index}`);
    // ...and never more than 30% off its speed.
    assert.ok(Math.abs(speeds[index] / 230 - 1) < 0.3, `${speeds[index]} m/s`);
  }
  // Once the correction has run out, it is exactly on its new path.
  const end = changeAt + 24_000;
  const settled = drawnAt(after, end, motion);
  const onPath = pathStateAt(late, end)!;
  assert.ok(metres(settled, onPath) < 1e-6);
});

test("a report kilometres off what could be flown places the aircraft afresh", () => {
  const motion = createTrafficMotion();
  const near = new Map([["abc123", trackOf([[sample(0), sample(1)]])]]);
  drawnAt(near, T0 + 2_000, motion);
  const far = [sample(0, { lng: -110 }), sample(1, { lng: -110 + 0.01 })];
  const moved = new Map([["abc123", trackOf([far], 2)]]);
  const drawn = drawnAt(moved, T0 + 2_000, motion);
  assert.ok(metres(drawn, pathStateAt(far, T0 + 2_000)!) < 1e-6);
});

test("a standing aircraft keeps pointing the way it last moved", () => {
  const part = [
    sample(0, { onGround: true, alt: 0, speed: 5, track: 200 }),
    sample(1, { onGround: true, alt: 0, speed: 0, track: 200, lng: sample(0).lng - 0.0001, lat: LAT - 0.0002 }),
  ];
  const tracks = new Map([["abc123", trackOf([part])]]);
  const motion = createTrafficMotion();
  // It rolls south-west, about 202°, and stops at its second report.
  const moving = drawnAt(tracks, T0 + 2_500, motion).trueTrack!;
  assert.ok(Math.abs(moving - 202) < 25, `${moving}`);
  const stopped = drawnAt(tracks, T0 + 5_000, motion).trueTrack!;
  assert.ok(Math.abs(stopped - 202) < 25, `${stopped}`);
  assert.equal(drawnAt(tracks, T0 + 60_000, motion).trueTrack, stopped);
});

test("aircraft no longer reported are forgotten", () => {
  const motion = createTrafficMotion();
  const tracks = new Map([["abc123", trackOf([[sample(0), sample(1)]])]]);
  drawnAt(tracks, T0 + 1_000, motion);
  assert.ok(motion.stateOf("abc123"));
  motion.retain(new Set());
  assert.equal(motion.stateOf("abc123"), null);
});
