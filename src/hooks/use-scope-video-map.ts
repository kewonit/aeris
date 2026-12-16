"use client";

import { useEffect, useState } from "react";

import {
  EMPTY_VIDEO_MAP_DATA,
  type ScopeVideoMapData,
} from "@/lib/scope/types";
import { loadVideoMapData } from "@/lib/scope/video-map-data";

/*
 * Range is the distance to the nearest screen edge; the corners are
 * farther. Half the diagonal over half the short side is 2.04 on a 16:9
 * screen, 2.4 on a tall phone and 2.5 at 21:9.
 */
const CORNER_FACTOR = 2.5;
/**
 * Radii loaded, smallest first: a few steps, so a range change rarely
 * loads. 400 nm fills the screen to 160 nm range; past that the corners
 * of a wide screen go without, rather than load half a continent.
 */
const RADIUS_STEPS_NM = [60, 100, 150, 250, 400] as const;
/** The first map for a centre: small, so the scope has a picture quickly. */
const FIRST_RADIUS_NM = 100;

/** The radius that fills the screen's corners at a range. */
export function videoMapRadiusNm(rangeNm: number): number {
  const need = rangeNm * CORNER_FACTOR;
  return RADIUS_STEPS_NM.find((r) => r >= need) ?? RADIUS_STEPS_NM[RADIUS_STEPS_NM.length - 1];
}

type Loaded = { centre: string; radiusNm: number; data: ScopeVideoMapData };

/**
 * The video map around a scope's centre, out to the screen's corners at
 * the current range. It grows as the range opens and keeps the wider map
 * for that centre when the range closes again. A new centre starts over.
 */
export function useScopeVideoMap(
  centre: { lat: number; lng: number },
  rangeNm: number,
): ScopeVideoMapData {
  const { lat, lng } = centre;
  const key = `${lat},${lng}`;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [reach, setReach] = useState<{ centre: string; nm: number } | null>(null);

  // The widest map this centre has needed: it never shrinks.
  const need = videoMapRadiusNm(rangeNm);
  if (reach?.centre !== key || reach.nm < need) {
    setReach({ centre: key, nm: reach?.centre === key ? Math.max(reach.nm, need) : need });
  }

  const current = loaded?.centre === key ? loaded : null;
  const haveNm = current?.radiusNm ?? 0;
  const fullNm = reach?.centre === key ? Math.max(reach.nm, need) : need;
  const wantNm = current ? fullNm : Math.min(fullNm, FIRST_RADIUS_NM);

  useEffect(() => {
    if (haveNm >= wantNm) return;
    const controller = new AbortController();
    loadVideoMapData(lat, lng, wantNm, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) {
          setLoaded({ centre: key, radiusNm: wantNm, data });
        }
      },
      () => {
        // Only an abort rejects: the centre moved or the scope closed.
      },
    );
    return () => controller.abort();
  }, [key, lat, lng, haveNm, wantNm]);

  return current?.data ?? EMPTY_VIDEO_MAP_DATA;
}
