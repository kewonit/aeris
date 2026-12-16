import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_SCOPE_SETTINGS,
  DEFAULT_SCOPE_STATE,
  RANGE_LADDER,
  SCOPE_STORAGE_KEY,
  SCOPE_STORAGE_VERSION,
  applyScopeQuery,
  formatScopeQuery,
  normalizeScopeSettings,
  parseScopeQuery,
  parseStoredScope,
  queryRadiusNm,
  resetScopeSet,
  serializeScope,
  stepIn,
  stepRange,
  switchPreset,
  updateScopeSetting,
} from "./settings";
import type { ScopeSettings, ScopeState } from "./types";

function withRange(
  state: ScopeState,
  preset: ScopeState["preset"],
  range: number,
): ScopeState {
  return {
    ...state,
    sets: { ...state.sets, [preset]: { ...state.sets[preset], range } },
  };
}

test("each preset starts from its own defaults", () => {
  const terminal = DEFAULT_SCOPE_SETTINGS.terminal;
  const enroute = DEFAULT_SCOPE_SETTINGS.enroute;

  assert.equal(terminal.range, 40);
  assert.equal(terminal.ringSpacing, 10);
  assert.equal(terminal.maps.awy, false);
  assert.equal(terminal.ptl, 0);
  assert.deepEqual(terminal.altFilter, { lo: 0, hi: 240 });
  assert.deepEqual(terminal.brite, { map: 80, data: 90, wx: 30 });

  assert.equal(enroute.range, 80);
  assert.equal(enroute.ringSpacing, 20);
  assert.equal(enroute.maps.awy, true);
  assert.equal(enroute.ptl, 1);
  assert.deepEqual(enroute.altFilter, { lo: 0, hi: 600 });
  assert.deepEqual(enroute.brite, { map: 75, data: 100, wx: 30 });

  assert.deepEqual(normalizeScopeSettings(undefined, "terminal"), terminal);
  assert.deepEqual(normalizeScopeSettings({}, "enroute"), enroute);
  assert.equal(DEFAULT_SCOPE_STATE.preset, "terminal");
  assert.equal(parseStoredScope(null), DEFAULT_SCOPE_STATE);
});

test("a saved range outside 5 to 250 is pulled back in", () => {
  const range = (value: unknown) =>
    normalizeScopeSettings({ range: value }, "terminal").range;

  assert.equal(range(2), 5);
  assert.equal(range(900), 250);
  assert.equal(range(42.37), 42.4);
  assert.equal(range(Number.NaN), 40);
  assert.equal(range("60"), 40);
});

test("ring spacing snaps to off, 2, 5, 10 or 20", () => {
  const spacing = (value: number) =>
    normalizeScopeSettings({ ringSpacing: value }, "terminal").ringSpacing;

  assert.equal(spacing(0.9), 0);
  assert.equal(spacing(1.2), 2);
  assert.equal(spacing(7), 5);
  assert.equal(spacing(16), 20);
  assert.equal(spacing(50), 20);
  assert.equal(spacing(-5), 0);
});

test("brightness moves in steps of 5 and data never goes dark", () => {
  const brite = normalizeScopeSettings(
    { brite: { map: 83, data: 10, wx: 99 } },
    "terminal",
  ).brite;

  assert.deepEqual(brite, { map: 85, data: 40, wx: 60 });
});

test("a track line length snaps to the look's own steps", () => {
  const ptl = (value: number, preset: "terminal" | "enroute") =>
    normalizeScopeSettings({ ptl: value }, preset).ptl;

  assert.equal(ptl(1.3, "terminal"), 1.5);
  assert.equal(ptl(0.2, "terminal"), 0);
  assert.equal(ptl(9, "terminal"), 5);
  assert.equal(ptl(4.6, "enroute"), 5);
  assert.equal(ptl(0.5, "enroute"), 0);
  assert.equal(ptl(1.5, "enroute"), 1);
});

test("whole-number settings are rounded into their limits", () => {
  const settings = normalizeScopeSettings(
    {
      history: 14.2,
      leaderLen: -3,
      charSize: 2.6,
      listSize: 7,
      jRing: 2.7,
      leaderDir: "NNE",
      wx: "yes",
      conflictAlert: false,
    },
    "terminal",
  );

  assert.equal(settings.history, 10);
  assert.equal(settings.leaderLen, 0);
  assert.equal(settings.charSize, 3);
  assert.equal(settings.listSize, 2);
  assert.equal(settings.jRing, 2.5);
  assert.equal(settings.leaderDir, "auto");
  assert.equal(settings.wx, false);
  assert.equal(settings.conflictAlert, false);
});

test("the filter's floor stays below its ceiling", () => {
  const filter = (lo: unknown, hi: unknown) =>
    normalizeScopeSettings({ altFilter: { lo, hi } }, "terminal").altFilter;

  assert.deepEqual(filter(300, 100), { lo: 100, hi: 300 });
  assert.deepEqual(filter(50, 50), { lo: 50, hi: 51 });
  assert.deepEqual(filter(999, 999), { lo: 998, hi: 999 });
  assert.deepEqual(filter(-5, 2000), { lo: 0, hi: 999 });
  assert.deepEqual(filter(300, "x"), { lo: 240, hi: 300 });
});

test("settings from an older version keep what fits and default the rest", () => {
  const raw = JSON.stringify({
    v: 0,
    data: {
      preset: "enroute",
      sets: {
        enroute: {
          range: 120,
          ringSpacing: "wide",
          maps: { awy: false, geo: "on" },
          retired: true,
        },
      },
    },
  });
  const state = parseStoredScope(raw);

  assert.equal(state.preset, "enroute");
  assert.equal(state.sets.enroute.range, 120);
  assert.equal(state.sets.enroute.ringSpacing, 20);
  assert.equal(state.sets.enroute.maps.awy, false);
  assert.equal(state.sets.enroute.maps.geo, true);
  assert.equal("retired" in state.sets.enroute, false);
  assert.deepEqual(state.sets.terminal, DEFAULT_SCOPE_SETTINGS.terminal);
});

test("unreadable storage falls back to defaults", () => {
  for (const raw of ["", "not json", "null", "[]", "42", '{"v":1}', '{"v":1,"data":5}']) {
    assert.deepEqual(parseStoredScope(raw), DEFAULT_SCOPE_STATE, raw);
  }
  const badPreset = parseStoredScope(
    JSON.stringify({ v: 1, data: { preset: "oceanic", sets: {} } }),
  );
  assert.equal(badPreset.preset, "terminal");
});

test("a saved state reads back as it was written", () => {
  const state = withRange(switchPreset(DEFAULT_SCOPE_STATE, "enroute"), "enroute", 150);
  const raw = serializeScope(state);

  assert.equal(SCOPE_STORAGE_KEY, "aeris:scope");
  assert.equal(JSON.parse(raw).v, SCOPE_STORAGE_VERSION);
  assert.deepEqual(parseStoredScope(raw), state);
});

test("switching preset keeps each look's own settings", () => {
  const terminal60 = withRange(DEFAULT_SCOPE_STATE, "terminal", 60);
  const enroute = switchPreset(terminal60, "enroute");

  assert.equal(enroute.preset, "enroute");
  assert.equal(enroute.sets.enroute.range, 80);
  assert.equal(switchPreset(enroute, "terminal").sets.terminal.range, 60);
  assert.equal(switchPreset(terminal60, "terminal"), terminal60);
});

test("a change touches only the look on screen and stays within limits", () => {
  const changed = updateScopeSetting(DEFAULT_SCOPE_STATE, "range", 400);

  assert.equal(changed.sets.terminal.range, 250);
  assert.equal(changed.sets.enroute, DEFAULT_SCOPE_STATE.sets.enroute);
  assert.equal(
    updateScopeSetting(DEFAULT_SCOPE_STATE, "range", 40),
    DEFAULT_SCOPE_STATE,
  );

  const maps: ScopeSettings["maps"] = { ...DEFAULT_SCOPE_SETTINGS.terminal.maps, awy: true };
  assert.equal(updateScopeSetting(changed, "maps", maps).sets.terminal.maps.awy, true);
});

test("reset puts only the look on screen back to its defaults", () => {
  const both = withRange(withRange(DEFAULT_SCOPE_STATE, "terminal", 60), "enroute", 150);
  const reset = resetScopeSet(both);

  assert.equal(reset.preset, "terminal");
  assert.equal(reset.sets.terminal.range, 40);
  assert.equal(reset.sets.enroute.range, 150);
});

test("a step from between two steps goes to the next one that way", () => {
  const steps = [0, 2, 5, 10, 20] as const;

  assert.equal(stepIn(steps, 5, 1), 10);
  assert.equal(stepIn(steps, 5, -1), 2);
  assert.equal(stepIn(steps, 7, 1), 10);
  assert.equal(stepIn(steps, 7, -1), 5);
  assert.equal(stepIn(steps, 20, 1), 20);
  assert.equal(stepIn(steps, 0, -1), 0);
  assert.equal(stepIn(steps, 99, -1), 20);
});

test("range steps along the ladder and stops at both ends", () => {
  assert.equal(stepRange(40, 1), 50);
  assert.equal(stepRange(40, -1), 30);
  assert.equal(stepRange(45, 1), 50);
  assert.equal(stepRange(45, -1), 40);
  assert.equal(stepRange(250, 1), 250);
  assert.equal(stepRange(5, -1), 5);
  assert.equal(stepRange(RANGE_LADDER[0], 1), RANGE_LADDER[1]);

  assert.equal(stepRange(40, 1, true), 41);
  assert.equal(stepRange(40, -1, true), 39);
  assert.equal(stepRange(40.3, -1, true), 40);
  assert.equal(stepRange(40.3, 1, true), 41);
  assert.equal(stepRange(5, -1, true), 5);
  assert.equal(stepRange(250, 1, true), 250);
});

test("the address carries range and mode only when they differ from the defaults", () => {
  const enroute = switchPreset(DEFAULT_SCOPE_STATE, "enroute");

  assert.equal(formatScopeQuery(DEFAULT_SCOPE_STATE), "");
  assert.equal(formatScopeQuery(withRange(DEFAULT_SCOPE_STATE, "terminal", 60)), "?range=60");
  assert.equal(formatScopeQuery(withRange(DEFAULT_SCOPE_STATE, "terminal", 40.3)), "");
  assert.equal(formatScopeQuery(enroute), "?mode=enrt");
  assert.equal(formatScopeQuery(withRange(enroute, "enroute", 60)), "?range=60&mode=enrt");
  // The other look's range is not this view's business.
  assert.equal(formatScopeQuery(withRange(DEFAULT_SCOPE_STATE, "enroute", 60)), "");
});

test("a bad range or mode in the address is ignored", () => {
  assert.deepEqual(parseScopeQuery(""), {});
  assert.deepEqual(parseScopeQuery("?range=abc&mode=xyz"), {});
  assert.deepEqual(parseScopeQuery("?range=1000"), {});
  assert.deepEqual(parseScopeQuery("?range=4"), {});
  assert.deepEqual(parseScopeQuery("?range=40.5"), {});
  assert.deepEqual(parseScopeQuery("?range=-60"), {});
  assert.deepEqual(parseScopeQuery("?mode=toString"), {});
  assert.deepEqual(parseScopeQuery("?range=60&mode=enrt"), { range: 60, preset: "enroute" });
  assert.deepEqual(parseScopeQuery("range=250&mode=TRML"), { range: 250, preset: "terminal" });
});

test("the address wins over the saved settings for the visit", () => {
  const saved = withRange(DEFAULT_SCOPE_STATE, "terminal", 60);
  const visit = applyScopeQuery(saved, { range: 100, preset: "enroute" });

  assert.equal(visit.preset, "enroute");
  assert.equal(visit.sets.enroute.range, 100);
  assert.equal(visit.sets.terminal.range, 60);
  assert.equal(applyScopeQuery(saved, {}), saved);
  assert.equal(applyScopeQuery(saved, { range: 30 }).sets.terminal.range, 30);
  assert.equal(formatScopeQuery(visit), "?range=100&mode=enrt");
});

test("the query radius never passes 250 miles", () => {
  assert.equal(queryRadiusNm(5), 50);
  assert.equal(queryRadiusNm(40), 100);
  assert.equal(queryRadiusNm(80), 150);
  assert.equal(queryRadiusNm(250), 250);
  assert.equal(queryRadiusNm(1000), 250);
  for (const range of RANGE_LADDER) {
    const radius = queryRadiusNm(range);
    assert.ok(radius <= 250, `${range} nm asks for ${radius}`);
    assert.ok(radius >= Math.min(250, range * 1.8), `${range} nm asks for ${radius}`);
    assert.equal(radius % 50, 0);
  }
});
