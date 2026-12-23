import type { AltitudeDisplayMode } from "@/lib/altitude-display-mode";
import { altitudeThemeKey, altitudeToColor } from "@/lib/flight-utils";
import { snapLngToReference } from "@/lib/geo";
import type { FlightState } from "@/lib/opensky";
import type { TrailSample, TrailTrack } from "@/lib/trails/types";

import { segmentVertices } from "@/lib/trails/geometry/flight-path";

import { aircraftColor } from "./aircraft-appearance";
import { aircraftElevationMeters } from "./altitude-projection";

export type Rgba = [number, number, number, number];
export type TrailVertex = [lng: number, lat: number, z: number];

/**
 * Opacity of the newer half of a trail, see-through so the map shows
 * beneath it; the older half fades out.
 */
export const TRAIL_ALPHA = 140;
/** Shortest fade, so a trail that has only just started does not start hard. */
const MIN_FADE_MS = 60_000;
/** Share of a full history that fades, so most of a long route stays solid. */
const HISTORY_FADE_SHARE = 0.15;
/**
 * How much of the newest trail the head redraws every frame, back from the
 * newest sample. The aircraft is drawn some seconds behind its newest
 * report (see playback-clock), always within this, so the head can stop
 * exactly where it is and start far enough behind it to meet its tail
 * straight on.
 */
const LEAD_MS = 45_000;

type CurvePoint = { lng: number; lat: number; alt: number | null; t: number };

export type TrailBody = {
  icao24: string;
  path: TrailVertex[];
  colors: Rgba[];
};

/**
 * The newest stretch of trail, up to the newest sample. The aircraft is
 * drawn somewhere along it; the head redraws it every frame, only up to
 * the aircraft and bent onto its tail.
 */
export type TrailLead = {
  path: TrailVertex[];
  colors: Rgba[];
  /** When the aircraft passes each vertex, in the samples' clock. */
  times: number[];
  /** Unit direction of the trail arriving at each vertex, as [east, north]. */
  tangents: Array<[number, number] | null>;
  /** Opacity at the newest sample, which the aircraft is flying towards. */
  headAlpha: number;
};

export type TrailGeometry = {
  bodies: TrailBody[];
  lead: TrailLead | null;
  /**
   * The newest stretch of the part before, when the aircraft flies on from
   * it to the last part across a break no line is drawn over, as when it
   * lands at a high airfield. It is on this one until it has crossed.
   */
  approach: TrailLead | null;
};

/** The aircraft fields its colour depends on. */
export type TrailAppearance = Pick<
  FlightState,
  "category" | "dbFlags" | "emergencyStatus"
>;

export type TrailGeometryOptions = {
  /** How much of the trail to show; null shows all of it. */
  windowMs: number | null;
  altitudeDisplayMode: AltitudeDisplayMode;
  altColors: boolean;
  defaultColor: Rgba;
  appearance: TrailAppearance;
};

/** A lead's points, and the one before, for the direction it starts in. */
type LeadCurvePoints = { points: CurvePoint[]; before: CurvePoint | null };

type Curves = {
  curves: CurvePoint[][];
  lead: LeadCurvePoints | null;
  approach: LeadCurvePoints | null;
  fadeStart: number;
  fadeSpan: number;
  tEnd: number;
};

type CacheEntry = {
  revision: number;
  windowMs: number | null;
  curves: Curves;
  projectionKey: string;
  geometry: TrailGeometry;
};

export type TrailGeometryCache = Map<string, CacheEntry>;

const EMPTY_GEOMETRY: TrailGeometry = { bodies: [], lead: null, approach: null };

function lerp(a: number, b: number, u: number): number {
  return a + (b - a) * u;
}

/**
 * The curve the aircraft flies through its samples (see flight-path): the
 * samples themselves, with points between them wherever the path bends.
 * Each stretch depends only on the samples at its ends, so a new sample
 * never moves the trail already drawn.
 */
function curveThrough(samples: TrailSample[]): CurvePoint[] {
  const curve: CurvePoint[] = [];
  let referenceLng = samples[0].lng;
  const push = (point: CurvePoint) => {
    referenceLng = snapLngToReference(point.lng, referenceLng);
    curve.push({ ...point, lng: referenceLng });
  };
  for (let index = 0; index < samples.length; index += 1) {
    const sample = samples[index];
    push({ lng: sample.lng, lat: sample.lat, alt: sample.alt, t: sample.t });
    if (index < samples.length - 1) segmentVertices(samples, index, push);
  }
  return curve;
}

/** Drops the part of a curve older than tStart, ending exactly at tStart. */
function cutBefore(curve: CurvePoint[], tStart: number): CurvePoint[] {
  if (curve.length === 0 || curve[0].t >= tStart) return curve;

  const first = curve.findIndex((point) => point.t >= tStart);
  if (first < 0) return [];
  if (curve[first].t === tStart) return curve.slice(first);

  const before = curve[first - 1];
  const after = curve[first];
  const u = (tStart - before.t) / (after.t - before.t);
  return [
    {
      lng: lerp(before.lng, after.lng, u),
      lat: lerp(before.lat, after.lat, u),
      alt:
        before.alt != null && after.alt != null
          ? lerp(before.alt, after.alt, u)
          : after.alt,
      t: tStart,
    },
    ...curve.slice(first),
  ];
}

function buildCurves(track: TrailTrack, windowMs: number | null): Curves {
  const lastPart = track.parts[track.parts.length - 1];
  const tEnd = lastPart?.[lastPart.length - 1]?.t ?? 0;
  const tStart = windowMs == null ? -Infinity : tEnd - windowMs;
  const curves: CurvePoint[][] = [];
  let lead: LeadCurvePoints | null = null;
  let approach: LeadCurvePoints | null = null;
  // The parts the aircraft may still be on: the last, and those before it
  // on the path it flies.
  const flownFrom = track.flown?.[0].t ?? lastPart?.[0].t ?? tEnd;

  for (const [index, part] of track.parts.entries()) {
    if (part[part.length - 1].t < tStart) continue;

    let curve = cutBefore(curveThrough(part), tStart);
    // The aircraft is drawn some seconds behind its newest sample. The
    // newest part's body stops well behind it, and the lead runs on from
    // there to the newest sample, so the head can stop at the aircraft
    // wherever it is and slide along the lead as it flies.
    const isLast = index === track.parts.length - 1;
    if (curve.length > 0 && part[0].t >= flownFrom) {
      const leadFrom = tEnd - LEAD_MS;
      let split = curve.findIndex((point) => point.t >= leadFrom);
      if (split < 0 && isLast) split = curve.length - 1;
      if (split >= 0) {
        approach = lead;
        lead = { points: curve.slice(split), before: curve[split - 1] ?? null };
        curve = curve.slice(0, split + 1);
      }
    }
    if (curve.length >= 2) curves.push(curve);
  }

  const fadeStart = Math.min(
    curves[0]?.[0]?.t ?? tEnd,
    (approach ?? lead)?.points[0]?.t ?? tEnd,
  );
  const fadeShare = windowMs == null ? HISTORY_FADE_SHARE : 0.5;
  return {
    curves,
    lead,
    approach,
    fadeStart,
    fadeSpan: Math.max(MIN_FADE_MS, (tEnd - fadeStart) * fadeShare),
    tEnd,
  };
}

function directionBetween(
  from: CurvePoint,
  to: CurvePoint,
): [number, number] | null {
  const east =
    (to.lng - from.lng) * Math.cos(((from.lat + to.lat) / 2) * (Math.PI / 180));
  const north = to.lat - from.lat;
  const length = Math.hypot(east, north);
  return length > 0 ? [east / length, north / length] : null;
}

function project(
  icao24: string,
  { curves, lead, approach, fadeStart, fadeSpan, tEnd }: Curves,
  options: TrailGeometryOptions,
): TrailGeometry {
  const alphaAt = (t: number) =>
    Math.round(
      TRAIL_ALPHA * Math.min(1, Math.max(0, (t - fadeStart) / fadeSpan)),
    );
  const toVertex = (point: CurvePoint): TrailVertex => [
    point.lng,
    point.lat,
    aircraftElevationMeters(point.alt, options.altitudeDisplayMode),
  ];
  const toColor = (point: CurvePoint): Rgba => {
    const base = options.altColors
      ? altitudeToColor(point.alt)
      : options.defaultColor;
    const [r, g, b] = aircraftColor(base, options.appearance);
    return [r, g, b, alphaAt(point.t)];
  };

  const toLead = (curve: LeadCurvePoints | null): TrailLead | null =>
    curve && {
      path: curve.points.map(toVertex),
      colors: curve.points.map(toColor),
      times: curve.points.map((point) => point.t),
      tangents: curve.points.map((point, index) => {
        const from = index > 0 ? curve.points[index - 1] : curve.before;
        return from ? directionBetween(from, point) : null;
      }),
      headAlpha: alphaAt(tEnd),
    };

  return {
    bodies: curves.map((curve) => ({
      icao24,
      path: curve.map(toVertex),
      colors: curve.map(toColor),
    })),
    lead: toLead(lead),
    approach: toLead(approach),
  };
}

/**
 * The drawable trail of one aircraft. Smoothing reruns only when the track
 * changes, and projection only when the altitude mode or colours change.
 */
export function getTrailGeometry(
  cache: TrailGeometryCache,
  track: TrailTrack,
  options: TrailGeometryOptions,
): TrailGeometry {
  let entry = cache.get(track.icao24);
  if (
    !entry ||
    entry.revision !== track.revision ||
    entry.windowMs !== options.windowMs
  ) {
    entry = {
      revision: track.revision,
      windowMs: options.windowMs,
      curves: buildCurves(track, options.windowMs),
      projectionKey: "",
      geometry: EMPTY_GEOMETRY,
    };
    cache.set(track.icao24, entry);
  }

  const { category, dbFlags, emergencyStatus } = options.appearance;
  const projectionKey = [
    options.altitudeDisplayMode,
    options.altColors,
    altitudeThemeKey(),
    options.defaultColor.join(","),
    category,
    dbFlags,
    emergencyStatus,
  ].join("|");
  if (entry.projectionKey !== projectionKey) {
    entry.geometry = project(track.icao24, entry.curves, options);
    entry.projectionKey = projectionKey;
  }
  return entry.geometry;
}
