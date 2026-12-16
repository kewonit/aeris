import {
  AIRPORTS,
  findAirportByIcao,
  findByIata,
  isRunwayAirport,
  type Airport,
} from "@/lib/airports";
import { getRunways } from "@/lib/airport-runways";
import { getFeedsByIcao } from "@/lib/atc-feeds";
import { findNearbyAtcFeeds } from "@/lib/atc-lookup";
import type { AtcFeed, AtcFeedType } from "@/lib/atc-types";
import { SCOPE_FEATURED } from "./seo";
import type { ScopeAirport, ScopeFeed } from "./types";

/*
 * For the server: it reads the whole airport, runway and feed databases.
 *
 * The airport a scope is centred on, as one small record: where it is, its
 * runways, the radio to listen to and the airports around it. The scope
 * gets this rather than the databases themselves.
 */

export { SCOPE_FEATURED };

/** A neighbour's radio is lent from this far at most. */
const LEND_RADIUS_NM = 30;
const LEND_AIRPORTS = 2;
const NEARBY_RADIUS_NM = 60;
const NEARBY_MAX = 8;
/** Long enough for an airliner: such airports are listed first. */
const LONG_RUNWAY_FT = 5000;

const EARTH_RADIUS_NM = 3440.065;
const RAD = Math.PI / 180;

/**
 * Approach first, as a radar controller works; ground and ATIS last. The
 * radio page orders tower first instead.
 */
const FEED_ORDER: Record<AtcFeedType, number> = {
  approach: 0,
  combined: 1,
  tower: 2,
  departure: 3,
  center: 4,
  ground: 5,
  atis: 6,
};

/** For the server. The airport a /scope/<code> page is for: IATA or ICAO, any case. */
export function findScopeAirport(code: string): Airport | undefined {
  if (/^[A-Za-z0-9]{3}$/.test(code)) return findByIata(code);
  if (/^[A-Za-z0-9]{4}$/.test(code)) return findAirportByIcao(code);
  return undefined;
}

/** For the server. The featured sites, as the scope's site list shows them. */
export function scopeFeatured(): { iata: string; city: string }[] {
  return SCOPE_FEATURED.map((iata) => findByIata(iata))
    .filter((a): a is Airport => !!a)
    .map(({ iata, city }) => ({ iata, city }));
}

function distanceNm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = (lat2 - lat1) * RAD;
  const dLng = (lng2 - lng1) * RAD;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_NM * Math.asin(Math.min(1, Math.sqrt(h)));
}

const round = (value: number, places: number) =>
  Math.round(value * 10 ** places) / 10 ** places;

function scopeFeeds(feeds: readonly AtcFeed[], from: string | null, distance: number): ScopeFeed[] {
  // Sorted on a copy: the feed database's own arrays are shared.
  return [...feeds]
    .sort((a, b) => FEED_ORDER[a.type] - FEED_ORDER[b.type])
    .map(({ id, name, frequency, type, mountPoint, icao }) => ({
      id,
      name,
      frequency,
      type,
      mountPoint,
      icao,
      from,
      distanceNm: distance,
    }));
}

/**
 * The airport's own feeds; with none, those of the nearest airports that
 * have some, each marked with where it comes from.
 */
function feedsFor(airport: Airport): ScopeFeed[] {
  const own = getFeedsByIcao(airport.icao);
  if (own.length) return scopeFeeds(own, null, 0);
  return findNearbyAtcFeeds(airport.lat, airport.lng, LEND_RADIUS_NM, LEND_AIRPORTS)
    .flatMap((n) => scopeFeeds(n.feeds, n.iata ?? n.icao, n.distanceNm));
}

/** 0 takes airliners, 1 has a runway on record, 2 anything else. */
function nearbyRank(airport: Airport): number {
  if (!isRunwayAirport(airport)) return 2;
  const runways = getRunways(airport.icao);
  if (!runways.length) return 2;
  return runways.some((r) => (r.length_ft ?? 0) >= LONG_RUNWAY_FT) ? 0 : 1;
}

/** Up to eight airports within 60 nm, the bigger ones picked first, then nearest first. */
function nearbyAirports(home: Airport): ScopeAirport["nearby"] {
  const latSpan = NEARBY_RADIUS_NM / 60;
  const cos = Math.cos(home.lat * RAD);
  // Near a pole every longitude is close.
  const lngSpan = cos > 0.02 ? latSpan / cos : 360;
  const found: { airport: Airport; distance: number; rank: number }[] = [];
  for (const airport of AIRPORTS) {
    if (airport === home || airport.iata === home.iata) continue;
    if (Math.abs(airport.lat - home.lat) > latSpan) continue;
    const dLng = Math.abs(airport.lng - home.lng);
    if (Math.min(dLng, 360 - dLng) > lngSpan) continue;
    const distance = distanceNm(home.lat, home.lng, airport.lat, airport.lng);
    if (distance > NEARBY_RADIUS_NM) continue;
    found.push({ airport, distance, rank: nearbyRank(airport) });
  }
  return found
    .sort((a, b) => a.rank - b.rank || a.distance - b.distance)
    .slice(0, NEARBY_MAX)
    .sort((a, b) => a.distance - b.distance)
    .map(({ airport, distance }) => ({
      iata: airport.iata,
      icao: airport.icao,
      city: airport.city,
      lat: round(airport.lat, 4),
      lng: round(airport.lng, 4),
      distanceNm: round(distance, 1),
    }));
}

/** For the server. The record a scope page ships for its airport (a few KB). */
export function buildScopeAirport(airport: Airport): ScopeAirport {
  return {
    iata: airport.iata,
    icao: airport.icao,
    name: airport.name,
    city: airport.city,
    country: airport.country,
    lat: airport.lat,
    lng: airport.lng,
    elevationFt: airport.elevation_ft,
    runways: [...getRunways(airport.icao)],
    feeds: feedsFor(airport),
    nearby: nearbyAirports(airport),
  };
}
