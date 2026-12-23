/*
 * Data block placement: a greedy eight-position solver with hysteresis.
 *
 * Each block hangs off a leader in one of eight compass directions at one
 * of three leader lengths. Labels are taken in priority order: one that is
 * clear where it is stays put, one that overlaps looks for the cheapest
 * candidate nearby, and moves are damped so blocks never jitter: a moved
 * block holds for 3 s unless it is still in conflict on two solves in a
 * row, and it walks back toward its preferred place one step at a time,
 * each after 5 s clear (EUROCONTROL EEC Notes 21/00 and 19/05, and the
 * incremental datablock offset of US patent 5,995,078).
 *
 * Every coordinate in a placement is relative to the target's screen
 * point. The canvas adds the projected point each frame, so blocks ride
 * rigidly with their targets while the map pans; the solver itself runs
 * only on sweep ticks, zoom end, resize and settings changes.
 */

import type { ScopePresetId } from "./types";

/**
 * Leader lengths in CSS px per length step (STARS steps follow vice). The
 * plain view's are a little longer than en route's, for its larger name line.
 */
export const LEADER_LENGTHS_PX: Record<ScopePresetId, readonly number[]> = {
  plain: [0, 26, 38, 50, 62, 76, 92, 110],
  terminal: [0, 17, 32, 47, 62, 77, 114, 152],
  enroute: [0, 24, 36, 48, 60, 72, 84, 96],
};

export type LabelInput = {
  id: string;
  /** The target's screen point, CSS px. */
  x: number;
  y: number;
  /** Block size, CSS px. */
  w: number;
  h: number;
  trackDeg: number | null;
  /** Higher places first: the caller ranks selected, alerting, emergency, then nearer the centre. */
  priority: number;
  /** The leader starts at the symbol's edge. */
  symbolRadius: number;
  /**
   * A short label that gives way: it hangs a step closer in than the
   * scope's leader length, and is placed once the others have their place.
   */
  yields?: boolean;
};

export type LabelState = {
  /** Direction 0..7 (N, NE, E, SE, S, SW, W, NW) and length step. */
  dir: number;
  len: number;
  /** The preferred direction last solved (held through small track wobbles). */
  pref: number;
  /** When the label last moved. */
  since: number;
  /** Solves in a row its placement has been in conflict. */
  conflicts: number;
  /** Since when the next step toward the preferred place has been clear. */
  clearSince: number | null;
  /** Dragged by hand: never moved by the solver. */
  pinned: boolean;
  /** The settings it was placed under; a change places it afresh. */
  key: string;
};

export type LabelPlacement = {
  dir: number;
  len: number;
  leaderStart: { x: number; y: number };
  leaderEnd: { x: number; y: number };
  /** The block's box; text is justified to its left or right edge. */
  rect: { x: number; y: number; w: number; h: number };
  align: "left" | "right";
};

export type LabelConfig = {
  preset: ScopePresetId;
  viewport: { w: number; h: number };
  /** Preferred leader length step. */
  leaderLen: number;
  /** Preferred direction, or automatic: N on a terminal scope, behind the aircraft en route and in the plain view. */
  prefDir: number | "auto";
  /** Data block line height, CSS px. */
  lineH: number;
  now: number;
};

const D = Math.SQRT1_2;
const DIR_X = [0, D, 1, D, 0, -D, -1, -D];
const DIR_Y = [-1, -D, 0, D, 1, D, 0, -D];

/** STARS: text starts 4 px past the leader end. */
const TERMINAL_GAP_PX = 4;
/** En route: the leader stops 3 px short of the block's nearest point. */
const ENROUTE_GAP_PX = 3;
/** Keep a hairline of glass between neighbouring blocks. */
const PAD_PX = 2;
const CELL_PX = 64;
const MAX_LEN = 7;

const W_LABEL = 1000;
const W_TARGET = 600;
const W_LEADER = 160;
const W_AHEAD = 40;
const W_DIR = 12;
const W_LEN = 15;
const W_OFFSCREEN = 300;
const W_SWITCH = 120;

const HOLD_MS = 3_000;
const RETURN_MS = 5_000;
const FORCE_CONFLICTS = 2;
/** En route, a track wobble this small does not change the preferred side. */
const PREF_WOBBLE_DEG = 30;

/* ── Geometry ──────────────────────────────────────────────────────────── */

/** The plain view hangs and places its labels as en route does: trailing the aircraft. */
function likeEnroute(preset: ScopePresetId): boolean {
  return preset === "enroute" || preset === "plain";
}

/** One placement at a given direction and length step, without solving. */
export function placeAt(input: LabelInput, dir: number, len: number, cfg: LabelConfig): LabelPlacement {
  const table = LEADER_LENGTHS_PX[cfg.preset];
  const d = mod8(dir);
  const l = clampLen(len, table.length - 1);
  const r = Math.max(0, input.symbolRadius);
  const reach = Math.max(table[l], r);
  const ux = DIR_X[d];
  const uy = DIR_Y[d];
  const leaderStart = { x: Math.round(ux * r), y: Math.round(uy * r) };
  const leaderEnd = { x: Math.round(ux * reach), y: Math.round(uy * reach) };
  const { w, h } = input;

  if (!likeEnroute(cfg.preset)) {
    // Line 1 centred on the leader end; blocks on the west side end at it.
    const right = d >= 5;
    return {
      dir: d,
      len: l,
      leaderStart,
      leaderEnd,
      rect: {
        x: right ? leaderEnd.x - TERMINAL_GAP_PX - w : leaderEnd.x + TERMINAL_GAP_PX,
        y: Math.round(leaderEnd.y - cfg.lineH / 2),
        w,
        h,
      },
      align: right ? "right" : "left",
    };
  }

  // En route: the leader points at the block's nearest edge or corner.
  const cx = leaderEnd.x + Math.sign(Math.round(ux * 1000)) * (w / 2 + ENROUTE_GAP_PX);
  const cy = leaderEnd.y + Math.sign(Math.round(uy * 1000)) * (h / 2 + ENROUTE_GAP_PX);
  return {
    dir: d,
    len: l,
    leaderStart,
    leaderEnd,
    rect: { x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w, h },
    align: "left",
  };
}

/**
 * The direction and length whose block lands nearest a dragged block.
 * (dx, dy) is the dragged block's top-left corner relative to the target.
 */
export function nearestPlacement(
  input: LabelInput,
  dx: number,
  dy: number,
  cfg: LabelConfig,
): { dir: number; len: number } {
  const steps = LEADER_LENGTHS_PX[cfg.preset].length;
  let best = { dir: 0, len: 0 };
  let bestD = Number.POSITIVE_INFINITY;
  for (let len = 0; len < steps; len++) {
    for (let dir = 0; dir < 8; dir++) {
      const { rect } = placeAt(input, dir, len, cfg);
      const dist = (rect.x - dx) ** 2 + (rect.y - dy) ** 2;
      if (dist < bestD) {
        bestD = dist;
        best = { dir, len };
      }
    }
  }
  return best;
}

/** Fix a label where it was dropped; the solver places it first and never moves it. */
export function pin(state: Map<string, LabelState>, id: string, dir: number, len: number): void {
  const d = mod8(dir);
  const l = clampLen(len, MAX_LEN);
  const st = state.get(id);
  if (st) {
    st.dir = d;
    st.len = l;
    st.pinned = true;
    st.conflicts = 0;
    st.clearSince = null;
    return;
  }
  state.set(id, {
    dir: d,
    len: l,
    pref: d,
    since: Number.NEGATIVE_INFINITY,
    conflicts: 0,
    clearSince: null,
    pinned: true,
    key: "",
  });
}

/** Hand a label back to automatic placement; the next solve places it afresh. */
export function unpin(state: Map<string, LabelState>, id: string): void {
  const st = state.get(id);
  if (!st) return;
  st.pinned = false;
  st.key = "";
  st.since = Number.NEGATIVE_INFINITY;
  st.clearSince = null;
}

/* ── Neighbour grid ────────────────────────────────────────────────────── */

const LABEL = 0;
const TARGET = 1;

type Box = { owner: string; kind: 0 | 1; x: number; y: number; w: number; h: number; mark: number };

/** A uniform 64 px hash; a moved box is added again and found by its current rect. */
class Grid {
  private cells = new Map<number, Box[]>();
  private mark = 0;

  add(box: Box): void {
    const x1 = cellOf(box.x + box.w);
    const y1 = cellOf(box.y + box.h);
    for (let cx = cellOf(box.x); cx <= x1; cx++) {
      for (let cy = cellOf(box.y); cy <= y1; cy++) {
        const k = (cx + 32768) * 65536 + (cy + 32768);
        const list = this.cells.get(k);
        if (list) list.push(box);
        else this.cells.set(k, [box]);
      }
    }
  }

  query(x: number, y: number, w: number, h: number, out: Box[]): Box[] {
    out.length = 0;
    const mark = ++this.mark;
    const x1 = cellOf(x + w);
    const y1 = cellOf(y + h);
    for (let cx = cellOf(x); cx <= x1; cx++) {
      for (let cy = cellOf(y); cy <= y1; cy++) {
        const list = this.cells.get((cx + 32768) * 65536 + (cy + 32768));
        if (!list) continue;
        for (const box of list) {
          if (box.mark === mark) continue;
          box.mark = mark;
          out.push(box);
        }
      }
    }
    return out;
  }
}

function cellOf(v: number): number {
  return Math.max(-32768, Math.min(32767, Math.floor(v / CELL_PX)));
}

/* ── Solver ────────────────────────────────────────────────────────────── */

type Subject = { input: LabelInput; st: LabelState; base: number; box: Box | null; current: Trial | null };
type Trial = { cost: number; conflict: boolean; placement: LabelPlacement };
type Env = { cfg: LabelConfig; grid: Grid; scratch: Box[] };

/**
 * Places every input's block. `state` carries each label's placement and
 * timers between solves; it is updated in place. `keepClear` is ground a
 * block avoids as it would another target's symbol (the plain view's home
 * runways, the controls over the glass).
 */
export function solveLabels(
  inputs: readonly LabelInput[],
  state: Map<string, LabelState>,
  cfg: LabelConfig,
  keepClear: readonly { x: number; y: number; w: number; h: number }[] = [],
): Map<string, LabelPlacement> {
  const steps = LEADER_LENGTHS_PX[cfg.preset].length;
  const baseOf = (input: LabelInput) =>
    clampLen(input.yields ? Math.max(1, cfg.leaderLen - 1) : cfg.leaderLen, steps - 1);
  const lensOf = (input: LabelInput, base: number) =>
    [...new Set([base, base + 1, input.yields ? base : base + 2].map((l) => clampLen(l, steps - 1)))];
  const grid = new Grid();
  const env: Env = { cfg, grid, scratch: [] };

  const present = new Set<string>();
  for (const input of inputs) {
    present.add(input.id);
    const r = Math.max(0, input.symbolRadius);
    grid.add({ owner: input.id, kind: TARGET, x: input.x - r, y: input.y - r, w: 2 * r, h: 2 * r, mark: 0 });
  }
  // Owned by no input, so every block counts it.
  for (const r of keepClear) grid.add({ owner: "", kind: TARGET, x: r.x, y: r.y, w: r.w, h: r.h, mark: 0 });
  for (const [id, st] of state) if (!st.pinned && !present.has(id)) state.delete(id);

  // Priority first, then id, so the result never depends on input order.
  const order = [...inputs].sort((a, b) => b.priority - a.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const subjects: Subject[] = order.map((input) => {
    const base = baseOf(input);
    const key = `${cfg.preset}|${base}|${cfg.prefDir}`;
    let st = state.get(input.id);
    if (st && !st.pinned && st.key !== key) st = undefined;
    const pref = preferredDir(input, cfg, st ? st.pref : null);
    if (!st) {
      st = {
        dir: pref,
        len: base,
        pref,
        since: Number.NEGATIVE_INFINITY,
        conflicts: 0,
        clearSince: null,
        pinned: false,
        key,
      };
      state.set(input.id, st);
    }
    st.pref = pref;
    return { input, st, base, box: null, current: null };
  });

  const claim = (s: Subject, p: LabelPlacement) => {
    const x = s.input.x + p.rect.x;
    const y = s.input.y + p.rect.y;
    if (s.box) Object.assign(s.box, { x, y, w: p.rect.w, h: p.rect.h });
    else s.box = { owner: s.input.id, kind: LABEL, x, y, w: p.rect.w, h: p.rect.h, mark: 0 };
    grid.add(s.box);
  };

  // 1. Pinned labels claim their place, then labels that are clear where they are,
  // those that give way after all the rest.
  for (const s of subjects) if (s.st.pinned) claim(s, placeAt(s.input, s.st.dir, s.st.len, cfg));
  for (const group of [subjects.filter((s) => !s.input.yields), subjects.filter((s) => s.input.yields)]) {
    const pending: Subject[] = [];
    for (const s of group) {
      if (s.st.pinned) continue;
      const t = trial(s, s.st.dir, s.st.len, env);
      if (t.conflict) {
        s.st.conflicts += 1;
        s.current = t;
        pending.push(s);
      } else {
        s.st.conflicts = 0;
        claim(s, t.placement);
      }
    }

    // 2. Labels in conflict look for something better, unless held.
    for (const s of pending) {
      const st = s.st;
      const current = s.current ?? trial(s, st.dir, st.len, env);
      let best = { cost: current.cost, dir: st.dir, len: st.len, placement: current.placement };
      for (const len of lensOf(s.input, s.base)) {
        for (let dir = 0; dir < 8; dir++) {
          if (dir === st.dir && len === st.len) continue;
          const t = trial(s, dir, len, env);
          const cost = t.cost + W_SWITCH;
          if (cost < best.cost) best = { cost, dir, len, placement: t.placement };
        }
        // Good enough at this length: do not reach for a longer leader.
        if (best.cost < W_TARGET) break;
      }
      const mayMove = cfg.now - st.since >= HOLD_MS || st.conflicts >= FORCE_CONFLICTS;
      if (mayMove && (best.dir !== st.dir || best.len !== st.len)) {
        st.dir = best.dir;
        st.len = best.len;
        st.since = cfg.now;
        st.conflicts = 0;
        st.clearSince = null;
        claim(s, best.placement);
      } else {
        claim(s, current.placement);
      }
    }
  }

  // 3. Walk back toward the preferred place one step at a time, once clear for a while.
  for (const s of subjects) {
    const { st, base } = s;
    if (st.pinned) continue;
    if (st.dir === st.pref && st.len === base) {
      st.clearSince = null;
      continue;
    }
    const step = stepToward(st.dir, st.len, st.pref, base);
    const t = trial(s, step.dir, step.len, env);
    if (t.conflict) {
      st.clearSince = null;
      continue;
    }
    if (st.clearSince === null) st.clearSince = cfg.now;
    if (cfg.now - st.clearSince >= RETURN_MS && cfg.now - st.since >= HOLD_MS) {
      st.dir = step.dir;
      st.len = step.len;
      st.since = cfg.now;
      st.clearSince = null;
      claim(s, t.placement);
    }
  }

  const out = new Map<string, LabelPlacement>();
  for (const s of subjects) out.set(s.input.id, placeAt(s.input, s.st.dir, s.st.len, cfg));
  return out;
}

function trial(s: Subject, dir: number, len: number, env: Env): Trial {
  const { cfg, grid } = env;
  const { input } = s;
  const p = placeAt(input, dir, len, cfg);
  const rx = input.x + p.rect.x;
  const ry = input.y + p.rect.y;
  const x = rx - PAD_PX;
  const y = ry - PAD_PX;
  const w = p.rect.w + 2 * PAD_PX;
  const h = p.rect.h + 2 * PAD_PX;
  let cost = 0;
  let conflict = false;

  for (const o of grid.query(x, y, w, h, env.scratch)) {
    if (o.owner === input.id) continue;
    const ox = Math.min(x + w, o.x + o.w) - Math.max(x, o.x);
    const oy = Math.min(y + h, o.y + o.h) - Math.max(y, o.y);
    if (ox <= 0 || oy <= 0) continue;
    conflict = true;
    cost += o.kind === LABEL ? W_LABEL * (1 + (ox * oy) / (w * h)) : W_TARGET;
  }

  const ax = input.x + p.leaderStart.x;
  const ay = input.y + p.leaderStart.y;
  const bx = input.x + p.leaderEnd.x;
  const by = input.y + p.leaderEnd.y;
  if (ax !== bx || ay !== by) {
    const boxes = grid.query(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay), env.scratch);
    for (const o of boxes) {
      // Across a label it garbles the text, across a target it seems to be that one's.
      if (o.owner !== input.id && segmentHitsBox(ax, ay, bx, by, o)) cost += W_LEADER;
    }
  }

  cost += W_DIR * dirSteps(p.dir, s.st.pref) + W_LEN * Math.abs(p.len - s.base);
  // En route the label trails: never within 90 degrees of the speed vector.
  if (likeEnroute(cfg.preset) && input.trackDeg !== null && angleDiff(p.dir * 45, input.trackDeg) < 90) {
    cost += W_AHEAD;
  }
  if (rx < 0 || ry < 0 || rx + p.rect.w > cfg.viewport.w || ry + p.rect.h > cfg.viewport.h) {
    cost += W_OFFSCREEN;
    conflict = true;
  }
  return { cost, conflict, placement: p };
}

function preferredDir(input: LabelInput, cfg: LabelConfig, prev: number | null): number {
  if (typeof cfg.prefDir === "number") return mod8(Math.round(cfg.prefDir));
  if (!likeEnroute(cfg.preset)) return 0;
  const track = input.trackDeg;
  if (track === null || !Number.isFinite(track)) return prev ?? 1;
  // Behind and to the side of the aircraft (EEC Note 21/00: 135 degrees from the speed vector).
  const rest = track + 135;
  if (prev !== null && angleDiff(rest, prev * 45) <= PREF_WOBBLE_DEG) return prev;
  return mod8(Math.round(rest / 45));
}

function stepToward(dir: number, len: number, pref: number, base: number): { dir: number; len: number } {
  if (dir !== pref) {
    const cw = mod8(pref - dir);
    return { dir: mod8(dir + (cw <= 4 ? 1 : -1)), len };
  }
  return { dir, len: len + Math.sign(base - len) };
}

/** Liang–Barsky: does the segment touch the box? */
export type Segment = { x0: number; y0: number; x1: number; y1: number };

/** Whether two lines cross. */
export function segmentsCross(a: Segment, b: Segment): boolean {
  const side = (s: Segment, x: number, y: number) => (s.x1 - s.x0) * (y - s.y0) - (s.y1 - s.y0) * (x - s.x0);
  return (
    side(a, b.x0, b.y0) * side(a, b.x1, b.y1) < 0 && side(b, a.x0, a.y0) * side(b, a.x1, a.y1) < 0
  );
}

/** Whether a line crosses or touches a box. */
export function segmentHitsBox(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  b: { x: number; y: number; w: number; h: number },
): boolean {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const p = [-dx, dx, -dy, dy];
  const q = [x0 - b.x, b.x + b.w - x0, y0 - b.y, b.y + b.h - y0];
  let t0 = 0;
  let t1 = 1;
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return false;
      continue;
    }
    const r = q[i] / p[i];
    if (p[i] < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
  }
  return true;
}

function dirSteps(a: number, b: number): number {
  const d = mod8(a - b);
  return d > 4 ? 8 - d : d;
}

function angleDiff(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

function mod8(n: number): number {
  return ((Math.round(n) % 8) + 8) % 8;
}

function clampLen(len: number, max: number): number {
  if (!Number.isFinite(len)) return 0;
  return Math.max(0, Math.min(max, Math.round(len)));
}
