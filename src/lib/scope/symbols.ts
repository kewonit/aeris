import type { ScopeSymbolKind } from "./types";

/*
 * Video map symbols as signed-distance images for MapLibre, after the FAA
 * radar video map symbology (JO 7910.1G Appendix B): thin outlines in one
 * colour, so MapLibre can tint them with icon-color and the map
 * brightness setting reaches them too.
 *
 * Each shape is a handful of strokes, dots and filled blocks measured in
 * CSS pixels about the symbol's centre. Every pixel stores how far it sits
 * from the nearest stroke, worked out exactly; no canvas, no DOM.
 *
 * MapLibre reads an SDF icon's alpha as distance: 0.75 (191) is the edge,
 * higher is inside. Here alpha falls 42.5 per CSS pixel (21.25 per image
 * pixel at pixelRatio 2, that is 0.25 of the range over a 3 px buffer)
 * and reaches 0 at 4.5 CSS pixels out. MapLibre 6 blends the edge over
 * ±0.105/devicePixelRatio of alpha, which works out at ±0.63 device
 * pixels whatever the screen: a 1.2 px stroke stays crisp, not soft.
 */

/** Stroke width, CSS pixels. */
const STROKE_PX = 1.2;
/** Alpha lost per CSS pixel away from the edge, in 0–1 units. */
const FALLOFF_PER_PX = 1 / 6;
const EDGE = 0.75;
/** Clear margin round the shape, so the field reaches 0 before the image edge. */
const PAD_PX = EDGE / FALLOFF_PER_PX;

export function symbolIconId(kind: ScopeSymbolKind): string {
  return `scope-${kind}`;
}

type Pt = readonly [x: number, y: number];

/** Something drawn: a stroked path, a stroked circle, a dot or a filled convex block. */
type Part =
  | { type: "path"; points: readonly Pt[]; closed: boolean }
  | { type: "circle"; cx: number; cy: number; r: number }
  | { type: "dot"; cx: number; cy: number; r: number }
  | { type: "block"; points: readonly Pt[] };

/* Screen y runs down, so north is negative y. */

function regular(n: number, r: number, startDeg: number): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = ((startDeg + (i * 360) / n) * Math.PI) / 180;
    pts.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  return pts;
}

/** Flat-topped hexagon: points east and west, like a VOR on a chart. */
function hexagon(r: number): Pt[] {
  return regular(6, r, 0);
}

function square(half: number): Pt[] {
  return [
    [-half, -half],
    [half, -half],
    [half, half],
    [-half, half],
  ];
}

/**
 * The three lobes of a VORTAC or TACAN: blocks standing on the hexagon's
 * top side and its two lower slanted sides.
 */
function lobes(r: number, depth: number): Pt[][] {
  const hex = hexagon(r);
  // Hexagon vertex i sits at 60·i degrees, y down; side (i, i+1) faces 60·i + 30.
  const sides = [4, 0, 2]; // north, lower right, lower left
  return sides.map((i) => {
    const a = hex[i];
    const b = hex[(i + 1) % 6];
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const len = Math.hypot(mid[0], mid[1]);
    const nx = (mid[0] / len) * depth;
    const ny = (mid[1] / len) * depth;
    return [a, b, [b[0] + nx, b[1] + ny], [a[0] + nx, a[1] + ny]];
  });
}

const HEX_R = 5.5;
const LOBE_HEX_R = 4.5;
const LOBE_DEPTH = 1.8;

function shape(kind: ScopeSymbolKind): Part[] {
  switch (kind) {
    case "vor":
      return [{ type: "path", points: hexagon(HEX_R), closed: true }];
    case "vordme":
      return [
        { type: "path", points: hexagon(4.6), closed: true },
        { type: "path", points: square(6.4), closed: true },
      ];
    case "vortac":
      // Solid lobes, as charts draw a VORTAC.
      return [
        { type: "path", points: hexagon(LOBE_HEX_R), closed: true },
        ...lobes(LOBE_HEX_R, LOBE_DEPTH).map(
          (points): Part => ({ type: "block", points }),
        ),
      ];
    case "tacan":
      // Open lobes, so a TACAN reads apart from a VORTAC.
      return [
        { type: "path", points: hexagon(LOBE_HEX_R), closed: true },
        ...lobes(LOBE_HEX_R, LOBE_DEPTH).map(
          ([a, b, c, d]): Part => ({ type: "path", points: [b, c, d, a], closed: false }),
        ),
      ];
    case "ndb":
    case "ndbdme":
      return [
        { type: "circle", cx: 0, cy: 0, r: 4.5 },
        { type: "dot", cx: 0, cy: 0, r: 1.1 },
      ];
    case "dme":
      return [{ type: "path", points: square(5), closed: true }];
    case "fix":
      // Centred on the triangle's centroid, where the fix is.
      return [{ type: "path", points: regular(3, 5.5, -90), closed: true }];
    case "rnav": {
      const star: Pt[] = [];
      for (let i = 0; i < 8; i++) {
        const r = i % 2 === 0 ? 5.5 : 1.7;
        const a = ((i * 45 - 90) * Math.PI) / 180;
        star.push([r * Math.cos(a), r * Math.sin(a)]);
      }
      return [{ type: "path", points: star, closed: true }];
    }
    case "airport": {
      const r = 3.5;
      const tick = 2.5;
      return [
        { type: "circle", cx: 0, cy: 0, r },
        ...([
          [0, -1],
          [1, 0],
          [0, 1],
          [-1, 0],
        ] as const).map(
          ([dx, dy]): Part => ({
            type: "path",
            points: [
              [dx * r, dy * r],
              [dx * (r + tick), dy * (r + tick)],
            ],
            closed: false,
          }),
        ),
      ];
    }
  }
}

function segmentDistance(px: number, py: number, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t =
    len2 === 0
      ? 0
      : Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / len2));
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
}

function pathDistance(px: number, py: number, points: readonly Pt[], closed: boolean): number {
  let d = Infinity;
  const n = points.length;
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    d = Math.min(d, segmentDistance(px, py, points[i], points[(i + 1) % n]));
  }
  return d;
}

/** Inside a convex polygon, whichever way round it winds. */
function insideConvex(px: number, py: number, points: readonly Pt[]): boolean {
  let sign = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const cross = (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]);
    if (cross === 0) continue;
    const s = Math.sign(cross);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/** Signed distance from a point to a part's inked area, CSS px: negative inside. */
function partDistance(px: number, py: number, part: Part): number {
  const half = STROKE_PX / 2;
  switch (part.type) {
    case "path":
      return pathDistance(px, py, part.points, part.closed) - half;
    case "circle":
      return Math.abs(Math.hypot(px - part.cx, py - part.cy) - part.r) - half;
    case "dot":
      return Math.hypot(px - part.cx, py - part.cy) - part.r;
    case "block": {
      const edge = pathDistance(px, py, part.points, true);
      return insideConvex(px, py, part.points) ? -edge : edge;
    }
  }
}

function extent(parts: readonly Part[]): number {
  let e = 0;
  for (const part of parts) {
    if (part.type === "circle" || part.type === "dot") {
      e = Math.max(e, Math.abs(part.cx) + part.r, Math.abs(part.cy) + part.r);
    } else {
      for (const [x, y] of part.points) e = Math.max(e, Math.abs(x), Math.abs(y));
    }
  }
  return e + STROKE_PX / 2;
}

/**
 * The symbol as an RGBA image: white, with the distance field in alpha.
 * Add it with map.addImage(symbolIconId(kind), image, { sdf: true, pixelRatio })
 * using the same pixelRatio.
 */
export function buildSymbolSdf(
  kind: ScopeSymbolKind,
  pixelRatio = 2,
): { width: number; height: number; data: Uint8ClampedArray } {
  const ratio = pixelRatio > 0 && Number.isFinite(pixelRatio) ? pixelRatio : 2;
  const parts = shape(kind);
  const size = Math.ceil(2 * (extent(parts) + PAD_PX) * ratio);
  const data = new Uint8ClampedArray(size * size * 4);
  for (let row = 0; row < size; row++) {
    const y = (row + 0.5 - size / 2) / ratio;
    for (let col = 0; col < size; col++) {
      const x = (col + 0.5 - size / 2) / ratio;
      let d = Infinity;
      for (const part of parts) d = Math.min(d, partDistance(x, y, part));
      const i = (row * size + col) * 4;
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
      data[i + 3] = Math.round(255 * (EDGE - d * FALLOFF_PER_PX));
    }
  }
  return { width: size, height: size, data };
}
