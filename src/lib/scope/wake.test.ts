import assert from "node:assert/strict";
import test from "node:test";

import { isB757, isSuper, markSize, terminalWakeSuffix, wakeCategory } from "./wake";

test("wake comes from type, then category, else nothing", () => {
  // The type wins over a category that says otherwise.
  assert.equal(wakeCategory("A388", 6), "J");
  assert.equal(wakeCategory("B77W", 4), "H");
  assert.equal(wakeCategory("C172", 6), "L");
  assert.equal(wakeCategory("B738", null), "M");
  // An unknown type falls back to the emitter category.
  assert.equal(wakeCategory("ZZZZ", 6), "H");
  assert.equal(wakeCategory(null, 2), "L");
  assert.equal(wakeCategory(undefined, 4), "M");
  assert.equal(wakeCategory("", 12), "L");
  // Neither: nothing.
  assert.equal(wakeCategory(null, null), null);
  assert.equal(wakeCategory("ZZZZ", 8), null);
  assert.equal(wakeCategory(null, 0), null);
});

test("type designators are read in any case and spacing", () => {
  assert.equal(wakeCategory(" a388 ", null), "J");
  assert.equal(wakeCategory("b789", null), "H");
});

test("turboprops and light jets up to 7,000 kg are light", () => {
  for (const type of ["C208", "PC12", "BE20", "BE9L", "C25A", "E50P"]) {
    assert.equal(wakeCategory(type, 4), "L", type);
  }
});

test("the 757 is medium by weight", () => {
  assert.equal(wakeCategory("B752", null), "M");
  assert.equal(wakeCategory("B753", null), "M");
  assert.ok(isB757("b752"));
  assert.ok(!isB757("B738"));
});

test("only the A380 and An-225 are super", () => {
  assert.ok(isSuper("A388"));
  assert.ok(isSuper("A225"));
  assert.ok(!isSuper("B748"));
  assert.ok(!isSuper(null));
});

test("a heavy, a super and a 757 read H, J and F on a terminal scope", () => {
  assert.equal(terminalWakeSuffix({ typeCode: "B77W", wake: "H" }), "H");
  assert.equal(terminalWakeSuffix({ typeCode: "A388", wake: "J" }), "J");
  assert.equal(terminalWakeSuffix({ typeCode: "B752", wake: "M" }), "F");
  assert.equal(terminalWakeSuffix({ typeCode: "B738", wake: "M" }), "");
  assert.equal(terminalWakeSuffix({ typeCode: null, wake: "L" }), "");
});

test("the plain view draws a mark in four sizes", () => {
  assert.equal(markSize({ wake: "L" }), "small");
  assert.equal(markSize({ wake: "M" }), "medium");
  assert.equal(markSize({ wake: "H" }), "large");
  assert.equal(markSize({ wake: "J" }), "large");
  // Unknown is drawn as an airliner, neither boasting nor hiding.
  assert.equal(markSize({ wake: null }), "medium");
  // A helicopter has its own shape, whatever its weight.
  assert.equal(markSize({ wake: "L", rotorcraft: true }), "rotor");
  assert.equal(markSize({ wake: "M", rotorcraft: true }), "rotor");
  assert.equal(markSize({ wake: "H", rotorcraft: false }), "large");
});
