import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { inflateSync } from "node:zlib";

import { buildScopeFont } from "./font";
import { characterMap, GLYPHS } from "./glyphs";

/** A WOFF's tables, unpacked, so two builds compare whatever zlib made them. */
function tables(woff: Buffer): Map<string, Buffer> {
  assert.equal(woff.toString("latin1", 0, 4), "wOFF");
  const out = new Map<string, Buffer>();
  for (let i = 0; i < woff.readUInt16BE(12); i += 1) {
    const at = 44 + i * 20;
    const offset = woff.readUInt32BE(at + 4);
    const packed = woff.readUInt32BE(at + 8);
    const length = woff.readUInt32BE(at + 12);
    const data = woff.subarray(offset, offset + packed);
    const table = packed < length ? inflateSync(data) : data;
    assert.equal(table.length, length);
    out.set(woff.toString("latin1", at, at + 4), table);
  }
  return out;
}

test("the face on disk is the one its strokes build", () => {
  const disk = tables(readFileSync(new URL("../../src/components/scope/fonts/aeris-scope.woff", import.meta.url)));
  const built = tables(buildScopeFont());
  assert.deepEqual([...disk.keys()], [...built.keys()]);
  for (const [tag, table] of built) assert.ok(disk.get(tag)?.equals(table), `${tag}: run npm run data:scope-font`);
});

test("it has the tables a browser asks for", () => {
  const names = tables(buildScopeFont());
  for (const tag of ["OS/2", "cmap", "glyf", "head", "hhea", "hmtx", "loca", "maxp", "name", "post"]) {
    assert.ok(names.has(tag), tag);
  }
});

test("it covers everything the console letters", () => {
  const map = characterMap();
  const has = (c: string) => map.has(c.codePointAt(0)!);
  for (const c of "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,:;/-+*#()[]<>'\"?!%&") assert.ok(has(c), `no ${c}`);
  // Names from the airport list are typed as they are, and drawn in capitals.
  for (const c of "abczÉéüñøß×‹–−©·") assert.ok(has(c), `no ${c}`);
});

test("no two of its letters and digits are drawn alike", () => {
  const drawn = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"].map((c) => GLYPHS[c]);
  assert.ok(drawn.every(Boolean));
  assert.equal(new Set(drawn).size, 36);
});
