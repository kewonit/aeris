"use client";

import {
  Fragment,
  useCallback,
  useRef,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { motion } from "motion/react";
import { chromeIn } from "@/lib/motion";
import {
  Plus,
  Minus,
  ChevronsUp,
  ChevronsDown,
  RotateCw,
  RotateCcw,
  Locate,
  Maximize,
  Minimize,
} from "lucide-react";
import { Tooltip, TooltipProvider } from "@/components/ui/tooltip";

type CameraActionType = "zoom" | "pitch" | "bearing";

function dispatchCameraStart(type: CameraActionType, direction: number) {
  window.dispatchEvent(
    new CustomEvent("aeris:camera-start", { detail: { type, direction } }),
  );
}

function dispatchCameraStop(type: CameraActionType) {
  window.dispatchEvent(
    new CustomEvent("aeris:camera-stop", { detail: { type } }),
  );
}

function useCameraAction(type: CameraActionType, direction: number) {
  const activeRef = useRef(false);

  const start = useCallback(() => {
    if (activeRef.current) return;
    activeRef.current = true;
    dispatchCameraStart(type, direction);
  }, [type, direction]);

  const stop = useCallback(() => {
    if (!activeRef.current) return;
    activeRef.current = false;
    dispatchCameraStop(type);
  }, [type]);

  useEffect(
    () => () => {
      if (activeRef.current) dispatchCameraStop(type);
    },
    [type],
  );

  return { onPointerDown: start, onPointerUp: stop, onPointerLeave: stop };
}

function ControlButton({
  type,
  direction,
  label,
  hint,
  children,
}: {
  type: CameraActionType;
  direction: number;
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  const handlers = useCameraAction(type, direction);

  return (
    <Tooltip label={label} hint={hint} side="left">
      <button
        type="button"
        className="aeris-press flex h-8 w-8 items-center justify-center select-none text-subtle hover:text-foreground"
        aria-label={label}
        onPointerDown={handlers.onPointerDown}
        onPointerUp={handlers.onPointerUp}
        onPointerLeave={handlers.onPointerLeave}
        onContextMenu={(e) => e.preventDefault()}
      >
        {children}
      </button>
    </Tooltip>
  );
}

function Divider() {
  return (
    <div
      className="mx-auto h-px w-4 bg-card"
    />
  );
}

export function shouldRenderFullscreenToggle(
  mounted: boolean,
  supported: boolean,
) {
  return mounted && supported;
}

function subscribeFullscreen(onStoreChange: () => void) {
  if (typeof document === "undefined") return () => {};
  document.addEventListener("fullscreenchange", onStoreChange);
  return () => document.removeEventListener("fullscreenchange", onStoreChange);
}

function subscribeNoop() {
  return () => {};
}

function getClientMountedSnapshot() {
  return true;
}

function getServerFullscreenSnapshot() {
  return false;
}

function getFullscreenSnapshot() {
  return typeof document !== "undefined" && !!document.fullscreenElement;
}

function getFullscreenSupportedSnapshot() {
  return typeof document !== "undefined" && !!document.fullscreenEnabled;
}

/** One-off action button (no continuous press). */
function ActionButton({
  label,
  hint,
  onClick,
  children,
}: {
  label: string;
  hint?: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip label={label} hint={hint} side="left">
      <button
        type="button"
        className="aeris-press flex h-8 w-8 items-center justify-center select-none text-subtle hover:text-foreground"
        aria-label={label}
        onClick={onClick}
        onContextMenu={(e) => e.preventDefault()}
      >
        {children}
      </button>
    </Tooltip>
  );
}

function useGeolocation() {
  const [locating, setLocating] = useState(false);

  const flyToMe = useCallback(() => {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        window.dispatchEvent(
          new CustomEvent("aeris:geolocate", {
            detail: {
              coordinates: [pos.coords.longitude, pos.coords.latitude] as [
                number,
                number,
              ],
            },
          }),
        );
      },
      () => {
        setLocating(false);
      },
      { timeout: 10_000, maximumAge: 300_000 },
    );
  }, []);

  return { flyToMe, locating };
}

function useFullscreen() {
  const mounted = useSyncExternalStore(
    subscribeNoop,
    getClientMountedSnapshot,
    getServerFullscreenSnapshot,
  );
  const isFullscreen = useSyncExternalStore(
    subscribeFullscreen,
    getFullscreenSnapshot,
    getServerFullscreenSnapshot,
  );
  const supported = useSyncExternalStore(
    subscribeFullscreen,
    getFullscreenSupportedSnapshot,
    getServerFullscreenSnapshot,
  );

  const toggle = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  }, []);

  return { isFullscreen, toggle, supported, mounted };
}

export type CameraControlGroup = "zoom" | "pitch" | "bearing" | "place";

const ALL_GROUPS: readonly CameraControlGroup[] = ["zoom", "pitch", "bearing", "place"];

/** Groups hidden on a screen too short for the whole column. */
const TWO_FINGER_GROUPS: ReadonlySet<CameraControlGroup> = new Set(["pitch", "bearing"]);

function GroupDivider() {
  return <div className="mx-auto my-0.5 h-px w-6 bg-border" />;
}

/** The map's camera buttons. Pages can show only some `groups`, in the usual order. */
export function CameraControls({
  groups = ALL_GROUPS,
}: {
  groups?: readonly CameraControlGroup[];
} = {}) {
  const { flyToMe, locating } = useGeolocation();
  const {
    isFullscreen,
    toggle: toggleFullscreen,
    supported: fsSupported,
    mounted,
  } = useFullscreen();

  const sections: Record<CameraControlGroup, React.ReactNode> = {
    zoom: (
      <>
        <ControlButton type="zoom" direction={1} label="Zoom in">
          <Plus className="h-3.5 w-3.5" />
        </ControlButton>
        <Divider />
        <ControlButton type="zoom" direction={-1} label="Zoom out">
          <Minus className="h-3.5 w-3.5" />
        </ControlButton>
      </>
    ),
    pitch: (
      <>
        <ControlButton type="pitch" direction={-1} label="Tilt up" hint="Flatter view">
          <ChevronsUp className="h-3.5 w-3.5" />
        </ControlButton>
        <Divider />
        <ControlButton type="pitch" direction={1} label="Tilt down" hint="More 3D">
          <ChevronsDown className="h-3.5 w-3.5" />
        </ControlButton>
      </>
    ),
    bearing: (
      <>
        <ControlButton type="bearing" direction={-1} label="Rotate clockwise">
          <RotateCw className="h-3.5 w-3.5" />
        </ControlButton>
        <Divider />
        <ControlButton type="bearing" direction={1} label="Rotate counter-clockwise">
          <RotateCcw className="h-3.5 w-3.5" />
        </ControlButton>
      </>
    ),
    place: (
      <>
        <ActionButton
          label="Fly to my location"
          hint={locating ? "Finding you…" : undefined}
          onClick={flyToMe}
        >
          <Locate className={`h-3.5 w-3.5 ${locating ? "animate-pulse" : ""}`} />
        </ActionButton>

        {shouldRenderFullscreenToggle(mounted, fsSupported) && (
          <>
            <Divider />
            <ActionButton
              label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
              onClick={toggleFullscreen}
            >
              {isFullscreen ? (
                <Minimize className="h-3.5 w-3.5" />
              ) : (
                <Maximize className="h-3.5 w-3.5" />
              )}
            </ActionButton>
          </>
        )}
      </>
    ),
  };

  const shown = ALL_GROUPS.filter((group) => groups.includes(group));
  // Tilt and turn are left to two fingers on a phone held sideways, where
  // the full column would run off the top of the screen; kept when they are
  // all there is.
  const hideWhenShort = shown.some((group) => !TWO_FINGER_GROUPS.has(group));

  return (
    <motion.div
      initial={{ opacity: 0, x: 12 }}
      animate={{ opacity: 1, x: 0 }}
      transition={chromeIn(0.16)}
      className="flex flex-col items-center rounded-lg border border-border bg-background"
      role="toolbar"
      aria-label="Camera controls"
    >
      <TooltipProvider>
        {shown.map((group, i) =>
          hideWhenShort && TWO_FINGER_GROUPS.has(group) ? (
            <div key={group} className="contents short-touch:hidden">
              {i > 0 && <GroupDivider />}
              {sections[group]}
            </div>
          ) : (
            <Fragment key={group}>
              {i > 0 && <GroupDivider />}
              {sections[group]}
            </Fragment>
          ),
        )}
      </TooltipProvider>
    </motion.div>
  );
}
