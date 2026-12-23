import type { FlightState } from "@/lib/opensky";

// ── Category Styling ───────────────────────────────────────────────────

export const CATEGORY_TINT: Record<number, [number, number, number]> = {
  2: [100, 235, 180],
  3: [120, 225, 235],
  4: [255, 210, 120],
  5: [255, 185, 110],
  6: [255, 160, 120],
  7: [255, 120, 200],
  8: [140, 220, 160],
  9: [170, 210, 255],
  10: [220, 170, 255],
  11: [255, 150, 180],
  12: [180, 230, 160],
  14: [195, 165, 255],
};

function tintAircraftColor(
  base: [number, number, number, number],
  category: number | null,
): [number, number, number, number] {
  const tint = category !== null ? CATEGORY_TINT[category] : undefined;
  if (!tint) return base;

  return [
    Math.round(base[0] * 0.58 + tint[0] * 0.42),
    Math.round(base[1] * 0.58 + tint[1] * 0.42),
    Math.round(base[2] * 0.58 + tint[2] * 0.42),
    base[3],
  ];
}

/** Apply military (amber) or emergency (red) tint on top of normal color. */
function applySpecialTint(
  color: [number, number, number, number],
  dbFlags?: number | null,
  emergencyStatus?: string | null,
): [number, number, number, number] {
  // Emergency overrides military
  if (emergencyStatus && emergencyStatus !== "none") {
    return [
      Math.round(color[0] * 0.3 + 255 * 0.7),
      Math.round(color[1] * 0.3 + 60 * 0.7),
      Math.round(color[2] * 0.3 + 60 * 0.7),
      color[3],
    ];
  }
  if (((dbFlags ?? 0) & 1) !== 0) {
    return [
      Math.round(color[0] * 0.4 + 255 * 0.6),
      Math.round(color[1] * 0.4 + 190 * 0.6),
      Math.round(color[2] * 0.4 + 80 * 0.6),
      color[3],
    ];
  }
  return color;
}

/**
 * The colour an aircraft is drawn in: its base colour tinted by category,
 * then by military or emergency status. Its trail is drawn in it too.
 */
export function aircraftColor(
  base: [number, number, number, number],
  flight: Pick<FlightState, "category" | "dbFlags" | "emergencyStatus">,
): [number, number, number, number] {
  return applySpecialTint(
    tintAircraftColor(base, flight.category),
    flight.dbFlags,
    flight.emergencyStatus,
  );
}

// ── Selection pulse timing ─────────────────────────────────────────────

export const PULSE_PERIOD_MS = 14_000;

// ── Canvas Atlas Generators ────────────────────────────────────────────

export function createHaloAtlas(): HTMLCanvasElement {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, size, size);
  const c = size / 2;
  for (let r = 0; r < c; r++) {
    const norm = r / c;
    let alpha = 0;
    if (norm < 0.4) {
      // Large clear center - no glow within ~40% of radius so it never
      // overlaps the aircraft icon even at the largest category size.
      alpha = 0;
    } else if (norm < 0.55) {
      const t = (norm - 0.4) / 0.15;
      alpha = t * t * 0.4;
    } else if (norm < 0.72) {
      alpha = 0.4 - ((norm - 0.55) / 0.17) * 0.15;
    } else {
      const t = (norm - 0.72) / 0.28;
      alpha = 0.25 * (1 - t) * (1 - t);
    }
    if (alpha < 0.003) continue;
    ctx.strokeStyle = `rgba(255,255,255,${alpha})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  return canvas;
}

export function createSoftRingAtlas(): HTMLCanvasElement {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, size, size);
  const c = size / 2;
  const ringCenter = c * 0.75;
  const ringWidth = c * 0.18;
  for (let r = 0; r < c; r++) {
    const dist = Math.abs(r - ringCenter);
    const falloff = Math.max(0, 1 - (dist / ringWidth) ** 2);
    const alpha = falloff * 0.85;
    if (alpha < 0.005) continue;
    ctx.strokeStyle = `rgba(255,255,255,${alpha})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  return canvas;
}

/** The aircraft's outline in a 128 px cell, nose up. */
function traceAircraft(ctx: CanvasRenderingContext2D): void {
  ctx.beginPath();
  ctx.moveTo(64, 6);
  ctx.lineTo(71, 19);
  ctx.lineTo(71, 33);
  ctx.lineTo(100, 44);
  ctx.lineTo(106, 52);
  ctx.lineTo(80, 53);
  ctx.lineTo(72, 56);
  ctx.lineTo(72, 88);
  ctx.lineTo(90, 101);
  ctx.lineTo(88, 108);
  ctx.lineTo(69, 99);
  ctx.lineTo(69, 121);
  ctx.lineTo(64, 126);
  ctx.lineTo(59, 121);
  ctx.lineTo(59, 99);
  ctx.lineTo(40, 108);
  ctx.lineTo(38, 101);
  ctx.lineTo(56, 88);
  ctx.lineTo(56, 56);
  ctx.lineTo(48, 53);
  ctx.lineTo(22, 52);
  ctx.lineTo(28, 44);
  ctx.lineTo(57, 33);
  ctx.lineTo(57, 19);
  ctx.closePath();
}

/** The aircraft's cell, and the outline's, which is wider by its margin. */
const AIRCRAFT_CELL = 128;
const OUTLINE_MARGIN = 10;
const OUTLINE_CELL = AIRCRAFT_CELL + 2 * OUTLINE_MARGIN;
/** How much larger the outline icon is drawn than the aircraft's. */
export const OUTLINE_ICON_SCALE = OUTLINE_CELL / AIRCRAFT_CELL;
/** The dark outline behind aircraft on aerial imagery. */
export const AIRCRAFT_OUTLINE_COLOR: [number, number, number, number] = [
  8, 11, 16, 235,
];

export function createAircraftAtlas(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = AIRCRAFT_CELL + OUTLINE_CELL;
  canvas.height = OUTLINE_CELL;
  const ctx = canvas.getContext("2d")!;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "#ffffff";

  traceAircraft(ctx);
  ctx.fill();

  ctx.globalCompositeOperation = "destination-out";
  ctx.beginPath();
  ctx.moveTo(64, 13);
  ctx.lineTo(67, 19);
  ctx.lineTo(64, 24);
  ctx.lineTo(61, 19);
  ctx.closePath();
  ctx.fill();
  ctx.globalCompositeOperation = "source-over";

  // The same shape grown by most of the margin all round, for the dark
  // outline drawn behind aircraft on aerial imagery.
  ctx.save();
  ctx.translate(AIRCRAFT_CELL + OUTLINE_MARGIN, OUTLINE_MARGIN);
  traceAircraft(ctx);
  ctx.lineJoin = "round";
  ctx.lineWidth = 2 * (OUTLINE_MARGIN - 1);
  ctx.stroke();
  ctx.fill();
  ctx.restore();

  return canvas;
}

// ── Icon Mappings ──────────────────────────────────────────────────────

export const HALO_MAPPING = {
  halo: {
    x: 0,
    y: 0,
    width: 256,
    height: 256,
    anchorX: 128,
    anchorY: 128,
    mask: true,
  },
};

export const RING_MAPPING = {
  ring: {
    x: 0,
    y: 0,
    width: 256,
    height: 256,
    anchorX: 128,
    anchorY: 128,
    mask: true,
  },
};

export const AIRCRAFT_ICON_MAPPING = {
  aircraft: {
    x: 0,
    y: 0,
    width: AIRCRAFT_CELL,
    height: AIRCRAFT_CELL,
    anchorX: AIRCRAFT_CELL / 2,
    anchorY: AIRCRAFT_CELL / 2,
    mask: true,
  },
  "aircraft-outline": {
    x: AIRCRAFT_CELL,
    y: 0,
    width: OUTLINE_CELL,
    height: OUTLINE_CELL,
    anchorX: OUTLINE_CELL / 2,
    anchorY: OUTLINE_CELL / 2,
    mask: true,
  },
};

// ── Cached Atlas Data URLs ─────────────────────────────────────────────

let _haloCache: string | undefined;
export function getHaloUrl(): string {
  if (typeof document === "undefined") return "";
  if (!_haloCache) _haloCache = createHaloAtlas().toDataURL();
  return _haloCache;
}

let _ringCache: string | undefined;
export function getRingUrl(): string {
  if (typeof document === "undefined") return "";
  if (!_ringCache) _ringCache = createSoftRingAtlas().toDataURL();
  return _ringCache;
}

let _atlasCache: string | undefined;
export function getAircraftAtlasUrl(): string {
  if (typeof document === "undefined") return "";
  if (!_atlasCache) _atlasCache = createAircraftAtlas().toDataURL();
  return _atlasCache;
}
