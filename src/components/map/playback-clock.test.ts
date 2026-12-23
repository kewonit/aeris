import assert from "node:assert/strict";
import test from "node:test";

import type { FlightState } from "@/lib/opensky";

import {
  clockOffsetMs,
  createPlaybackClock,
  DEFAULT_PLAYBACK_DELAY_MS,
  MAX_PLAYBACK_DELAY_MS,
  MAX_SLEW,
  MIN_PLAYBACK_DELAY_MS,
  observePoll,
  playbackLocalTime,
  playbackTime,
} from "./playback-clock";

const T0 = 1_700_000_000_000;

function flight(
  icao24: string,
  observationTime: number,
  responseTime: number,
): FlightState {
  return {
    icao24,
    provenance: {
      responseTime,
      observationTime,
      positionAgeSeconds: (responseTime - observationTime) / 1_000,
      contributingSources: [],
      positionProvider: "adsb.lol",
    },
  } as unknown as FlightState;
}

/**
 * Polls every `everyMs` whose positions are `ageMs` old when the provider
 * answers, arriving `latencyMs` later by our clock, which runs `skewMs`
 * ahead of the provider's.
 */
function feed(
  clock: ReturnType<typeof createPlaybackClock>,
  polls: number,
  { everyMs = 5_000, ageMs = 500, latencyMs = 300, skewMs = 0, aircraft = 10 } = {},
): number {
  let local = T0;
  for (let poll = 0; poll < polls; poll += 1) {
    const response = T0 + poll * everyMs;
    local = response + latencyMs + skewMs;
    const flights = Array.from({ length: aircraft }, (_, index) =>
      flight(`a${index}`, response - ageMs, response),
    );
    observePoll(clock, flights, local);
  }
  return local;
}

test("before the feed has been judged, traffic is drawn 8 s behind", () => {
  const clock = createPlaybackClock();
  assert.equal(clock.targetDelayMs, DEFAULT_PLAYBACK_DELAY_MS);
  observePoll(clock, [flight("a1", T0 - 500, T0)], T0 + 300);
  assert.equal(clock.targetDelayMs, DEFAULT_PLAYBACK_DELAY_MS);
});

test("the providers' clock is taken from their quickest answer", () => {
  const clock = createPlaybackClock();
  // Our clock runs a minute ahead; answers take 300 ms, one took 2 s.
  feed(clock, 3, { skewMs: 60_000 });
  observePoll(clock, [flight("a1", T0 + 14_500, T0 + 15_000)], T0 + 77_000);
  assert.equal(clockOffsetMs(clock), 60_300);
});

test("the delay covers how stale reports grow before the next arrives", () => {
  const clock = createPlaybackClock();
  // Reports half a second old, every 5 s: the newest is 5.5 s old, by the
  // providers' clock, before it is replaced, so traffic is drawn 6 s
  // behind. The answers' own travel time is in the clock offset.
  feed(clock, 12);
  assert.ok(Math.abs(clock.targetDelayMs - 6_000) < 1, `${clock.targetDelayMs}`);
});

test("the delay is held between 4 s and 15 s", () => {
  const quick = createPlaybackClock();
  feed(quick, 12, { everyMs: 1_000, ageMs: 0 });
  assert.equal(quick.targetDelayMs, MIN_PLAYBACK_DELAY_MS);

  const slow = createPlaybackClock();
  feed(slow, 12, { everyMs: 30_000 });
  assert.equal(slow.targetDelayMs, MAX_PLAYBACK_DELAY_MS);
});

test("the drawn moment trails the providers' now by the delay", () => {
  const clock = createPlaybackClock();
  const local = feed(clock, 12);
  const time = playbackTime(clock, local);
  assert.equal(time, local - clockOffsetMs(clock)! - clock.targetDelayMs);
});

test("a new delay is slewed into at no more than 2%, eased, and never backwards", () => {
  const clock = createPlaybackClock();
  const local = feed(clock, 12);
  let last = playbackTime(clock, local);
  // The feed slows: the target delay grows by several seconds.
  clock.targetDelayMs += 5_000;
  let lastRate = 1;
  for (let step = 1; step <= 600; step += 1) {
    const time = playbackTime(clock, local + step * 100);
    // Times are epoch milliseconds, good to about a microsecond.
    const rate = (time - last) / 100;
    assert.ok(rate >= 1 - MAX_SLEW - 1e-5 && rate <= 1 + 1e-5, `rate ${rate}`);
    // The pace changes by no more than 1% a second.
    assert.ok(Math.abs(rate - lastRate) <= 0.001 + 1e-5);
    assert.ok(time > last);
    lastRate = rate;
    last = time;
  }
  // A minute on, most of the 5 s has been taken up.
  const behind = local + 60_000 - clockOffsetMs(clock)! - last;
  assert.ok(behind > clock.targetDelayMs - 4_000, `${behind}`);
});

test("after a long sleep the drawn moment resets, never backwards", () => {
  const clock = createPlaybackClock();
  const local = feed(clock, 12);
  const before = playbackTime(clock, local);
  clock.targetDelayMs -= 1_000;
  // The clock is asked again only after a minute: it moves on with it.
  const after = playbackTime(clock, local + 60_000);
  assert.ok(after >= before + 59_000);
});

test("a clock that stopped while the computer slept catches up at the next poll", () => {
  const clock = createPlaybackClock();
  const beforeSleep = feed(clock, 12);
  playbackTime(clock, beforeSleep);

  // Asleep for an hour, the local clock stood still: a second passes on it
  // while the providers' clock moves on by the hour.
  const local = beforeSleep + 1_000;
  const response = T0 + 11 * 5_000 + 3_600_000;
  observePoll(clock, [flight("a0", response - 500, response)], local);

  const behind = response - playbackTime(clock, local);
  assert.ok(
    behind >= 0 && behind <= MAX_PLAYBACK_DELAY_MS,
    `drawn ${behind} ms behind the newest report`,
  );
});

test("frames and polls are timed on the same clock", () => {
  const now = performance.now();
  assert.equal(playbackLocalTime(now), performance.timeOrigin + now);
});

test("a wrong local clock is put right by the first poll, not slewed off", () => {
  for (const skewMs of [-45_000, -10_000, 10_000, 20_000, 45_000]) {
    const clock = createPlaybackClock();
    // Frames are drawn before anything is known of the providers' clock.
    for (let frame = 0; frame < 60; frame += 1) {
      playbackTime(clock, T0 + skewMs - 1_000 + frame * 16);
    }
    const local = feed(clock, 1, { skewMs });
    // The provider answered at T0, 300 ms before.
    assert.equal(playbackTime(clock, local), T0 - DEFAULT_PLAYBACK_DELAY_MS);
  }
});
