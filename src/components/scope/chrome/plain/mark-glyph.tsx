import type { ActivityKind } from "@/lib/scope/activity";
import { planeOutline } from "@/lib/scope/marks";
import { cn } from "@/lib/utils";

const TONE: Record<ActivityKind, string> = {
  arriving: "text-(--scope-arriving)",
  departing: "text-(--scope-departing)",
  passing: "text-(--scope-passing)",
};

const OUTLINE = `${planeOutline("medium")
  .map(([x, y], i) => `${i === 0 ? "M" : "L"}${x} ${y}`)
  .join("")}Z`;

/** The mark the map draws for an aircraft doing this, in the same colour. */
export function MarkGlyph({ kind, className }: { kind: ActivityKind; className?: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="-8 -8 16 16"
      aria-hidden="true"
      className={cn("shrink-0", TONE[kind], className)}
      data-kind={kind}
    >
      <path d={OUTLINE} fill="currentColor" transform="rotate(45)" />
    </svg>
  );
}
