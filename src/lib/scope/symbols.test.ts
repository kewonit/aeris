import assert from "node:assert/strict";
import test from "node:test";

import { buildSymbolSdf, symbolIconId } from "./symbols";
import type { ScopeSymbolKind } from "./types";

const KINDS: readonly ScopeSymbolKind[] = [
  "vor",
  "vordme",
  "vortac",
  "tacan",
  "ndb",
  "ndbdme",
  "dme",
  "fix",
  "rnav",
  "airport",
];

function alphaAt(img: { width: number; data: Uint8ClampedArray }, col: number, row: number) {
  return img.data[(row * img.width + col) * 4 + 3];
}

/** Width and height, in CSS px, of the pixels on or inside the drawn edge. */
function inkedBox(img: { width: number; height: number; data: Uint8ClampedArray }, ratio: number) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let row = 0; row < img.height; row++) {
    for (let col = 0; col < img.width; col++) {
      if (alphaAt(img, col, row) < 191) continue;
      minX = Math.min(minX, col);
      maxX = Math.max(maxX, col);
      minY = Math.min(minY, row);
      maxY = Math.max(maxY, row);
    }
  }
  return { w: (maxX - minX + 1) / ratio, h: (maxY - minY + 1) / ratio };
}

test("every symbol kind yields an image whose stroke reaches alpha 191 and whose corners are transparent", () => {
  for (const kind of KINDS) {
    const img = buildSymbolSdf(kind);
    assert.equal(img.data.length, img.width * img.height * 4, kind);
    let peak = 0;
    for (let i = 3; i < img.data.length; i += 4) peak = Math.max(peak, img.data[i]);
    assert.ok(peak >= 191, `${kind} stroke peaks at ${peak}`);
    const last = img.width - 1;
    const bottom = img.height - 1;
    for (const [col, row] of [
      [0, 0],
      [last, 0],
      [0, bottom],
      [last, bottom],
    ]) {
      assert.equal(alphaAt(img, col, row), 0, `${kind} corner ${col},${row}`);
    }
  }
});

test("symbols are white, so the map can colour them", () => {
  const img = buildSymbolSdf("vor");
  for (let i = 0; i < img.data.length; i += 4) {
    assert.equal(img.data[i], 255);
    assert.equal(img.data[i + 1], 255);
    assert.equal(img.data[i + 2], 255);
  }
});

test("every symbol draws between 9 and 14 CSS pixels across", () => {
  for (const kind of KINDS) {
    const { w, h } = inkedBox(buildSymbolSdf(kind), 2);
    const size = Math.max(w, h);
    assert.ok(size >= 9 && size <= 14, `${kind} is ${w} by ${h}`);
  }
});

test("a symbol keeps its CSS size at any pixel ratio", () => {
  for (const kind of KINDS) {
    const two = inkedBox(buildSymbolSdf(kind, 2), 2);
    const three = inkedBox(buildSymbolSdf(kind, 3), 3);
    assert.ok(Math.abs(two.w - three.w) <= 1 && Math.abs(two.h - three.h) <= 1, kind);
  }
});

test("the stroke is thin: an outline symbol is clear in the middle", () => {
  for (const kind of ["vor", "dme", "fix", "airport"] as const) {
    const img = buildSymbolSdf(kind);
    const mid = Math.floor(img.width / 2);
    assert.ok(alphaAt(img, mid, mid) < 191, `${kind} centre`);
  }
  const ndb = buildSymbolSdf("ndb");
  const mid = Math.floor(ndb.width / 2);
  assert.ok(alphaAt(ndb, mid, mid) >= 191, "an NDB has a centre dot");
});

test("each kind of symbol looks different from the others, except the two NDBs", () => {
  const seen = new Map<string, ScopeSymbolKind>();
  for (const kind of KINDS) {
    if (kind === "ndbdme") continue;
    const img = buildSymbolSdf(kind);
    const key = `${img.width}:${Array.from(img.data).join(",")}`;
    assert.equal(seen.get(key), undefined, `${kind} matches ${seen.get(key)}`);
    seen.set(key, kind);
  }
});

test("icon ids are the kind with a scope prefix", () => {
  assert.equal(symbolIconId("vortac"), "scope-vortac");
});
