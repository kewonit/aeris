/*
 * The scope's keyboard, as a pure mapping from a key press to an action.
 * Letters and digits type into the preview area, as on a real console;
 * every other key is a command. Anything held with Ctrl, Cmd or Alt is
 * left to the browser, and a focused button keeps its own Space, Enter
 * and arrow keys.
 */

export type ScopeKeyInput = {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  /** The preview area's input has focus. */
  inEditable: boolean;
  /** A button or link has focus. */
  onControl: boolean;
};

export type ScopeKeyAction =
  | { type: "type"; char: string }
  | { type: "escape" }
  | { type: "radio" }
  /** +1 is a longer range (zoom out). */
  | { type: "range"; dir: 1 | -1; fine: boolean }
  | { type: "cycle"; dir: 1 | -1 }
  | { type: "ptl"; dir: 1 | -1 }
  /** CSS pixels; negative dy moves the view north. */
  | { type: "pan"; dx: number; dy: number }
  | { type: "recentre" }
  | { type: "rbl" }
  | { type: "site" }
  | { type: "help" };

export const PAN_STEP_PX = 100;
const PAN_SHIFT_FACTOR = 3;

const ARROWS: ReadonlyMap<string, readonly [x: number, y: number]> = new Map([
  ["ArrowUp", [0, -1]],
  ["ArrowDown", [0, 1]],
  ["ArrowLeft", [-1, 0]],
  ["ArrowRight", [1, 0]],
]);

const TYPED = /^[A-Za-z0-9]$/;

function isSpace(key: string) {
  return key === " " || key === "Spacebar";
}

/** The commands that work everywhere, the preview area included. */
function scopeCommand(key: string): ScopeKeyAction | null {
  if (isSpace(key)) return { type: "radio" };
  switch (key) {
    // A whole ladder step either way. "+" needs Shift on most layouts, so
    // Shift cannot also mean a finer step; the RANGE control has those.
    case "-":
    case "_":
      return { type: "range", dir: 1, fine: false };
    case "+":
    case "=":
      return { type: "range", dir: -1, fine: false };
    case "[":
      return { type: "cycle", dir: -1 };
    case "]":
      return { type: "cycle", dir: 1 };
    case ",":
      return { type: "ptl", dir: -1 };
    case ".":
      return { type: "ptl", dir: 1 };
  }
  return null;
}

/** What a key press does on the scope, or null to leave it to the page. */
export function scopeKeyAction(input: ScopeKeyInput): ScopeKeyAction | null {
  if (input.ctrlKey || input.metaKey || input.altKey) return null;
  const { key, shiftKey } = input;

  if (key === "Escape" || key === "Esc") return { type: "escape" };

  // The input types its own letters and digits and handles Enter and
  // Backspace; "?", "*" and "/" stay typeable there too.
  if (input.inEditable) return scopeCommand(key);

  if (TYPED.test(key)) return { type: "type", char: key.toUpperCase() };

  const arrow = ARROWS.get(key);
  if (arrow) {
    // A toolbar moves its focus with the arrows.
    if (input.onControl) return null;
    const step = PAN_STEP_PX * (shiftKey ? PAN_SHIFT_FACTOR : 1);
    return { type: "pan", dx: arrow[0] * step, dy: arrow[1] * step };
  }

  // Space and Enter press the focused button.
  if (input.onControl && (isSpace(key) || key === "Enter")) return null;

  switch (key) {
    case "Home":
      return { type: "recentre" };
    case "*":
      return { type: "rbl" };
    case "/":
      return { type: "site" };
    case "?":
      return { type: "help" };
    case "Enter":
      return null;
  }
  return scopeCommand(key);
}
