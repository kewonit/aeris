// Scope lettering is typed in capitals, as real consoles are; no class does it.
"use client";

export type LiveRegionProps = {
  /** Read when the reader is free: the traffic count, the aircraft selected. */
  message: string;
  /** Read at once: a new alert. */
  alert: string;
};

/**
 * What the scope says to a screen reader, which can't see the canvas. Both
 * regions are always in the page, so a change to their text is announced.
 */
export function LiveRegion({ message, alert }: LiveRegionProps) {
  return (
    <>
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {message}
      </div>
      <div role="alert" aria-atomic="true" className="sr-only">
        {alert}
      </div>
    </>
  );
}
