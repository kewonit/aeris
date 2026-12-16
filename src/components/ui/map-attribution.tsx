"use client";

import { Fragment, useState, useCallback, useRef, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import { POPOVER_IN, POPOVER_OUT } from "@/lib/motion";
import { Info } from "lucide-react";
import { getAttributions, type AttributionEntry } from "@/lib/map-styles";

type MapAttributionProps = {
  styleId: string;
  showAirspace?: boolean;
  showWeatherRadar?: boolean;
  /** The provider the live map's aircraft currently come from. */
  flightSource?: string | null;
  /** The radar scope's coastline and borders are drawn (styleId "scope"). */
  showGeography?: boolean;
  /** Stay folded to the info button until it's tapped, at every width. */
  startCollapsed?: boolean;
};

const SM_BREAKPOINT = 640;

export function MapAttribution({
  styleId,
  showAirspace,
  showWeatherRadar,
  flightSource,
  showGeography,
  startCollapsed = false,
}: MapAttributionProps) {
  const [expanded, setExpanded] = useState(false);
  const attributions = getAttributions(styleId, {
    showAirspace,
    showWeatherRadar,
    flightSource,
    showGeography,
  });
  const containerRef = useRef<HTMLDivElement>(null);

  const toggle = useCallback(() => setExpanded((prev) => !prev), []);

  // Expand by default on larger screens (after mount to avoid hydration mismatch)
  useEffect(() => {
    if (startCollapsed) return;
    const mq = window.matchMedia(`(min-width: ${SM_BREAKPOINT}px)`);
    const sync = () => setExpanded(mq.matches);
    const raf = window.requestAnimationFrame(sync);

    mq.addEventListener("change", sync);
    return () => {
      window.cancelAnimationFrame(raf);
      mq.removeEventListener("change", sync);
    };
  }, [startCollapsed]);

  // Close on outside click for small screens, or anywhere when it starts collapsed
  useEffect(() => {
    if (!expanded) return;
    function handlePointerDown(e: PointerEvent) {
      if (
        (!startCollapsed && window.innerWidth >= SM_BREAKPOINT) ||
        !containerRef.current ||
        containerRef.current.contains(e.target as Node)
      )
        return;
      setExpanded(false);
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [expanded, startCollapsed]);

  return (
    <div ref={containerRef} className="flex items-end justify-end">
      <AnimatePresence mode="wait">
        {expanded ? (
          <ExpandedAttribution
            key="expanded"
            attributions={attributions}
            onCollapse={toggle}
          />
        ) : (
          <CollapsedAttribution key="collapsed" onExpand={toggle} />
        )}
      </AnimatePresence>
    </div>
  );
}

function CollapsedAttribution({ onExpand }: { onExpand: () => void }) {
  return (
    <motion.button
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1, transition: POPOVER_IN }}
      exit={{ opacity: 0, scale: 0.98, transition: POPOVER_OUT }}
      onClick={onExpand}
      className="flex h-5 w-5 items-center justify-center rounded-full transition-colors bg-background border border-border text-subtle"
      aria-label="Show map attribution"
      title="Map data attribution"
    >
      <Info className="h-2.5 w-2.5" />
    </motion.button>
  );
}

function ExpandedAttribution({
  attributions,
  onCollapse,
}: {
  attributions: AttributionEntry[];
  onCollapse: () => void;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.97, y: 4 }}
      animate={{ opacity: 1, scale: 1, y: 0, transition: POPOVER_IN }}
      exit={{ opacity: 0, scale: 0.98, transition: POPOVER_OUT }}
      className="origin-bottom-right flex max-w-[min(24rem,calc(100vw-2rem))] items-center gap-1.5 rounded-md px-2 py-1 bg-background border border-border"
    >
      <button
        onClick={onCollapse}
        className="shrink-0 transition-colors text-subtle"
        aria-label="Collapse attribution"
      >
        <Info className="h-2.5 w-2.5" />
      </button>
      {/* Lines break only between credits, and are balanced, so no credit
          is left alone on the last line or split across two. */}
      <span className="min-w-0 text-balance text-micro leading-tight text-subtle">
        {attributions.map((attr, i) => (
          <Fragment key={attr.label}>
            <span className="whitespace-nowrap">
              {attr.url ? (
                <a
                  href={attr.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="transition-colors hover:underline text-subtle"
                >
                  {attr.label}
                </a>
              ) : (
                attr.label
              )}
              {i < attributions.length - 1 && " ·"}
            </span>
            {i < attributions.length - 1 && " "}
          </Fragment>
        ))}
      </span>
    </motion.div>
  );
}
