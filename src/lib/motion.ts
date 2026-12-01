import type { Transition } from "motion/react";

/*
 * Shared motion for the app's chrome, so each kind of thing moves the same
 * way everywhere: quickly, with no overshoot, and out faster than it came
 * in, since by then the user has moved on.
 */

/** A strong ease-out: off the mark at once, then a long, gentle settle. */
export const EASE_OUT = [0.23, 1, 0.32, 1] as const;

/** A menu or popover opening from its button. */
export const POPOVER_IN: Transition = { duration: 0.18, ease: EASE_OUT };
export const POPOVER_OUT: Transition = { duration: 0.12, ease: EASE_OUT };

/** The control panel. */
export const DIALOG_IN: Transition = { duration: 0.22, ease: EASE_OUT };
export const DIALOG_OUT: Transition = { duration: 0.15, ease: EASE_OUT };

/** Opened or closed from the keyboard, it is simply there, or gone. */
export const INSTANT: Transition = { duration: 0 };

/** A highlight sliding to another tab or segment. */
export const SLIDE: Transition = { type: "spring", duration: 0.3, bounce: 0 };

/**
 * A sheet a finger can also drag. A spring carries on from the speed of a
 * fling, where a fixed curve would start over.
 */
export const SHEET_IN: Transition = { type: "spring", duration: 0.45, bounce: 0 };
export const SHEET_OUT: Transition = { type: "spring", duration: 0.3, bounce: 0 };

/** The map's controls arriving as the page loads, a little apart. */
export function chromeIn(delay: number): Transition {
  return { duration: 0.45, ease: EASE_OUT, delay };
}
