import type { markSize } from "./wake";

/*
 * The plain view's aircraft marks: a small flat silhouette seen from
 * above, nose up, drawn on the canvas and turned to the aircraft's track.
 * Airliners have swept wings, a light aircraft straight ones, a Heavy is
 * simply larger, and a helicopter is a cabin and tail boom under the
 * crossed blades of its rotor.
 *
 * Every shape is in CSS pixels about the aircraft's position, so the
 * canvas builds each path once and places it with a transform. The sizes
 * are small on purpose: at 11 to 18 px nose to tail a mark still reads as
 * a plane on a phone without covering its neighbours.
 */

export type MarkSize = ReturnType<typeof markSize>;
export type PlaneSize = Exclude<MarkSize, "rotor">;

export type MarkPoint = readonly [x: number, y: number];

export const MARK_SIZES: readonly MarkSize[] = ["small", "medium", "large", "rotor"];

/** Nose to tail, in CSS pixels. */
export const MARK_LENGTH_PX: Readonly<Record<MarkSize, number>> = {
  small: 11,
  medium: 14,
  large: 18,
  rotor: 13,
};

/**
 * Half of each plane, nose to tail, for x >= 0 with the nose toward -y.
 * The fuselage is never narrower than 1.8 px, so it survives the turn.
 */
const HALVES: Readonly<Record<PlaneSize, readonly MarkPoint[]>> = {
  // Straight wings set forward, as on a light single.
  small: [
    [0, -5.5],
    [0.6, -5],
    [0.9, -3.9],
    [0.9, -2],
    [5.6, -1.8],
    [5.6, -0.2],
    [0.9, 0],
    [0.7, 3.4],
    [2.4, 4.1],
    [2.4, 5.1],
    [0.5, 5],
    [0.35, 5.5],
  ],
  // An airliner: wings swept back about 30 degrees.
  medium: [
    [0, -7],
    [0.75, -6.2],
    [1.1, -4.9],
    [1.1, -1.4],
    [6.6, 1.6],
    [6.6, 2.6],
    [1.1, 1.5],
    [0.9, 4.5],
    [3, 6.1],
    [3, 6.9],
    [0.6, 6.5],
    [0.4, 7],
  ],
  // A wide-body: the airliner's shape, longer, with a wider fuselage.
  large: [
    [0, -9],
    [1, -8],
    [1.5, -6.3],
    [1.5, -1.8],
    [8.6, 2.1],
    [8.6, 3.4],
    [1.5, 2],
    [1.15, 5.8],
    [3.9, 7.8],
    [3.9, 8.9],
    [0.8, 8.4],
    [0.5, 9],
  ],
};

/** A plane's outline, closed clockwise from the nose: the right half, then the left mirrored. */
export function planeOutline(size: PlaneSize): MarkPoint[] {
  const right = HALVES[size];
  const left: MarkPoint[] = [];
  for (let i = right.length - 1; i >= 0; i -= 1) {
    const [x, y] = right[i];
    if (x !== 0) left.push([-x, y]);
  }
  return [...right, ...left];
}

/**
 * The helicopter, nose toward -y, as people draw one from above: a
 * teardrop cabin, a thin boom ending in a small tail, and the rotor's two
 * blades crossed over the cabin. A rotor drawn as a disc read as a pin.
 */
export const ROTOR_MARK = {
  /** Where the blades cross, over the cabin. */
  hub: { x: 0, y: -1.5 },
  /** Each blade runs this far either side of the hub, at 45 degrees to the boom. */
  blade: { reach: 6.2, halfW: 0.75 },
  cabin: { cy: -1.5, rx: 2.1, ry: 3.2 },
  boom: { halfW: 0.6, y0: 1.2, y1: 6.5 },
  tail: { halfW: 2, y0: 5.4, y1: 6.5 },
} as const;

/** Twice the signed area of a closed outline: positive when clockwise on a y-down screen. */
export function outlineArea2(points: readonly MarkPoint[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[(i + 1) % points.length];
    sum += x0 * y1 - x1 * y0;
  }
  return sum;
}

function clockwise(points: MarkPoint[]): MarkPoint[] {
  return outlineArea2(points) < 0 ? points.reverse() : points;
}

function box(halfW: number, y0: number, y1: number): MarkPoint[] {
  return [
    [-halfW, y0],
    [halfW, y0],
    [halfW, y1],
    [-halfW, y1],
  ];
}

/** The two rotor blades as lines through the hub, tip to tip. */
export function rotorBlades(): [MarkPoint, MarkPoint][] {
  const { hub, blade } = ROTOR_MARK;
  const d = blade.reach * Math.SQRT1_2;
  return [
    [
      [hub.x - d, hub.y - d],
      [hub.x + d, hub.y + d],
    ],
    [
      [hub.x + d, hub.y - d],
      [hub.x - d, hub.y + d],
    ],
  ];
}

/**
 * The helicopter's straight parts as filled outlines, each clockwise so
 * that, with its cabin, they fill as one shape: both blades, the boom and
 * the tail.
 */
export function rotorOutlines(): MarkPoint[][] {
  const { blade, boom, tail } = ROTOR_MARK;
  const blades = rotorBlades().map(([[x0, y0], [x1, y1]]) => {
    const len = Math.hypot(x1 - x0, y1 - y0);
    const nx = (-(y1 - y0) / len) * blade.halfW;
    const ny = ((x1 - x0) / len) * blade.halfW;
    return clockwise([
      [x0 + nx, y0 + ny],
      [x1 + nx, y1 + ny],
      [x1 - nx, y1 - ny],
      [x0 - nx, y0 - ny],
    ]);
  });
  return [...blades, box(boom.halfW, boom.y0, boom.y1), box(tail.halfW, tail.y0, tail.y1)];
}

/** A position with no track: a disc of about the plane's weight. */
export const MARK_DISC_PX: Readonly<Record<MarkSize, number>> = {
  small: 3,
  medium: 3.5,
  large: 4.5,
  rotor: 3.5,
};

/** The helicopter's reach: its farthest corner from the position. */
const ROTOR_REACH = Math.max(
  ...rotorOutlines().flatMap((points) => points.map(([x, y]) => Math.hypot(x, y))),
  Math.abs(ROTOR_MARK.cabin.cy) + ROTOR_MARK.cabin.ry,
);

/** Reach from the position to the mark's edge: where a leader starts and a pick lands. */
export function markRadiusPx(size: MarkSize): number {
  return size === "rotor" ? ROTOR_REACH : MARK_LENGTH_PX[size] / 2;
}
