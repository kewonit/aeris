/*
 * Between sweeps in the plain view. A scope moves every aircraft once a
 * sweep; at 40 nmi an airliner moves less than a pixel a second, so the
 * steps cannot be seen. Zoomed in they can, and a visitor reads a mark
 * that hops as a glitch. There, each mark flies on along its track at its
 * ground speed from where the last sweep put it, and the small difference
 * the next sweep finds is eased out instead of jumped.
 */

/** A fast aircraft near an airport: if it would step this far, everything glides. */
export const GLIDE_REFERENCE_KT = 250;
/** A step of this many CSS pixels a sweep can be seen. */
export const GLIDE_MIN_STEP_PX = 2;
/** The next sweep's correction is eased out over this long. */
export const SETTLE_MS = 500;
/** A correction wider than this is a jump in the data, not drift: it is not eased. */
export const SETTLE_MAX_NM = 0.5;
/** A frame is drawn when the fastest mark has moved about this far. */
export const GLIDE_FRAME_PX = 0.25;
/** Never fly a mark on more than this many sweep periods past its sweep, should the next one be late. */
export const GLIDE_MAX_AHEAD = 2;

/** Nautical miles round a parallel at the equator: 360° × 60. */
const NM_PER_TURN = 21_600;
const MS_PER_HOUR = 3_600_000;
const DEG = Math.PI / 180;

/** CSS pixels an aircraft at `kt` moves in one sweep at this scale. */
export function stepPx(kt: number, sweepMs: number, pxPerNm: number): number {
  if (!(kt > 0) || !(sweepMs > 0) || !(pxPerNm > 0)) return 0;
  return ((kt * sweepMs) / MS_PER_HOUR) * pxPerNm;
}

/** Whether stepping would show at this scale, so marks should glide. */
export function glides(pxPerNm: number, sweepMs: number): boolean {
  return stepPx(GLIDE_REFERENCE_KT, sweepMs, pxPerNm) >= GLIDE_MIN_STEP_PX;
}

/**
 * The share of a sweep's correction still to remove after `elapsedMs`:
 * 1 at the sweep, 0 once settled, with no sudden start or stop.
 */
export function settleRemaining(elapsedMs: number, settleMs = SETTLE_MS): number {
  if (!(elapsedMs > 0)) return 1;
  if (!(settleMs > 0) || elapsedMs >= settleMs) return 0;
  const u = elapsedMs / settleMs;
  return 1 - u * u * (3 - 2 * u);
}

/**
 * Web Mercator units per millisecond for a ground speed and track at a
 * latitude: x grows east, y grows south. Null when either is unknown.
 */
export function mercatorVelocity(
  groundSpeedKt: number | null,
  trackDeg: number | null,
  latDeg: number,
): { vx: number; vy: number } | null {
  if (groundSpeedKt === null || trackDeg === null) return null;
  if (!Number.isFinite(groundSpeedKt) || !Number.isFinite(trackDeg) || !(groundSpeedKt > 0)) return null;
  const cos = Math.cos(Math.max(-85.05, Math.min(85.05, latDeg)) * DEG);
  const perMs = groundSpeedKt / MS_PER_HOUR / (NM_PER_TURN * cos);
  return { vx: Math.sin(trackDeg * DEG) * perMs, vy: -Math.cos(trackDeg * DEG) * perMs };
}

/**
 * A correction being eased out is drawn in coarser steps than a mark
 * flying on: it lasts half a second, and a fresh report brings one to
 * some aircraft at almost every sweep.
 */
export const SETTLE_FRAME_PX = 0.6;

/**
 * The pace frames are needed at, as the speed of a mark that should move
 * GLIDE_FRAME_PX a frame: the fastest gliding mark, or the fastest
 * correction scaled to its coarser step.
 */
export function framePace(glidePxPerMs: number, settlePxPerMs: number): number {
  const glide = glidePxPerMs > 0 ? glidePxPerMs : 0;
  const settle = settlePxPerMs > 0 ? (settlePxPerMs * GLIDE_FRAME_PX) / SETTLE_FRAME_PX : 0;
  return Math.max(glide, settle);
}

/** How long to wait for the next frame at a pace from framePace. */
export function glideFrameMs(pxPerMs: number): number {
  if (!(pxPerMs > 0)) return Number.POSITIVE_INFINITY;
  return GLIDE_FRAME_PX / pxPerMs;
}
