import type { FlightState } from "@/lib/opensky";

/**
 * The worldwide results to list under the nearby ones.
 *
 * They answer the text they were searched for, so while a search for newer
 * text runs they are out of date and none are listed; "Search worldwide"
 * then looks up what was typed, not the old first result. Flights already
 * listed as nearby aren't repeated.
 */
export function liveFlightResults(
  globalFlights: readonly FlightState[],
  nearbyFlights: readonly FlightState[],
  searching: boolean,
): FlightState[] {
  if (searching) return [];
  const nearby = new Set(nearbyFlights.map((flight) => flight.icao24));
  return globalFlights.filter((flight) => !nearby.has(flight.icao24));
}
