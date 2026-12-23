import { deflateSync } from "node:zlib";
import { characterMap, GLYPHS } from "./glyphs";

/*
 * Turns the strokes in glyphs.ts into a web font. Every stroke becomes a
 * bar one grid pixel thick; the bars overlap and all wind the same way,
 * so they fill as one shape.
 */

/** Font units per grid pixel, and pixels per em: at 12 px a stroke is 1 px. */
const UNIT = 100;
const EM_PX = 12;
/** Glyph width 7, and 2 of space. */
export const ADVANCE_PX = 9;
const CAP_PX = 9;
/** Equal room over the capitals' middle and under it, so text centres on it. */
const ASCENT_PX = 10.5;
const DESCENT_PX = 1.5;
const DOT_PX = 1.5;

type Pt = [x: number, y: number];
type Contour = Pt[];

/** The strokes of a glyph as bars, in font units, y up from the baseline. */
export function outline(strokes: string): Contour[] {
  const contours: Contour[] = [];
  const add = (points: Pt[]) => {
    // Grid to font units; flipping y makes every contour wind clockwise.
    const units = points.map(([x, y]): Pt => [Math.round((x + 1) * UNIT), Math.round((CAP_PX - y) * UNIT)]);
    let area = 0;
    units.forEach(([x0, y0], i) => {
      const [x1, y1] = units[(i + 1) % units.length];
      area += x0 * y1 - x1 * y0;
    });
    contours.push(area > 0 ? units.reverse() : units);
  };
  const box = (cx: number, cy: number, half: number) =>
    add([
      [cx - half, cy - half],
      [cx + half, cy - half],
      [cx + half, cy + half],
      [cx - half, cy + half],
    ]);
  /** A joint for slanted bars: an octagon one pixel across. */
  const joint = (cx: number, cy: number) => {
    const points: Pt[] = [];
    for (let i = 0; i < 8; i += 1) {
      const a = ((22.5 + 45 * i) * Math.PI) / 180;
      points.push([cx + 0.541 * Math.cos(a), cy + 0.541 * Math.sin(a)]);
    }
    add(points);
  };

  for (const stroke of strokes.split(";")) {
    const points = stroke
      .trim()
      .split(/\s+/)
      .map((p): Pt => {
        const [x, y] = p.split(",").map(Number);
        // Pixel centres.
        return [x + 0.5, y + 0.5];
      });
    if (points.length === 1) {
      box(points[0][0], points[0][1], DOT_PX / 2);
      continue;
    }
    for (let i = 1; i < points.length; i += 1) {
      const [x0, y0] = points[i - 1];
      const [x1, y1] = points[i];
      const length = Math.hypot(x1 - x0, y1 - y0);
      const ux = (x1 - x0) / length;
      const uy = (y1 - y0) / length;
      const straight = ux === 0 || uy === 0;
      // An upright or level bar runs half a pixel past its ends, square; a slanted one is jointed.
      const cap = straight ? 0.5 : 0;
      const [ax, ay, bx, by] = [x0 - ux * cap, y0 - uy * cap, x1 + ux * cap, y1 + uy * cap];
      const [nx, ny] = [-uy * 0.5, ux * 0.5];
      add([
        [ax + nx, ay + ny],
        [bx + nx, by + ny],
        [bx - nx, by - ny],
        [ax - nx, ay - ny],
      ]);
      if (!straight) {
        joint(x0, y0);
        joint(x1, y1);
      }
    }
  }
  return contours;
}

/* ── Tables ─────────────────────────────────────────────────────────── */

class Bytes {
  private parts: number[] = [];
  u8(v: number) {
    this.parts.push(v & 0xff);
    return this;
  }
  u16(...values: number[]) {
    for (const v of values) this.u8(v >> 8).u8(v);
    return this;
  }
  u32(...values: number[]) {
    for (const v of values) this.u16((v >>> 16) & 0xffff, v & 0xffff);
    return this;
  }
  text(s: string) {
    for (const c of s) this.u8(c.charCodeAt(0));
    return this;
  }
  get length() {
    return this.parts.length;
  }
  pad(to: number) {
    while (this.parts.length % to) this.parts.push(0);
    return this;
  }
  buffer() {
    return Buffer.from(this.parts);
  }
}

type Bounds = { xMin: number; yMin: number; xMax: number; yMax: number };

function glyphData(contours: Contour[]): { data: Buffer; bounds: Bounds; points: number } {
  if (contours.length === 0) return { data: Buffer.alloc(0), bounds: { xMin: 0, yMin: 0, xMax: 0, yMax: 0 }, points: 0 };
  const all = contours.flat();
  const xs = all.map(([x]) => x);
  const ys = all.map(([, y]) => y);
  const bounds = { xMin: Math.min(...xs), yMin: Math.min(...ys), xMax: Math.max(...xs), yMax: Math.max(...ys) };
  const out = new Bytes().u16(contours.length, bounds.xMin, bounds.yMin, bounds.xMax, bounds.yMax);
  let last = -1;
  for (const contour of contours) out.u16((last += contour.length));
  out.u16(0);
  // On-curve points in long form; the first is flagged as having overlaps.
  all.forEach((_, i) => out.u8(i === 0 ? 0x41 : 0x01));
  let prev = 0;
  for (const x of xs) {
    out.u16(x - prev);
    prev = x;
  }
  prev = 0;
  for (const y of ys) {
    out.u16(y - prev);
    prev = y;
  }
  return { data: out.pad(4).buffer(), bounds, points: all.length };
}

function searchRange(n: number, size: number): [number, number, number] {
  const log = Math.floor(Math.log2(n));
  const range = 2 ** log * size;
  return [range, log, n * size - range];
}

function cmapTable(codes: readonly (readonly [code: number, glyph: number])[]): Buffer {
  const segments: { start: number; end: number; delta: number }[] = [];
  for (const [code, glyph] of codes) {
    const at = segments.at(-1);
    if (at && at.end === code - 1 && at.delta === ((glyph - code) & 0xffff)) at.end = code;
    else segments.push({ start: code, end: code, delta: (glyph - code) & 0xffff });
  }
  segments.push({ start: 0xffff, end: 0xffff, delta: 1 });
  const n = segments.length;
  const out = new Bytes().u16(0, 1, 3, 1).u32(12);
  out.u16(4, 16 + 8 * n, 0, 2 * n, ...searchRange(n, 2));
  out.u16(...segments.map((s) => s.end), 0);
  out.u16(...segments.map((s) => s.start));
  out.u16(...segments.map((s) => s.delta));
  out.u16(...segments.map(() => 0));
  return out.buffer();
}

function nameTable(names: readonly (readonly [id: number, text: string])[]): Buffer {
  const strings = new Bytes();
  const out = new Bytes().u16(0, names.length, 6 + 12 * names.length);
  for (const [id, text] of names) {
    const at = strings.length;
    for (const c of text) strings.u16(c.charCodeAt(0));
    out.u16(3, 1, 0x409, id, strings.length - at, at);
  }
  return Buffer.concat([out.buffer(), strings.buffer()]);
}

function checksum(data: Buffer): number {
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) {
    const word = Buffer.alloc(4);
    data.copy(word, 0, i, Math.min(i + 4, data.length));
    sum = (sum + word.readUInt32BE()) >>> 0;
  }
  return sum;
}

/** The face as a WOFF file. The same source always gives the same bytes. */
export function buildScopeFont(): Buffer {
  const order = [".notdef", " ", ...Object.keys(GLYPHS)];
  const glyphs = order.map((g) => glyphData(outlineOf(g)));
  const codes = [...characterMap()].map(([code, g]) => [code, order.indexOf(g)] as const).sort((a, b) => a[0] - b[0]);

  const loca = new Bytes();
  let offset = 0;
  for (const g of glyphs) {
    loca.u32(offset);
    offset += g.data.length;
  }
  loca.u32(offset);

  const inked = glyphs.filter((g) => g.points > 0);
  const box = {
    xMin: Math.min(...inked.map((g) => g.bounds.xMin)),
    yMin: Math.min(...inked.map((g) => g.bounds.yMin)),
    xMax: Math.max(...inked.map((g) => g.bounds.xMax)),
    yMax: Math.max(...inked.map((g) => g.bounds.yMax)),
  };
  const advance = ADVANCE_PX * UNIT;
  const ascent = ASCENT_PX * UNIT;
  const descent = DESCENT_PX * UNIT;
  // 24 December 2026, in seconds since 1904: fixed, so a rebuild changes nothing.
  const [dateHi, dateLo] = [0, 3_880_915_200];

  const head = new Bytes()
    .u16(1, 0, 1, 0)
    .u32(0, 0x5f0f3cf5)
    .u16(0x000b, EM_PX * UNIT)
    .u32(dateHi, dateLo, dateHi, dateLo)
    .u16(box.xMin, box.yMin, box.xMax, box.yMax, 0, 8, 2, 1, 0)
    .buffer();
  const hhea = new Bytes()
    .u16(1, 0, ascent, -descent, 0, advance, box.xMin, advance - box.xMax, box.xMax, 1, 0, 0, 0, 0, 0, 0, 0, glyphs.length)
    .buffer();
  const maxp = new Bytes()
    .u16(1, 0, glyphs.length)
    .u16(Math.max(...glyphs.map((g) => g.points)))
    .u16(Math.max(...order.map((g) => outlineOf(g).length)))
    .u16(0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0)
    .buffer();
  const hmtx = new Bytes();
  for (const g of glyphs) hmtx.u16(advance, g.bounds.xMin);
  const os2 = new Bytes()
    .u16(4, advance, 400, 5, 0, 650, 700, 0, 140, 650, 700, 0, 480, 100, 400, 0)
    // PANOSE: Latin text, monospaced.
    .text("\x02\x00\x05\x09\x00\x00\x00\x00\x00\x00")
    .u32(0x00000003, 0, 0, 0)
    .text("AERS")
    .u16(0x0040, 0x20, 0x2212, ascent, -descent, 0, ascent, descent)
    .u32(0x00000001, 0)
    .u16(CAP_PX * UNIT, CAP_PX * UNIT, 0, 0x20, 1)
    .buffer();
  const post = new Bytes().u32(0x00030000, 0).u16(-100, 100).u32(1, 0, 0, 0, 0).buffer();
  const name = nameTable([
    [0, "Drawn for Aeris, 2026"],
    [1, "Aeris Scope"],
    [2, "Regular"],
    [3, "Aeris Scope 1.0"],
    [4, "Aeris Scope"],
    [5, "Version 1.0"],
    [6, "AerisScope-Regular"],
  ]);

  const tables: [string, Buffer][] = [
    ["OS/2", os2],
    ["cmap", cmapTable(codes)],
    ["glyf", Buffer.concat(glyphs.map((g) => g.data))],
    ["head", head],
    ["hhea", hhea],
    ["hmtx", hmtx.buffer()],
    ["loca", loca.buffer()],
    ["maxp", maxp],
    ["name", name],
    ["post", post],
  ];
  return woff(tables);
}

function outlineOf(glyph: string): Contour[] {
  if (glyph === " ") return [];
  return outline(glyph === ".notdef" ? "0,0 6,0 6,8 0,8 0,0" : GLYPHS[glyph]);
}

/** WOFF 1: the TrueType tables, each deflated, behind a directory. */
function woff(tables: [string, Buffer][]): Buffer {
  const n = tables.length;
  const pad4 = (v: number) => (v + 3) & ~3;
  // The checksum of the whole font as TrueType, which head carries.
  const directory = new Bytes().u32(0x00010000).u16(n, ...searchRange(n, 16));
  let at = 12 + 16 * n;
  for (const [tag, data] of tables) {
    directory.text(tag).u32(checksum(data), at, data.length);
    at += pad4(data.length);
  }
  const totalSfntSize = at;
  const sum = tables.reduce((s, [, data]) => (s + checksum(data)) >>> 0, checksum(directory.buffer()));
  const head = tables.find(([tag]) => tag === "head")![1];
  const headSum = checksum(head);
  head.writeUInt32BE((0xb1b0afba - sum) >>> 0, 8);

  const bodies: Buffer[] = [];
  const entries = new Bytes();
  let offset = 44 + 20 * n;
  for (const [tag, data] of tables) {
    const packed = deflateSync(data, { level: 9 });
    const body = packed.length < data.length ? packed : data;
    entries.text(tag).u32(offset, body.length, data.length, tag === "head" ? headSum : checksum(data));
    const padded = Buffer.concat([body, Buffer.alloc(pad4(body.length) - body.length)]);
    bodies.push(padded);
    offset += padded.length;
  }
  const header = new Bytes()
    .u32(0x774f4646, 0x00010000, offset)
    .u16(n, 0)
    .u32(totalSfntSize)
    .u16(1, 0)
    .u32(0, 0, 0, 0, 0);
  return Buffer.concat([header.buffer(), entries.buffer(), ...bodies]);
}
