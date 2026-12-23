/** Below about 30 kt a landed aircraft is taxiing, and first person ends. */
const TAXI_SPEED_MPS = 15;
/** It ends this long after touchdown even if the aircraft is still rolling. */
const MAX_ROLLOUT_MS = 45_000;
/**
 * The aircraft touches down on screen up to about this long after it is
 * reported on the ground (see MAX_PLAYBACK_DELAY_MS).
 */
const MAX_DRAWN_LATE_MS = 15_000;

/**
 * Whether a landing in first person has played out: the aircraft is seen
 * down to taxiing speed. It is drawn some seconds behind its reports, so a
 * report of it slowed comes while it is still landing on screen.
 *
 * @param drawn The aircraft as drawn, or null while it is not.
 * @param reportedSpeed Metres per second, used when nothing is drawn.
 * @param groundMs How long it has been reported on the ground.
 */
export function landingHasPlayedOut({
  drawn,
  reportedSpeed,
  groundMs,
}: {
  drawn: { onGround: boolean; speed: number | null } | null;
  reportedSpeed: number | null;
  groundMs: number;
}): boolean {
  if (groundMs > MAX_ROLLOUT_MS + MAX_DRAWN_LATE_MS) return true;
  if (drawn && !drawn.onGround) return false;
  return (drawn?.speed ?? reportedSpeed ?? 0) < TAXI_SPEED_MPS;
}
