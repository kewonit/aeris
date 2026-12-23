"use client";

import {
  useState,
  useEffect,
  useRef,
  useCallback,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence, type Variants } from "motion/react";
import {
  Search,
  Map as MapIcon,
  Settings,
  Keyboard,
  X,
  Info,
  Clock,
} from "lucide-react";
import type { City } from "@/lib/cities";
import type { MapStyle } from "@/lib/map-styles";
import type { FlightState } from "@/lib/opensky";
import { SearchContent } from "@/components/ui/control-panel-search";
import { StyleContent } from "@/components/ui/control-panel-styles";
import {
  DIALOG_IN,
  DIALOG_OUT,
  INSTANT,
  POPOVER_IN,
  SLIDE,
} from "@/lib/motion";
import {
  SettingsContent,
  ShortcutsContent,
  AboutContent,
  ChangelogContent,
} from "@/components/ui/control-panel-settings";

/** The round buttons that sit on the map. */
export const MAP_BUTTON_CLASS =
  "aeris-press grid size-9 place-items-center rounded-full border border-border bg-background text-muted-foreground hover:text-foreground";

export type ControlPanelTabId =
  | "search"
  | "style"
  | "settings"
  | "shortcuts"
  | "changelog"
  | "about";

const MAIN_TABS: {
  id: ControlPanelTabId;
  icon: typeof Search;
  label: string;
}[] = [
  { id: "search", icon: Search, label: "Search" },
  { id: "style", icon: MapIcon, label: "Map Style" },
];

export const CONTROL_PANEL_TABS = [
  ...MAIN_TABS,
  { id: "settings" as ControlPanelTabId, icon: Settings, label: "Settings" },
  { id: "shortcuts" as ControlPanelTabId, icon: Keyboard, label: "Shortcuts" },
  { id: "changelog" as ControlPanelTabId, icon: Clock, label: "Changelog" },
  { id: "about" as ControlPanelTabId, icon: Info, label: "About" },
];

const subscribePortalMount = () => () => {};

type ControlPanelProps = {
  airspaceAvailable?: boolean;
  activeCity: City;
  onSelectCity: (city: City) => void;
  activeStyle: MapStyle;
  onSelectStyle: (style: MapStyle) => void;
  flights: FlightState[];
  activeFlightIcao24: string | null;
  onLookupFlight: (query: string, enterFpv?: boolean) => Promise<boolean>;
  onSelectFlight?: (flight: FlightState) => void;
};

export function ControlPanel({
  airspaceAvailable = true,
  activeCity,
  onSelectCity,
  activeStyle,
  onSelectStyle,
  flights,
  activeFlightIcao24,
  onLookupFlight,
  onSelectFlight,
}: ControlPanelProps) {
  const [openTab, setOpenTab] = useState<ControlPanelTabId | null>(null);
  // Opened or closed from the keyboard, the panel appears and goes at once:
  // a shortcut used many times a day shouldn't wait on an animation.
  const [instant, setInstant] = useState(false);
  const portalMounted = useSyncExternalStore(
    subscribePortalMount,
    () => true,
    () => false,
  );

  const open = useCallback(
    (tab: ControlPanelTabId, fromKeyboard = false) => {
      setInstant(fromKeyboard);
      setOpenTab(tab);
    },
    [],
  );

  // These events come from the keyboard shortcuts (/, Cmd K and ?).
  useEffect(() => {
    function handleOpenSearch() {
      open("search", true);
    }
    function handleOpenShortcuts() {
      open("shortcuts", true);
    }
    window.addEventListener("aeris:open-search", handleOpenSearch);
    window.addEventListener("aeris:open-shortcuts", handleOpenShortcuts);
    return () => {
      window.removeEventListener("aeris:open-search", handleOpenSearch);
      window.removeEventListener("aeris:open-shortcuts", handleOpenShortcuts);
    };
  }, [open]);

  const close = (fromKeyboard = false) => {
    setInstant(fromKeyboard);
    setOpenTab(null);
  };

  return (
    <>
      {MAIN_TABS.map(({ id, icon: Icon, label }) => (
        <button
          key={id}
          onClick={() => open(id)}
          type="button"
          className={MAP_BUTTON_CLASS}
          aria-label={label}
        >
          <Icon className="size-4" />
        </button>
      ))}

      <button
        type="button"
        onClick={() => open("settings")}
        className={MAP_BUTTON_CLASS}
        aria-label="Settings"
      >
        <Settings className="size-4" />
      </button>

      {portalMounted &&
        createPortal(
          <AnimatePresence custom={instant}>
            {openTab && (
              <PanelDialog
                instant={instant}
                activeTab={openTab}
                onTabChange={setOpenTab}
                onClose={() => close()}
                onEscape={() => close(true)}
                airspaceAvailable={airspaceAvailable}
                activeCity={activeCity}
                onSelectCity={(c) => {
                  onSelectCity(c);
                  close();
                }}
                activeStyle={activeStyle}
                onSelectStyle={onSelectStyle}
                flights={flights}
                activeFlightIcao24={activeFlightIcao24}
                onLookupFlight={onLookupFlight}
                onSelectFlight={onSelectFlight}
              />
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
}

// The panel fades and grows in from just below full size, and goes
// quicker than it came. From the keyboard it does neither (see instant).
const SCRIM_VARIANTS: Variants = {
  hidden: { opacity: 0 },
  shown: (instant: boolean) => ({
    opacity: 1,
    transition: instant ? INSTANT : DIALOG_IN,
  }),
  gone: (instant: boolean) => ({
    opacity: 0,
    transition: instant ? INSTANT : DIALOG_OUT,
  }),
};

const DIALOG_VARIANTS: Variants = {
  hidden: { opacity: 0, scale: 0.96, y: 8 },
  shown: (instant: boolean) => ({
    opacity: 1,
    scale: 1,
    y: 0,
    transition: instant ? INSTANT : DIALOG_IN,
  }),
  gone: (instant: boolean) => ({
    opacity: 0,
    scale: 0.98,
    transition: instant ? INSTANT : DIALOG_OUT,
  }),
};

function PanelDialog({
  instant,
  activeTab,
  onTabChange,
  onClose,
  onEscape,
  airspaceAvailable,
  activeCity,
  onSelectCity,
  activeStyle,
  onSelectStyle,
  flights,
  activeFlightIcao24,
  onLookupFlight,
  onSelectFlight,
}: {
  instant: boolean;
  activeTab: ControlPanelTabId;
  onTabChange: (tab: ControlPanelTabId) => void;
  onClose: () => void;
  onEscape: () => void;
  airspaceAvailable: boolean;
  activeCity: City;
  onSelectCity: (city: City) => void;
  activeStyle: MapStyle;
  onSelectStyle: (style: MapStyle) => void;
  flights: FlightState[];
  activeFlightIcao24: string | null;
  onLookupFlight: (query: string, enterFpv?: boolean) => Promise<boolean>;
  onSelectFlight?: (flight: FlightState) => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") onEscape();
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onEscape]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const focusable = dialog.querySelectorAll<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    );
    if (focusable.length === 0) return;

    const first = focusable[0];
    first.focus();

    function trapFocus(e: KeyboardEvent) {
      if (e.key !== "Tab") return;
      if (!dialog) return;
      const elements = dialog.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      const f = elements[0];
      const l = elements[elements.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === f) {
          e.preventDefault();
          l.focus();
        }
      } else {
        if (document.activeElement === l) {
          e.preventDefault();
          f.focus();
        }
      }
    }

    dialog.addEventListener("keydown", trapFocus);
    return () => dialog.removeEventListener("keydown", trapFocus);
  }, [activeTab]);

  return (
    <>
      <motion.div
        custom={instant}
        variants={SCRIM_VARIANTS}
        initial="hidden"
        animate="shown"
        exit="gone"
        className="fixed inset-0 z-80 bg-scrim"
        onClick={onClose}
      />

      <motion.div
        ref={dialogRef}
        custom={instant}
        variants={DIALOG_VARIANTS}
        initial="hidden"
        animate="shown"
        exit="gone"
        className="fixed inset-x-3 bottom-3 top-auto z-90 sm:inset-auto sm:left-1/2 sm:top-1/2 sm:w-full sm:max-w-180 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:px-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="panel-dialog-title"
      >
        <div className="flex flex-col sm:flex-row overflow-hidden rounded-lg sm:rounded-xl border border-border bg-popover shadow-lift h-[75vh] sm:h-auto sm:max-h-[85vh]">
          {/* Desktop sidebar (hidden on mobile) */}
          <div className="hidden sm:flex w-52 shrink-0 flex-col border-r border-border bg-card/60 py-5 px-3">
            <p className="mb-3 px-2 text-caption text-subtle">
              Controls
            </p>
            <nav className="flex flex-col gap-0.5">
              {CONTROL_PANEL_TABS.map(({ id, icon: Icon, label }) => {
                const active = id === activeTab;
                return (
                  <button
                    key={id}
                    onClick={() => onTabChange(id)}
                    className={`group relative flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-left transition-colors ${
                      active
                        ? "text-foreground"
                        : "text-subtle hover:text-muted-foreground hover:bg-card"
                    }`}
                  >
                    {active && (
                      <motion.div
                        layoutId="panel-tab-bg"
                        className="absolute inset-0 rounded-lg bg-accent"
                        transition={SLIDE}
                      />
                    )}
                    <Icon className="relative h-4 w-4 shrink-0" />
                    <span className="relative text-small font-medium">
                      {label}
                    </span>
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex flex-1 flex-col min-h-0 sm:h-120">
            {/* Mobile header */}
            <div className="flex sm:hidden items-center justify-between px-4 pt-4 pb-2">
              <h2
                id="panel-dialog-title"
                className="text-small font-medium text-foreground"
              >
                {CONTROL_PANEL_TABS.find((t) => t.id === activeTab)?.label}
              </h2>
            </div>
            {/* Desktop header */}
            <div className="hidden sm:flex items-center justify-between px-5 pt-5 pb-2">
              <h2
                id="panel-dialog-title"
                className="text-body font-medium text-foreground"
              >
                {CONTROL_PANEL_TABS.find((t) => t.id === activeTab)?.label}
              </h2>
              <button
                onClick={onClose}
                className="aeris-press flex h-7 w-7 items-center justify-center rounded-full bg-card hover:bg-accent"
                aria-label="Close"
              >
                <X className="h-3.5 w-3.5 text-subtle" />
              </button>
            </div>

            <div className="relative flex-1 overflow-hidden">
              <AnimatePresence initial={false}>
                {activeTab === "search" && (
                  <TabContent key="search">
                    <SearchContent
                      activeCity={activeCity}
                      onSelect={onSelectCity}
                      flights={flights}
                      activeFlightIcao24={activeFlightIcao24}
                      onLookupFlight={async (query, enterFpv = false) => {
                        const found = await onLookupFlight(query, enterFpv);
                        if (found) onClose();
                        return found;
                      }}
                      onSelectFlight={(flight) => {
                        onSelectFlight?.(flight);
                        onClose();
                      }}
                    />
                  </TabContent>
                )}
                {activeTab === "style" && (
                  <TabContent key="style">
                    <StyleContent
                      activeStyle={activeStyle}
                      onSelect={onSelectStyle}
                    />
                  </TabContent>
                )}
                {activeTab === "settings" && (
                  <TabContent key="settings">
                    <SettingsContent
                      airspaceAvailable={airspaceAvailable}
                      airportIata={activeCity.iata}
                    />
                  </TabContent>
                )}
                {activeTab === "shortcuts" && (
                  <TabContent key="shortcuts">
                    <ShortcutsContent />
                  </TabContent>
                )}
                {activeTab === "changelog" && (
                  <TabContent key="changelog">
                    <ChangelogContent />
                  </TabContent>
                )}
                {activeTab === "about" && (
                  <TabContent key="about">
                    <AboutContent />
                  </TabContent>
                )}
              </AnimatePresence>
            </div>
          </div>

          {/* Mobile tab bar */}
          <div className="flex sm:hidden items-center gap-0.5 border-t border-border px-2 pt-2 pb-3">
            <nav className="flex flex-1 gap-0.5">
              {CONTROL_PANEL_TABS.map(({ id, icon: Icon, label }) => {
                const active = id === activeTab;
                return (
                  <button
                    key={id}
                    onClick={() => onTabChange(id)}
                    className={`relative flex flex-1 items-center justify-center rounded-md py-2.5 transition-colors ${
                      active
                        ? "text-foreground"
                        : "text-subtle active:bg-card"
                    }`}
                    aria-label={label}
                  >
                    {active && (
                      <motion.div
                        layoutId="panel-tab-bg-mobile"
                        className="absolute inset-0 rounded-md bg-accent"
                        transition={SLIDE}
                      />
                    )}
                    <Icon className="relative h-4 w-4 shrink-0" />
                  </button>
                );
              })}
            </nav>
            <button
              onClick={onClose}
              className="aeris-press ml-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-card active:bg-accent"
              aria-label="Close"
            >
              <X className="h-3.5 w-3.5 text-subtle" />
            </button>
          </div>
        </div>
      </motion.div>
    </>
  );
}

// A new tab fades in over the old one, which goes at once: waiting for one
// to fade out before the next fades in left the panel empty for a moment.
function TabContent({ children }: { children: ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: POPOVER_IN }}
      exit={{ opacity: 0, transition: INSTANT }}
      className="absolute inset-0"
    >
      {children}
    </motion.div>
  );
}
