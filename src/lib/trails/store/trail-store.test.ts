import assert from "node:assert/strict";
import test from "node:test";

import type { FlightState, FlightTrack } from "@/lib/opensky";

import { createTrailStore } from "./trail-store";

const T0 = 1_700_000_000_000;

function flight(
  observationTime: number,
  overrides: Partial<FlightState> = {},
): FlightState {
  return {
    icao24: "abc123",
    callsign: "TST123",
    registrationCountry: null,
    longitude: -122 + (observationTime - T0) / 400_000,
    latitude: 37.5,
    baroAltitude: 3_000,
    onGround: false,
    velocity: 220,
    trueTrack: 90,
    verticalRate: 0,
    geoAltitude: 3_050,
    squawk: null,
    spiFlag: false,
    positionSource: "adsb",
    category: 3,
    provenance: {
      responseTime: observationTime + 500,
      observationTime,
      positionAgeSeconds: 0.5,
      contributingSources: ["adsb.lol"],
      positionProvider: "adsb.lol",
    },
    ...overrides,
  };
}

type Store = ReturnType<typeof createTrailStore>;

function trailOf(store: Store, icao24: string) {
  return store.getSnapshot().trails.find((trail) => trail.icao24 === icao24);
}

function samples(store: Store, icao24 = "abc123") {
  return trailOf(store, icao24)?.parts.flat() ?? [];
}

test("the first poll records only the observed position, with no invented history", () => {
  const store = createTrailStore();
  store.ingestLiveFlights([flight(T0)], { now: T0 });

  assert.deepEqual(store.getSnapshot().trails[0].parts, [
    [
      {
        t: T0,
        lng: -122,
        lat: 37.5,
        alt: 3_000,
        onGround: false,
        speed: 220,
        track: 90,
        climb: 0,
      },
    ],
  ]);
});

test("a report within 3 s of the last one kept is skipped", () => {
  const store = createTrailStore();
  store.ingestLiveFlights([flight(T0)], { now: T0 });
  store.ingestLiveFlights([flight(T0 + 500)], { now: T0 + 5_000 });
  store.ingestLiveFlights([flight(T0 + 5_500)], { now: T0 + 10_000 });

  assert.deepEqual(
    samples(store).map((sample) => sample.t),
    [T0, T0 + 5_500],
  );
});

test("samples carry the provider's observation time and repeats are not appended", () => {
  const store = createTrailStore();
  // The local clock runs ten minutes ahead of the provider's.
  const localNow = T0 + 600_000;
  store.ingestLiveFlights([flight(T0)], { now: localNow });
  store.ingestLiveFlights([flight(T0)], { now: localNow + 5_000 });
  store.ingestLiveFlights([flight(T0 + 5_000)], { now: localNow + 10_000 });

  assert.deepEqual(
    samples(store).map((sample) => sample.t),
    [T0, T0 + 5_000],
  );
});

test("an empty poll keeps the trails, which survive a short dropout", () => {
  const store = createTrailStore();
  store.ingestLiveFlights([flight(T0)], { now: T0 });
  store.ingestLiveFlights([flight(T0 + 5_000)], { now: T0 + 5_000 });

  store.ingestLiveFlights([], { now: T0 + 10_000 });
  store.ingestLiveFlights([flight(T0, { icao24: "def456" })], {
    now: T0 + 15_000,
  });
  store.ingestLiveFlights([flight(T0 + 20_000)], { now: T0 + 20_000 });

  assert.equal(samples(store).length, 3);
});

test("an aircraft missing for over a minute loses its trail unless it is selected", () => {
  const store = createTrailStore();
  store.ingestLiveFlights(
    [flight(T0), flight(T0, { icao24: "def456" })],
    { now: T0 },
  );
  store.selectAircraft("DEF456");

  store.ingestLiveFlights([flight(T0, { icao24: "aaa111" })], {
    now: T0 + 61_000,
  });

  assert.deepEqual(
    store.getSnapshot().trails.map((trail) => trail.icao24).sort(),
    ["aaa111", "def456"],
  );
});

test("MLAT positions are eased towards where the last one, flown on, puts them", () => {
  const store = createTrailStore();
  store.ingestLiveFlights(
    [flight(T0, { positionSource: "mlat", longitude: -122 })],
    { now: T0 },
  );
  // 220 m/s east for 5 s puts it 1,100 m on; MLAT says 200 m further.
  const metersPerLng = 111_320 * Math.cos((37.5 * Math.PI) / 180);
  const expected = -122 + 1_100 / metersPerLng;
  store.ingestLiveFlights(
    [
      flight(T0 + 5_000, {
        positionSource: "mlat",
        longitude: expected + 200 / metersPerLng,
      }),
    ],
    { now: T0 + 5_000 },
  );

  const eased = (samples(store)[1].lng - expected) * metersPerLng;
  assert.ok(Math.abs(eased - 200 * 0.65) < 0.5, `${eased} m`);
});

test("history joins the live trail by time and is cleared when the selection moves", () => {
  const store = createTrailStore();
  store.ingestLiveFlights([flight(T0)], { now: T0 });
  store.ingestLiveFlights([flight(T0 + 5_000)], { now: T0 + 5_000 });
  const generation = store.selectAircraft("abc123");

  const track: FlightTrack = {
    icao24: "abc123",
    startTime: T0 / 1000 - 60,
    endTime: T0 / 1000 + 5,
    callsign: null,
    // Overlaps the live samples, as a trace that is newer than the feed does.
    path: [-60, -30, 0, 5].map((seconds) => ({
      time: T0 / 1000 + seconds,
      latitude: 37.5,
      longitude: -122 + (seconds * 1000) / 400_000,
      baroAltitude: 2_800,
      trueTrack: 90,
      onGround: false,
    })),
  };

  store.resolveHistory({
    icao24: "abc123",
    selectionGeneration: generation - 1,
    provider: "airplanes-live",
    outcome: "full-history",
    track,
  });
  assert.equal(samples(store).length, 2, "a stale response is ignored");

  store.resolveHistory({
    icao24: "abc123",
    selectionGeneration: generation,
    provider: "airplanes-live",
    outcome: "full-history",
    track,
  });
  assert.deepEqual(
    samples(store).map((sample) => sample.t),
    [T0 - 60_000, T0 - 30_000, T0, T0 + 5_000],
  );
  assert.equal(store.getSnapshot().trails[0].hasHistory, true);

  store.selectAircraft(null);
  assert.equal(samples(store).length, 2);
  assert.equal(store.getSnapshot().trails[0].hasHistory, false);
});

test("a track keeps its revision until its samples change", () => {
  const store = createTrailStore();
  store.ingestLiveFlights(
    [flight(T0), flight(T0, { icao24: "def456" })],
    { now: T0 },
  );
  const before = trailOf(store, "def456");

  store.ingestLiveFlights(
    [flight(T0 + 5_000), flight(T0, { icao24: "def456" })],
    { now: T0 + 5_000 },
  );
  const after = trailOf(store, "def456");

  assert.equal(after, before);
});

test("a position behind a fast airborne aircraft is skipped", () => {
  const store = createTrailStore();
  const lngAt = (t: number) => -122 + (t - T0) / 400_000;
  store.ingestLiveFlights([flight(T0)], { now: T0 });
  store.ingestLiveFlights([flight(T0 + 5_000)], { now: T0 + 5_000 });
  store.ingestLiveFlights(
    [flight(T0 + 10_000, { longitude: lngAt(T0 + 5_000) - 0.005 })],
    { now: T0 + 10_000 },
  );
  store.ingestLiveFlights([flight(T0 + 15_000)], { now: T0 + 15_000 });

  assert.deepEqual(
    samples(store).map((sample) => sample.t),
    [T0, T0 + 5_000, T0 + 15_000],
  );
});

test("an aircraft on the ground may back up", () => {
  const store = createTrailStore();
  const taxiing = { onGround: true, velocity: 40 };
  store.ingestLiveFlights([flight(T0, taxiing)], { now: T0 });
  store.ingestLiveFlights([flight(T0 + 5_000, taxiing)], { now: T0 + 5_000 });
  store.ingestLiveFlights(
    [flight(T0 + 10_000, { ...taxiing, longitude: -122 })],
    { now: T0 + 10_000 },
  );

  assert.equal(samples(store).length, 3);
});

test("a gap in live samples is bridged only where the aircraft flew straight", () => {
  const straight = createTrailStore();
  const turned = createTrailStore();
  for (const store of [straight, turned]) {
    store.ingestLiveFlights([flight(T0)], { now: T0 });
    store.ingestLiveFlights([flight(T0 + 5_000)], { now: T0 + 5_000 });
  }
  straight.ingestLiveFlights([flight(T0 + 120_000)], { now: T0 + 120_000 });
  turned.ingestLiveFlights(
    [flight(T0 + 120_000, { latitude: 37.6, trueTrack: 0 })],
    { now: T0 + 120_000 },
  );

  assert.equal(trailOf(straight, "abc123")!.parts.length, 1);
  assert.deepEqual(
    trailOf(turned, "abc123")!.parts.map((part) => part.length),
    [2, 1],
  );
});

/** Polls reports 5 s apart; each step says how far off that report is. */
function pollWithOffsets(
  offsets: Array<Partial<Pick<FlightState, "longitude" | "latitude">> | null>,
) {
  const store = createTrailStore();
  offsets.forEach((offset, index) => {
    const t = T0 + index * 5_000;
    const report = flight(t);
    store.ingestLiveFlights(
      [
        {
          ...report,
          longitude: report.longitude! + (offset?.longitude ?? 0),
          latitude: report.latitude! + (offset?.latitude ?? 0),
        },
      ],
      { now: t },
    );
  });
  return samples(store).map((sample) => (sample.t - T0) / 5_000);
}

test("one false position is left out, whichever way it is off", () => {
  const good = null;
  for (const bad of [
    { longitude: 0.7 }, // 60 km ahead
    { longitude: 0.03 }, // 2.6 km ahead
    { latitude: 0.1 }, // 11 km to the side
    { longitude: -0.1 }, // behind
  ]) {
    assert.deepEqual(
      pollWithOffsets([good, good, good, bad, good, good]),
      [0, 1, 2, 4, 5],
      JSON.stringify(bad),
    );
  }
});

test("false positions that were believed go once the trail carries on without them", () => {
  const bad = { longitude: 0.1 };
  assert.deepEqual(
    pollWithOffsets([null, null, null, bad, bad, null, null, null]),
    [0, 1, 2, 5, 6, 7],
  );
  // The very first report has nothing to be judged by until two disagree.
  assert.deepEqual(pollWithOffsets([bad, null, null, null]), [1, 2, 3]);
});

test("an aircraft that really is somewhere else is moved there by three reports", () => {
  const moved = { latitude: 0.5 };
  const before = Array<null>(7).fill(null);
  assert.deepEqual(
    pollWithOffsets([...before, moved, moved]),
    [0, 1, 2, 3, 4, 5, 6],
  );
  assert.deepEqual(
    pollWithOffsets([...before, moved, moved, moved]),
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  );
});

test("one ground report in level flight is a slip, and two are a landing", () => {
  const onGround = (ground: number[], verticalRates: number[] = []) => {
    const store = createTrailStore();
    for (let index = 0; index < 7; index += 1) {
      const t = T0 + index * 5_000;
      const report = flight(t, {
        onGround: ground.includes(index),
        velocity: 60,
        verticalRate: verticalRates[index] ?? 0,
        longitude: -122 + index * 0.0034,
      });
      store.ingestLiveFlights([report], { now: t });
    }
    return samples(store).map((sample) => sample.onGround);
  };
  const flying = Array<boolean>(6).fill(false);
  assert.deepEqual(onGround([4]), flying);
  assert.deepEqual(onGround([6]), flying);
  assert.deepEqual(onGround([5, 6]), [...flying.slice(1), true, true]);
  // Sinking until it levels out over the runway, it is believed at once.
  assert.deepEqual(onGround([6], [-3, -3, -3, -3, -3, 0]), [...flying, true]);
});

test("an aircraft reporting the wrong track is still followed", () => {
  const store = createTrailStore();
  for (let index = 0; index < 8; index += 1) {
    const t = T0 + index * 5_000;
    store.ingestLiveFlights([flight(t, { trueTrack: 270 })], { now: t });
  }
  const kept = samples(store).map((sample) => (sample.t - T0) / 5_000);
  assert.deepEqual(kept.slice(-5), [3, 4, 5, 6, 7]);
});

test("a ground report in the cruise is not a landing", () => {
  const store = createTrailStore();
  for (let index = 0; index < 5; index += 1) {
    const t = T0 + index * 5_000;
    store.ingestLiveFlights([flight(t, { onGround: index === 2 })], { now: t });
  }
  assert.deepEqual(
    samples(store).map((sample) => sample.alt),
    [3_000, 3_000, 3_000, 3_000],
  );
});
