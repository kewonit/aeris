"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  Play,
  Radar,
  RotateCcw,
  Square,
  X,
} from "lucide-react";
import { useTheme } from "@wrksz/themes/client";
import { LiveFlightMap } from "@/components/map/live-flight-map";
import { CameraControls } from "@/components/ui/camera-controls";
import { MapToggles } from "@/components/ui/map-toggles";
import { useAtcStream } from "@/hooks/use-atc-stream";
import { useDropdownDismiss } from "@/hooks/use-dropdown-dismiss";
import { useIdle } from "@/hooks/use-idle";
import type { Settings } from "@/hooks/use-settings";
import { airportToCity } from "@/lib/airport-city";
import type { AtcFeed, AtcStreamStatus } from "@/lib/atc-types";
import { atcTowerPath, atcTowerTitle, towerAtPath } from "@/lib/atc-seo";
import { scopePath } from "@/lib/scope/seo";
import { SITE_NAME } from "@/lib/seo";
import { TowerSheet } from "./tower-sheet";
import type { AtcAirport, AtcCountry } from "./types";
import { VoiceWave } from "./voice-wave";

const DEFAULT_TOWER = "KJFK";
const OUTBOUND_URL = "https://outbound.edbn.me";
/** Set once the visitor closes the Outbound link, which then stays away. */
const OUTBOUND_HIDDEN_KEY = "aeris:outbound-hidden";
const OUTBOUND_HIDDEN_EVENT = "aeris:outbound-hidden";
/** Closed this visit, for browsers that won't keep it in storage. */
let outboundHiddenThisVisit = false;

function readOutboundHidden(): boolean {
  if (outboundHiddenThisVisit) return true;
  try {
    return localStorage.getItem(OUTBOUND_HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
}

function subscribeOutboundHidden(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(OUTBOUND_HIDDEN_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(OUTBOUND_HIDDEN_EVENT, onChange);
  };
}

function hideOutbound(): void {
  outboundHiddenThisVisit = true;
  try {
    localStorage.setItem(OUTBOUND_HIDDEN_KEY, "1");
  } catch {
    // Kept for this visit only.
  }
  window.dispatchEvent(new Event(OUTBOUND_HIDDEN_EVENT));
}

/**
 * A quiet link to Outbound, the sister project: small and muted, arriving
 * a moment after the page, and gone for good once closed. Not drawn on the
 * server, which can't know whether it was closed.
 */
function OutboundLink() {
  const hidden = useSyncExternalStore(
    subscribeOutboundHidden,
    readOutboundHidden,
    () => true,
  );
  return (
    <AnimatePresence>
      {!hidden && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { delay: 1.2, duration: 0.4 } }}
          exit={{ opacity: 0, transition: { duration: 0.15 } }}
          className="pointer-events-auto flex h-7 items-center rounded-full border border-border bg-background text-label text-muted-foreground"
        >
          <a
            href={OUTBOUND_URL}
            target="_blank"
            rel="noopener"
            aria-label="Outbound, opens in a new tab"
            className="flex h-full items-center gap-1.5 rounded-l-full pl-2 pr-1 transition-colors hover:text-foreground"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/outbound.svg" alt="" width={14} height={14} className="size-3.5 opacity-80" />
            Outbound
          </a>
          <button
            type="button"
            onClick={hideOutbound}
            aria-label="Hide the Outbound link"
            className="grid size-7 place-items-center rounded-full text-subtle transition-colors hover:text-foreground"
          >
            <X className="size-3" aria-hidden="true" />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
const POP = { type: "spring", stiffness: 520, damping: 38 } as const;
/** The map holds still around the tower, whatever the tracker is set to. */
const MAP_SETTINGS: Partial<Settings> = { autoOrbit: false };
/**
 * Trails start off here, for a calmer backdrop and less to draw, whatever
 * the main map is set to; the toggle still turns them on for the visit.
 */
const MAP_PAGE_DEFAULTS: Partial<Settings> = { showTrails: false };
/** How long the camera buttons stay up after the last touch, key or mouse move. */
const CONTROLS_IDLE_MS = 3000;
const CAMERA_GROUPS = ["pitch"] as const;

function feedsOf(airport: AtcAirport): AtcFeed[] {
  return airport.feeds.map((feed) => ({
    ...feed,
    icao: airport.icao,
    streamUrl: `https://www.liveatc.net/play/${feed.mountPoint}.pls`,
  }));
}

const FEED_LABELS: Record<AtcFeed["type"], string> = {
  tower: "Tower",
  ground: "Ground",
  approach: "Approach",
  departure: "Departure",
  atis: "ATIS",
  center: "Center",
  combined: "Tower and approach",
};

/** "JFK Tower" reads as "Tower" next to the airport's own code. */
function feedLabel(feed: AtcFeed, airport: AtcAirport, feeds: AtcFeed[]): string {
  if (feeds.filter((f) => f.type === feed.type).length === 1) return FEED_LABELS[feed.type];
  return feed.name.replace(new RegExp(`^(${airport.iata}|${airport.city})\\s+`, "i"), "");
}

/** Said where the wave would be; a playing feed shows its wave instead. */
const STATUS_TEXT: Partial<Record<AtcStreamStatus, string>> = {
  loading: "Connecting",
  blocked: "Tap play",
  error: "Unavailable",
};

function Pill({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <span
      className={`flex h-9 items-center rounded-full bg-background text-small font-medium shadow-lift transition-colors group-hover:bg-card ${className}`}
    >
      {children}
    </span>
  );
}

function FeedLabel({ feed, label }: { feed: AtcFeed; label: string }) {
  return (
    <>
      <span className="truncate">{label}</span>
      {feed.frequency && (
        <span className="shrink-0 font-mono text-muted-foreground">{feed.frequency}</span>
      )}
    </>
  );
}

/** The feed in use, and with more than one, a menu of the rest. */
function FeedPicker({
  feeds,
  feed,
  airport,
  onTune,
}: {
  feeds: AtcFeed[];
  feed: AtcFeed;
  airport: AtcAirport;
  onTune: (feed: AtcFeed) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  useDropdownDismiss(ref, open, close);
  const current = Math.max(0, feeds.findIndex((f) => f.id === feed.id));

  useEffect(() => {
    if (open) itemsRef.current[current]?.focus();
  }, [open, current]);

  if (feeds.length < 2) {
    return (
      <p className="flex h-9 min-w-0 items-center gap-2 text-small">
        <FeedLabel feed={feed} label={feedLabel(feed, airport, feeds)} />
      </p>
    );
  }

  const onMenuKey = (event: React.KeyboardEvent) => {
    const items = itemsRef.current.filter(Boolean) as HTMLButtonElement[];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const move = (to: number) => {
      event.preventDefault();
      items[(to + items.length) % items.length]?.focus();
    };
    if (event.key === "ArrowDown") move(at + 1);
    else if (event.key === "ArrowUp") move(at - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(items.length - 1);
    else if (event.key === "Escape") {
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    } else if (event.key === "Tab") setOpen(false);
  };

  return (
    <div ref={ref} className="relative min-w-0">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
          }
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Feed: ${feed.name}${feed.frequency ? `, ${feed.frequency}` : ""}. Change feed`}
        className="flex h-9 max-w-full items-center gap-2 rounded-full bg-card pl-3.5 pr-3 text-small transition-colors hover:bg-accent"
      >
        <FeedLabel feed={feed} label={feedLabel(feed, airport, feeds)} />
        <ChevronDown
          className={`size-3.5 shrink-0 text-subtle transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            aria-label="Feeds"
            onKeyDown={onMenuKey}
            initial={{ opacity: 0, y: 6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.98 }}
            transition={POP}
            style={{ transformOrigin: "bottom right" }}
            className="scrollbar-none absolute bottom-full right-0 z-20 mb-2 max-h-[min(320px,50dvh)] w-64 max-w-[calc(100vw-48px)] overflow-y-auto overscroll-contain rounded-lg bg-card p-1.5 shadow-lift"
          >
            {feeds.map((f, i) => (
              <button
                key={f.id}
                ref={(node) => {
                  itemsRef.current[i] = node;
                }}
                type="button"
                role="menuitemradio"
                aria-checked={f.id === feed.id}
                onClick={() => {
                  setOpen(false);
                  triggerRef.current?.focus();
                  if (f.id !== feed.id) onTune(f);
                }}
                className="flex h-10 w-full items-center gap-3 rounded-md px-2.5 text-left text-small outline-none transition-colors hover:bg-accent focus-visible:bg-accent"
              >
                <Check
                  className={`size-4 shrink-0 text-tint ${f.id === feed.id ? "" : "invisible"}`}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 truncate">{feedLabel(f, airport, feeds)}</span>
                {f.frequency && (
                  <span className="shrink-0 font-mono text-muted-foreground">{f.frequency}</span>
                )}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function AtcRadio({
  airports,
  countries,
  initialIcao,
}: {
  airports: AtcAirport[];
  countries: AtcCountry[];
  /** The tower a /atc/<code> page is for; /atc starts at DEFAULT_TOWER. */
  initialIcao?: string;
}) {
  const atc = useAtcStream();
  const { resolvedTheme } = useTheme();
  const dark = resolvedTheme !== "light";

  const byIcao = useMemo(() => new Map(airports.map((a) => [a.icao, a])), [airports]);
  // The address names the tower. Coming Back to one picked here (see pick),
  // Next brings back the page the visit began on, under the picked address.
  const pathname = usePathname();
  const [icao, setIcao] = useState(() => {
    const named = towerAtPath(airports, pathname);
    if (named) return named.icao;
    if (initialIcao && byIcao.has(initialIcao)) return initialIcao;
    return byIcao.has(DEFAULT_TOWER) ? DEFAULT_TOWER : airports[0].icao;
  });
  const [feedId, setFeedId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [peek, setPeek] = useState(0);
  const [overControls, setOverControls] = useState(false);
  const idle = useIdle(CONTROLS_IDLE_MS);
  const controlsShown = !idle || overControls;

  const airport = byIcao.get(icao) ?? airports[0];
  const feeds = useMemo(() => feedsOf(airport), [airport]);
  const feed = feeds.find((f) => f.id === feedId) ?? feeds[0];
  const countryName = countries.find((c) => c.code === airport.country)?.name;
  const city = useMemo(() => airportToCity(airport), [airport]);

  // Back at a tower picked here, the page's own title is the first tower's.
  const pageIcao = useRef(icao);
  useEffect(() => {
    if (pageIcao.current === (initialIcao ?? DEFAULT_TOWER)) return;
    const tower = byIcao.get(pageIcao.current);
    if (tower) document.title = `${atcTowerTitle(tower)} | ${SITE_NAME}`;
  }, [byIcao, initialIcao]);

  const { status } = atc;
  const onAir = atc.feed !== null && (status === "playing" || status === "loading");
  const statusText = STATUS_TEXT[status];

  const pick = useCallback(
    (next: string) => {
      const target = byIcao.get(next);
      if (!target) return;
      setIcao(next);
      setFeedId(null);
      // The address and title follow the tower, so it can be shared or
      // reloaded, without a navigation that would stop the stream.
      window.history.replaceState(null, "", atcTowerPath(target.iata));
      document.title = `${atcTowerTitle(target)} | ${SITE_NAME}`;
      const [first] = feedsOf(target);
      if (first) atc.play(first);
    },
    [atc, byIcao],
  );

  const toggle = useCallback(() => {
    if (status === "blocked") atc.resume();
    else if (onAir) atc.stop();
    else if (feed) atc.play(feed);
  }, [atc, feed, onAir, status]);

  const tune = useCallback(
    (next: AtcFeed) => {
      setFeedId(next.id);
      atc.play(next);
    },
    [atc],
  );

  // Space plays and stops, unless it's typing, pressing a control, or a shortcut.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== "Space" || event.repeat || event.defaultPrevented) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement;
      if (target.isContentEditable || target.closest("input, textarea, select, button, a, [role=menu]")) return;
      event.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  const PlayIcon = onAir ? Square : status === "error" ? RotateCcw : Play;

  return (
    // --peek is how much of the tower list shows at the bottom; the player
    // card and the map credits sit just above it.
    <main
      className="relative h-dvh w-full overflow-hidden bg-background"
      style={{ "--peek": `${peek}px` } as React.CSSProperties}
    >
      <div className="absolute inset-0">
        <LiveFlightMap
          city={city}
          overrides={MAP_SETTINGS}
          pageDefaults={MAP_PAGE_DEFAULTS}
          // Bottom left: beside the player card where there's room for it,
          // and just above the card where it fills the width.
          attributionClassName="absolute bottom-[calc(var(--peek)+92px)] left-4 z-10 max-w-[min(22rem,calc(100vw-32px))] lg:bottom-[calc(var(--peek)+16px)] lg:max-w-[calc(50vw-352px)]"
        >
          {/* The trail and altitude toggles, opposite the camera buttons and
              fading with them; inside the map, whose settings they change. */}
          <div
            className={`absolute left-4 top-1/2 z-10 -translate-y-1/2 transition-opacity duration-300 ${
              controlsShown ? "opacity-100" : "pointer-events-none opacity-0"
            }`}
            onPointerEnter={() => setOverControls(true)}
            onPointerLeave={() => setOverControls(false)}
          >
            <MapToggles />
          </div>
        </LiveFlightMap>
      </div>

      <nav className="pointer-events-none absolute inset-x-4 top-[max(16px,env(safe-area-inset-top))] z-10 flex items-center justify-between">
        <Link href="/" className="group pointer-events-auto" aria-label="Back to the Aeris map">
          <Pill className="gap-1 pl-2 pr-3.5">
            <ChevronLeft className="size-4 text-muted-foreground" aria-hidden="true" />
            Aeris
          </Pill>
        </Link>
        {/* The same airport on a controller's radar scope; the radio keeps
            playing only within a page, so this is a plain navigation. */}
        <div className="flex items-center gap-2">
          <Link
            href={scopePath(airport.iata)}
            className="group pointer-events-auto"
            aria-label={`${airport.iata} on the radar scope`}
          >
            <Pill className="gap-1.5 px-3.5">
              <Radar className="size-4 text-muted-foreground" aria-hidden="true" />
              Scope
            </Pill>
          </Link>
          <OutboundLink />
        </div>
      </nav>

      <motion.section
        aria-label="Now playing"
        className="absolute bottom-[calc(var(--peek)+12px)] left-1/2 z-10 w-[min(calc(100%-32px),640px)] -translate-x-1/2 sm:bottom-[calc(var(--peek)+16px)]"
        style={{ pointerEvents: peek ? "auto" : "none" }}
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: peek ? 1 : 0, y: peek ? 0 : 12 }}
        transition={{ type: "spring", stiffness: 300, damping: 32 }}
      >
        <div className="flex items-center gap-4 rounded-xl bg-background py-3 pl-5 pr-3 shadow-lift">
          <div
            className="min-w-0 sm:w-28 sm:shrink-0"
            title={[airport.name, countryName].filter(Boolean).join(", ")}
          >
            <h1 className="text-title font-medium">
              <span className="sr-only">Live ATC from </span>
              {airport.iata}
            </h1>
            <p
              role="status"
              aria-live="polite"
              className={`truncate text-small ${status === "error" ? "text-danger sm:text-muted-foreground" : "text-muted-foreground"}`}
            >
              {/* Narrow cards have no wave, so the status takes the city's place. */}
              <span className={statusText ? "hidden sm:inline" : ""}>{airport.city}</span>
              {statusText && <span className="sm:hidden">{statusText}</span>}
            </p>
          </div>

          <div className="relative hidden h-10 min-w-0 flex-1 sm:block">
            <VoiceWave
              audioElement={atc.audioElement}
              active={status === "playing" && atc.usingProxy}
              className="size-full"
            />
            {statusText && (
              <span
                aria-hidden="true"
                className={`absolute inset-0 flex items-center justify-center text-label ${
                  status === "error" ? "text-danger" : "text-muted-foreground"
                }`}
              >
                <span className="bg-background px-2">{statusText}</span>
              </span>
            )}
          </div>

          <div className="ml-auto flex min-w-0 items-center gap-2 sm:ml-0">
            {feed ? (
              <FeedPicker key={airport.icao} feeds={feeds} feed={feed} airport={airport} onTune={tune} />
            ) : (
              <p className="text-small text-muted-foreground">No feed</p>
            )}
            <button
              type="button"
              onClick={toggle}
              disabled={!feed}
              aria-label={onAir ? "Stop" : status === "error" ? "Try again" : "Listen"}
              className="flex size-11 shrink-0 items-center justify-center rounded-full bg-foreground text-background transition-transform active:scale-95 disabled:opacity-40"
            >
              <PlayIcon
                className={onAir ? "size-3.5" : status === "error" ? "size-4" : "ml-0.5 size-4"}
                fill={status === "error" ? "none" : "currentColor"}
                strokeWidth={status === "error" ? 2.25 : 0}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>
      </motion.section>

      <div
        className={`absolute right-4 top-1/2 z-10 -translate-y-1/2 transition-opacity duration-300 ${
          controlsShown ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
        onPointerEnter={() => setOverControls(true)}
        onPointerLeave={() => setOverControls(false)}
      >
        <CameraControls groups={CAMERA_GROUPS} />
      </div>

      <TowerSheet
        airports={airports}
        countries={countries}
        selected={airport.icao}
        live={onAir}
        open={open}
        dark={dark}
        onOpenChange={setOpen}
        onPick={pick}
        onPeek={setPeek}
      />
    </main>
  );
}
