import { TREND_DOWN, TREND_UP } from "@/lib/scope/format";
import { bearingDeg, distanceNm, rangeNmToZoom, TILE_PX } from "@/lib/scope/geo";
import { applyBrightness, SCOPE_PALETTES } from "@/lib/scope/palette";
import { wrapLngNear } from "./scope-map-style";
import type {
  BlockSegment,
  DataBlock,
  LngLat,
  RblEnd,
  ScopeAlert,
  ScopeColorKey,
  ScopeLabelPoint,
  ScopeMapHandle,
  ScopePalette,
  ScopePresetId,
  ScopeRbl,
  ScopeSettings,
  ScopeTarget,
} from "@/lib/scope/types";

/*
 * The scope's picture over the video map: targets, history, leaders, data
 * blocks, track lines, range and bearing lines and alerts, on one 2D
 * canvas at the screen's own pixel density.
 *
 * The engine (scope-canvas.tsx) hands over a scene once a sweep. Between
 * sweeps only the camera moves, so a frame is a few hundred blits of
 * cached block sprites and a handful of batched paths.
 *
 * Positions are kept in Web Mercator units and put on screen by one
 * affine transform a frame, found from two map.project calls: on a flat,
 * north-up Mercator map that transform is exact.
 */

const DEG = Math.PI / 180;
const MAX_MERCATOR_LAT = 85.051129;
/** Nautical miles round a parallel at the equator: 360° × 60. */
const NM_PER_TURN = 21_600;

/** Targets further than this off screen are not drawn; the selected one always is. */
export const CULL_MARGIN_PX = 200;
/** Data block lettering for CHAR SIZE 0–5. */
export const CHAR_SIZES_PX = [11, 12, 14, 16, 18, 20] as const;
/** Compass, range and bearing and J-ring lettering (STARS "tools" size 1). */
const TOOLS_SIZE_PX = 12;
/** Names beside fixes and navaids. */
const LABEL_SIZE_PX = 11;
/** Video map names sit this far up and right of their point. */
const MAP_LABEL_OFFSET_PX = 8;

/** Room round a sprite's text for the halo. */
const SPRITE_PAD_PX = 2;
/** Background-coloured stroke under each glyph, so text reads over map lines. */
const HALO_PX = 3;
/** Blinking text alternates full colour and this brightness, never off. */
const BLINK_DIM_PERCENT = 33;

/*
 * Up to 300 blocks are lettered, and a terminal block has two faces (speed
 * and type, time-shared), plus hover, blink and selected variants: room
 * for all of them, so a full scope never evicts a sprite it is about to draw.
 */
export const MAX_SPRITES = 1_024;
export const MAX_SPRITE_PIXELS = 16_000_000;

const COMPASS_TICK_PX = 6;
const COMPASS_MAJOR_TICK_PX = 10;
const COMPASS_LABEL_GAP_PX = 3;
const COMPASS_EDGE_PX = 2;

/** History dot radius: STARS draws round blue dots, the EUROCONTROL HMI small ones. */
const HISTORY_RADIUS_PX: Record<ScopePresetId, number> = { plain: 1.5, terminal: 2.5, enroute: 1.5 };
/** En-route track symbol radius. */
const ENROUTE_SYMBOL_PX = 3.5;
/** STARS fusion targets grow to about 2,200 ft across when that is larger. */
const TERMINAL_SYMBOL_NM = 0.18;
const TERMINAL_SYMBOL_MIN_PX = 4;
/** A pointer this close to a symbol's edge picks it. */
const SYMBOL_HIT_SLOP_PX = 4;
/** A fingertip covers about 40 px: a symbol takes a touch this far from it. */
export const TOUCH_HIT_SLOP_PX = 16;
const BLOCK_HIT_SLOP_PX = 2;
/** Slower than this an end of a range and bearing line is not moving. */
const MOVING_KT = 1;

/* ── Projection ─────────────────────────────────────────────────────── */

function clampLat(lat: number): number {
  return Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
}

/**
 * Web Mercator x, west to east: [0, 1] for the world's first copy. With
 * `near`, the copy of the point nearest that longitude, so a scope on the
 * antimeridian (Fiji, Adak, Tonga) keeps traffic from the other side on
 * the same sheet as its airport.
 */
export function mercatorX(lng: number, near?: number): number {
  if (near !== undefined) lng = wrapLngNear(lng, near);
  return (lng + 180) / 360;
}

/** Web Mercator y in [0, 1], north to south. */
export function mercatorY(lat: number): number {
  const phi = clampLat(lat) * DEG;
  return (1 - Math.log(Math.tan(Math.PI / 4 + phi / 2)) / Math.PI) / 2;
}

/** What drawing needs from the map: its projection and the labels in view. */
export type ScopeView = Pick<ScopeMapHandle, "project" | "getLabelPoints">;

/**
 * The view MapLibre opens on, worked out without it: north up, the
 * airport in the middle, `rangeNm` to the nearer edge. The canvas draws
 * through this until the map library has loaded, so aircraft show first.
 */
export function provisionalView(
  centre: LngLat,
  rangeNm: number,
  width: number,
  height: number,
): ScopeView {
  const [lng, lat] = centre;
  const world = TILE_PX * 2 ** rangeNmToZoom(rangeNm, lat, Math.min(width, height));
  const cx = mercatorX(lng);
  const cy = mercatorY(lat);
  return {
    project: (pointLng, pointLat) => ({
      x: (mercatorX(pointLng, lng) - cx) * world + width / 2,
      y: (mercatorY(pointLat) - cy) * world + height / 2,
    }),
    getLabelPoints: () => [],
  };
}

/** Screen pixels from Mercator units: x = ax·mx + bx, y = ay·my + by. */
export type Affine = { ax: number; bx: number; ay: number; by: number };

/** A point both in Mercator units and on screen. */
export type AffineRef = { mx: number; my: number; x: number; y: number };

/** The transform through two points, or null when they don't fix one. */
export function affineFromPoints(a: AffineRef, b: AffineRef): Affine | null {
  const dmx = b.mx - a.mx;
  const dmy = b.my - a.my;
  if (Math.abs(dmx) < 1e-12 || Math.abs(dmy) < 1e-12) return null;
  const ax = (b.x - a.x) / dmx;
  const ay = (b.y - a.y) / dmy;
  if (!Number.isFinite(ax) || !Number.isFinite(ay) || ax === 0 || ay === 0) return null;
  return { ax, bx: a.x - ax * a.mx, ay, by: a.y - ay * a.my };
}

/** The map's transform this frame, sampled at the airport and half a degree off. */
export function affineFromMap(
  map: Pick<ScopeMapHandle, "project">,
  centre: LngLat,
): Affine | null {
  const [lng, lat] = centre;
  const lng2 = lng + 0.5;
  const lat2 = clampLat(lat) + (lat < 80 ? 0.5 : -0.5);
  const a = map.project(lng, lat);
  const b = map.project(lng2, lat2);
  return affineFromPoints(
    { mx: mercatorX(lng), my: mercatorY(lat), x: a.x, y: a.y },
    { mx: mercatorX(lng2), my: mercatorY(lat2), x: b.x, y: b.y },
  );
}

/** Screen pixels per nautical mile at a latitude (Mercator is conformal: same both ways). */
export function pxPerNm(affine: Affine, lat: number): number {
  return Math.abs(affine.ax) / (NM_PER_TURN * Math.cos(clampLat(lat) * DEG));
}

/** True when a point lies more than `margin` pixels outside a w × h screen. */
export function offScreen(x: number, y: number, w: number, h: number, margin: number): boolean {
  return x < -margin || y < -margin || x > w + margin || y > h + margin;
}

/* ── Sizes and symbols ──────────────────────────────────────────────── */

export function charSizePx(step: number): number {
  if (!Number.isFinite(step)) return CHAR_SIZES_PX[1];
  const index = Math.max(0, Math.min(CHAR_SIZES_PX.length - 1, Math.round(step)));
  return CHAR_SIZES_PX[index];
}

/** Track symbol radius in pixels: terminal grows with the map, en route is fixed. */
export function symbolRadiusPx(preset: ScopePresetId, pxPerNmValue: number): number {
  if (preset === "enroute") return ENROUTE_SYMBOL_PX;
  return Math.max(TERMINAL_SYMBOL_MIN_PX, TERMINAL_SYMBOL_NM * pxPerNmValue);
}

/** ADS-B (or an unnamed source) draws filled; MLAT, TIS-B and the rest as a ring. */
export function hasAdsbPosition(source: ScopeTarget["source"]): boolean {
  return source === "adsb" || source === null;
}

/* ── Range and bearing ──────────────────────────────────────────────── */

/** Three-digit bearing, north as 360: 5.4 → "005", 0 → "360". */
export function formatBearing(deg: number): string {
  const whole = Math.round(((deg % 360) + 360) % 360) % 360;
  return String(whole === 0 ? 360 : whole).padStart(3, "0");
}

/**
 * Minutes for one end to fly the line, when exactly one end is a moving
 * target (as vice labels it); null otherwise. `speedsKt` holds each end's
 * ground speed, null for a point.
 */
export function rblMinutes(distNm: number, speedsKt: readonly (number | null)[]): number | null {
  const moving = speedsKt.filter((s): s is number => s !== null && s >= MOVING_KT);
  if (moving.length !== 1) return null;
  return Math.round((distNm / moving[0]) * 60);
}

/**
 * The readout lines: terminal `245T/12.3` (with `/3` minutes when known)
 * on one line; en route distance over bearing, as the EUROCONTROL tool.
 */
export function rblReadout(
  bearingTrue: number,
  distNm: number,
  minutes: number | null,
  preset: ScopePresetId,
): string[] {
  const bearing = `${formatBearing(bearingTrue)}T`;
  const distance = distNm.toFixed(1);
  if (preset === "enroute") return [distance, bearing];
  return [`${bearing}/${distance}${minutes === null ? "" : `/${minutes}`}`];
}

/* ── Compass rose ───────────────────────────────────────────────────── */

export type EdgeSide = "top" | "right" | "bottom" | "left";

/** Where a ray from (cx, cy) at a bearing (clockwise from up) leaves a w × h screen. */
export function edgePoint(
  w: number,
  h: number,
  cx: number,
  cy: number,
  deg: number,
): { x: number; y: number; side: EdgeSide; dx: number; dy: number } {
  const dx = Math.sin(deg * DEG);
  const dy = -Math.cos(deg * DEG);
  let t = Number.POSITIVE_INFINITY;
  let side: EdgeSide = "top";
  const consider = (candidate: number, s: EdgeSide) => {
    if (candidate < t) {
      t = candidate;
      side = s;
    }
  };
  if (dx > 1e-9) consider((w - cx) / dx, "right");
  if (dx < -1e-9) consider(-cx / dx, "left");
  if (dy > 1e-9) consider((h - cy) / dy, "bottom");
  if (dy < -1e-9) consider(-cy / dy, "top");
  return { x: cx + dx * t, y: cy + dy * t, side, dx, dy };
}

export type CompassTick = { x1: number; y1: number; x2: number; y2: number; major: boolean };
/** A label's box, top-left corner and size. */
export type CompassLabel = { text: string; x: number; y: number; w: number; h: number };

/**
 * The STARS compass rose round the screen edge, about the screen centre:
 * a tick every 5°, longer every 10°, pointing in at the centre, and a
 * three-digit bearing every 30° just inside the ticks.
 */
export function compassLayout(
  w: number,
  h: number,
  text: { charW: number; lineH: number },
): { ticks: CompassTick[]; labels: CompassLabel[] } {
  const ticks: CompassTick[] = [];
  const labels: CompassLabel[] = [];
  if (!(w > 0 && h > 0)) return { ticks, labels };
  const cx = w / 2;
  const cy = h / 2;
  const inset = COMPASS_MAJOR_TICK_PX + COMPASS_LABEL_GAP_PX;
  for (let deg = 0; deg < 360; deg += 5) {
    const edge = edgePoint(w, h, cx, cy, deg);
    const major = deg % 10 === 0;
    const length = major ? COMPASS_MAJOR_TICK_PX : COMPASS_TICK_PX;
    ticks.push({
      x1: edge.x,
      y1: edge.y,
      x2: edge.x - edge.dx * length,
      y2: edge.y - edge.dy * length,
      major,
    });
    if (deg % 30 !== 0) continue;
    const label = formatBearing(deg);
    const bw = label.length * text.charW;
    const bh = text.lineH;
    // Centred on its tick along the edge, a fixed step in from it.
    const horizontal = edge.side === "top" || edge.side === "bottom";
    let x = horizontal ? edge.x - bw / 2 : edge.side === "left" ? inset : w - inset - bw;
    let y = horizontal ? (edge.side === "top" ? inset : h - inset - bh) : edge.y - bh / 2;
    x = Math.max(COMPASS_EDGE_PX, Math.min(w - COMPASS_EDGE_PX - bw, x));
    y = Math.max(COMPASS_EDGE_PX, Math.min(h - COMPASS_EDGE_PX - bh, y));
    labels.push({ text: label, x, y, w: bw, h: bh });
  }
  return { ticks, labels };
}

/* ── Decluttering ───────────────────────────────────────────────────── */

export type Box = { x: number; y: number; w: number; h: number };

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * Which boxes to keep, first come first served: a box is dropped when it
 * overlaps one already kept. A coarse grid keeps it linear.
 */
export function declutter(boxes: readonly Box[], cellPx = 64): boolean[] {
  const grid = new Map<number, Box[]>();
  const cellKey = (c: number, r: number) => (r + 32_768) * 65_536 + (c + 32_768);
  const cells = (b: Box) => {
    const out: number[] = [];
    const c0 = Math.floor(b.x / cellPx);
    const c1 = Math.floor((b.x + b.w) / cellPx);
    const r0 = Math.floor(b.y / cellPx);
    const r1 = Math.floor((b.y + b.h) / cellPx);
    for (let r = r0; r <= r1; r += 1) {
      for (let c = c0; c <= c1; c += 1) out.push(cellKey(c, r));
    }
    return out;
  };
  return boxes.map((box) => {
    const keys = cells(box);
    if (keys.some((k) => grid.get(k)?.some((other) => overlaps(other, box)))) return false;
    for (const k of keys) {
      const list = grid.get(k);
      if (list) list.push(box);
      else grid.set(k, [box]);
    }
    return true;
  });
}

/* ── Sprite cache ───────────────────────────────────────────────────── */

export type SpriteLru<T> = {
  get(key: string): T | undefined;
  set(key: string, value: T, pixels: number): void;
  clear(): void;
  readonly count: number;
  readonly pixels: number;
};

/**
 * Least recently used, bounded by count and by total pixels. The entry
 * just added always stays, however large.
 */
export function createSpriteLru<T>(
  maxCount: number,
  maxPixels: number,
  onEvict?: (value: T) => void,
): SpriteLru<T> {
  const entries = new Map<string, { value: T; pixels: number }>();
  let total = 0;
  const drop = (key: string) => {
    const entry = entries.get(key);
    if (!entry) return;
    entries.delete(key);
    total -= entry.pixels;
    onEvict?.(entry.value);
  };
  return {
    get(key) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      entries.delete(key);
      entries.set(key, entry);
      return entry.value;
    },
    set(key, value, pixels) {
      drop(key);
      entries.set(key, { value, pixels });
      total += pixels;
      for (const oldest of entries.keys()) {
        if (entries.size <= maxCount && total <= maxPixels) break;
        if (oldest === key) break;
        drop(oldest);
      }
    },
    clear() {
      for (const key of [...entries.keys()]) drop(key);
    },
    get count() {
      return entries.size;
    },
    get pixels() {
      return total;
    },
  };
}

/* ── Data blocks ────────────────────────────────────────────────────── */

/** The widest line, in character cells. */
export function blockColumns(block: DataBlock): number {
  let widest = 0;
  for (const line of block.lines) {
    let cols = 0;
    for (const segment of line) cols += segment.text.length;
    widest = Math.max(widest, cols);
  }
  return widest;
}

/** The block's own colour, for its leader and plaque: its first non-alert segment's. */
export function blockColourKey(block: DataBlock): ScopeColorKey {
  for (const line of block.lines) {
    for (const segment of line) {
      if (segment.color !== "alert" && segment.color !== "caution") return segment.color;
    }
  }
  return "data";
}

export function blockBlinks(block: DataBlock): boolean {
  return block.lines.some((line) => line.some((segment) => segment.blink === true));
}

export type ArrowRun = { col: number; text: string; arrow: "up" | "down" | null };

/** A segment's text cut round its trend arrows, for faces that lack them. */
export function splitArrows(text: string): ArrowRun[] {
  const runs: ArrowRun[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch !== TREND_UP && ch !== TREND_DOWN) continue;
    if (i > start) runs.push({ col: start, text: text.slice(start, i), arrow: null });
    runs.push({ col: i, text: ch, arrow: ch === TREND_UP ? "up" : "down" });
    start = i + 1;
  }
  if (start < text.length) runs.push({ col: start, text: text.slice(start), arrow: null });
  return runs;
}

/** Which block wins a crowded spot: selected, then alerting, then emergency, then nearest. */
export function labelPriority(t: ScopeTarget, selected: boolean, alerting: boolean): number {
  if (selected) return 4;
  if (alerting) return 3;
  if (t.emergency) return 2;
  return 1 - t.distanceNm / 1000;
}

/** Each alerting target's state: active while any of its alerts is unacknowledged. */
export function targetAlertStates(
  alerts: readonly ScopeAlert[],
  acked: ReadonlySet<string>,
): Map<string, "active" | "acked"> {
  const states = new Map<string, "active" | "acked">();
  for (const alert of alerts) {
    const state = acked.has(alert.id) ? "acked" : "active";
    for (const id of [alert.a, alert.b]) {
      if (states.get(id) !== "active") states.set(id, state);
    }
  }
  return states;
}

/* ── Lettering ──────────────────────────────────────────────────────── */

export type ScopeFont = {
  /** CSS font-family list, fallbacks included. */
  family: string;
  /** Data block lettering. */
  sizePx: number;
  charW: number;
  lineH: number;
  /** The face has ↑ and ↓ at the cell width; otherwise they are stroked. */
  arrows: boolean;
  /** Compass, range and bearing and J-ring lettering. */
  toolsSizePx: number;
  toolsCharW: number;
  toolsLineH: number;
  /** Video map names. */
  labelSizePx: number;
  labelCharW: number;
};

export function fontSpec(sizePx: number, family: string): string {
  return `400 ${sizePx}px ${family}`;
}

/** Cell metrics of a monospaced face at a size, from a text measurer. */
export function measureScopeFont(
  measure: (spec: string, text: string) => number,
  family: string,
  sizePx: number,
): ScopeFont {
  const spec = fontSpec(sizePx, family);
  const charW = measure(spec, "0");
  const fits = (glyph: string) => Math.abs(measure(spec, glyph) - charW) < 0.5;
  return {
    family,
    sizePx,
    charW,
    lineH: Math.ceil(1.15 * sizePx),
    arrows: fits(TREND_UP) && fits(TREND_DOWN),
    toolsSizePx: TOOLS_SIZE_PX,
    toolsCharW: measure(fontSpec(TOOLS_SIZE_PX, family), "0"),
    toolsLineH: Math.ceil(1.15 * TOOLS_SIZE_PX),
    labelSizePx: LABEL_SIZE_PX,
    labelCharW: measure(fontSpec(LABEL_SIZE_PX, family), "0"),
  };
}

/* ── The renderer ───────────────────────────────────────────────────── */

/** Where a block sits, relative to its target's screen point (labels.ts LabelPlacement). */
export type BlockPlacement = {
  leaderStart: { x: number; y: number };
  leaderEnd: { x: number; y: number };
  rect: { x: number; y: number; w: number; h: number };
  align: "left" | "right";
};

export type ScopeScene = {
  /** False until the feed has answered once: only the compass and map names are drawn. */
  ready: boolean;
  preset: ScopePresetId;
  settings: ScopeSettings;
  palette: ScopePalette;
  /** Null until the face has loaded: no lettering before then. */
  font: ScopeFont | null;
  /** The scope's airport, where the projection is sampled. */
  centre: LngLat;
  targets: readonly ScopeTarget[];
  alerts: readonly ScopeAlert[];
  ackedAlertIds: ReadonlySet<string>;
  blocks: ReadonlyMap<string, DataBlock>;
  placements: ReadonlyMap<string, BlockPlacement>;
  /** Block ids, lowest priority first: the drawing order. */
  order: readonly string[];
  selectedId: string | null;
  /** Under the pointer: its block draws at full brightness. */
  hoverId: string | null;
  rbl: ScopeRbl;
  /** The 1 Hz blink's phase; true throughout under reduced motion. */
  blinkOn: boolean;
  reducedMotion: boolean;
};

export type ScopeHit = { id: string; part: "block" | "symbol" };

export type ScopeRenderer = {
  setScene(scene: ScopeScene): void;
  resize(cssW: number, cssH: number, dpr: number): void;
  /** Draws the scene as the view projects it; nothing but the compass without one. */
  draw(view: ScopeView | null): void;
  /** What a CSS-pixel point is over in the last frame drawn: symbols first, then blocks top down. */
  targetAt(x: number, y: number, slopPx?: number): ScopeHit | null;
  /** A drawn block's rectangle relative to its target, and the target's screen point. */
  blockOffset(
    id: string,
  ): { target: { x: number; y: number }; rect: { x: number; y: number; w: number; h: number } } | null;
  measureFont(family: string, sizePx: number): ScopeFont;
  size(): { width: number; height: number; dpr: number };
  clearSprites(): void;
  destroy(): void;
};

export type ScopeRendererOptions = {
  scene: ScopeScene;
  maxSprites?: number;
  maxSpritePixels?: number;
};

type Sprite = { canvas: HTMLCanvasElement };

type ResolvedEnd = { x: number; y: number; lng: number; lat: number; gs: number | null };

export function createScopeRenderer(
  canvas: HTMLCanvasElement,
  opts: ScopeRendererOptions,
): ScopeRenderer {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("The scope needs a 2D canvas.");
  const ctx = context;

  let scene = opts.scene;
  let cssW = 0;
  let cssH = 0;
  let dpr = 1;

  const sprites = createSpriteLru<Sprite>(
    opts.maxSprites ?? MAX_SPRITES,
    opts.maxSpritePixels ?? MAX_SPRITE_PIXELS,
    (sprite) => {
      // Hand the backing store back now; Safari caps total canvas memory.
      sprite.canvas.width = 0;
      sprite.canvas.height = 0;
    },
  );

  // Mercator positions, worked out once a sweep.
  let index = new Map<string, number>();
  let mxs = new Float64Array(0);
  let mys = new Float64Array(0);
  let history: Float64Array[] = [];
  // Screen positions in the last frame drawn, for hit testing.
  let xs = new Float64Array(0);
  let ys = new Float64Array(0);
  let rs = new Float64Array(0);
  let shown = new Uint8Array(0);
  let drawnBlocks: { id: string; x: number; y: number; w: number; h: number }[] = [];
  let compass: { key: string; layout: ReturnType<typeof compassLayout> } | null = null;

  function cacheTargets() {
    const targets = scene.targets;
    const near = scene.centre[0];
    const n = targets.length;
    index = new Map();
    mxs = new Float64Array(n);
    mys = new Float64Array(n);
    history = new Array<Float64Array>(n);
    xs = new Float64Array(n);
    ys = new Float64Array(n);
    rs = new Float64Array(n);
    shown = new Uint8Array(n);
    drawnBlocks = [];
    for (let i = 0; i < n; i += 1) {
      const t = targets[i];
      index.set(t.id, i);
      mxs[i] = mercatorX(t.lng, near);
      mys[i] = mercatorY(t.lat);
      const dots = new Float64Array(t.history.length * 2);
      t.history.forEach(([lng, lat], k) => {
        dots[k * 2] = mercatorX(lng, near);
        dots[k * 2 + 1] = mercatorY(lat);
      });
      history[i] = dots;
    }
  }
  cacheTargets();

  /* Colours */

  function colour(key: ScopeColorKey, full: boolean): string {
    if (!full) return scene.palette[key];
    return SCOPE_PALETTES[scene.preset][key === "dataDim" ? "data" : key];
  }

  function dimmed(hex: string): string {
    return applyBrightness(hex, BLINK_DIM_PERCENT, scene.palette.background);
  }

  /** A device-pixel-aligned coordinate for a 1 px line. */
  function crisp(v: number): number {
    const offset = (Math.round(dpr) % 2) / 2;
    return (Math.round(v * dpr - offset) + offset) / dpr;
  }

  function snap(v: number): number {
    return Math.round(v * dpr) / dpr;
  }

  function haloText(text: string, x: number, y: number, ink: string) {
    ctx.lineWidth = HALO_PX;
    ctx.lineJoin = "round";
    ctx.strokeStyle = scene.palette.background;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = ink;
    ctx.fillText(text, x, y);
  }

  /* Layers, bottom to top */

  function drawCompass() {
    const font = scene.font;
    const key = `${cssW}x${cssH}:${font?.toolsCharW ?? 0}`;
    if (!compass || compass.key !== key) {
      compass = {
        key,
        layout: compassLayout(cssW, cssH, {
          charW: font?.toolsCharW ?? TOOLS_SIZE_PX * 0.6,
          lineH: font?.toolsLineH ?? Math.ceil(1.15 * TOOLS_SIZE_PX),
        }),
      };
    }
    const { ticks, labels } = compass.layout;
    ctx.strokeStyle = scene.palette.compass;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const tick of ticks) {
      ctx.moveTo(tick.x1, tick.y1);
      ctx.lineTo(tick.x2, tick.y2);
    }
    ctx.stroke();
    if (!font) return;
    ctx.font = fontSpec(font.toolsSizePx, font.family);
    ctx.fillStyle = scene.palette.compass;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    for (const label of labels) ctx.fillText(label.text, label.x, label.y + label.h / 2);
  }

  function drawMapLabels(points: readonly ScopeLabelPoint[], affine: Affine) {
    const font = scene.font;
    if (!font || points.length === 0) return;
    const sorted = [...points].sort((a, b) => a.rank - b.rank);
    const boxes: Box[] = [];
    const texts: { label: string; x: number; y: number }[] = [];
    for (const point of sorted) {
      const x = affine.ax * mercatorX(point.lng, scene.centre[0]) + affine.bx;
      const y = affine.ay * mercatorY(point.lat) + affine.by;
      if (!point.label || offScreen(x, y, cssW, cssH, 0)) continue;
      const lx = x + MAP_LABEL_OFFSET_PX;
      const ly = y - MAP_LABEL_OFFSET_PX;
      boxes.push({
        x: lx,
        y: ly - font.labelSizePx / 2,
        w: point.label.length * font.labelCharW,
        h: font.labelSizePx,
      });
      texts.push({ label: point.label, x: lx, y: ly });
    }
    const kept = declutter(boxes);
    ctx.font = fontSpec(font.labelSizePx, font.family);
    ctx.fillStyle = scene.palette.symbol;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    texts.forEach((text, i) => {
      if (kept[i]) ctx.fillText(text.label, text.x, text.y);
    });
  }

  function project(affine: Affine) {
    const { targets, selectedId, preset } = scene;
    for (let i = 0; i < targets.length; i += 1) {
      const x = affine.ax * mxs[i] + affine.bx;
      const y = affine.ay * mys[i] + affine.by;
      xs[i] = x;
      ys[i] = y;
      rs[i] = symbolRadiusPx(preset, pxPerNm(affine, targets[i].lat));
      shown[i] =
        targets[i].id === selectedId || !offScreen(x, y, cssW, cssH, CULL_MARGIN_PX) ? 1 : 0;
    }
  }

  function drawJRing(affine: Affine) {
    const { selectedId, settings, font } = scene;
    const nm = settings.jRing;
    if (!selectedId || !(nm > 0)) return;
    const i = index.get(selectedId);
    if (i === undefined) return;
    const radius = nm * pxPerNm(affine, scene.targets[i].lat);
    if (radius < 2) return;
    const ink = scene.palette.jRing;
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(xs[i], ys[i], radius, 0, Math.PI * 2);
    ctx.stroke();
    if (!font) return;
    // The ring's size at the 7:30 position, as vice letters it.
    const corner = radius * Math.SQRT1_2;
    ctx.font = fontSpec(font.toolsSizePx, font.family);
    ctx.textAlign = "right";
    ctx.textBaseline = "top";
    haloText(Number.isInteger(nm) ? String(nm) : nm.toFixed(1), xs[i] - corner - 2, ys[i] + corner + 2, ink);
  }

  function drawHistory(affine: Affine) {
    const count = Math.max(0, Math.min(10, Math.floor(scene.settings.history)));
    if (count === 0) return;
    const r = HISTORY_RADIUS_PX[scene.preset];
    const shades = scene.palette.history;
    const paths = shades.map(() => new Path2D());
    const used = shades.map(() => false);
    for (let i = 0; i < history.length; i += 1) {
      const dots = history[i];
      const n = Math.min(count, dots.length / 2);
      for (let k = 0; k < n; k += 1) {
        const x = affine.ax * dots[k * 2] + affine.bx;
        const y = affine.ay * dots[k * 2 + 1] + affine.by;
        if (offScreen(x, y, cssW, cssH, r + 1)) continue;
        const shade = Math.min(k, shades.length - 1);
        paths[shade].moveTo(x + r, y);
        paths[shade].arc(x, y, r, 0, Math.PI * 2);
        used[shade] = true;
      }
    }
    // Oldest shade first, so newer dots sit on top.
    for (let shade = shades.length - 1; shade >= 0; shade -= 1) {
      if (!used[shade]) continue;
      ctx.fillStyle = shades[shade];
      ctx.fill(paths[shade]);
    }
  }

  function drawPtl(affine: Affine) {
    const minutes = scene.settings.ptl;
    if (!(minutes > 0) || scene.blocks.size === 0) return;
    ctx.beginPath();
    let any = false;
    for (const id of scene.blocks.keys()) {
      const i = index.get(id);
      if (i === undefined || !shown[i]) continue;
      const t = scene.targets[i];
      if (t.groundSpeedKt === null || t.trackDeg === null) continue;
      const length = ((t.groundSpeedKt * minutes) / 60) * pxPerNm(affine, t.lat);
      if (length <= rs[i]) continue;
      const dx = Math.sin(t.trackDeg * DEG);
      const dy = -Math.cos(t.trackDeg * DEG);
      ctx.moveTo(xs[i] + dx * rs[i], ys[i] + dy * rs[i]);
      ctx.lineTo(xs[i] + dx * length, ys[i] + dy * length);
      any = true;
    }
    if (!any) return;
    ctx.strokeStyle = scene.palette.vector;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  function resolveEnd(end: RblEnd, affine: Affine): ResolvedEnd | null {
    if (end.kind === "target") {
      const i = index.get(end.id);
      if (i === undefined) return null;
      const t = scene.targets[i];
      return { x: xs[i], y: ys[i], lng: t.lng, lat: t.lat, gs: t.groundSpeedKt };
    }
    return {
      x: affine.ax * mercatorX(end.lng, scene.centre[0]) + affine.bx,
      y: affine.ay * mercatorY(end.lat) + affine.by,
      lng: end.lng,
      lat: end.lat,
      gs: null,
    };
  }

  function drawRbl(affine: Affine) {
    const { rbl, font, preset } = scene;
    if (rbl.lines.length === 0 && !rbl.pending) return;
    const ink = scene.palette.rbl;
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1;
    if (font) {
      ctx.font = fontSpec(font.toolsSizePx, font.family);
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
    }
    for (const line of rbl.lines) {
      const a = resolveEnd(line.from, affine);
      const b = resolveEnd(line.to, affine);
      if (!a || !b) continue;
      // The EUROCONTROL tracker link is a dashed line; STARS draws it solid.
      ctx.setLineDash(preset === "enroute" ? [4, 4] : []);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.setLineDash([]);
      if (!font) continue;
      const dist = distanceNm(a.lat, a.lng, b.lat, b.lng);
      const brg = bearingDeg(a.lat, a.lng, b.lat, b.lng);
      const lines = rblReadout(brg, dist, rblMinutes(dist, [a.gs, b.gs]), preset);
      // At the right-hand end, as vice places it.
      const anchor = b.x >= a.x ? b : a;
      const top = anchor.y - (lines.length * font.toolsLineH) / 2;
      lines.forEach((text, k) => haloText(text, anchor.x + 6, top + k * font.toolsLineH, ink));
    }
    if (rbl.pending) {
      const p = resolveEnd(rbl.pending, affine);
      if (p) {
        ctx.beginPath();
        ctx.moveTo(p.x - 4, p.y - 4);
        ctx.lineTo(p.x + 4, p.y + 4);
        ctx.moveTo(p.x - 4, p.y + 4);
        ctx.lineTo(p.x + 4, p.y - 4);
        ctx.stroke();
      }
    }
  }

  function strokeArrow(
    g: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    dir: "up" | "down",
    sizePx: number,
    ink: string,
    width: number,
  ) {
    const half = sizePx * 0.36;
    const head = sizePx * 0.22;
    const sign = dir === "up" ? -1 : 1;
    const tip = cy + sign * half;
    g.beginPath();
    g.moveTo(cx, cy - sign * half);
    g.lineTo(cx, tip);
    g.moveTo(cx - head, tip - sign * head);
    g.lineTo(cx, tip);
    g.lineTo(cx + head, tip - sign * head);
    g.lineWidth = width;
    g.strokeStyle = ink;
    g.stroke();
  }

  /** One block drawn to its own canvas at device resolution. */
  function renderSprite(
    block: DataBlock,
    align: "left" | "right",
    full: boolean,
    dimBlinking: boolean,
    /** Reduced motion: blinking text is drawn steady in inverse video instead. */
    inverse: boolean,
  ): Sprite | null {
    const font = scene.font;
    if (!font) return null;
    const cols = blockColumns(block);
    const rows = block.lines.length;
    if (cols === 0 || rows === 0) return null;
    const w = cols * font.charW + SPRITE_PAD_PX * 2;
    const h = rows * font.lineH + SPRITE_PAD_PX * 2;
    const sprite = document.createElement("canvas");
    sprite.width = Math.max(1, Math.ceil(w * dpr));
    sprite.height = Math.max(1, Math.ceil(h * dpr));
    const g = sprite.getContext("2d");
    if (!g) return null;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.font = fontSpec(font.sizePx, font.family);
    g.textAlign = "left";
    g.textBaseline = "middle";
    g.lineJoin = "round";

    const background = scene.palette.background;
    const mainKey = blockColourKey(block);
    const ink = (segment: BlockSegment) => {
      const c = colour(segment.color, full);
      return dimBlinking && segment.blink ? dimmed(c) : c;
    };
    const arrowWidth = Math.max(1, font.sizePx / 10);

    // Each segment on the fixed cell grid; right-aligned blocks end every
    // line at the leader.
    const cells: { segment: BlockSegment; col: number; row: number }[] = [];
    block.lines.forEach((line, row) => {
      let lineCols = 0;
      for (const segment of line) lineCols += segment.text.length;
      let col = align === "right" ? cols - lineCols : 0;
      for (const segment of line) {
        cells.push({ segment, col, row });
        col += segment.text.length;
      }
    });

    const inverted = (segment: BlockSegment) => inverse && !!segment.blink;
    const cellRect = (col: number, row: number, len: number) => {
      g.fillRect(
        SPRITE_PAD_PX + col * font.charW,
        SPRITE_PAD_PX + row * font.lineH,
        len * font.charW,
        font.lineH,
      );
    };

    if (block.plaque) {
      // The en-route selected label: infilled, lettered in the glass colour.
      g.fillStyle = colour(mainKey, full);
      g.fillRect(0, 0, w, h);
      for (const { segment, col, row } of cells) {
        if (inverted(segment)) {
          g.fillStyle = background;
          cellRect(col, row, segment.text.length);
          continue;
        }
        if (segment.color === mainKey) continue;
        g.fillStyle = ink(segment);
        cellRect(col, row, segment.text.length);
      }
    } else {
      for (const { segment, col, row } of cells) {
        if (!inverted(segment)) continue;
        g.fillStyle = ink(segment);
        cellRect(col, row, segment.text.length);
      }
    }

    // Halos first for the whole block, then the ink, so no halo clips a
    // neighbouring glyph.
    for (const pass of block.plaque ? ["ink"] : ["halo", "ink"]) {
      for (const { segment, col, row } of cells) {
        if (pass === "halo" && inverted(segment)) continue;
        const flip = inverted(segment);
        const textInk = block.plaque !== flip ? background : ink(segment);
        const mid = SPRITE_PAD_PX + row * font.lineH + font.lineH / 2;
        const runs: ArrowRun[] = font.arrows
          ? [{ col: 0, text: segment.text, arrow: null }]
          : splitArrows(segment.text);
        for (const run of runs) {
          const x = SPRITE_PAD_PX + (col + run.col) * font.charW;
          if (run.arrow) {
            const cx = x + font.charW / 2;
            if (pass === "halo") strokeArrow(g, cx, mid, run.arrow, font.sizePx, background, arrowWidth + 2);
            else strokeArrow(g, cx, mid, run.arrow, font.sizePx, textInk, arrowWidth);
          } else if (run.text.trim()) {
            if (pass === "halo") {
              g.lineWidth = HALO_PX;
              g.strokeStyle = background;
              g.strokeText(run.text, x, mid);
            } else {
              g.fillStyle = textInk;
              g.fillText(run.text, x, mid);
            }
          }
        }
      }
    }
    return { canvas: sprite };
  }

  function spriteFor(block: DataBlock, align: "left" | "right", full: boolean): Sprite | null {
    const blinks = blockBlinks(block);
    const blinking = !scene.reducedMotion && blinks;
    const dimBlinking = blinking && !scene.blinkOn;
    // Under reduced motion an unacknowledged alert stays distinct: steady inverse video.
    const inverse = scene.reducedMotion && blinks;
    const state = inverse ? "I" : blinking ? (dimBlinking ? "0" : "1") : "-";
    const key = `${block.key}\u001b${align}${full ? "F" : "-"}${state}`;
    const cached = sprites.get(key);
    if (cached) return cached;
    const sprite = renderSprite(block, align, full, dimBlinking, inverse);
    if (sprite) sprites.set(key, sprite, sprite.canvas.width * sprite.canvas.height);
    return sprite;
  }

  function drawBlocks() {
    if (!scene.font) return;
    for (const id of scene.order) {
      const i = index.get(id);
      const block = scene.blocks.get(id);
      const place = scene.placements.get(id);
      if (i === undefined || !block || !place || !shown[i]) continue;
      const tx = xs[i];
      const ty = ys[i];
      const full = id === scene.hoverId;
      const { leaderStart: from, leaderEnd: to } = place;
      if (Math.hypot(to.x - from.x, to.y - from.y) >= 1) {
        ctx.strokeStyle = colour(blockColourKey(block), full);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(crisp(tx + from.x), crisp(ty + from.y));
        ctx.lineTo(crisp(tx + to.x), crisp(ty + to.y));
        ctx.stroke();
      }
      const sprite = spriteFor(block, place.align, full);
      if (!sprite) continue;
      const bx = tx + place.rect.x;
      const by = ty + place.rect.y;
      ctx.drawImage(
        sprite.canvas,
        snap(bx - SPRITE_PAD_PX),
        snap(by - SPRITE_PAD_PX),
        sprite.canvas.width / dpr,
        sprite.canvas.height / dpr,
      );
      drawnBlocks.push({ id, x: bx, y: by, w: place.rect.w, h: place.rect.h });
    }
  }

  function drawSymbols() {
    const { targets, font } = scene;
    const ink = scene.palette.target;
    const discs = new Path2D();
    const rings = new Path2D();
    const coasting: number[] = [];
    let anyDisc = false;
    let anyRing = false;
    for (let i = 0; i < targets.length; i += 1) {
      if (!shown[i]) continue;
      const t = targets[i];
      if (t.status === "coast") {
        coasting.push(i);
        continue;
      }
      const r = rs[i];
      if (hasAdsbPosition(t.source)) {
        discs.moveTo(xs[i] + r, ys[i]);
        discs.arc(xs[i], ys[i], r, 0, Math.PI * 2);
        anyDisc = true;
      } else {
        rings.moveTo(xs[i] + r - 0.75, ys[i]);
        rings.arc(xs[i], ys[i], r - 0.75, 0, Math.PI * 2);
        anyRing = true;
      }
    }
    if (anyDisc) {
      ctx.fillStyle = ink;
      ctx.fill(discs);
    }
    if (anyRing) {
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1.5;
      ctx.stroke(rings);
    }
    if (coasting.length === 0) return;
    ctx.font = font ? fontSpec(font.sizePx, font.family) : fontSpec(CHAR_SIZES_PX[1], "monospace");
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = ink;
    for (const i of coasting) ctx.fillText("#", xs[i], ys[i]);
  }

  function drawAlerts() {
    const { alerts, ackedAlertIds } = scene;
    if (alerts.length === 0) return;
    const dimPhase = !scene.reducedMotion && !scene.blinkOn;
    const steady = new Path2D();
    const blinking = new Path2D();
    // Under reduced motion an unacknowledged line is drawn heavier instead of blinking.
    const heavy = new Path2D();
    let anySteady = false;
    let anyBlinking = false;
    let anyHeavy = false;
    for (const alert of alerts) {
      const i = index.get(alert.a);
      const j = index.get(alert.b);
      if (i === undefined || j === undefined) continue;
      const unacked = !ackedAlertIds.has(alert.id);
      const path = unacked && scene.reducedMotion ? heavy : unacked && dimPhase ? blinking : steady;
      path.moveTo(xs[i], ys[i]);
      path.lineTo(xs[j], ys[j]);
      if (path === blinking) anyBlinking = true;
      else if (path === heavy) anyHeavy = true;
      else anySteady = true;
    }
    if (anyHeavy) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = scene.palette.alert;
      ctx.stroke(heavy);
    }
    ctx.lineWidth = 1;
    if (anySteady) {
      ctx.strokeStyle = scene.palette.alert;
      ctx.stroke(steady);
    }
    if (anyBlinking) {
      ctx.strokeStyle = dimmed(scene.palette.alert);
      ctx.stroke(blinking);
    }
  }

  return {
    setScene(next) {
      const prev = scene;
      scene = next;
      if (next.palette !== prev.palette || next.font !== prev.font || next.preset !== prev.preset) {
        sprites.clear();
      }
      if (next.targets !== prev.targets || next.centre[0] !== prev.centre[0]) cacheTargets();
    },

    resize(width, height, ratio) {
      const nextDpr = ratio > 0 ? ratio : 1;
      if (nextDpr !== dpr) sprites.clear();
      cssW = Math.max(0, width);
      cssH = Math.max(0, height);
      dpr = nextDpr;
      const backingW = Math.max(1, Math.round(cssW * dpr));
      const backingH = Math.max(1, Math.round(cssH * dpr));
      if (canvas.width !== backingW) canvas.width = backingW;
      if (canvas.height !== backingH) canvas.height = backingH;
    },

    draw(view) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      drawnBlocks = [];
      shown.fill(0);
      if (!(cssW > 0 && cssH > 0)) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawCompass();
      const affine = view ? affineFromMap(view, scene.centre) : null;
      if (!view || !affine) return;
      if (scene.settings.maps.labels) drawMapLabels(view.getLabelPoints(), affine);
      if (!scene.ready) return;
      project(affine);
      drawJRing(affine);
      drawHistory(affine);
      drawPtl(affine);
      drawRbl(affine);
      drawBlocks();
      drawSymbols();
      drawAlerts();
    },

    targetAt(x, y, slopPx = SYMBOL_HIT_SLOP_PX) {
      let best = -1;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (let i = 0; i < shown.length; i += 1) {
        if (!shown[i]) continue;
        const d = Math.hypot(xs[i] - x, ys[i] - y);
        if (d <= Math.max(rs[i], 5) + slopPx && d < bestDistance) {
          best = i;
          bestDistance = d;
        }
      }
      if (best >= 0) return { id: scene.targets[best].id, part: "symbol" };
      for (let k = drawnBlocks.length - 1; k >= 0; k -= 1) {
        const b = drawnBlocks[k];
        if (
          x >= b.x - BLOCK_HIT_SLOP_PX &&
          x <= b.x + b.w + BLOCK_HIT_SLOP_PX &&
          y >= b.y - BLOCK_HIT_SLOP_PX &&
          y <= b.y + b.h + BLOCK_HIT_SLOP_PX
        ) {
          return { id: b.id, part: "block" };
        }
      }
      return null;
    },

    blockOffset(id) {
      const i = index.get(id);
      const place = scene.placements.get(id);
      if (i === undefined || !place || !shown[i]) return null;
      return { target: { x: xs[i], y: ys[i] }, rect: { ...place.rect } };
    },

    measureFont(family, sizePx) {
      return measureScopeFont(
        (spec, text) => {
          ctx.font = spec;
          return ctx.measureText(text).width;
        },
        family,
        sizePx,
      );
    },

    size() {
      return { width: cssW, height: cssH, dpr };
    },

    clearSprites() {
      sprites.clear();
      compass = null;
    },

    destroy() {
      sprites.clear();
      compass = null;
    },
  };
}
