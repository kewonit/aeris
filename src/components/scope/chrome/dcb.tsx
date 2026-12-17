"use client";

// Scope lettering is typed in capitals, as real consoles are; no class does it.

import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import {
  DCB_BUTTONS,
  altFilterText,
  altFilterValue,
  dcbButtonOrder,
  dcbButtonVisible,
  isAuxButton,
  isMainButton,
  leaderValue,
  modeValue,
  onOff,
  rblValue,
  spinnerStep,
  spinnerView,
  type DcbButtonKey,
  type DcbLayout,
  type SpinMove,
  type SpinnerId,
} from "@/lib/scope/dcb";
import type { ScopeMapToggles, ScopePresetId, ScopeSettings } from "@/lib/scope/types";

export type DcbMenu = "maps" | "brite" | "ldr" | "char" | "altfil" | "rbl" | "more";
export type DcbPanel = "site" | "comm" | "help";

export type DcbProps = {
  preset: ScopePresetId;
  settings: ScopeSettings;
  siteIata: string;
  backHref: string;
  airspaceAvailable: boolean;
  /** Whether the video map has fixes, navaids and airways around this airport. */
  availability: { fix: boolean; nav: boolean; awy: boolean };
  offCentre: boolean;
  rbl: { count: number; armed: boolean };
  /** label e.g. "OFF", "APP", "TWR", "NA". */
  comm: { label: string; available: boolean };
  menu: DcbMenu | null;
  onMenu: (menu: DcbMenu | null) => void;
  panel: DcbPanel | null;
  onPanel: (panel: DcbPanel | null) => void;
  onUpdate: <K extends keyof ScopeSettings>(key: K, value: ScopeSettings[K]) => void;
  onPreset: (preset: ScopePresetId) => void;
  /** Back to the plain view, from either controller look. */
  onPlainView: () => void;
  onRecentre: () => void;
  onRblArm: () => void;
  onRblClear: () => void;
};

/* ── Screen width ─────────────────────────────────────────────────────── */

// Tailwind's sm and xl, so the bar's classes and its keyboard agree.
const SM = "(min-width: 40rem)";
const XL = "(min-width: 80rem)";

function subscribeLayout(onChange: () => void): () => void {
  const queries = [window.matchMedia(SM), window.matchMedia(XL)];
  for (const query of queries) query.addEventListener("change", onChange);
  return () => {
    for (const query of queries) query.removeEventListener("change", onChange);
  };
}

function readLayout(): DcbLayout {
  if (window.matchMedia(XL).matches) return "wide";
  return window.matchMedia(SM).matches ? "medium" : "phone";
}

/* The server draws the whole bar; CSS hides what a narrower screen drops
   until the browser knows its width. */
function serverLayout(): DcbLayout {
  return "wide";
}

/* ── Constants ────────────────────────────────────────────────────────── */

/** A mouse wheel notch, or this much trackpad travel, is one step. */
const WHEEL_STEP_PX = 40;

const SPINNER_KEYS: Partial<Record<DcbButtonKey, SpinnerId>> = {
  range: "range",
  rr: "rr",
  history: "history",
  ptl: "ptl",
  jring: "jring",
};

/** The button each menu opens from, for focus to go back to. */
const MENU_BUTTON: Record<DcbMenu, DcbButtonKey> = {
  maps: "maps",
  brite: "brite",
  ldr: "ldr",
  char: "char",
  altfil: "altfil",
  rbl: "rbl",
  more: "menu",
};

const MENU_TITLE: Record<DcbMenu, string> = {
  maps: "MAPS",
  brite: "BRIGHT",
  ldr: "LABELS",
  char: "TEXT SIZE",
  altfil: "ALTITUDE",
  rbl: "MEASURE",
  more: "MENU",
};

const MENU_NAME: Record<DcbMenu, string> = {
  maps: "Maps",
  brite: "Brightness",
  ldr: "Where labels sit",
  char: "Text size",
  altfil: "Altitudes shown",
  rbl: "Measure distance",
  more: "All controls",
};

const MENU_SPINNERS: Partial<Record<DcbMenu, readonly SpinnerId[]>> = {
  brite: ["briteMap", "briteData", "briteWx"],
  ldr: ["ldrDir", "ldrLen"],
  char: ["charData", "charList"],
  altfil: ["altLo", "altHi"],
};

const MAP_TOGGLES: readonly { key: keyof ScopeMapToggles; label: string; title: string }[] = [
  { key: "geo", label: "COAST", title: "Coastlines, lakes and borders" },
  { key: "rwy", label: "RUNWAYS", title: "Runways and extended centrelines" },
  { key: "fix", label: "FIXES", title: "Waypoints: named points aircraft fly between" },
  { key: "nav", label: "BEACONS", title: "VOR, DME and NDB radio beacons" },
  { key: "awy", label: "AIRWAYS", title: "Airways: the routes between waypoints" },
  { key: "airspace", label: "AIRSPACE", title: "Airspace outlines" },
  { key: "labels", label: "NAMES", title: "Names beside waypoints, beacons and airports" },
];

const SPINNER_TITLE: Record<SpinnerId, string> = {
  range: "Range: wheel, arrows or − and +",
  rr: "Rings round the airport, in nautical miles",
  history: "Dots where each aircraft has been",
  ptl: "A line to where each aircraft will be, in minutes",
  jring: "A ring round the selected aircraft, in nautical miles",
  briteMap: "Map brightness",
  briteData: "Data block brightness",
  briteWx: "Weather brightness",
  ldrDir: "Which side of the aircraft labels sit",
  ldrLen: "How far labels sit from the aircraft",
  charData: "Label text size",
  charList: "Status text size",
  altLo: "Hide aircraft below this, in hundreds of feet (Shift for single steps)",
  altHi: "Hide aircraft above this, in hundreds of feet (Shift for single steps)",
};

/** Bar position, per width and shift, as classes so it holds before the browser measures. */
function visibility(key: DcbButtonKey, shifted: boolean, spinner: boolean): string {
  if (key === "help") return "hidden sm:flex";
  if (key === "shift") return "hidden sm:flex xl:hidden";
  if (key === "menu") return "sm:hidden";
  if (key === "range") return shifted ? "sm:hidden xl:contents" : "";
  if (isMainButton(key)) {
    if (spinner) return shifted ? "hidden xl:contents" : "hidden sm:contents";
    return shifted ? "hidden xl:flex" : "hidden sm:flex";
  }
  if (isAuxButton(key)) {
    if (spinner) return shifted ? "hidden sm:contents" : "hidden xl:contents";
    return shifted ? "hidden sm:flex" : "hidden xl:flex";
  }
  return "";
}

/** The bar's buttons that can take focus with the arrow keys, as laid out now. */
function shownItems(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>("[data-dcb-item]")).filter(
    (el) => el.getClientRects().length > 0,
  );
}

/* ── Buttons ──────────────────────────────────────────────────────────── */

type ButtonProps = ComponentProps<"button"> & {
  label: ReactNode;
  value?: string;
  /** The value line repeats a state the button already states (ON with aria-pressed). */
  quietValue?: boolean;
  "data-dcb-item"?: string;
  "data-dcb-key"?: string;
  "data-lit"?: "true";
};

/**
 * A control's spoken name starts with the words on it, so a voice command
 * that reads the button ("tap RINGS") finds it (WCAG 2.5.3).
 */
function nameWithLabel(label: string, name: string): string {
  return name.toLowerCase().includes(label.toLowerCase()) ? name : `${label}, ${name}`;
}

function DcbButton({ label, value, quietValue, className = "", ...props }: ButtonProps) {
  return (
    <button type="button" {...props} className={`scope-dcb-btn ${className}`}>
      <span className="scope-dcb-label">{label}</span>
      {value ? (
        <span className="scope-dcb-value" aria-hidden={quietValue || undefined}>
          {value}
        </span>
      ) : null}
    </button>
  );
}

type ItemProps = {
  tabIndex?: number;
  onFocus?: () => void;
  "data-dcb-item"?: string;
  "data-dcb-key"?: string;
};

function Spinner({
  id,
  wrapKey,
  settings,
  preset,
  armed,
  steps,
  className = "",
  item,
  onArm,
  onStep,
}: {
  id: SpinnerId;
  /** Marks the spinner and its steppers, so a press on them keeps it armed. */
  wrapKey: string;
  settings: ScopeSettings;
  preset: ScopePresetId;
  armed: boolean;
  /** Draw − and + beside it while armed (shown on touch screens only). */
  steps: boolean;
  className?: string;
  item?: ItemProps;
  onArm: (armed: boolean) => void;
  onStep: (move: SpinMove) => void;
}) {
  const view = spinnerView(id, settings, preset);

  // Armed, the arrows, Page keys and Home/End step it, as a STARS spinner
  // captures the trackball. Up and Down step it either way, as any
  // spinbutton does; Left and Right otherwise move along the bar.
  const onKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    const fine = event.shiftKey;
    let move: SpinMove | null = null;
    switch (event.key) {
      case "ArrowUp":
        move = { dir: 1, fine };
        break;
      case "ArrowDown":
        move = { dir: -1, fine };
        break;
      case "ArrowRight":
        if (!armed) return;
        move = { dir: 1, fine };
        break;
      case "ArrowLeft":
        if (!armed) return;
        move = { dir: -1, fine };
        break;
      case "PageUp":
        if (!armed) return;
        move = { dir: 1, times: 5 };
        break;
      case "PageDown":
        if (!armed) return;
        move = { dir: -1, times: 5 };
        break;
      case "Home":
        if (!armed) return;
        move = { to: "min" };
        break;
      case "End":
        if (!armed) return;
        move = { to: "max" };
        break;
      case "Enter":
      case "Escape":
        if (!armed) return;
        onArm(false);
        break;
      default:
        return;
    }
    // The page's own keys (range, pan, back out) must not see this one.
    event.preventDefault();
    event.stopPropagation();
    if (move) onStep(move);
  };

  return (
    <span className={`scope-dcb-spin ${className}`} data-spin-wrap={wrapKey}>
      <button
        type="button"
        role="spinbutton"
        className="scope-dcb-btn"
        aria-label={nameWithLabel(view.label, view.name)}
        aria-valuenow={view.now}
        aria-valuemin={view.min}
        aria-valuemax={view.max}
        aria-valuetext={view.valueText}
        title={SPINNER_TITLE[id]}
        data-spin={id}
        data-armed={armed ? "true" : undefined}
        onClick={() => onArm(!armed)}
        onKeyDown={onKeyDown}
        onBlur={(event) => {
          const to = event.relatedTarget;
          if (armed && to && !event.currentTarget.parentElement?.contains(to)) onArm(false);
        }}
        {...item}
      >
        <span className="scope-dcb-label">{view.label}</span>
        <span className="scope-dcb-value">{view.value}</span>
      </button>
      {steps && armed ? (
        <>
          <button
            type="button"
            tabIndex={-1}
            className="scope-dcb-btn scope-dcb-step"
            aria-label={`${view.name} down`}
            onClick={() => onStep({ dir: -1 })}
          >
            −
          </button>
          <button
            type="button"
            tabIndex={-1}
            className="scope-dcb-btn scope-dcb-step"
            aria-label={`${view.name} up`}
            onClick={() => onStep({ dir: 1 })}
          >
            +
          </button>
        </>
      ) : null}
    </span>
  );
}

/* ── The bar ──────────────────────────────────────────────────────────── */

type Where = "bar" | "grid";

/**
 * The Display Control Bar: STARS's row of two-line buttons across the top
 * of the glass, label over value. Spinners arm with a click and step with
 * the wheel, the arrow keys or, on a touch screen, − and +. Menus open a
 * row underneath; on a phone everything moves into a MENU sheet.
 */
export function Dcb(props: DcbProps) {
  const {
    preset,
    settings,
    siteIata,
    backHref,
    airspaceAvailable,
    availability,
    offCentre,
    rbl,
    comm,
    menu,
    onMenu,
    panel,
    onPanel,
    onUpdate,
    onPreset,
    onPlainView,
    onRecentre,
    onRblArm,
    onRblClear,
  } = props;

  const rootRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const subRef = useRef<HTMLDivElement>(null);
  const focusSubRef = useRef(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const subId = useId();
  const layout = useSyncExternalStore(subscribeLayout, readLayout, serverLayout);
  const [shiftedState, setShifted] = useState(false);
  const shifted = shiftedState && layout === "medium";
  const [focusKey, setFocusKey] = useState<DcbButtonKey>("back");
  const rovingKey = dcbButtonVisible(focusKey, layout, shifted) ? focusKey : "back";
  // An armed spinner belongs to where it was armed: the bar, a menu, or
  // the phone sheet. Closing that menu disarms it without an effect.
  const [armedAt, setArmedAt] = useState<{ id: SpinnerId; scope: string } | null>(null);
  const armed =
    armedAt && (armedAt.scope === "bar" || armedAt.scope === menu) ? armedAt : null;
  const armedKey = armed ? `${armed.scope}:${armed.id}` : null;
  const sheet = layout === "phone" && menu !== null;

  const step = (id: SpinnerId, move: SpinMove) => {
    const update = spinnerStep(id, settings, preset, move);
    if (update) onUpdate(update.key, update.value);
  };

  const arm = (id: SpinnerId, scope: string, on: boolean) => {
    setArmedAt(on ? { id, scope } : null);
  };

  // A press anywhere but the armed spinner lets it go, as STARS releases
  // the trackball.
  useEffect(() => {
    if (!armedKey) return;
    const onDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(`[data-spin-wrap="${armedKey}"]`)) return;
      setArmedAt(null);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [armedKey]);

  // The wheel over a spinner steps it. A native listener, because React's
  // is passive and could not stop the page from scrolling or zooming.
  const wheelStep = useEffectEvent((id: SpinnerId, dir: 1 | -1, fine: boolean) => {
    step(id, { dir, fine });
  });
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let travel = 0;
    let last: string | null = null;
    const onWheel = (event: WheelEvent) => {
      const target =
        event.target instanceof Element ? event.target.closest<HTMLElement>("[data-spin]") : null;
      const id = target?.dataset.spin as SpinnerId | undefined;
      if (!id) return;
      event.preventDefault();
      // Some browsers turn a shifted wheel sideways.
      const raw = event.deltaY !== 0 ? event.deltaY : event.deltaX;
      const px = event.deltaMode === 1 ? raw * 16 : event.deltaMode === 2 ? raw * 400 : raw;
      if (id !== last) {
        travel = 0;
        last = id;
      }
      travel += px;
      if (Math.abs(travel) < WHEEL_STEP_PX) return;
      const dir = travel < 0 ? 1 : -1;
      travel = 0;
      wheelStep(id, dir, event.shiftKey);
    };
    root.addEventListener("wheel", onWheel, { passive: false });
    return () => root.removeEventListener("wheel", onWheel);
  }, []);

  // A menu opened from the keyboard takes focus to its first control.
  useEffect(() => {
    if (!focusSubRef.current || menu === null) return;
    focusSubRef.current = false;
    subRef.current?.querySelector<HTMLElement>("button, a")?.focus();
  }, [menu, sheet]);

  const focusButton = (key: DcbButtonKey) => {
    barRef.current?.querySelector<HTMLElement>(`[data-dcb-key="${key}"]`)?.focus();
  };

  const toggleMenu = (next: DcbMenu, event: ReactMouseEvent) => {
    if (menu === next) {
      onMenu(null);
      return;
    }
    // A click from Enter or Space has no pointer detail; the phone's
    // sheet covers the screen, so focus always moves into it.
    if (event.detail === 0 || sheet) focusSubRef.current = true;
    if (panel && panel !== "help") onPanel(null);
    onMenu(next);
  };

  const closeMenu = () => {
    if (!menu) return;
    // On a phone the menu's own button is in the sheet, which is closing.
    const key = sheet ? "menu" : MENU_BUTTON[menu];
    onMenu(null);
    focusButton(key);
  };

  const togglePanel = (next: DcbPanel) => {
    if (panel === next) {
      onPanel(null);
      return;
    }
    if (menu) {
      // The sheet's button is about to go; the panel returns focus to MENU.
      if (sheet) focusButton("menu");
      onMenu(null);
    }
    onPanel(next);
  };

  /* ── Keyboard along the bar ─────────────────────────────────────── */

  const moveFocus = (event: ReactKeyboardEvent, items: HTMLElement[]) => {
    if (items.length === 0) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    const n = items.length;
    let to: number;
    if (event.key === "ArrowRight") to = (at + 1) % n;
    else if (event.key === "ArrowLeft") to = (at - 1 + n) % n;
    else if (event.key === "Home") to = 0;
    else if (event.key === "End") to = n - 1;
    else return;
    event.preventDefault();
    event.stopPropagation();
    items[to].focus();
  };

  const onBarKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    moveFocus(event, shownItems(barRef.current));
  };

  const onSubKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (sheet && menu !== "more") onMenu("more");
      else closeMenu();
      return;
    }
    const container = subRef.current;
    const items = container
      ? Array.from(container.querySelectorAll<HTMLElement>("button:not([tabindex='-1']), a"))
      : [];
    moveFocus(event, items);
  };

  /* ── One button, in the bar or the phone grid ───────────────────── */

  const renderKey = (key: DcbButtonKey, where: Where): ReactNode => {
    const bar = where === "bar";
    const spinnerId = SPINNER_KEYS[key];
    const item: ItemProps = bar
      ? {
          tabIndex: key === rovingKey ? 0 : -1,
          onFocus: () => setFocusKey(key),
          "data-dcb-item": "",
          "data-dcb-key": key,
        }
      : {};
    const className = bar ? visibility(key, shifted, spinnerId !== undefined) : "";
    // In the sheet a panel or a recentre takes the user back to the scope.
    const leaveSheet = () => {
      if (!bar) onMenu(null);
    };

    if (spinnerId) {
      const scope = bar ? "bar" : "more";
      return (
        <Spinner
          key={key}
          id={spinnerId}
          wrapKey={`${scope}:${spinnerId}`}
          settings={settings}
          preset={preset}
          armed={armed?.id === spinnerId && armed.scope === scope}
          steps={bar}
          className={className}
          item={item}
          onArm={(on) => arm(spinnerId, scope, on)}
          onStep={(move) => step(spinnerId, move)}
        />
      );
    }

    const menuButton = (m: DcbMenu, label: string, value?: string, title?: string) => (
      <DcbButton
        key={key}
        label={label}
        value={value}
        title={title}
        aria-expanded={bar ? menu === m : false}
        aria-controls={bar && menu === m ? subId : undefined}
        className={className}
        onClick={(event) => toggleMenu(m, event)}
        {...item}
      />
    );

    switch (key) {
      case "back":
        return bar ? (
          <Link
            key={key}
            href={backHref}
            className="scope-dcb-btn"
            data-tone="neutral"
            aria-label="Back to the Aeris map"
            {...item}
          >
            <span className="scope-dcb-label">
              ‹<span className="hidden sm:inline"> AERIS</span>
            </span>
          </Link>
        ) : null;
      case "plain":
        // Always in the bar, so the MENU sheet does not repeat it.
        return bar ? (
          <DcbButton
            key={key}
            label="PLAIN"
            title="Back to the plain view"
            data-tone="neutral"
            onClick={onPlainView}
            {...item}
          />
        ) : null;
      case "offcntr":
        return (
          <DcbButton
            key={key}
            label="CENTRE"
            title={offCentre ? "Recentre on the airport (Home)" : "Centred on the airport"}
            aria-label="CENTRE: recentre on the airport"
            aria-disabled={offCentre ? undefined : true}
            data-lit={offCentre ? "true" : undefined}
            className={className}
            onClick={() => {
              if (!offCentre) return;
              onRecentre();
              leaveSheet();
            }}
            {...item}
          />
        );
      case "maps":
        return menuButton("maps", "MAPS", undefined, "Maps");
      case "wx":
        return (
          <DcbButton
            key={key}
            label="WEATHER"
            value={onOff(settings.wx)}
            quietValue
            title="Weather radar"
            aria-pressed={settings.wx}
            className={className}
            onClick={() => onUpdate("wx", !settings.wx)}
            {...item}
          />
        );
      case "brite":
        return menuButton("brite", "BRIGHT", undefined, "Brightness");
      case "ldr":
        return menuButton("ldr", "LABELS", leaderValue(settings), "Where labels sit beside each aircraft");
      case "char":
        return menuButton("char", "TEXT", "SIZE", "Text size");
      case "mode":
        return (
          <DcbButton
            key={key}
            label="STYLE"
            value={modeValue(preset)}
            title="A US approach scope (STARS) or a European en-route one"
            aria-label={`Style, ${preset === "terminal" ? "US approach" : "European en route"}`}
            className={className}
            onClick={() => onPreset(preset === "terminal" ? "enroute" : "terminal")}
            {...item}
          />
        );
      case "site":
        return (
          <DcbButton
            key={key}
            label="AIRPORT"
            value={siteIata}
            title="Change airport (/)"
            aria-label={`Airport, ${siteIata}`}
            aria-haspopup="dialog"
            aria-expanded={panel === "site"}
            className={className}
            onClick={() => {
              togglePanel("site");
            }}
            {...item}
          />
        );
      case "altfil":
        return menuButton("altfil", "ALTITUDE", altFilterValue(settings.altFilter), altFilterText(settings.altFilter));
      case "rbl":
        return (
          <DcbButton
            key={key}
            label="MEASURE"
            value={rblValue(rbl)}
            title="Measure distance and bearing between two points (*)"
            aria-expanded={bar ? menu === "rbl" : false}
            aria-controls={bar && menu === "rbl" ? subId : undefined}
            data-lit={rbl.armed ? "true" : undefined}
            className={className}
            onClick={(event) => toggleMenu("rbl", event)}
            {...item}
          />
        );
      case "ca":
        return (
          <DcbButton
            key={key}
            label="CONFLICT"
            value={onOff(settings.conflictAlert)}
            quietValue
            title="Warn when two aircraft look set to pass close"
            aria-pressed={settings.conflictAlert}
            className={className}
            onClick={() => onUpdate("conflictAlert", !settings.conflictAlert)}
            {...item}
          />
        );
      case "comm":
        return (
          <DcbButton
            key={key}
            label="RADIO"
            value={comm.label}
            title={comm.available ? "Live radio (Space)" : "No live audio near this airport"}
            aria-label={`Radio, ${comm.label}`}
            aria-haspopup="dialog"
            aria-expanded={panel === "comm"}
            aria-disabled={comm.available ? undefined : true}
            className={className}
            onClick={() => {
              if (comm.available) togglePanel("comm");
            }}
            {...item}
          />
        );
      case "help":
        return (
          <DcbButton
            key={key}
            label="HELP"
            title="How to read the scope (?)"
            aria-haspopup="dialog"
            aria-expanded={panel === "help"}
            className={className}
            onClick={() => togglePanel("help")}
            {...item}
          />
        );
      case "shift":
        return bar ? (
          <DcbButton
            key={key}
            label="MORE"
            title="Swap in the other controls"
            aria-pressed={shiftedState}
            className={className}
            onClick={() => setShifted((s) => !s)}
            {...item}
          />
        ) : null;
      case "menu":
        return bar ? (
          <DcbButton
            key={key}
            label="MENU"
            title="Every control"
            aria-haspopup="dialog"
            aria-expanded={sheet}
            className={className}
            onClick={() => {
              if (menu !== null) {
                onMenu(null);
                return;
              }
              // The sheet covers the screen: focus always moves into it.
              focusSubRef.current = true;
              if (panel && panel !== "help") onPanel(null);
              onMenu("more");
            }}
            {...item}
          />
        ) : null;
      default:
        return null;
    }
  };

  /* ── A menu's controls, in the row under the bar or the sheet ───── */

  const renderMenu = (m: Exclude<DcbMenu, "more">, inSheet: boolean): ReactNode[] => {
    const nodes: ReactNode[] = [];
    if (m === "maps") {
      for (const toggle of MAP_TOGGLES) {
        const reason =
          toggle.key === "fix" && !availability.fix
            ? "No fixes here: US data only"
            : toggle.key === "nav" && !availability.nav
              ? "No navaids here"
              : toggle.key === "awy" && !availability.awy
                ? "No airways here: US data only"
                : toggle.key === "airspace" && !airspaceAvailable
                  ? "Airspace needs an OpenAIP key on this server"
                  : null;
        const on = settings.maps[toggle.key] && reason === null;
        nodes.push(
          <DcbButton
            key={toggle.key}
            label={toggle.label}
            value={onOff(on)}
            quietValue
            title={reason ?? toggle.title}
            aria-pressed={on}
            aria-disabled={reason ? true : undefined}
            onClick={() => {
              if (reason) return;
              onUpdate("maps", { ...settings.maps, [toggle.key]: !settings.maps[toggle.key] });
            }}
          />,
        );
      }
    }

    for (const id of MENU_SPINNERS[m] ?? []) {
      nodes.push(
        <Spinner
          key={id}
          id={id}
          wrapKey={`${m}:${id}`}
          settings={settings}
          preset={preset}
          armed={armed?.id === id && armed.scope === m}
          steps={!inSheet}
          onArm={(on) => arm(id, m, on)}
          onStep={(move) => step(id, move)}
        />,
      );
    }

    if (m === "altfil") {
      const all = settings.altFilter.lo === 0 && settings.altFilter.hi === 999;
      nodes.push(
        <DcbButton
          key="all"
          label="ALL"
          title="Every altitude"
          data-lit={all ? "true" : undefined}
          onClick={() => onUpdate("altFilter", { lo: 0, hi: 999 })}
        />,
      );
    }

    if (m === "rbl") {
      const empty = rbl.count === 0 && !rbl.armed;
      nodes.push(
        <DcbButton
          key="new"
          label="NEW"
          value={rbl.armed ? "ARMED" : undefined}
          title="Draw a line: pick two aircraft or points"
          data-lit={rbl.armed ? "true" : undefined}
          onClick={() => {
            onRblArm();
            // On a phone the map is under the sheet; go back to it.
            if (inSheet) onMenu(null);
          }}
        />,
        <DcbButton
          key="clear"
          label="CLEAR"
          value={rbl.count > 0 ? String(rbl.count) : undefined}
          title="Remove every line"
          aria-disabled={empty ? true : undefined}
          onClick={() => {
            if (!empty) onRblClear();
          }}
        />,
      );
    }

    if (!inSheet) {
      nodes.push(<DcbButton key="done" label="DONE" onClick={closeMenu} />);
    }
    return nodes;
  };

  /* ── The phone's MENU sheet ─────────────────────────────────────── */

  // A modal: Tab stays inside the sheet, which covers everything behind it.
  const onSheetKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") {
      onSubKey(event);
      return;
    }
    const root = sheetRef.current;
    if (!root) return;
    const focusable = Array.from(
      root.querySelectorAll<HTMLElement>(
        "a[href]:not([tabindex='-1']), button:not([tabindex='-1']):not([disabled]), [tabindex]:not([tabindex='-1'])",
      ),
    ).filter((el) => el.offsetParent !== null);
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !root.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !root.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  };

  const renderSheet = (): ReactNode => {
    if (!sheet || menu === null) return null;
    const armedHere = armed && armed.scope === menu ? armed : null;
    const view = armedHere ? spinnerView(armedHere.id, settings, preset) : null;
    return (
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label={MENU_NAME[menu]}
        className="scope-sheet fixed inset-0 z-50 flex flex-col"
        onKeyDown={onSheetKey}
      >
        <div className="scope-dcb scope-dcb-bar-row shrink-0">
          {menu !== "more" ? (
            <DcbButton label="BACK" aria-label="Back to all controls" onClick={() => onMenu("more")} />
          ) : null}
          <h2 className="scope-strong flex flex-[2] items-center justify-center text-caption">
            {MENU_TITLE[menu]}
          </h2>
          <DcbButton label="CLOSE" aria-label="Close the menu" onClick={closeMenu} />
        </div>
        <div
          ref={subRef}
          id={subId}
          role="group"
          aria-label={MENU_NAME[menu]}
          className="scope-dcb-grid min-h-0 flex-1 overflow-y-auto"
        >
          {menu === "more"
            ? DCB_BUTTONS.map((key) => renderKey(key, "grid"))
            : renderMenu(menu, true)}
        </div>
        {armedHere && view ? (
          <div className="scope-dcb scope-dcb-bar-row shrink-0" data-spin-wrap={armedKey ?? undefined}>
            <p className="flex flex-[2] items-center justify-center gap-2 text-caption" aria-hidden="true">
              <span>{view.label}</span>
              <span className="scope-fg-highlight">{view.value}</span>
            </p>
            <DcbButton
              label="−"
              aria-label={`${view.name} down`}
              onClick={() => step(armedHere.id, { dir: -1 })}
            />
            <DcbButton
              label="+"
              aria-label={`${view.name} up`}
              onClick={() => step(armedHere.id, { dir: 1 })}
            />
            <DcbButton label="DONE" onClick={() => setArmedAt(null)} />
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div ref={rootRef} className="relative z-30 shrink-0 text-micro">
      <div
        ref={barRef}
        role="toolbar"
        aria-label="Scope controls"
        className="scope-dcb"
        onKeyDown={onBarKey}
      >
        {dcbButtonOrder(shifted).map((key) => renderKey(key, "bar"))}
      </div>
      {menu !== null && menu !== "more" && !sheet ? (
        <div
          ref={subRef}
          id={subId}
          role="group"
          aria-label={MENU_NAME[menu]}
          className="scope-dcb-sub absolute inset-x-0 top-full"
          onKeyDown={onSubKey}
        >
          {renderMenu(menu, false)}
        </div>
      ) : null}
      {renderSheet()}
    </div>
  );
}
