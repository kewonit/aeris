import assert from "node:assert/strict";
import test from "node:test";

import type { FlightState } from "@/lib/opensky";
import { liveFlightResults } from "./flight-search-results";

const flight = (icao24: string) => ({ icao24 }) as FlightState;

test("while a newer search runs, the last one's results are not listed", () => {
  // Found for "UAL1"; "UAL12" is being searched.
  assert.deepEqual(liveFlightResults([flight("a1b2c3")], [], true), []);
});

test("once the search answers, its results are listed", () => {
  const found = [flight("a1b2c3"), flight("d4e5f6")];
  assert.deepEqual(liveFlightResults(found, [], false), found);
});

test("a flight already listed nearby is not listed again", () => {
  const nearby = [flight("d4e5f6")];
  const found = [flight("a1b2c3"), flight("d4e5f6")];
  assert.deepEqual(
    liveFlightResults(found, nearby, false).map((f) => f.icao24),
    ["a1b2c3"],
  );
});
