import { aircraftVerticalRate } from "@/lib/aircraft-sidebar";
import type { FlightState } from "@/lib/opensky";

const GRAVITY = 9.81;
/**
 * Wings meet the air at an angle that grows as the aircraft slows: about
 * 6° at approach speed, so an airliner on a 3° glide path sits about 3°
 * nose up, falling to about 2.5° at cruise.
 */
const SLOW_ANGLE_OF_ATTACK_DEG = 6;
const FAST_ANGLE_OF_ATTACK_DEG = 2.5;
const SLOW_SPEED_MPS = 70;
const FAST_SPEED_MPS = 230;
/** Airliners rarely pitch further than this, even descending steeply... */
const MAX_NOSE_DOWN_DEG = 5;
/** ...or climbing hard just after take-off. */
const MAX_NOSE_UP_DEG = 18;
/** Below this ground speed the climb angle means nothing; hold level. */
const MIN_PATH_SPEED_MPS = 20;
/** Airliners turn at no more than about this bank. */
const MAX_BANK_DEG = 25;

/**
 * Pitch and bank in deck's sense: negative pitch raises the nose, positive
 * bank lowers the right wing.
 */
export type Attitude = { pitch: number; bank: number };

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** The wing's angle to the air at a ground speed, in degrees. */
export function angleOfAttack(speed: number): number {
  const share = clamp(
    (speed - SLOW_SPEED_MPS) / (FAST_SPEED_MPS - SLOW_SPEED_MPS),
    0,
    1,
  );
  return (
    SLOW_ANGLE_OF_ATTACK_DEG +
    (FAST_ANGLE_OF_ATTACK_DEG - SLOW_ANGLE_OF_ATTACK_DEG) * share
  );
}

/**
 * The attitude a real aircraft would hold for its motion: its nose follows
 * its true flight path, not the stretched height a map may draw it at, and
 * it banks as a coordinated turn at its speed would.
 *
 * @param turnRate Degrees per second, positive turning right, when the
 *   aircraft reports no roll of its own.
 */
export function attitudeFor(
  flight: Pick<
    FlightState,
    "onGround" | "velocity" | "verticalRate" | "geomRate" | "roll"
  >,
  turnRate: number | null,
): Attitude {
  if (flight.onGround) return { pitch: 0, bank: 0 };

  const speed = Number.isFinite(flight.velocity) ? flight.velocity! : 0;
  const climb = aircraftVerticalRate(flight);
  const flying = speed >= MIN_PATH_SPEED_MPS;
  const pathDeg =
    flying && climb !== null && Number.isFinite(climb)
      ? (Math.atan2(climb, speed) * 180) / Math.PI
      : 0;
  const noseUp = flying
    ? clamp(pathDeg + angleOfAttack(speed), -MAX_NOSE_DOWN_DEG, MAX_NOSE_UP_DEG)
    : 0;

  let bank = 0;
  if (flight.roll != null && Number.isFinite(flight.roll)) {
    bank = flight.roll;
  } else if (turnRate !== null && speed > 0) {
    const radiansPerSecond = (turnRate * Math.PI) / 180;
    bank = (Math.atan((speed * radiansPerSecond) / GRAVITY) * 180) / Math.PI;
  }

  return {
    pitch: noseUp === 0 ? 0 : -noseUp,
    bank: clamp(bank, -MAX_BANK_DEG, MAX_BANK_DEG),
  };
}

/** How an aircraft is drawn moving, which its attitude follows. */
export type DrawnMotion = {
  onGround: boolean;
  /** Ground speed in metres per second. */
  speed: number;
  /** Climb rate in metres per second. */
  climb: number;
  /** Degrees per second, positive turning right. */
  turnRate: number;
};

/** The attitude an aircraft drawn moving like this would hold. */
export function attitudeForMotion(motion: DrawnMotion): Attitude {
  return attitudeFor(
    {
      onGround: motion.onGround,
      velocity: motion.speed,
      verticalRate: motion.climb,
      geomRate: null,
      roll: null,
    },
    motion.turnRate,
  );
}

/** Each aircraft's shown attitude, carried from frame to frame. */
export type AttitudeState = {
  followers: Map<string, AttitudeFollower>;
  pitch: Map<string, number>;
  bank: Map<string, number>;
  lastAt: number;
};

export function createAttitudeState(): AttitudeState {
  return {
    followers: new Map(),
    pitch: new Map(),
    bank: new Map(),
    lastAt: 0,
  };
}

/**
 * Moves every aircraft's shown pitch and bank towards the attitude its
 * drawn motion implies, at an airliner's roll and pitch rates: it banks in
 * the turns it is seen to make and pitches with the climbs it is seen to
 * fly, rather than with each report, which describes it some seconds
 * later. Aircraft no longer drawn are forgotten.
 */
export function updateAttitudes(
  motions: Iterable<[string, DrawnMotion]>,
  state: AttitudeState,
  now: number,
): void {
  const dtMs = state.lastAt > 0 ? now - state.lastAt : 0;
  state.lastAt = now;
  const seen = new Set<string>();

  for (const [icao24, motion] of motions) {
    seen.add(icao24);
    const target = attitudeForMotion(motion);
    let follower = state.followers.get(icao24);
    if (!follower) {
      follower = createAttitudeFollower(target);
      state.followers.set(icao24, follower);
    } else {
      stepAttitude(follower, target, dtMs);
    }
    state.pitch.set(icao24, follower.pitch);
    state.bank.set(icao24, follower.bank);
  }

  for (const map of [state.followers, state.pitch, state.bank]) {
    for (const icao24 of map.keys()) {
      if (!seen.has(icao24)) map.delete(icao24);
    }
  }
}

/** An airliner rolls into and out of a turn at about this rate... */
const MAX_ROLL_RATE_DEG_S = 4;
/** ...and pitches more gently still. */
const MAX_PITCH_RATE_DEG_S = 2;
/**
 * How quickly the attitude closes on its target, critically damped: it
 * starts and stops moving smoothly, and settles without overshooting.
 */
const FOLLOW_RATE_PER_S = 1.5;
/** The follower moves in steps no longer than this, at any frame rate. */
const FOLLOW_STEP_S = 1 / 120;
/** After a long pause, as with a hidden tab, it picks up from here. */
const MAX_FOLLOW_GAP_S = 1;

/** A shown attitude that rolls and pitches like an airliner. */
export type AttitudeFollower = Attitude & {
  /** Degrees a second. */
  pitchRate: number;
  bankRate: number;
};

export function createAttitudeFollower(start: Attitude): AttitudeFollower {
  return { pitch: start.pitch, bank: start.bank, pitchRate: 0, bankRate: 0 };
}

function follow(
  value: number,
  rate: number,
  target: number,
  seconds: number,
  maxRate: number,
): [number, number] {
  const k = FOLLOW_RATE_PER_S;
  const acceleration = k * k * (target - value) - 2 * k * rate;
  const nextRate = clamp(rate + acceleration * seconds, -maxRate, maxRate);
  return [value + nextRate * seconds, nextRate];
}

/**
 * Moves a follower `dtMs` towards a target attitude: it rolls no faster
 * than 4°/s and pitches no faster than 2°/s, gathering and losing speed
 * smoothly, so a new target never kicks the aircraft and it holds its
 * bank through a turn.
 */
export function stepAttitude(
  follower: AttitudeFollower,
  target: Attitude,
  dtMs: number,
): void {
  let remaining = Math.min(Math.max(dtMs, 0) / 1_000, MAX_FOLLOW_GAP_S);
  while (remaining > 1e-9) {
    const seconds = Math.min(FOLLOW_STEP_S, remaining);
    remaining -= seconds;
    [follower.pitch, follower.pitchRate] = follow(
      follower.pitch,
      follower.pitchRate,
      target.pitch,
      seconds,
      MAX_PITCH_RATE_DEG_S,
    );
    [follower.bank, follower.bankRate] = follow(
      follower.bank,
      follower.bankRate,
      target.bank,
      seconds,
      MAX_ROLL_RATE_DEG_S,
    );
  }
}
