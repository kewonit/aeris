"use client";

import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import type { FlightState } from "@/lib/opensky-types";
import type { TrailTrack } from "@/lib/trails/types";
import {
  clockOffsetMs,
  createPlaybackClock,
  observePoll,
  playbackTime,
} from "@/components/map/playback-clock";
import {
  advanceSweep,
  buildTargets,
  createTrackTable,
  ingestPoll,
  SWEEP_MS,
  type SweepState,
} from "@/lib/scope/tracks";
import {
  createActivityState,
  landingQueue,
  updateActivities,
  type Activity,
  type ActivityContext,
  type ActivityKind,
  type QueuePlace,
  type RunwayEnd,
} from "@/lib/scope/activity";
import { createStcaState, detectConflicts } from "@/lib/scope/conflicts";
import { labelBudget, STICKY_FULL_BONUS } from "@/lib/scope/declutter";
import { createEmergencyHold, heldEmergencies } from "@/lib/scope/emergency-hold";
import { blinkOn, formatBlock, timeSharePhase, TIME_SHARE_PERIOD_MS } from "@/lib/scope/format";
import { glideFrameMs } from "@/lib/scope/glide";
import {
  nearestPlacement,
  pin,
  placeAt,
  solveLabels,
  unpin,
  type LabelConfig,
  type LabelInput,
  type LabelPlacement,
  type LabelState,
} from "@/lib/scope/labels";
import {
  forcedFull,
  letteredTier,
  plainLabelable,
  plainPriorityOf,
  plainTiers,
  type PlainLabelContext,
} from "@/lib/scope/plain-labels";
import { queryRadiusNm } from "@/lib/scope/settings";
import { emergencyAlertId } from "@/lib/scope/ssa";
import {
  LEADER_DIRECTIONS,
  type DataBlock,
  type LeaderDirection,
  type LngLat,
  type PlainTier,
  type ScopeAlert,
  type ScopeMapHandle,
  type ScopePalette,
  type ScopePick,
  type ScopePresetId,
  type ScopeRbl,
  type ScopeSettings,
  type ScopeSweep,
  type ScopeTarget,
} from "@/lib/scope/types";
import {
  affineFromMap,
  blockBlinks,
  blockColumns,
  blockMetrics,
  charSizePx,
  createScopeRenderer,
  CULL_MARGIN_PX,
  EXAMPLE_PULSE_FRAME_MS,
  fontSpec,
  labelPriority,
  mercatorX,
  mercatorY,
  offScreen,
  plainLeadSizePx,
  PLAIN_HISTORY_DOTS,
  pxPerNm,
  runwayClearBoxes,
  RUNWAY_NUMBERS_MAX_NM,
  symbolRadiusPx,
  targetAlertStates,
  targetRadiusPx,
  TOUCH_HIT_SLOP_PX,
  type Affine,
  type ScopeFont,
  type ScopeRenderer,
  type ScopeScene,
  provisionalView,
  type ScopeView,
} from "./scope-renderer";

/*
 * The scope's engine. It keeps every aircraft's reports, steps a sweep on
 * the app's playback clock (once a second on a terminal scope, every five
 * en route), builds the targets, conflict alerts, data blocks and their
 * places, and hands the picture to the renderer. Between sweeps only the
 * camera, the 1 Hz blink and the time-share change what is drawn, so a
 * frame is drawn only when one of them does: an idle scope wakes a few
 * times a second, not sixty.
 *
 * The plain view also works out what each aircraft is doing, deals out a
 * small budget of labels once a sweep, and, zoomed in far enough that a
 * once-a-second step would show, keeps drawing while its marks glide.
 * Zoomed out it sleeps between sweeps like the others.
 *
 * The canvas takes no pointer events; MapLibre under it keeps panning and
 * zooming. Clicks and block drags are read from the map's own events as
 * they pass up through the parent.
 */

/** Only this many blocks are lettered; the rest show a symbol and history. */
const MAX_BLOCKS = 300;
/**
 * Lettering over the scope that blocks keep clear of: the status area,
 * preview and alert list, the en-route clock and the flight strip, and
 * anything else over the glass that marks itself with data-scope-chrome.
 */
const CHROME_SELECTOR =
  ".scope-west > *, .scope-ssa-clock, .scope-strip, .scope-key, .scope-credits, [data-scope-chrome]";
const NO_RECTS: readonly Rect[] = [];
/** Clear glass kept round each block when blocks are thinned out. */
const BLOCK_GAP_PX = 1;
/** Selected, alerting and emergency blocks rank at or above this and are always lettered. */
const FORCED_PRIORITY = 2;
/** A press that moves further than this is a pan or a drag, not a click. */
const CLICK_SLOP_PX = 4;
/** A press held longer than this is not a click. */
const CLICK_MAX_MS = 600;
/** A second click this soon and this close is a double. */
const DOUBLE_MS = 350;
const DOUBLE_SLOP_PX = 8;
/** The blink's half period (format.ts blinks on 500 ms, off 500 ms). */
const BLINK_HALF_MS = 500;
/** Time-share: speed for 2 s, then type for 1 s (format.ts). */
const TIME_SHARE_SPEED_MS = 2_000;
const MIN_SLEEP_MS = 16;

export type ScopeCanvasProps = {
  map: ScopeMapHandle | null;
  flights: FlightState[];
  trails: readonly TrailTrack[];
  preset: ScopePresetId;
  settings: ScopeSettings;
  palette: ScopePalette;
  airport: { lat: number; lng: number; elevationFt: number | null; runwayHeadings: readonly number[] };
  /** The scope's own runway ends: what lining up means, and the numbers drawn close in. */
  runwayEnds: readonly RunwayEnd[];
  /** Neighbouring airports' runway ends: an aircraft lined up with one is not landing here. */
  otherRunwayEnds: readonly RunwayEnd[];
  /** The airport's sea-level pressure in hPa, when its weather report gives one. */
  qnhHpa: number | null;
  /** The plain view draws aircraft doing anything else faint and unlabelled. */
  activityFilter: ActivityKind | null;
  /** The aircraft the plain view's key is explaining: ringed and lettered in full. */
  exampleId: string | null;
  selectedId: string | null;
  rbl: ScopeRbl;
  ackedAlertIds: ReadonlySet<string>;
  /** CSS font-family of the scope face (next/font), fallbacks included. */
  fontFamily: string;
  reducedMotion: boolean;
  /** Changes when the scope moves to another airport: everything starts afresh. */
  epoch: number;
  ariaLabel: string;
  /**
   * One aircraft's leader turned from the keyboard (a digit and Enter with
   * it selected); a new `seq` applies it. "auto" hands it back to the solver.
   */
  leaderCommand: { id: string; dir: "auto" | LeaderDirection; seq: number } | null;
  onPick: (pick: ScopePick) => void;
  onSweep: (sweep: ScopeSweep) => void;
};

type Drag = {
  pointerId: number;
  /** The block being dragged, if the press landed on one. */
  blockId: string | null;
  startX: number;
  startY: number;
  /** The block's top-left relative to its target when the drag began. */
  rectX: number;
  rectY: number;
  startedAt: number;
  moved: boolean;
  /** A finger, not a mouse or pen: it hits targets more loosely. */
  touch: boolean;
};

type Engine = {
  renderer: ScopeRenderer;
  requestFrame: () => void;
  /** Re-format blocks and re-place labels on the next frame. */
  invalidate: () => void;
  /** Build targets afresh on the next frame, at the current sweep instant. */
  resweep: () => void;
  /** Deal the plain view's labels afresh on the next frame, not at the next sweep. */
  retier: () => void;
  ingest: (flights: FlightState[]) => void;
  /** Fixes one label's leader where a keypad digit points it, or frees it. */
  pointLeader: (id: string, dir: "auto" | LeaderDirection) => void;
  reset: () => void;
  destroy: () => void;
};

function leaderPref(settings: ScopeSettings): LabelConfig["prefDir"] {
  return settings.leaderDir === "auto" ? "auto" : LEADER_DIRECTIONS.indexOf(settings.leaderDir);
}

/** Milliseconds from `now` to the next edge of the STARS time-share. */
function untilTimeShareEdge(now: number): number {
  const m = ((now % TIME_SHARE_PERIOD_MS) + TIME_SHARE_PERIOD_MS) % TIME_SHARE_PERIOD_MS;
  return m < TIME_SHARE_SPEED_MS ? TIME_SHARE_SPEED_MS - m : TIME_SHARE_PERIOD_MS - m;
}

type Rect = { x: number; y: number; w: number; h: number };

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Glass kept round the home runways in the plain view, and how far past a threshold its number reaches. */
const RUNWAY_CLEAR_PAD_PX = 6;
const RUNWAY_NUMBER_REACH_PX = 24;

/**
 * A placement with its block wholly on a w × h screen: the one given if it
 * is, else the nearest other direction, at its own leader length or the
 * next ones out, that is. With none, the one given.
 */
function onScreenPlace(
  input: LabelInput,
  place: LabelPlacement,
  cfg: LabelConfig,
  w: number,
  h: number,
): LabelPlacement {
  const inside = (p: LabelPlacement) => {
    const x = input.x + p.rect.x;
    const y = input.y + p.rect.y;
    return x >= 0 && y >= 0 && x + p.rect.w <= w && y + p.rect.h <= h;
  };
  if (inside(place)) return place;
  for (const len of [place.len, place.len + 1, place.len + 2]) {
    for (const turn of [1, -1, 2, -2, 3, -3, 4]) {
      const next = placeAt(input, place.dir + turn, len, cfg);
      if (inside(next)) return next;
    }
  }
  return place;
}

export default function ScopeCanvas(props: ScopeCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const propsRef = useRef(props);
  const engineRef = useRef<Engine | null>(null);

  // The engine reads the newest props when it next runs, not when they change.
  useLayoutEffect(() => {
    propsRef.current = props;
  });

  const trailMap = useMemo(() => {
    const byId = new Map<string, TrailTrack>();
    for (const trail of props.trails) byId.set(trail.icao24.trim().toLowerCase(), trail);
    return byId;
  }, [props.trails]);
  const trailMapRef = useRef(trailMap);
  useLayoutEffect(() => {
    trailMapRef.current = trailMap;
  }, [trailMap]);

  // ── The engine, made once ──────────────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    const host = canvas?.parentElement;
    if (!canvas || !host) return;

    const table = createTrackTable();
    const clock = createPlaybackClock();
    let stca = createStcaState();
    const labelState = new Map<string, LabelState>();
    let activityState = createActivityState();
    let emergencyHold = createEmergencyHold();

    let sweepState: SweepState | null = null;
    let ready = false;
    let targets: readonly ScopeTarget[] = [];
    let alerts: readonly ScopeAlert[] = [];
    let activities: ReadonlyMap<string, Activity> = new Map();
    let queue: ReadonlyMap<string, QueuePlace> = new Map();
    let held: ReadonlySet<string> = new Set();
    /** The sweep instant the targets stand at, on the playback clock. */
    let sweepAtMs = Number.NaN;
    /** The plain view's labels as last dealt, and whether to deal them again. */
    let tiers: ReadonlyMap<string, PlainTier> | null = null;
    let needsTiers = true;
    let labelInputs = new Map<string, LabelInput>();
    /** Blocks lettered last time: they keep their place ahead of newcomers. */
    let lettered = new Set<string>();
    /** The last placing: blocks re-lettered between sweeps keep these places. */
    let solved: {
      placements: ReadonlyMap<string, LabelPlacement>;
      priorities: Map<string, number>;
    } | null = null;
    /** The status lettering's boxes, measured when blocks are placed. */
    let chrome: Rect[] | null = null;
    let anyBlinking = false;
    let font: ScopeFont | null = null;
    let fontKey = "";
    let hoverId: string | null = null;
    let drag: Drag | null = null;
    let lastClick: { at: number; x: number; y: number } | null = null;

    let needsSweep = false;
    /** Place the blocks afresh on the next frame. */
    let needsSolve = true;
    /** Re-letter them in their places on the next frame. */
    let needsLetter = false;
    let dirty = true;
    let lastBlink = true;
    let lastPhase: 0 | 1 = 0;
    let frame = 0;
    let wake: ReturnType<typeof setTimeout> | null = null;
    let destroyed = false;

    const centre = (): LngLat => [propsRef.current.airport.lng, propsRef.current.airport.lat];

    const scene = (): ScopeScene => {
      const p = propsRef.current;
      return {
        ready,
        preset: p.preset,
        settings: p.settings,
        palette: p.palette,
        font,
        centre: centre(),
        targets,
        alerts,
        ackedAlertIds: p.ackedAlertIds,
        blocks: new Map(),
        placements: new Map(),
        order: [],
        selectedId: p.selectedId,
        hoverId,
        rbl: p.rbl,
        blinkOn: p.reducedMotion ? true : blinkOn(Date.now()),
        reducedMotion: p.reducedMotion,
        sweepAtMs,
        sweepMs: SWEEP_MS[p.preset],
        activities,
        heldEmergencies: held,
        activityFilter: p.activityFilter,
        exampleId: p.exampleId,
        runwayEnds: p.runwayEnds,
        chrome: chrome ?? NO_RECTS,
      };
    };

    const renderer = createScopeRenderer(canvas, { scene: scene() });
    let current = scene();

    /* Lettering */

    const loadFont = () => {
      const { fontFamily, settings, preset } = propsRef.current;
      const sizePx = charSizePx(settings.charSize);
      // The plain view's bold name line, a step smaller on a phone.
      const plain = preset === "plain";
      const leadPx = plainLeadSizePx(sizePx, renderer.size().width || canvas.clientWidth);
      const key = `${fontFamily}|${sizePx}|${plain ? leadPx : ""}`;
      if (key === fontKey) return;
      fontKey = key;
      const specs = [...new Set([sizePx, 11, 12])].map((size) => fontSpec(size, fontFamily));
      if (plain) specs.push(fontSpec(leadPx, fontFamily, 700));
      void Promise.all(specs.map((spec) => document.fonts.load(spec)))
        .catch(() => undefined)
        .then(() => {
          // A newer size was asked for while this one loaded.
          if (destroyed || fontKey !== key) return;
          font = renderer.measureFont(fontFamily, sizePx, leadPx);
          needsSolve = true;
          requestFrame();
        });
    };

    /* The sweep: targets and conflict alerts */

    const runSweep = (atMs: number) => {
      const p = propsRef.current;
      const settings = p.settings;
      targets = buildTargets(table, trailMapRef.current, atMs, {
        centre: centre(),
        // The plain view spaces its trail out as it zooms out, so it keeps more history.
        settings: p.preset === "plain" ? { ...settings, history: PLAIN_HISTORY_DOTS } : settings,
        maxRangeNm: queryRadiusNm(settings.range),
      });
      alerts = settings.conflictAlert
        ? detectConflicts(stca, targets, {
            preset: p.preset,
            origin: centre(),
            fieldElevationFt: p.airport.elevationFt ?? 0,
            runwayHeadings: p.airport.runwayHeadings,
          }, atMs)
        : [];
      activities = updateActivities(activityState, targets, fieldContext(), atMs);
      queue = landingQueue(targets, activities);
      held = heldEmergencies(emergencyHold, targets, atMs);
      sweepAtMs = atMs;
      const offset = clockOffsetMs(clock);
      p.onSweep({
        atMs,
        lagMs: offset === null ? 0 : Math.max(0, Date.now() - offset - atMs),
        targets,
        alerts,
        activities,
        queue,
        heldEmergencies: held,
      });
      needsSolve = true;
      needsTiers = true;
    };

    /** The airport as the activity rules need it. */
    const fieldContext = (): ActivityContext => {
      const p = propsRef.current;
      return {
        origin: centre(),
        fieldElevationFt: p.airport.elevationFt ?? 0,
        runwayEnds: p.runwayEnds,
        otherRunwayEnds: p.otherRunwayEnds,
        qnhHpa: p.qnhHpa,
      };
    };

    /* Blocks and their places */

    const labelConfig = (now: number): LabelConfig | null => {
      if (!font) return null;
      const p = propsRef.current;
      const { width, height } = renderer.size();
      return {
        preset: p.preset,
        viewport: { w: width, h: height },
        leaderLen: p.settings.leaderLen,
        prefDir: leaderPref(p.settings),
        lineH: font.lineH,
        now,
      };
    };

    /** The scope's own lettering, in canvas pixels. */
    const chromeRects = (): Rect[] => {
      const base = canvas.getBoundingClientRect();
      const rects: Rect[] = [];
      for (const el of host.querySelectorAll<HTMLElement>(CHROME_SELECTOR)) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          rects.push({ x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height });
        }
      }
      return rects;
    };

    type Candidate = { t: ScopeTarget; block: DataBlock; x: number; y: number; priority: number };

    const plainContext = (): PlainLabelContext => {
      const p = propsRef.current;
      return {
        activities,
        queue,
        held,
        selectedId: p.selectedId,
        hoverId,
        exampleId: p.exampleId,
        field: fieldContext(),
      };
    };

    /** The home runways on screen as ground labels keep off, their numbers too when lettered. */
    const homeRunwayBoxes = (affine: Affine, width: number, height: number): Rect[] => {
      const p = propsRef.current;
      if (p.runwayEnds.length === 0) return [];
      const ppn = pxPerNm(affine, p.airport.lat);
      const numbered = Math.min(width, height) / 2 / ppn <= RUNWAY_NUMBERS_MAX_NM * 1.02;
      const ends = p.runwayEnds.map((end) => ({
        x: affine.ax * mercatorX(end.lng, p.airport.lng) + affine.bx,
        y: affine.ay * mercatorY(end.lat) + affine.by,
        headingDeg: end.headingDeg,
      }));
      return runwayClearBoxes(ends, RUNWAY_CLEAR_PAD_PX, numbered ? RUNWAY_NUMBER_REACH_PX : 0);
    };

    /**
     * The plain view's labels. The budget is dealt once a sweep; the
     * aircraft picked, pointed at or explained by the key is lettered in
     * full on top of that at once. Then every label is placed, and one
     * that would still cover another, the lettering over the scope or the
     * screen's edge is left out, its mark kept.
     */
    const buildPlain = (
      now: number,
      affine: Affine,
      cfg: LabelConfig,
      lettering: ScopeFont,
      blocks: Map<string, DataBlock>,
    ): { placements: ReadonlyMap<string, LabelPlacement>; order: string[] } => {
      const p = propsRef.current;
      const { width, height } = renderer.size();
      const ctx = plainContext();
      const screenX = (t: ScopeTarget) => affine.ax * mercatorX(t.lng, p.airport.lng) + affine.bx;
      const screenY = (t: ScopeTarget) => affine.ay * mercatorY(t.lat) + affine.by;

      if (needsTiers || !tiers) {
        // Dealt as if nothing were picked or pointed at, so pointing at one
        // aircraft never takes another's label away.
        tiers = plainTiers(
          targets,
          (t) => !offScreen(screenX(t), screenY(t), width, height, 0),
          { ...ctx, selectedId: null, hoverId: null, exampleId: null },
          labelBudget(width, height),
          { previous: tiers ?? undefined, filter: p.activityFilter },
        ).tiers;
        needsTiers = false;
      }

      const candidates: (Candidate & { forced: boolean })[] = [];
      for (const t of targets) {
        const selected = t.id === p.selectedId;
        const tier = letteredTier(t.id, tiers, ctx);
        if (!tier || !plainLabelable(t, selected)) continue;
        const x = screenX(t);
        const y = screenY(t);
        if (!selected && offScreen(x, y, width, height, CULL_MARGIN_PX)) continue;
        const block = formatBlock(t, {
          preset: "plain",
          selected,
          nowMs: now,
          reducedMotion: p.reducedMotion,
          alert: "none",
          plainTier: tier,
          emergencyShown: held.has(t.id),
        });
        if (!block) continue;
        candidates.push({ t, block, x, y, priority: plainPriorityOf(t, ctx), forced: forcedFull(t.id, ctx) });
      }

      labelInputs = new Map();
      const inputs = candidates.map(({ t, block, x, y, priority }): LabelInput => {
        const size = blockMetrics(block, lettering);
        const input: LabelInput = {
          id: t.id,
          x,
          y,
          w: size.w,
          h: size.h,
          trackDeg: t.trackDeg,
          priority,
          symbolRadius: targetRadiusPx("plain", t, 0),
        };
        labelInputs.set(t.id, input);
        return input;
      });
      // Labels keep off the home runways, which anchor the picture, and the controls over the glass.
      chrome = chromeRects();
      const runways = p.settings.maps.rwy ? homeRunwayBoxes(affine, width, height) : [];
      const placements = new Map(solveLabels(inputs, labelState, cfg, [...runways, ...chrome]));
      // A label that must show is never left hanging off the screen's edge.
      for (const c of candidates) {
        const input = labelInputs.get(c.t.id);
        const place = placements.get(c.t.id);
        if (!c.forced || !input || !place) continue;
        const inside = onScreenPlace(input, place, cfg, width, height);
        if (inside === place) continue;
        placements.set(c.t.id, inside);
        const st = labelState.get(c.t.id);
        if (st && !st.pinned) {
          st.dir = inside.dir;
          st.len = inside.len;
          st.since = now;
        }
      }
      solved = { placements, priorities: new Map(candidates.map((c) => [c.t.id, c.priority])) };

      const taken: Rect[] = [...chrome, ...runways];
      const kept = new Set<string>();
      const rank = (c: (typeof candidates)[number]) =>
        (c.forced ? 10_000 : 0) + c.priority + (lettered.has(c.t.id) ? STICKY_FULL_BONUS : 0);
      const ranked = [...candidates].sort((a, b) => rank(b) - rank(a) || (a.t.id < b.t.id ? -1 : 1));
      for (const c of ranked) {
        const place = placements.get(c.t.id);
        if (!place) continue;
        const box = {
          x: c.x + place.rect.x - BLOCK_GAP_PX,
          y: c.y + place.rect.y - BLOCK_GAP_PX,
          w: place.rect.w + 2 * BLOCK_GAP_PX,
          h: place.rect.h + 2 * BLOCK_GAP_PX,
        };
        const clipped = box.x < 0 || box.y < 0 || box.x + box.w > width || box.y + box.h > height;
        if (!c.forced && (clipped || taken.some((other) => overlaps(other, box)))) continue;
        taken.push(box);
        kept.add(c.t.id);
        blocks.set(c.t.id, c.block);
      }
      lettered = kept;
      // Lowest first, so the most important label is drawn on top.
      const order = ranked
        .filter((c) => kept.has(c.t.id))
        .map((c) => c.t.id)
        .reverse();
      return { placements, order };
    };

    /**
     * Formats the blocks and, with `solve`, places them afresh. Without it
     * (a time-share flip, a hover) the last places are kept: both halves of
     * the time-share are padded to one width, and the solver's hold timers
     * only mean something if it runs on sweeps, settles and drags.
     */
    const build = (now: number, solve: boolean) => {
      const p = propsRef.current;
      const map = currentView();
      const blocks = new Map<string, DataBlock>();
      let placements: ReadonlyMap<string, LabelPlacement> = new Map();
      let order: string[] = [];
      anyBlinking = false;

      const affine = map ? affineFromMap(map, centre()) : null;
      const cfg = labelConfig(now);
      if (ready && font && affine && cfg && p.preset === "plain") {
        ({ placements, order } = buildPlain(now, affine, cfg, font, blocks));
      } else if (ready && font && affine && cfg) {
        const { charW, lineH } = font;
        const { width, height } = renderer.size();
        const states = targetAlertStates(alerts, p.ackedAlertIds);
        const candidate = (t: ScopeTarget, priority?: number): Candidate | null => {
          const selected = t.id === p.selectedId;
          const x = affine.ax * mercatorX(t.lng, p.airport.lng) + affine.bx;
          const y = affine.ay * mercatorY(t.lat) + affine.by;
          if (!selected && offScreen(x, y, width, height, CULL_MARGIN_PX)) return null;
          const alert = states.get(t.id) ?? "none";
          const block = formatBlock(t, {
            preset: p.preset,
            selected,
            nowMs: now,
            reducedMotion: p.reducedMotion,
            alert,
            emergencyAcked: t.emergency
              ? p.ackedAlertIds.has(emergencyAlertId(t.id, t.emergency))
              : false,
          });
          if (!block) return null;
          return { t, block, x, y, priority: priority ?? labelPriority(t, selected, alert !== "none") };
        };

        let kept: Candidate[] = [];
        if (solve || !solved) {
          const candidates: Candidate[] = [];
          for (const t of targets) {
            const c = candidate(t);
            if (c) candidates.push(c);
          }
          candidates.sort((a, b) => b.priority - a.priority || (a.t.id < b.t.id ? -1 : 1));
          kept = candidates.slice(0, MAX_BLOCKS);
          labelInputs = new Map();
          const inputs: LabelInput[] = kept.map(({ t, block, x, y, priority }) => {
            const input: LabelInput = {
              id: t.id,
              x,
              y,
              w: blockColumns(block) * charW,
              h: block.lines.length * lineH,
              trackDeg: t.trackDeg,
              priority,
              symbolRadius: symbolRadiusPx(p.preset, pxPerNm(affine, t.lat)),
            };
            labelInputs.set(t.id, input);
            return input;
          });
          solved = {
            placements: solveLabels(inputs, labelState, cfg),
            priorities: new Map(kept.map((c) => [c.t.id, c.priority])),
          };
        } else {
          const byId = new Map(targets.map((t) => [t.id, t]));
          for (const [id, priority] of solved.priorities) {
            const t = byId.get(id);
            const c = t ? candidate(t, priority) : null;
            if (c) kept.push(c);
          }
        }
        placements = solved.placements;
        for (const c of kept) blocks.set(c.t.id, c.block);

        // Where the solver could not keep blocks apart (a busy airport on a
        // small screen), a block that would cover another or the status
        // lettering, or run off the screen, is left out: its target keeps
        // its symbol and history, and the block shows on hover or
        // selection. Blocks already shown go first, so a crowded picture
        // does not flicker from sweep to sweep.
        const rank = (c: Candidate) =>
          c.priority >= FORCED_PRIORITY || c.t.id === hoverId
            ? 10 + c.priority
            : c.priority + (lettered.has(c.t.id) ? 1 : 0);
        if (solve || !chrome) chrome = chromeRects();
        const taken = [...chrome];
        const shown = new Set<string>();
        for (const c of [...kept].sort((a, b) => rank(b) - rank(a) || (a.t.id < b.t.id ? -1 : 1))) {
          const place = placements.get(c.t.id);
          if (!place) {
            blocks.delete(c.t.id);
            continue;
          }
          const box = {
            x: c.x + place.rect.x - BLOCK_GAP_PX,
            y: c.y + place.rect.y - BLOCK_GAP_PX,
            w: place.rect.w + 2 * BLOCK_GAP_PX,
            h: place.rect.h + 2 * BLOCK_GAP_PX,
          };
          const clipped =
            box.x < 0 || box.y < 0 || box.x + box.w > width || box.y + box.h > height;
          if (rank(c) < 10 && (clipped || taken.some((other) => overlaps(other, box)))) {
            blocks.delete(c.t.id);
            continue;
          }
          taken.push(box);
          shown.add(c.t.id);
        }
        lettered = shown;
        for (const block of blocks.values()) {
          if (blockBlinks(block)) {
            anyBlinking = true;
            break;
          }
        }
        // Lowest priority first, so the most important block is drawn on top.
        order = kept
          .map(({ t }) => t.id)
          .filter((id) => shown.has(id))
          .reverse();
      }
      // The plain view draws no conflict alerts, so it has none to blink.
      if (p.preset !== "plain" && alerts.some((alert) => !p.ackedAlertIds.has(alert.id))) {
        anyBlinking = true;
      }

      current = { ...scene(), blocks, placements, order };
      renderer.setScene(current);
      dirty = true;
    };

    /* Frames */

    const ensureSize = () => {
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      const dpr = window.devicePixelRatio || 1;
      const size = renderer.size();
      if (size.width === width && size.height === height && size.dpr === dpr) return;
      renderer.resize(width, height, dpr);
      needsSolve = true;
      needsTiers = true;
      // Crossing a phone's width changes the plain view's name size.
      loadFont();
    };

    /**
     * Whether the plain view needs frames between sweeps: marks gliding
     * fast enough to see, or the key's example ring breathing.
     */
    const animating = (): boolean => {
      const p = propsRef.current;
      if (p.preset !== "plain" || p.reducedMotion) return false;
      if (renderer.motion() > 0) return true;
      return p.exampleId !== null && targets.some((t) => t.id === p.exampleId);
    };

    const sleep = (now: number, playbackMs: number) => {
      const p = propsRef.current;
      const period = SWEEP_MS[p.preset];
      let next = period - (((playbackMs % period) + period) % period);
      let frameMs = Number.POSITIVE_INFINITY;
      if (!p.reducedMotion) {
        if (anyBlinking) next = Math.min(next, BLINK_HALF_MS - (now % BLINK_HALF_MS));
        if (p.preset === "terminal" && current.blocks.size > 0) {
          next = Math.min(next, untilTimeShareEdge(now));
        }
        if (animating()) {
          frameMs = glideFrameMs(renderer.motion());
          if (p.exampleId !== null) frameMs = Math.min(frameMs, EXAMPLE_PULSE_FRAME_MS);
        }
      }
      if (wake) clearTimeout(wake);
      wake = null;
      // Marks moving a fraction of a pixel a frame: draw every frame.
      if (frameMs <= MIN_SLEEP_MS) {
        requestFrame();
        return;
      }
      wake = setTimeout(
        () => {
          wake = null;
          requestFrame();
        },
        Math.max(MIN_SLEEP_MS, Math.min(period, next + 2, frameMs)),
      );
    };

    const tick = () => {
      frame = 0;
      if (destroyed || document.visibilityState === "hidden") return;
      const p = propsRef.current;
      const now = Date.now();
      ensureSize();

      const playbackMs = playbackTime(clock, now);
      if (needsSweep) {
        // A forced sweep at the instant the scope is already showing.
        needsSweep = false;
        sweepState = null;
      }
      const { state, fired } = advanceSweep(sweepState, playbackMs, SWEEP_MS[p.preset]);
      sweepState = state;
      if (fired && ready) runSweep(state.atMs);

      if (!p.reducedMotion && p.preset === "terminal") {
        const phase = timeSharePhase(now);
        if (phase !== lastPhase) {
          lastPhase = phase;
          needsLetter = true;
        }
      }
      if (needsSolve || needsLetter) {
        build(now, needsSolve);
        needsSolve = false;
        needsLetter = false;
      }

      const blink = p.reducedMotion ? true : blinkOn(now);
      if (blink !== lastBlink) {
        lastBlink = blink;
        if (anyBlinking) {
          current = { ...current, blinkOn: blink };
          renderer.setScene(current);
          dirty = true;
        }
      }

      if (dirty || animating()) {
        dirty = false;
        renderer.draw(currentView(), playbackMs);
      }
      sleep(now, playbackMs);
    };

    function requestFrame() {
      if (destroyed || frame) return;
      frame = requestAnimationFrame(tick);
    }

    /* The camera */

    /**
     * The map, or until MapLibre has loaded the view it will open on, so
     * the first aircraft are drawn without waiting for the map library.
     */
    const currentView = (): ScopeView | null => {
      const p = propsRef.current;
      if (p.map) return p.map;
      const { width, height } = renderer.size();
      if (!(width > 0 && height > 0)) return null;
      return provisionalView(centre(), p.settings.range, width, height);
    };

    let unsubscribeMap: (() => void) | null = null;
    let mapSeen: ScopeMapHandle | null = null;
    const watchMap = () => {
      const map = propsRef.current.map;
      if (map === mapSeen) return;
      unsubscribeMap?.();
      unsubscribeMap = null;
      mapSeen = map;
      if (!map) return;
      const offMove = map.onMove(() => {
        // Blocks ride with their targets while the camera moves; they are
        // placed afresh once it settles. MapLibre moves from inside its own
        // frame, so drawing now keeps the targets in step with the map; a
        // frame requested here would draw a frame behind it.
        if (destroyed || document.visibilityState === "hidden") return;
        ensureSize();
        renderer.draw(map, playbackTime(clock, Date.now()));
        dirty = false;
        if (needsSolve || needsLetter) requestFrame();
      });
      const offEnd = map.onMoveEnd(() => {
        needsSolve = true;
        // What is on screen changed: the plain view deals its labels again.
        needsTiers = true;
        requestFrame();
      });
      unsubscribeMap = () => {
        offMove();
        offEnd();
      };
      needsSolve = true;
      requestFrame();
    };

    /* The pointer, read as the map's events pass up */

    const fromMap = (event: PointerEvent): boolean => {
      const target = event.target as Element | null;
      return !!target?.closest?.(".maplibregl-canvas-container");
    };
    const local = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const cursorHost = () =>
      host.querySelector<HTMLElement>(".maplibregl-canvas-container") ?? host;

    const setCursor = () => {
      const p = propsRef.current;
      const el = cursorHost();
      const cursor = drag?.blockId && drag.moved
        ? "grabbing"
        : p.rbl.armed
          ? "crosshair"
          : hoverId
            ? "pointer"
            : "";
      if (el.style.cursor !== cursor) el.style.cursor = cursor;
    };

    const setHover = (id: string | null) => {
      if (id === hoverId) return;
      hoverId = id;
      // A block left out for clutter shows while its target is under the
      // pointer. The plain view letters it at once, so it is placed too.
      if (propsRef.current.preset === "plain") needsSolve = true;
      else needsLetter = true;
      requestFrame();
    };

    const onPointerDown = (event: PointerEvent) => {
      if (!event.isPrimary || event.button !== 0 || !fromMap(event)) return;
      const map = propsRef.current.map;
      if (!map) return;
      const { x, y } = local(event);
      const touch = event.pointerType === "touch";
      const hit = renderer.targetAt(x, y, touch ? TOUCH_HIT_SLOP_PX : undefined);
      const offset = hit?.part === "block" ? renderer.blockOffset(hit.id) : null;
      // A press from another pointer replaces a drag that never ended.
      if (drag?.blockId) map.lockPan(false);
      drag = {
        pointerId: event.pointerId,
        blockId: offset && hit ? hit.id : null,
        startX: x,
        startY: y,
        rectX: offset?.rect.x ?? 0,
        rectY: offset?.rect.y ?? 0,
        startedAt: performance.now(),
        moved: false,
        touch,
      };
      // Pointer down runs before MapLibre's own mouse down, so it never starts a pan.
      if (drag.blockId) map.lockPan(true);
    };

    const onPointerMove = (event: PointerEvent) => {
      const { x, y } = local(event);
      if (drag && event.pointerId === drag.pointerId) {
        if (!drag.moved && Math.hypot(x - drag.startX, y - drag.startY) > CLICK_SLOP_PX) {
          drag.moved = true;
          if (!drag.blockId) setHover(null);
        }
        if (drag.blockId && drag.moved) {
          const input = labelInputs.get(drag.blockId);
          const now = Date.now();
          const cfg = labelConfig(now);
          if (input && cfg) {
            const place = nearestPlacement(
              input,
              drag.rectX + (x - drag.startX),
              drag.rectY + (y - drag.startY),
              cfg,
            );
            pin(labelState, drag.blockId, place.dir, place.len);
            needsSolve = true;
            requestFrame();
          }
        }
        setCursor();
        return;
      }
      if (event.pointerType === "touch") return;
      if (!fromMap(event)) {
        setHover(null);
        setCursor();
        return;
      }
      setHover(renderer.targetAt(x, y)?.id ?? null);
      setCursor();
    };

    const endDrag = (event: PointerEvent, cancelled: boolean) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const finished = drag;
      drag = null;
      const p = propsRef.current;
      if (finished.blockId) p.map?.lockPan(false);
      setCursor();
      if (cancelled || finished.moved || !p.map) return;
      if (performance.now() - finished.startedAt > CLICK_MAX_MS) return;
      const { x, y } = local(event);
      const now = performance.now();
      const double =
        !!lastClick &&
        now - lastClick.at <= DOUBLE_MS &&
        Math.hypot(x - lastClick.x, y - lastClick.y) <= DOUBLE_SLOP_PX;
      lastClick = double ? null : { at: now, x, y };
      const hit = renderer.targetAt(x, y, finished.touch ? TOUCH_HIT_SLOP_PX : undefined);
      p.onPick({
        targetId: hit?.id ?? null,
        part: hit?.part ?? null,
        lngLat: p.map.unproject(x, y),
        double,
      });
    };
    const onPointerUp = (event: PointerEvent) => endDrag(event, false);
    const onPointerCancel = (event: PointerEvent) => endDrag(event, true);
    const onPointerLeave = () => {
      setHover(null);
      setCursor();
    };

    host.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("pointermove", onPointerMove, true);
    window.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("pointercancel", onPointerCancel, true);
    host.addEventListener("pointerleave", onPointerLeave);

    /* Size and visibility */

    const resizeObserver = new ResizeObserver(() => {
      ensureSize();
      requestFrame();
    });
    resizeObserver.observe(canvas);

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        dirty = true;
        requestFrame();
      } else if (wake) {
        clearTimeout(wake);
        wake = null;
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    const engine: Engine = {
      renderer,
      requestFrame,
      invalidate() {
        loadFont();
        watchMap();
        needsSolve = true;
        setCursor();
        requestFrame();
      },
      resweep() {
        needsSweep = true;
        requestFrame();
      },
      retier() {
        needsTiers = true;
        needsSolve = true;
        requestFrame();
      },
      ingest(flights) {
        ingestPoll(table, flights);
        observePoll(clock, flights, Date.now());
        if (!ready) {
          ready = true;
          // The first answer is drawn at once, not at the next sweep.
          needsSweep = true;
        }
        requestFrame();
      },
      pointLeader(id, dir) {
        if (dir === "auto") {
          unpin(labelState, id);
        } else {
          const len = labelState.get(id)?.len ?? propsRef.current.settings.leaderLen;
          pin(labelState, id, LEADER_DIRECTIONS.indexOf(dir), len);
        }
        needsSolve = true;
        requestFrame();
      },
      reset() {
        table.tracks.clear();
        stca = createStcaState();
        activityState = createActivityState();
        emergencyHold = createEmergencyHold();
        labelState.clear();
        lettered = new Set();
        solved = null;
        chrome = null;
        sweepState = null;
        ready = false;
        targets = [];
        alerts = [];
        activities = new Map();
        queue = new Map();
        held = new Set();
        sweepAtMs = Number.NaN;
        tiers = null;
        needsTiers = true;
        hoverId = null;
        if (drag?.blockId) propsRef.current.map?.lockPan(false);
        drag = null;
        renderer.clearSprites();
        needsSolve = true;
        requestFrame();
      },
      destroy() {
        destroyed = true;
        if (frame) cancelAnimationFrame(frame);
        if (wake) clearTimeout(wake);
        unsubscribeMap?.();
        resizeObserver.disconnect();
        document.removeEventListener("visibilitychange", onVisibility);
        host.removeEventListener("pointerdown", onPointerDown, true);
        window.removeEventListener("pointermove", onPointerMove, true);
        window.removeEventListener("pointerup", onPointerUp, true);
        window.removeEventListener("pointercancel", onPointerCancel, true);
        host.removeEventListener("pointerleave", onPointerLeave);
        if (drag?.blockId) propsRef.current.map?.lockPan(false);
        const el = cursorHost();
        el.style.cursor = "";
        renderer.destroy();
      },
    };
    engineRef.current = engine;
    loadFont();
    watchMap();
    ensureSize();
    requestFrame();

    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  // ── Props the engine follows ───────────────────────────────────────

  const { flights, epoch, map, preset, settings, palette, selectedId, rbl, ackedAlertIds } = props;
  const { fontFamily, reducedMotion, airport } = props;

  useEffect(() => {
    engineRef.current?.reset();
  }, [epoch]);

  // Mount sees the first answer only if the feed already had one.
  const firstFlightsRef = useRef(true);
  useEffect(() => {
    const first = firstFlightsRef.current;
    firstFlightsRef.current = false;
    if (first && flights.length === 0) return;
    engineRef.current?.ingest(flights);
  }, [flights]);

  const { leaderCommand } = props;
  useEffect(() => {
    if (leaderCommand) engineRef.current?.pointLeader(leaderCommand.id, leaderCommand.dir);
  }, [leaderCommand]);

  // What the targets themselves are built from: a new sweep now, not at the next one.
  useEffect(() => {
    engineRef.current?.resweep();
  }, [settings.altFilter, settings.history, settings.range, settings.conflictAlert, preset, airport]);

  // What only changes how they are lettered and drawn.
  const { runwayEnds, activityFilter, exampleId } = props;
  useEffect(() => {
    engineRef.current?.invalidate();
  }, [map, preset, settings, palette, selectedId, rbl, ackedAlertIds, fontFamily, reducedMotion, exampleId, runwayEnds]);

  // A filter changes who competes for the plain view's labels: dealt again now.
  useEffect(() => {
    engineRef.current?.retier();
  }, [activityFilter]);

  return (
    <canvas
      ref={canvasRef}
      className="scope-canvas pointer-events-none absolute inset-0 size-full"
      role="img"
      aria-label={props.ariaLabel}
      // Not in the tab order: focus comes back here when a panel over the glass closes.
      tabIndex={-1}
    />
  );
}
