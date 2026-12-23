import type { AtcAirport, AtcCountry } from "@/components/atc/types";
import { ATC_FEEDS } from "@/lib/atc-feeds";
import { FEED_TYPE_PRIORITY } from "@/lib/atc-types";
import { findAirportByIcao } from "@/lib/airports";

export type AtcTowers = { airports: AtcAirport[]; countries: AtcCountry[] };

let cache: AtcTowers | undefined;

/**
 * For the server: it reads the whole airport database.
 *
 * Every tower whose airport can be placed on the map, with its feeds, and
 * the countries they're in. The radio gets this small list rather than the
 * whole airport database. Built once per server.
 */
export function atcTowers(): AtcTowers {
  if (cache) return cache;
  const regions = new Intl.DisplayNames(["en"], { type: "region" });
  const short = new Intl.DisplayNames(["en"], { type: "region", style: "short" });
  const airports: AtcAirport[] = [];
  for (const [icao, feeds] of Object.entries(ATC_FEEDS)) {
    const airport = findAirportByIcao(icao);
    if (!airport || feeds.length === 0) continue;
    airports.push({
      icao,
      iata: airport.iata,
      name: airport.name,
      city: airport.city,
      country: airport.country,
      lat: Math.round(airport.lat * 1e4) / 1e4,
      lng: Math.round(airport.lng * 1e4) / 1e4,
      feeds: [...feeds]
        .sort((a, b) => FEED_TYPE_PRIORITY[a.type] - FEED_TYPE_PRIORITY[b.type])
        .map(({ id, name, frequency, type, mountPoint }) => ({
          id,
          name,
          frequency,
          type,
          mountPoint,
        })),
    });
  }
  airports.sort((a, b) => a.city.localeCompare(b.city));

  const counts = new Map<string, number>();
  for (const airport of airports) {
    counts.set(airport.country, (counts.get(airport.country) ?? 0) + 1);
  }
  const countries = [...counts]
    .map(([code, count]) => ({
      code,
      name: regions.of(code) ?? code,
      short: short.of(code) ?? code,
      count,
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  cache = { airports, countries };
  return cache;
}

/** The tower a /atc/<code> page is for: its airport's IATA code, any case. */
export function findAtcTower(code: string): AtcAirport | undefined {
  const iata = code.toUpperCase();
  return atcTowers().airports.find((a) => a.iata === iata);
}
