import assert from "node:assert/strict";
import test from "node:test";

import type { FlightState, FlightTrack } from "@/lib/opensky";

import type { TrailSample } from "../types";
import {
  buildParts,
  MAX_PART_GAP_MS,
  mergeHistoryAndLive,
  sampleFromFlight,
  smoothQuantizedAltitudes,
  splitIntoParts,
  trackToSamples,
} from "./trail-parts";

/** A sample `index` steps east of the origin, 5 s and about 1.1 km apart. */
function eastbound(
  index: number,
  overrides: Partial<TrailSample> = {},
): TrailSample {
  return {
    t: 1_000_000 + index * 5_000,
    lng: -122 + index * 0.0125,
    lat: 37.5,
    alt: 3_000,
    onGround: false,
    ...overrides,
  };
}

test("history is cut where the live samples begin, so the trail never folds back", () => {
  // History runs right up to the newest position; live began 10 samples ago.
  const history = Array.from({ length: 40 }, (_, index) => eastbound(index));
  const live = Array.from({ length: 10 }, (_, index) => eastbound(30 + index));

  const merged = mergeHistoryAndLive(history, live);

  assert.equal(merged.length, 40);
  for (let index = 1; index < merged.length; index += 1) {
    assert.ok(merged[index].t > merged[index - 1].t);
    assert.ok(merged[index].lng > merged[index - 1].lng);
  }
  assert.equal(merged[30], live[0]);
});

function waypoint(
  time: number,
  latitude: number | null,
  longitude: number,
  baroAltitude: number | null,
  onGround: boolean,
) {
  return { time, latitude, longitude, baroAltitude, trueTrack: 90, onGround };
}

test("provider tracks in Unix seconds become millisecond samples in time order", () => {
  const track: FlightTrack = {
    icao24: "abc123",
    startTime: 1_700_000_000,
    endTime: 1_700_000_060,
    callsign: null,
    path: [
      waypoint(1_700_000_060, 37.6, -122.3, 900, false),
      waypoint(1_700_000_000, 37.6, -122.4, null, true),
      waypoint(1_700_000_060, 37.6, -122.3, 900, false),
      waypoint(1_700_000_030, null, -122.35, 500, false),
    ],
  };

  // The track's direction comes with each sample, to shape the curve.
  const motion = { speed: null, track: 90, climb: null };
  assert.deepEqual(trackToSamples(track), [
    { t: 1_700_000_000_000, lng: -122.4, lat: 37.6, alt: 0, onGround: true, ...motion },
    { t: 1_700_000_060_000, lng: -122.3, lat: 37.6, alt: 900, onGround: false, ...motion },
  ]);
});

test("a trace's ground speed comes with its samples", () => {
  const [sample] = trackToSamples({
    icao24: "abc123",
    startTime: 1_700_000_000,
    endTime: 1_700_000_000,
    callsign: null,
    path: [{ ...waypoint(1_700_000_000, 37.6, -122.4, 900, false), velocity: 120 }],
  });

  assert.equal(sample.speed, 120);
  assert.equal(sample.track, 90);
});

test("a lone altitude glitch is smoothed out of its part, and gaps filled", () => {
  const samples = Array.from({ length: 6 }, (_, index) => eastbound(index));
  samples[2] = { ...samples[2], alt: 0 };
  samples[4] = { ...samples[4], alt: null };

  const [part] = splitIntoParts(samples);

  assert.deepEqual(
    part.map((sample) => sample.alt),
    [3_000, 3_000, 3_000, 3_000, 3_000, 3_000],
  );
  // Samples that needed no change are the same objects.
  assert.equal(part[0], samples[0]);
});

test("a long gap in reception starts a new part instead of a straight line across it", () => {
  const before = [eastbound(0), eastbound(1)];
  const after = [
    eastbound(2, { t: eastbound(1).t + MAX_PART_GAP_MS + 1 }),
    eastbound(3, { t: eastbound(1).t + MAX_PART_GAP_MS + 5_001 }),
  ];

  assert.deepEqual(splitIntoParts([...before, ...after]), [before, after]);
});

test("a jump no aircraft could fly starts a new part", () => {
  const samples = [
    eastbound(0),
    eastbound(1),
    eastbound(2, { lng: -110 }),
    eastbound(3, { lng: -109.99 }),
  ];

  assert.deepEqual(splitIntoParts(samples), [
    samples.slice(0, 2),
    samples.slice(2),
  ]);
});

test("a single bad position between two good ones is dropped", () => {
  const samples = [
    eastbound(0),
    eastbound(1),
    eastbound(2, { lat: 39 }),
    eastbound(3),
    eastbound(4),
  ];

  assert.deepEqual(splitIntoParts(samples), [
    [samples[0], samples[1], samples[3], samples[4]],
  ]);
});

test("ordinary flight stays in one part", () => {
  const samples = Array.from({ length: 20 }, (_, index) => eastbound(index));

  assert.deepEqual(splitIntoParts(samples), [samples]);
});

test("a position flung sideways off a straight line is dropped", () => {
  // Reachable in the time, but 3.3 km off a line its neighbours agree on.
  const samples = [
    eastbound(0),
    eastbound(1),
    eastbound(2, { lat: 37.53 }),
    eastbound(3),
    eastbound(4),
  ];

  assert.deepEqual(splitIntoParts(samples), [
    [samples[0], samples[1], samples[3], samples[4]],
  ]);
});

test("a tight U-turn keeps its apex", () => {
  const samples = [
    eastbound(0),
    eastbound(1),
    eastbound(2, { lat: 37.501 }),
    eastbound(1, { t: eastbound(3).t, lat: 37.502 }),
    eastbound(0, { t: eastbound(4).t, lat: 37.502 }),
  ];

  assert.deepEqual(splitIntoParts(samples), [samples]);
});

test("a sample after an unwatched turn starts a new part", () => {
  const samples = [
    eastbound(0),
    eastbound(1),
    eastbound(2, { afterGap: true }),
    eastbound(3),
  ];

  assert.deepEqual(splitIntoParts(samples), [
    samples.slice(0, 2),
    samples.slice(2),
  ]);
});

test("history fills a stretch the live samples missed", () => {
  const history = Array.from({ length: 40 }, (_, index) => eastbound(index));
  const live = [eastbound(10), eastbound(11), eastbound(30, { afterGap: true })];

  const merged = mergeHistoryAndLive(history, live);

  assert.equal(merged.length, 31);
  assert.deepEqual(
    merged.map((sample) => sample.t),
    history.slice(0, 31).map((sample) => sample.t),
  );
  assert.ok(!merged.at(-1)!.afterGap);
  assert.equal(splitIntoParts(merged).length, 1);
});

test("a live gap history does not cover stays a gap", () => {
  const history = Array.from({ length: 5 }, (_, index) => eastbound(index));
  const live = [eastbound(10), eastbound(11), eastbound(30, { afterGap: true })];

  assert.equal(mergeHistoryAndLive(history, live).at(-1)!.afterGap, true);
});

test("positions off the globe are not samples", () => {
  const track: FlightTrack = {
    icao24: "abc123",
    startTime: 1_700_000_000,
    endTime: 1_700_000_010,
    callsign: null,
    path: [
      waypoint(1_700_000_000, 91, -122, 3_000, false),
      waypoint(1_700_000_005, 37.5, 200, 3_000, false),
      waypoint(1_700_000_010, 37.5, -122, 3_000, false),
    ],
  };

  assert.deepEqual(
    trackToSamples(track).map((sample) => sample.t),
    [1_700_000_010_000],
  );
  assert.equal(
    sampleFromFlight({
      longitude: -122,
      latitude: -95,
      baroAltitude: 3_000,
      onGround: false,
      provenance: { observationTime: 1 },
    } as FlightState),
    null,
  );
});

test("of two track points at one moment, the one with a height is kept", () => {
  const track: FlightTrack = {
    icao24: "abc123",
    startTime: 1_700_000_000,
    endTime: 1_700_000_000,
    callsign: null,
    path: [
      waypoint(1_700_000_000, 37.5, -122, null, false),
      waypoint(1_700_000_000, 37.5, -122, 3_000, false),
    ],
  };

  assert.deepEqual(
    trackToSamples(track).map((sample) => sample.alt),
    [3_000],
  );
});

test("a sample after an unwatched stretch is never dropped as a spike", () => {
  // Off to the side, but it starts a new stretch, so its break must stay.
  const samples = [
    eastbound(0),
    eastbound(1),
    eastbound(2, { lat: 37.53, afterGap: true }),
    eastbound(3),
  ];

  assert.deepEqual(splitIntoParts(samples), [
    samples.slice(0, 2),
    samples.slice(2),
  ]);
});

const FT = 0.3048;

/** Samples a minute apart at the given altitudes in feet. */
function atFeet(feet: number[], start = 0): TrailSample[] {
  return feet.map((altitude, index) =>
    eastbound(start + index, {
      t: 1_000_000 + (start + index) * 60_000,
      alt: altitude * FT,
    }),
  );
}

test("a descent rounded down to whole thousands of feet becomes smooth", () => {
  // OpenSky's track readings while descending through 6,000-1,000 ft.
  const rounded = atFeet([6000, 6000, 5000, 4000, 4000, 3000, 2000, 1000, 1000]);
  const smooth = smoothQuantizedAltitudes(rounded).map((sample) => sample.alt! / FT);

  // It falls the whole way, with no flat treads left between the steps...
  for (let index = 1; index < smooth.length; index += 1) {
    assert.ok(smooth[index] < smooth[index - 1], `falling at ${index}`);
  }
  // ...and each height stays inside the band its rounded reading allows.
  rounded.forEach((sample, index) => {
    const reading = sample.alt! / FT;
    assert.ok(smooth[index] >= reading - 1e-6 && smooth[index] <= reading + 1000);
  });
});

test("a level run of rounded readings sits mid-band, and the ground stays at 0", () => {
  const level = atFeet([1000, 1000, 1000, 1000, 1000]);
  level.push(eastbound(9, { t: 1_000_000 + 9 * 60_000, alt: 0, onGround: true }));

  const smooth = smoothQuantizedAltitudes(level);
  for (const sample of smooth.slice(0, 5)) {
    assert.ok(Math.abs(sample.alt! / FT - 1500) < 1);
  }
  assert.equal(smooth[5].alt, 0);
});

test("finer altitudes are not taken for rounded ones", () => {
  const fine = atFeet([6025, 5950, 5875, 5800, 5725, 5650]);

  assert.equal(smoothQuantizedAltitudes(fine), fine);
});

test("history meets the live trail at the live height, easing in over two minutes", () => {
  // History rounded to 1,000 ft; live says 1,800 ft at the hand-over.
  const history = atFeet([1000, 1000, 1000, 1000]).map((sample, index) => ({
    ...sample,
    t: 1_000_000 + index * 30_000,
  }));
  const live = [
    eastbound(5, { t: 1_000_000 + 4 * 30_000, alt: 1800 * FT }),
    eastbound(6, { t: 1_000_000 + 5 * 30_000, alt: 1800 * FT }),
  ];

  const merged = mergeHistoryAndLive(history, live);
  const feet = merged.map((sample) => Math.round(sample.alt! / FT));

  // The last history sample is at the live height; earlier ones ease up to it.
  assert.equal(feet[3], 1800);
  assert.ok(feet[2] > 1000 && feet[2] < 1800);
  assert.ok(feet[0] >= 1000 && feet[0] < feet[1]);
  assert.deepEqual(feet.slice(4), [1800, 1800]);
});

test("history older than two minutes before the hand-over keeps its height", () => {
  const history = atFeet([1000, 1000, 1000, 1000]);
  const live = [eastbound(5, { t: 1_000_000 + 4 * 60_000, alt: 1800 * FT })];

  const merged = mergeHistoryAndLive(history, live);
  assert.ok(Math.abs(merged[0].alt! / FT - 1000) < 1);
  assert.ok(Math.abs(merged[3].alt! / FT - 1800) < 1);
});

test("history filling a live gap meets the live trail at both ends", () => {
  const history = Array.from({ length: 6 }, (_, index) =>
    eastbound(index + 1, {
      t: 1_000_000 + (index + 1) * 20_000,
      alt: 3000 * FT,
    }),
  );
  const live = [
    eastbound(0, { t: 1_000_000, alt: 3200 * FT }),
    eastbound(8, { t: 1_000_000 + 8 * 20_000, alt: 2800 * FT, afterGap: true }),
  ];

  const merged = mergeHistoryAndLive(history, live);
  const feet = merged.map((sample) => Math.round(sample.alt! / FT));

  assert.equal(merged.length, 8);
  assert.equal(feet[1], 3200);
  assert.equal(feet[6], 2800);
});

/** The heights drawn for samples 5 s apart reading `alts`. */
function drawnHeights(
  alts: Array<number | null>,
  overrides: Partial<TrailSample> = {},
): Array<number | null> {
  const parts = splitIntoParts(
    alts.map((alt, index) => eastbound(index, { ...overrides, alt })),
  );
  assert.equal(parts.length, 1);
  return parts[0].map((sample) => sample.alt);
}

test("a trail that starts with several bad heights starts at the real one", () => {
  // Two garbage readings, then the light aircraft's own: drawn as they
  // are, a line from the sky straight down to it.
  assert.deepEqual(
    drawnHeights([11_900, 11_900, 400, 400, 410, 420], { speed: 60 }),
    [400, 400, 400, 400, 410, 420],
  );
  // One is enough, and so is a trail with nothing else to go by yet.
  assert.deepEqual(drawnHeights([11_900, 400, 400, 400]), [400, 400, 400, 400]);
  assert.deepEqual(drawnHeights([11_900, 400]), [400, 400]);
});

test("a run of bad heights is bridged from the good ones either side", () => {
  assert.deepEqual(
    drawnHeights([400, 400, 400, 9_000, 9_010, 9_000, 440, 440, 440]),
    [400, 400, 400, 410, 420, 430, 440, 440, 440],
  );
  // At the newest end the last good height is held.
  assert.deepEqual(
    drawnHeights([400, 400, 400, 9_000, 9_000]),
    [400, 400, 400, 400, 400],
  );
});

test("bad heights that never agree with each other are all dropped", () => {
  assert.deepEqual(
    drawnHeights([12_000, 400, 6_000, 400, 9_000, 3_000, 400, 400]),
    [400, 400, 400, 400, 400, 400, 400, 400],
  );
});

test("steep climbs and descents aircraft really fly are kept", () => {
  // A jump plane coming down at 10,000 ft a minute.
  const descent = Array.from({ length: 12 }, (_, index) => 4_000 - index * 254);
  assert.deepEqual(drawnHeights(descent, { speed: 80 }), descent);
  // A fighter going up at 30,000 ft a minute, as it reports.
  const climb = Array.from({ length: 12 }, (_, index) => 500 + index * 762);
  assert.deepEqual(drawnHeights(climb, { speed: 200, climb: 152 }), climb);
});

test("unknown heights are filled evenly rather than stepped to at the end", () => {
  assert.deepEqual(
    drawnHeights([3_000, null, null, null, 2_800]),
    [3_000, 2_950, 2_900, 2_850, 2_800],
  );
  assert.deepEqual(drawnHeights([null, null, 900, null]), [900, 900, 900, 900]);
  assert.deepEqual(drawnHeights([null, null]), [null, null]);
});

test("no line is drawn from the ground up to a field far above sea level", () => {
  // Leaving an airfield 1,550 m up: the ground is drawn at 0.
  const samples = [
    eastbound(0, { alt: 0, onGround: true }),
    eastbound(1, { alt: 0, onGround: true }),
    eastbound(2, { alt: 1_560 }),
    eastbound(3, { alt: 1_600 }),
  ];
  assert.deepEqual(splitIntoParts(samples), [
    samples.slice(0, 2),
    samples.slice(2),
  ]);
  // And the readings in the air are not taken for bad ones.
  const landing = [...samples.slice(2), ...samples.slice(0, 2)].map(
    (sample, index) => ({ ...sample, ...pick(eastbound(index)) }),
  );
  assert.deepEqual(splitIntoParts(landing), [
    landing.slice(0, 2),
    landing.slice(2),
  ]);
});

/** Where and when a sample is, without its height. */
function pick({ t, lng, lat }: TrailSample) {
  return { t, lng, lat };
}

test("a take-off near sea level stays joined to its runway", () => {
  const samples = [
    eastbound(0, { alt: 0, onGround: true }),
    eastbound(1, { alt: 60 }),
    eastbound(2, { alt: 140 }),
  ];
  assert.deepEqual(splitIntoParts(samples), [samples]);
});

test("history is not bent up to a bad live height", () => {
  const history = Array.from({ length: 30 }, (_, index) =>
    eastbound(index, { alt: 400 }),
  );
  const live = [
    eastbound(30, { alt: 11_900 }),
    eastbound(31, { alt: 11_900 }),
    eastbound(32, { alt: 400 }),
    eastbound(33, { alt: 400 }),
  ];

  const [part] = splitIntoParts(mergeHistoryAndLive(history, live));
  assert.equal(part.length, 34);
  assert.ok(part.every((sample) => sample.alt === 400));
});

test("a light aircraft with a failing altitude encoder keeps its real height", () => {
  // As a Cessna reported near San Francisco: height in feet, climb in feet
  // a minute, each garbled by the same fault, at a steady 90 knots.
  const reports: Array<[seconds: number, feet: number, climb: number]> = [
    [0, 49_000, -70_888],
    [60, 37_175, 41_852],
    [120, 5_300, 64],
    [126, 5_300, 0],
  ];
  const samples = reports.map(
    ([seconds, feet, climb]) =>
      sampleFromFlight({
        longitude: -121.72 + seconds * 0.0002,
        latitude: 37.54 + seconds * 0.0003,
        baroAltitude: feet * FT,
        velocity: 45,
        trueTrack: 20,
        verticalRate: (climb * FT) / 60,
        geomRate: 1,
        onGround: false,
        provenance: { observationTime: 1_000_000 + seconds * 1_000 },
      } as FlightState)!,
  );

  // A climb it could not fly gives way to the one measured by GPS.
  assert.deepEqual(samples.slice(0, 2).map((sample) => sample.climb), [1, 1]);
  const [part] = splitIntoParts(samples);
  assert.deepEqual(
    part.map((sample) => Math.round(sample.alt! / FT)),
    [5_300, 5_300, 5_300, 5_300],
  );
});

test("the newest heights are believed once four in a row agree", () => {
  // Twelve false readings from the first, then the aircraft's own.
  const reports = (good: number) =>
    [...Array<number>(12).fill(11_900), ...Array<number>(good).fill(400)].map(
      (alt, index) => eastbound(index, { alt }),
    );
  const newestAltitude = (good: number) =>
    splitIntoParts(reports(good)).at(-1)!.at(-1)!.alt;
  assert.equal(newestAltitude(3), 11_900);
  assert.equal(newestAltitude(4), 400);

  // Which run is false is not known yet, so both are drawn, with no line
  // between them; once the newer is as long, the older one goes.
  const both = splitIntoParts(reports(4));
  assert.deepEqual(both.map((part) => part.length), [12, 4]);
  assert.ok(both[0].every((sample) => sample.alt === 11_900));
  const [settled, ...rest] = splitIntoParts(reports(12));
  assert.equal(rest.length, 0);
  assert.ok(settled.every((sample) => sample.alt === 400));
});

test("an aircraft flies on down to a high runway, where no line is drawn", () => {
  const air = [0, 1, 2].map((index) => eastbound(index, { alt: 1_700 - index * 15 }));
  const ground = [3, 4].map((index) => eastbound(index, { alt: 0, onGround: true }));
  const landing = buildParts([...air, ...ground]);
  assert.deepEqual(landing.parts, [air, ground]);
  assert.deepEqual(landing.flown, [...air, ...ground]);

  // Taking off, it starts again in the air: there is no way up to fly.
  const away = [5, 6].map((index) => eastbound(index, { alt: 1_720 }));
  const takeoff = buildParts([...air, ...ground, ...away]);
  assert.deepEqual(takeoff.parts, [air, ground, away]);
  assert.equal(takeoff.flown, undefined);
});

test("a false run has to outlast a trail long watched", () => {
  const newestAltitude = (good: number, bad: number) =>
    splitIntoParts(
      [...Array<number>(good).fill(3_000), ...Array<number>(bad).fill(9_000)].map(
        (alt, index) => eastbound(index, { alt }),
      ),
    ).at(-1)!.at(-1)!.alt;
  assert.equal(newestAltitude(24, 7), 3_000);
  assert.equal(newestAltitude(24, 8), 9_000);
  // About a minute is enough, however long the trail.
  assert.equal(newestAltitude(100, 11), 3_000);
  assert.equal(newestAltitude(100, 12), 9_000);
});
