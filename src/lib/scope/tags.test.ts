import assert from "node:assert/strict";
import test from "node:test";

import {
  markInRect,
  MAX_TAGS,
  MIN_TAGS,
  placeTags,
  rectsOverlap,
  TAG_EDGE_PX,
  tagAlign,
  tagLimit,
  type TagInput,
  type TagMark,
  type TagRect,
  type TagSide,
} from "./tags";

const VIEW = { w: 400, h: 300 };
const tag = (id: string, x: number, y: number, over: Partial<TagInput> = {}): TagInput => ({
  id,
  x,
  y,
  r: 7,
  w: 70,
  h: 28,
  forced: false,
  ...over,
});
const boxOf = (input: TagInput, rect: TagRect): TagRect => ({ ...rect, x: input.x + rect.x, y: input.y + rect.y });
const place = (inputs: TagInput[], marks: TagMark[] = inputs, clear: TagRect[] = [], limit = 50) =>
  placeTags(inputs, marks, clear, VIEW, { limit });

test("a label sits beside its aircraft, on the right when there is room", () => {
  const places = place([tag("a", 200, 150)]);
  assert.equal(places.get("a")!.side, "right");
  assert.ok(places.get("a")!.rect.x > 7);
});

test("a label turns away from the edge, a plane and the controls", () => {
  assert.equal(place([tag("a", 370, 150)]).get("a")!.side, "left");
  const beside = { id: "b", x: 240, y: 150, r: 7 };
  assert.equal(place([tag("a", 200, 150)], [beside]).get("a")!.side, "left");
  const bar = { x: 210, y: 120, w: 190, h: 60 };
  assert.equal(place([tag("a", 200, 150)], [], [bar]).get("a")!.side, "left");
});

test("a label with no free side is left out, and the next one is tried", () => {
  const ring = [
    { id: "e", x: 240, y: 150, r: 7 },
    { id: "w", x: 160, y: 150, r: 7 },
    { id: "s", x: 200, y: 180, r: 7 },
    { id: "n", x: 200, y: 120, r: 7 },
  ];
  const places = place([tag("a", 200, 150), tag("b", 60, 250)], ring, [], 1);
  assert.equal(places.has("a"), false);
  assert.equal(places.has("b"), true);
});

test("a line of aircraft coming in to land are all named", () => {
  // Heathrow's final approach, 8 nmi across: names wider than half the gap between aircraft.
  const line = [
    tag("a", 40, 150, { w: 115 }),
    tag("b", 180, 150, { w: 90 }),
    tag("c", 330, 150, { w: 126 }),
    tag("d", 465, 150, { w: 126 }),
  ];
  const places = placeTags(line, line, [], { w: 560, h: 300 }, { limit: 12 });
  assert.equal(places.size, 4);
  assert.match(places.get("c")!.side, /^(below|above)Right$/);
});

test("a label's lines keep to the edge nearest its aircraft", () => {
  assert.equal(tagAlign("right"), "left");
  assert.equal(tagAlign("left"), "right");
  assert.equal(tagAlign("above"), "center");
  assert.equal(tagAlign("belowRight"), "left");
  assert.equal(tagAlign("aboveLeft"), "right");
});

test("a label keeps its side while that side is free", () => {
  const previous = new Map<string, TagSide>([["a", "above"]]);
  const at = (marks: TagMark[]) => placeTags([tag("a", 200, 150)], marks, [], VIEW, { limit: 5, previous });
  assert.equal(at([]).get("a")!.side, "above");
  assert.equal(at([{ id: "n", x: 200, y: 120, r: 7 }]).get("a")!.side, "right");
});

test("the picked aircraft is always named, and spends none of the limit", () => {
  const crowd = Array.from({ length: 60 }, (_, i) => ({
    id: `m${i}`,
    x: 140 + (i % 10) * 13,
    y: 110 + Math.floor(i / 10) * 15,
    r: 7,
  }));
  const picked = tag("a", 200, 150, { forced: true });
  const places = place([tag("b", 40, 270), picked], crowd, [], 1);
  assert.ok(places.has("a"));
  assert.ok(places.has("b"));
});

test("tagLimit grows with the screen, within its limits", () => {
  assert.equal(tagLimit(375, 700), MIN_TAGS);
  assert.equal(tagLimit(1280, 800), 11);
  assert.equal(tagLimit(3840, 2160), MAX_TAGS);
  assert.equal(tagLimit(0, 0), MIN_TAGS);
});

test("in any crowd, no label touches another, a plane, a control or the edge", () => {
  let seed = 7;
  const random = () => {
    seed = (seed * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return seed / 4_294_967_296;
  };
  let drawn = 0;
  for (let run = 0; run < 300; run += 1) {
    const view = run % 2 ? { w: 375, h: 700 } : { w: 1280, h: 800 };
    const count = 10 + Math.floor(random() * 250);
    const inputs = Array.from({ length: count }, (_, i) =>
      tag(`t${i}`, random() * view.w, random() * view.h, {
        r: 5 + random() * 5,
        w: 40 + random() * 90,
        forced: i === 0 && run % 3 === 0,
      }),
    );
    const controls = [
      { x: 16, y: view.h - 52, w: 260, h: 36 },
      { x: view.w - 48, y: view.h - 160, w: 32, h: 100 },
      { x: 16, y: 16, w: 160, h: 36 },
    ];
    const places = placeTags(inputs, inputs, controls, view, { limit: tagLimit(view.w, view.h) });
    const boxes = [...places].map(([id, p]) => {
      const input = inputs.find((i) => i.id === id)!;
      return { input, box: boxOf(input, p.rect) };
    });
    drawn += boxes.length;
    boxes.forEach(({ input, box }, i) => {
      assert.ok(box.x >= TAG_EDGE_PX && box.y >= TAG_EDGE_PX, "off the edge");
      assert.ok(box.x + box.w <= view.w - TAG_EDGE_PX && box.y + box.h <= view.h - TAG_EDGE_PX, "off the edge");
      assert.ok(!controls.some((c) => rectsOverlap(c, box)), "over a control");
      for (const other of boxes.slice(i + 1)) assert.ok(!rectsOverlap(box, other.box), "over a label");
      // A picked aircraft's label has a solid plate, so it alone may cover a plane.
      if (!input.forced) assert.ok(!inputs.some((m) => m.id !== input.id && markInRect(m, box)), "over a plane");
    });
  }
  assert.ok(drawn > 1_000, `only ${drawn} labels drawn`);
});
