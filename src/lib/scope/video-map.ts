import { densifyGreatCircle2D, snapLngToReference, unwrapLngPath } from "@/lib/geo";

import {
  bearingDeg,
  destinationPoint,
  distanceNm,
  geodesicRing,
  nmToDegLat,
  normalizeDeg,
} from "./geo";
import { symbolIconId } from "./symbols";
import type {
  LngLat,
  ScopeAirportRef,
  ScopeAirwaySegment,
  ScopeLabelPoint,
  ScopeRunway,
  ScopeVideoMapData,
} from "./types";

/*
 * The video map as GeoJSON for MapLibre: range rings, runways, extended
 * centrelines, airways and the point symbols. Everything with a length in
 * nautical miles is baked into the geometry, so it stays true to scale at
 * every range (MapLibre's own line dashes are measured in pixels).
 */

/** tier: 0 navaid, airport or en-route fix; 1 SID/STAR fix; 2 approach fix. */
export type ScopePoint = ScopeLabelPoint & { tier: number };

type Home = { icao: string; iata: string };

const MAX_RINGS = 40;
const RING_STEPS = 180;
/** Airway segments longer than this follow the great circle. */
const AIRWAY_DENSIFY_NM = 60;

function line<P>(coordinates: GeoJSON.Position[], properties: P): GeoJSON.Feature<GeoJSON.LineString, P> {
  return { type: "Feature", geometry: { type: "LineString", coordinates }, properties };
}

function collection<G extends GeoJSON.LineString | GeoJSON.Point, P>(
  features: GeoJSON.Feature<G, P>[],
): GeoJSON.FeatureCollection<G, P> {
  return { type: "FeatureCollection", features };
}

function position(p: LngLat): GeoJSON.Position {
  return [p[0], p[1]];
}

function isHome(airport: Pick<ScopeAirportRef, "ident" | "iata">, home: Home): boolean {
  const icao = home.icao.trim().toUpperCase();
  const iata = home.iata.trim().toUpperCase();
  if (icao && airport.ident.toUpperCase() === icao) return true;
  return Boolean(iata && airport.iata && airport.iata.toUpperCase() === iata);
}

/** Rings at every spacing out to maxNm, at most 40 of them. */
export function buildRangeRings(
  centre: { lat: number; lng: number },
  spacingNm: number,
  maxNm: number,
): GeoJSON.FeatureCollection<GeoJSON.LineString, { nm: number }> {
  const features: GeoJSON.Feature<GeoJSON.LineString, { nm: number }>[] = [];
  if (!(spacingNm > 0) || !Number.isFinite(maxNm)) return collection(features);
  for (let i = 1; i <= MAX_RINGS; i++) {
    const nm = i * spacingNm;
    if (nm > maxNm + 1e-9) break;
    const ring = geodesicRing(centre.lat, centre.lng, nm, RING_STEPS);
    features.push(line(ring.map(position), { nm }));
  }
  return collection(features);
}

/** Each runway as one line from its le end to its he end. */
export function buildRunways(
  airports: readonly ScopeAirportRef[],
  home: Home,
): GeoJSON.FeatureCollection<
  GeoJSON.LineString,
  { airport: string; id: string; home: boolean; quality: number }
> {
  const features: GeoJSON.Feature<
    GeoJSON.LineString,
    { airport: string; id: string; home: boolean; quality: number }
  >[] = [];
  for (const airport of airports) {
    const atHome = isHome(airport, home);
    for (const rwy of airport.runways) {
      const ident = rwy.airport || airport.ident;
      features.push(
        line(
          [
            [rwy.leLng, rwy.leLat],
            [snapLngToReference(rwy.heLng, rwy.leLng), rwy.heLat],
          ],
          {
            airport: ident,
            id: `${ident}-${rwy.le}/${rwy.he}`,
            home: atHome,
            quality: rwy.quality,
          },
        ),
      );
    }
  }
  return collection(features);
}

/**
 * Extended centrelines, as the FAA draws final approach courses: a mile of
 * line, a mile of space, out from each threshold, with a short hatch
 * across the course every 5 nm. A runway placed only from its number
 * (quality 2) could be several degrees out, so it gets none.
 */
export function buildExtendedCentrelines(
  runways: readonly ScopeRunway[],
  opts: { lengthNm?: number; dashNm?: number; tickEveryNm?: number; tickHalfNm?: number } = {},
): GeoJSON.FeatureCollection<GeoJSON.LineString, { kind: "dash" | "tick"; runway: string; nm: number }> {
  const lengthNm = opts.lengthNm ?? 15;
  const dashNm = opts.dashNm ?? 1;
  const tickEveryNm = opts.tickEveryNm ?? 5;
  const tickHalfNm = opts.tickHalfNm ?? 0.25;
  type Props = { kind: "dash" | "tick"; runway: string; nm: number };
  const features: GeoJSON.Feature<GeoJSON.LineString, Props>[] = [];

  for (const rwy of runways) {
    if (rwy.quality === 2) continue;
    if (distanceNm(rwy.leLat, rwy.leLng, rwy.heLat, rwy.heLng) < 0.01) continue;
    const ends = [
      { name: rwy.le, lat: rwy.leLat, lng: rwy.leLng, farLat: rwy.heLat, farLng: rwy.heLng },
      { name: rwy.he, lat: rwy.heLat, lng: rwy.heLng, farLat: rwy.leLat, farLng: rwy.leLng },
    ];
    for (const end of ends) {
      const runway = `${rwy.airport}-${end.name}`;
      // Straight on past the threshold: the reverse of the bearing down the runway.
      const course = normalizeDeg(bearingDeg(end.lat, end.lng, end.farLat, end.farLng) + 180);
      const at = (nm: number) => destinationPoint(end.lat, end.lng, course, nm);

      if (dashNm > 0) {
        for (let from = 0; from < lengthNm - 1e-9; from += 2 * dashNm) {
          const to = Math.min(from + dashNm, lengthNm);
          features.push(
            line([position(at(from)), position(at(to))], { kind: "dash", runway, nm: from }),
          );
        }
      } else if (lengthNm > 0) {
        features.push(
          line([position(at(0)), position(at(lengthNm))], { kind: "dash", runway, nm: 0 }),
        );
      }

      if (tickEveryNm > 0 && tickHalfNm > 0) {
        for (let nm = tickEveryNm; nm <= lengthNm + 1e-9; nm += tickEveryNm) {
          const [cLng, cLat] = at(nm);
          // The course turns slightly along a great circle; square the tick to it here.
          const local = normalizeDeg(bearingDeg(cLat, cLng, end.lat, end.lng) + 180);
          const left = destinationPoint(cLat, cLng, local - 90, tickHalfNm);
          const right = destinationPoint(cLat, cLng, local + 90, tickHalfNm);
          features.push(line([position(left), position(right)], { kind: "tick", runway, nm }));
        }
      }
    }
  }
  return collection(features);
}

/**
 * One line per airway segment. Longitudes are unwrapped about refLng so a
 * route over the antimeridian draws across it, and long legs follow the
 * great circle rather than a straight Mercator line.
 */
export function buildAirways(
  segments: readonly ScopeAirwaySegment[],
  refLng: number,
): GeoJSON.FeatureCollection<GeoJSON.LineString, { airway: string; high: boolean }> {
  const features: GeoJSON.Feature<GeoJSON.LineString, { airway: string; high: boolean }>[] = [];
  const thresholdDeg = nmToDegLat(AIRWAY_DENSIFY_NM);
  for (const seg of segments) {
    const fromLng = snapLngToReference(seg.from[0], refLng);
    const toLng = snapLngToReference(seg.to[0], fromLng);
    let path: Array<[number, number]> = [
      [fromLng, seg.from[1]],
      [toLng, seg.to[1]],
    ];
    if (distanceNm(seg.from[1], fromLng, seg.to[1], toLng) > AIRWAY_DENSIFY_NM) {
      // The midpoints come back wrapped to ±180; unwrap them onto the line again.
      path = unwrapLngPath(densifyGreatCircle2D(path, thresholdDeg));
    }
    features.push(line(path, { airway: seg.airway, high: seg.high }));
  }
  return collection(features);
}

/**
 * Navaids, airports (other than the scope's own) and fixes, as points the
 * map draws and the canvas letters. Ids carry their type, and a repeat
 * within a type gets a suffix, so every id is unique.
 */
export function buildScopePoints(data: ScopeVideoMapData, home: Home): ScopePoint[] {
  const points: ScopePoint[] = [];
  const seen = new Map<string, number>();
  const add = (point: ScopePoint) => {
    const count = seen.get(point.id) ?? 0;
    seen.set(point.id, count + 1);
    points.push(count === 0 ? point : { ...point, id: `${point.id}#${count + 1}` });
  };

  for (const nav of data.navaids) {
    add({
      id: `nav:${nav.ident}`,
      kind: nav.kind,
      lng: nav.lng,
      lat: nav.lat,
      label: nav.ident,
      rank: 0,
      tier: 0,
    });
  }
  for (const apt of data.airports) {
    if (isHome(apt, home)) continue;
    add({
      id: `apt:${apt.ident}`,
      kind: "airport",
      lng: apt.lng,
      lat: apt.lat,
      label: apt.iata || apt.ident,
      rank: 1,
      tier: 0,
    });
  }
  for (const fix of data.fixes) {
    add({
      id: `fix:${fix.id}`,
      kind: fix.rnav ? "rnav" : "fix",
      lng: fix.lng,
      lat: fix.lat,
      label: fix.id,
      rank: 2,
      tier: fix.tier,
    });
  }
  return points;
}

type PointProps = { id: string; kind: string; icon: string; tier: number; rank: number };

/** Point features whose icon property names the image from symbols.ts. */
export function scopePointsToGeoJson(
  points: readonly ScopePoint[],
): GeoJSON.FeatureCollection<GeoJSON.Point, PointProps> {
  return collection(
    points.map(
      (p): GeoJSON.Feature<GeoJSON.Point, PointProps> => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [p.lng, p.lat] },
        properties: {
          id: p.id,
          kind: p.kind,
          icon: symbolIconId(p.kind),
          tier: p.tier,
          rank: p.rank,
        },
      }),
    ),
  );
}
