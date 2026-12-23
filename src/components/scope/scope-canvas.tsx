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
  type NeighbourField,
  type RunwayEnd,
} from "@/lib/scope/activity";
import { createStcaState, detectConflicts } from "@/lib/scope/conflicts";
import { createEmergencyHold, heldEmergencies } from "@/lib/scope/emergency-hold";
import { controllerAlerts, controllerTargets } from "@/lib/scope/controller";
import { blinkOn, controllerRole, formatBlock, timeSharePhase, TIME_SHARE_PERIOD_MS } from "@/lib/scope/format";
import { glideFrameMs } from "@/lib/scope/glide";
import {
  nearestPlacement,
  pin,
  placeAt,
  segmentHitsBox,
  segmentsCross,
  solveLabels,
  unpin,
  type LabelConfig,
  type LabelInput,
  type Segment,
  type LabelPlacement,
  type LabelState,
} from "@/lib/scope/labels";
import { plainTags, type PlainTag } from "@/lib/scope/plain-labels";
import { queryRadiusNm } from "@/lib/scope/settings";
import { emergencyAlertId } from "@/lib/scope/ssa";
import {
  isControllerPreset,
  LEADER_DIRECTIONS,
  type DataBlock,
  type LeaderDirection,
  type LngLat,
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
  contains,
  affineFromMap,
  blockBlinks,
  blockColumns,
  charSizePx,
  createScopeRenderer,
  CULL_MARGIN_PX,
  fontSpec,
  labelPriority,
  mercatorX,
  mercatorY,
  offScreen,
  PLAIN_HISTORY_DOTS,
  symbolRadiusPx,
  targetAlertStates,
  TOUCH_HIT_SLOP_PX,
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
  ".scope-west > :not([data-blank]), .scope-ssa-clock, .scope-list, .scope-strip, .scope-key, .scope-credits, [data-scope-chrome]";
const NO_RECTS: readonly Rect[] = [];
/** Clear glass kept round each block when blocks are thinned out. */
const BLOCK_GAP_PX = 3;
/** A block on the glass counts this much more than one off it, so a crowded picture holds still. */
const LETTERED_BONUS = 0.4;
/** Line height over letter size: the console face carries its own room. */
const LINE_RATIO: Record<ScopePresetId, number> = { plain: 1.15, terminal: 1.08, enroute: 1.15 };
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
  /** The scope's airport is a major one. */
  major: boolean;
  /** The airports next door, whose traffic is not this one's. */
  neighbours: readonly NeighbourField[];
  /** What the aircraft whose routes are known are doing here. */
  knownKinds: ReadonlyMap<string, ActivityKind>;
  /** The airport's sea-level pressure in hPa, when its weather report gives one. */
  qnhHpa: number | null;
  /** The plain view draws aircraft doing anything else faint and unlabelled. */
  activityFilter: ActivityKind | null;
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
    /** The plain view's labels, most important first; the renderer finds them room. */
    let tags: readonly PlainTag[] = [];
    /** The app's own face, once loaded, which the plain view is lettered in. */
    let tagFamily: string | null = null;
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
        tags,
        tagFamily,
        runwayEnds: p.runwayEnds,
        chrome: chrome ?? NO_RECTS,
      };
    };

    const renderer = createScopeRenderer(canvas, { scene: scene() });
    let current = scene();

    /* Lettering */

    const loadFont = () => {
      const { fontFamily, preset, settings } = propsRef.current;
      const sizePx = charSizePx(settings.charSize);
      const key = `${fontFamily}|${sizePx}`;
      if (key === fontKey) return;
      fontKey = key;
      const sans = getComputedStyle(document.body).fontFamily;
      const specs = [...new Set([sizePx, 11, 12])].map((size) => fontSpec(size, fontFamily));
      specs.push(fontSpec(13, sans, 500), fontSpec(11, sans));
      void Promise.all(specs.map((spec) => document.fonts.load(spec)))
        .catch(() => undefined)
        .then(() => {
          // A newer size was asked for while this one loaded.
          if (destroyed || fontKey !== key) return;
          font = renderer.measureFont(fontFamily, sizePx, LINE_RATIO[preset]);
          tagFamily = sans;
          needsSolve = true;
          requestFrame();
        });
    };

    /* The sweep: targets and conflict alerts */

    const runSweep = (atMs: number) => {
      const p = propsRef.current;
      const settings = p.settings;
      const everything = buildTargets(table, trailMapRef.current, atMs, {
        centre: centre(),
        // The plain view spaces its trail out as it zooms out, so it keeps more history.
        settings: p.preset === "plain" ? { ...settings, history: PLAIN_HISTORY_DOTS } : settings,
        maxRangeNm: queryRadiusNm(settings.range),
      });
      const conflicts = settings.conflictAlert
        ? detectConflicts(stca, everything, {
            preset: p.preset,
            origin: centre(),
            fieldElevationFt: p.airport.elevationFt ?? 0,
            runwayHeadings: p.airport.runwayHeadings,
          }, atMs)
        : [];
      activities = updateActivities(activityState, everything, fieldContext(), atMs);
      queue = landingQueue(everything, activities);
      const controller = isControllerPreset(p.preset) ? p.preset : null;
      targets = controller
        ? controllerTargets(everything, activities, {
            preset: controller,
            selectedId: p.selectedId,
            qnhHpa: p.qnhHpa,
          })
        : everything;
      alerts = controller ? controllerAlerts(conflicts, activities) : conflicts;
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
    };

    /** The airport as the activity rules need it. */
    const fieldContext = (): ActivityContext => {
      const p = propsRef.current;
      return {
        origin: centre(),
        fieldElevationFt: p.airport.elevationFt ?? 0,
        runwayEnds: p.runwayEnds,
        major: p.major,
        neighbours: p.neighbours,
        known: p.knownKinds,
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

    /** Which aircraft the plain view would name. Where there is room is settled as each frame is drawn. */
    const buildPlain = () => {
      const p = propsRef.current;
      chrome = chromeRects();
      tags = plainTags(targets, {
        activities,
        queue,
        held,
        selectedId: p.selectedId,
        hoverId,
        filter: p.activityFilter,
        shown: renderer.tagged(),
        field: fieldContext(),
      });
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
      tags = [];
      if (p.preset === "plain") {
        if (ready) buildPlain();
      } else if (ready && font && affine && cfg) {
        const { charW, lineH } = font;
        const { width, height } = renderer.size();
        const states = targetAlertStates(alerts, p.ackedAlertIds);
        if (solve || !chrome) chrome = chromeRects();
        const panels = chrome;
        const letter = (t: ScopeTarget, hovered: boolean): DataBlock | null => {
          const activity = activities.get(t.id);
          return formatBlock(t, {
            preset: p.preset,
            selected: t.id === p.selectedId,
            nowMs: now,
            reducedMotion: p.reducedMotion,
            alert: states.get(t.id) ?? "none",
            emergencyAcked: t.emergency
              ? p.ackedAlertIds.has(emergencyAlertId(t.id, t.emergency))
              : false,
            role: controllerRole(activity),
            runway: activity?.runway ?? null,
            hovered,
          });
        };
        const candidate = (t: ScopeTarget, priority?: number): Candidate | null => {
          const selected = t.id === p.selectedId;
          const x = affine.ax * mercatorX(t.lng, p.airport.lng) + affine.bx;
          const y = affine.ay * mercatorY(t.lat) + affine.by;
          if (!selected && offScreen(x, y, width, height, CULL_MARGIN_PX)) return null;
          // Under a list: neither the target nor its block is drawn.
          if (!selected && panels.some((box) => contains(box, x, y, symbolRadiusPx(p.preset)))) return null;
          const block = letter(t, false);
          if (!block) return null;
          const owned = controllerRole(activities.get(t.id)) !== null;
          return { t, block, x, y, priority: priority ?? labelPriority(t, selected, states.has(t.id), owned) };
        };
        const labelInput = ({ t, block, x, y, priority }: Candidate): LabelInput => ({
          id: t.id,
          x,
          y,
          w: blockColumns(block) * charW,
          h: block.lines.length * lineH,
          trackDeg: t.trackDeg,
          priority,
          symbolRadius: symbolRadiusPx(p.preset),
          // Other people's short blocks sit closer in, so the airport's own stand out.
          yields: block.level === "partial" || block.level === "limited",
        });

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
          const inputs = kept.map(labelInput);
          for (const input of inputs) labelInputs.set(input.id, input);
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

        // Under the pointer a shortened or hidden block is written out in
        // full where it hangs, and the solver never hears of it.
        const under = hoverId === null ? undefined : targets.find((t) => t.id === hoverId);
        const whole = under && under.id !== p.selectedId ? letter(under, true) : null;
        if (under && whole) {
          let c = kept.find((k) => k.t.id === under.id);
          if (!c) {
            const x = affine.ax * mercatorX(under.lng, p.airport.lng) + affine.bx;
            const y = affine.ay * mercatorY(under.lat) + affine.by;
            c = { t: under, block: whole, x, y, priority: 0 };
            kept.push(c);
          }
          c.block = whole;
          const at = labelState.get(under.id);
          // Two lines need the full leader to stand clear of the target.
          const len = Math.max(at?.len ?? 0, cfg.leaderLen);
          const place = placeAt(labelInput(c), at?.dir ?? 0, len, cfg);
          placements = new Map(placements).set(under.id, place);
        }
        for (const c of kept) blocks.set(c.t.id, c.block);

        // Where the solver could not keep blocks apart (a busy airport on a
        // small screen), a block that would cover another, a target, a
        // leader or a list, or run off the screen, is left out: its target keeps
        // its symbol and history, and the block shows on hover or
        // selection. Blocks already shown go first, so a crowded picture
        // does not flicker from sweep to sweep.
        const rank = (c: Candidate) =>
          c.priority >= FORCED_PRIORITY || c.t.id === hoverId
            ? 10 + c.priority
            : c.priority + (lettered.has(c.t.id) ? LETTERED_BONUS : 0);
        // Every other target counts as covered glass too, a pixel in from its edge.
        const symbols = targets.flatMap((t) => {
          if (t.filtered && t.id !== p.selectedId) return [];
          const r = symbolRadiusPx(p.preset) - 1;
          const x = affine.ax * mercatorX(t.lng, p.airport.lng) + affine.bx;
          const y = affine.ay * mercatorY(t.lat) + affine.by;
          return [{ id: t.id, x: x - r, y: y - r, w: 2 * r, h: 2 * r }];
        });
        const taken = [...panels];
        const leaders: Segment[] = [];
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
          const leader = {
            x0: c.x + place.leaderStart.x,
            y0: c.y + place.leaderStart.y,
            x1: c.x + place.leaderEnd.x,
            y1: c.y + place.leaderEnd.y,
          };
          const blocked = () =>
            clipped ||
            taken.some((other) => overlaps(other, box) || segmentHitsBox(leader.x0, leader.y0, leader.x1, leader.y1, other)) ||
            symbols.some(
              (other) =>
                other.id !== c.t.id &&
                (overlaps(other, box) || segmentHitsBox(leader.x0, leader.y0, leader.x1, leader.y1, other)),
            ) ||
            leaders.some(
              (other) =>
                segmentHitsBox(other.x0, other.y0, other.x1, other.y1, box) || segmentsCross(leader, other),
            );
          if (rank(c) < 10 && blocked()) {
            blocks.delete(c.t.id);
            continue;
          }
          taken.push(box);
          leaders.push(leader);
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
        order = [...kept]
          .sort((a, b) => rank(a) - rank(b) || (a.t.id < b.t.id ? 1 : -1))
          .map(({ t }) => t.id)
          .filter((id) => shown.has(id));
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
    };

    /** Whether the plain view needs frames between sweeps: marks gliding fast enough to see. */
    const animating = (): boolean => {
      const p = propsRef.current;
      return p.preset === "plain" && !p.reducedMotion && renderer.motion() > 0;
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
        if (animating()) frameMs = glideFrameMs(renderer.motion());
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

    // Labels keep off the controls, which come, go and slide in between sweeps.
    const chromeMoved = () => {
      if (propsRef.current.preset !== "plain") return;
      needsSolve = true;
      requestFrame();
    };
    const chromeObserver = new MutationObserver(chromeMoved);
    chromeObserver.observe(host, { childList: true, subtree: true });
    host.addEventListener("animationend", chromeMoved);
    host.addEventListener("transitionend", chromeMoved);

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
        tags = [];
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
        chromeObserver.disconnect();
        host.removeEventListener("animationend", chromeMoved);
        host.removeEventListener("transitionend", chromeMoved);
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
  const { knownKinds } = props;
  useEffect(() => {
    engineRef.current?.resweep();
  }, [settings.altFilter, settings.history, settings.range, settings.conflictAlert, preset, airport, knownKinds]);

  // What only changes how they are lettered and drawn.
  const { runwayEnds, activityFilter } = props;
  useEffect(() => {
    engineRef.current?.invalidate();
  }, [map, preset, settings, palette, selectedId, rbl, ackedAlertIds, fontFamily, reducedMotion, activityFilter, runwayEnds]);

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
