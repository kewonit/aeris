"use client";

import { useEffect, useRef, useState } from "react";
import { Info } from "lucide-react";
import { getAttributions } from "@/lib/map-styles";
import { cn } from "@/lib/utils";

type PlainCreditsProps = Pick<
  NonNullable<Parameters<typeof getAttributions>[1]>,
  "showGeography" | "showWeatherRadar" | "showAirspace" | "flightSource"
>;

/**
 * What the map owes credit for, as the main map shows it: one quiet line,
 * folded to an info button on a phone until it is tapped.
 */
export function PlainCredits(props: PlainCreditsProps) {
  const credits = getAttributions("scope", props);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  if (credits.length === 0) return null;
  return (
    <div
      ref={rootRef}
      className="scope-plain-credits flex max-w-[min(24rem,calc(100vw-2rem))] items-center gap-1.5 rounded-md border border-border bg-background text-subtle"
      data-scope-chrome=""
    >
      <button
        type="button"
        className="relative grid size-5 shrink-0 place-items-center before:absolute before:-inset-3 before:content-[''] sm:hidden"
        aria-label="Map credits"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Info className="size-2.5" aria-hidden="true" />
      </button>
      <p className={cn("py-1 pr-2 text-micro leading-tight text-balance sm:block sm:pl-2", !open && "hidden")}>
        {credits.map((credit, i) => (
          <span key={credit.label}>
            {i > 0 ? " " : null}
            <span className="whitespace-nowrap">
              {credit.url ? (
                <a href={credit.url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                  {credit.label}
                </a>
              ) : (
                credit.label
              )}
              {i < credits.length - 1 ? "," : null}
            </span>
          </span>
        ))}
      </p>
    </div>
  );
}
