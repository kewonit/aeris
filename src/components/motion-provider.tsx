"use client";

import { MotionConfig } from "motion/react";
import type { ReactNode } from "react";

/**
 * With reduced motion asked for, Motion keeps fades and colour changes and
 * drops movement: panels and sheets appear where they belong instead of
 * sliding or growing there. Motion leaves this off unless it is set.
 */
export function MotionProvider({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
