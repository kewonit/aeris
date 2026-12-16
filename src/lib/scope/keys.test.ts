import assert from "node:assert/strict";
import test from "node:test";

import { scopeKeyAction, type ScopeKeyInput } from "./keys";

function press(key: string, extra: Partial<ScopeKeyInput> = {}) {
  return scopeKeyAction({
    key,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    inEditable: false,
    onControl: false,
    ...extra,
  });
}

test("letters and digits always go to the preview area", () => {
  assert.deepEqual(press("d"), { type: "type", char: "D" });
  assert.deepEqual(press("Q", { shiftKey: true }), { type: "type", char: "Q" });
  assert.deepEqual(press("7"), { type: "type", char: "7" });
  assert.deepEqual(press("a", { onControl: true }), { type: "type", char: "A" });
  // Once the preview area has focus, its input takes them itself.
  assert.equal(press("a", { inEditable: true }), null);
  assert.equal(press("é"), null);
});

test("escape is always escape", () => {
  assert.deepEqual(press("Escape"), { type: "escape" });
  assert.deepEqual(press("Escape", { inEditable: true }), { type: "escape" });
  assert.deepEqual(press("Escape", { onControl: true }), { type: "escape" });
  assert.deepEqual(press("Escape", { shiftKey: true }), { type: "escape" });
});

test("keys held with Ctrl, Cmd or Alt are left to the browser", () => {
  for (const mod of ["ctrlKey", "metaKey", "altKey"] as const) {
    assert.equal(press("a", { [mod]: true }), null, mod);
    assert.equal(press("-", { [mod]: true }), null, mod);
    assert.equal(press("ArrowUp", { [mod]: true }), null, mod);
    assert.equal(press("Escape", { [mod]: true }), null, mod);
  }
});

test("arrows pan unless a control has focus", () => {
  assert.deepEqual(press("ArrowUp"), { type: "pan", dx: 0, dy: -100 });
  assert.deepEqual(press("ArrowDown"), { type: "pan", dx: 0, dy: 100 });
  assert.deepEqual(press("ArrowLeft"), { type: "pan", dx: -100, dy: 0 });
  assert.deepEqual(press("ArrowRight", { shiftKey: true }), { type: "pan", dx: 300, dy: 0 });
  assert.equal(press("ArrowUp", { onControl: true }), null);
  assert.equal(press("ArrowLeft", { inEditable: true }), null);
});

test("minus widens the range and plus narrows it, a whole step either way", () => {
  assert.deepEqual(press("-"), { type: "range", dir: 1, fine: false });
  assert.deepEqual(press("_", { shiftKey: true }), { type: "range", dir: 1, fine: false });
  assert.deepEqual(press("="), { type: "range", dir: -1, fine: false });
  // "+" is Shift and "=" on most keyboards: still a whole step, as "-" is.
  assert.deepEqual(press("+", { shiftKey: true }), { type: "range", dir: -1, fine: false });
  assert.deepEqual(press("+"), { type: "range", dir: -1, fine: false });
  assert.deepEqual(press("-", { inEditable: true }), { type: "range", dir: 1, fine: false });
});

test("space keys the radio except on a focused control", () => {
  assert.deepEqual(press(" "), { type: "radio" });
  assert.deepEqual(press(" ", { inEditable: true }), { type: "radio" });
  assert.equal(press(" ", { onControl: true }), null);
  assert.equal(press("Enter", { onControl: true }), null);
  assert.equal(press("Enter"), null);
});

test("brackets cycle aircraft and comma and period change the track line", () => {
  for (const inEditable of [false, true]) {
    assert.deepEqual(press("[", { inEditable }), { type: "cycle", dir: -1 });
    assert.deepEqual(press("]", { inEditable }), { type: "cycle", dir: 1 });
    assert.deepEqual(press(",", { inEditable }), { type: "ptl", dir: -1 });
    assert.deepEqual(press(".", { inEditable }), { type: "ptl", dir: 1 });
  }
});

test("the scope's tool keys work outside the preview area only", () => {
  assert.deepEqual(press("Home"), { type: "recentre" });
  assert.deepEqual(press("*", { shiftKey: true }), { type: "rbl" });
  assert.deepEqual(press("/"), { type: "site" });
  assert.deepEqual(press("?", { shiftKey: true }), { type: "help" });
  assert.deepEqual(press("?", { onControl: true }), { type: "help" });

  for (const key of ["Home", "*", "/", "?", "Enter", "Backspace"]) {
    assert.equal(press(key, { inEditable: true }), null, key);
  }
  assert.equal(press("Tab"), null);
  assert.equal(press("Backspace"), null);
});
