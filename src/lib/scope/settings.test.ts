import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_SCOPE_SETTINGS,
  DEFAULT_SCOPE_STATE,
  PTL_STEPS,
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

/** The defaults with the terminal look on screen. */
const TERMINAL = switchPreset(DEFAULT_SCOPE_STATE, "terminal");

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

  assert.equal(terminal.range, 30);
  assert.equal(terminal.ringSpacing, 5);
  assert.equal(terminal.maps.nav, false);
  assert.equal(terminal.maps.awy, false);
  assert.equal(terminal.ptl, 0);
  assert.deepEqual(terminal.altFilter, { lo: 0, hi: 170 });
  assert.deepEqual(terminal.brite, { map: 55, data: 90, wx: 30 });

  assert.equal(enroute.range, 60);
  assert.equal(enroute.ringSpacing, 10);
  assert.equal(enroute.maps.awy, true);
  assert.equal(enroute.ptl, 1);
  assert.deepEqual(enroute.altFilter, { lo: 60, hi: 600 });
  assert.deepEqual(enroute.brite, { map: 70, data: 100, wx: 30 });

  assert.deepEqual(normalizeScopeSettings(undefined, "terminal"), terminal);
  assert.deepEqual(normalizeScopeSettings({}, "enroute"), enroute);
  assert.equal(DEFAULT_SCOPE_STATE.preset, "plain");
  assert.equal(parseStoredScope(null), DEFAULT_SCOPE_STATE);
});

test("the plain look opens close in, with every height and no alerts", () => {
  assert.deepEqual(DEFAULT_SCOPE_SETTINGS.plain, {
    range: 25,
    ringSpacing: 10,
    maps: {
      geo: true,
      rwy: true,
      fix: false,
      nav: false,
      awy: false,
      airspace: false,
      labels: false,
    },
    wx: false,
    brite: { map: 100, data: 100, wx: 30 },
    history: 5,
    ptl: 0,
    leaderDir: "auto",
    leaderLen: 2,
    charSize: 1,
    listSize: 1,
    altFilter: { lo: 0, hi: 999 },
    jRing: 0,
    conflictAlert: false,
  });
  assert.deepEqual(normalizeScopeSettings(undefined, "plain"), DEFAULT_SCOPE_SETTINGS.plain);
  assert.ok(Object.isFrozen(DEFAULT_SCOPE_SETTINGS.plain.maps));

  assert.deepEqual(PTL_STEPS.plain, [0, 1, 2]);
  const ptl = (value: number) => normalizeScopeSettings({ ptl: value }, "plain").ptl;
  assert.equal(ptl(1.4), 1);
  assert.equal(ptl(5), 2);
  assert.equal(ptl(0.4), 0);
});

test("a saved range outside 5 to 250 is pulled back in", () => {
  const range = (value: unknown) =>
    normalizeScopeSettings({ range: value }, "terminal").range;

  assert.equal(range(2), 5);
  assert.equal(range(900), 250);
  assert.equal(range(42.37), 42.4);
  assert.equal(range(Number.NaN), 30);
  assert.equal(range("60"), 30);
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
  assert.deepEqual(filter(300, "x"), { lo: 170, hi: 300 });
});

test("saved settings keep what fits and default the rest", () => {
  const raw = JSON.stringify({
    v: SCOPE_STORAGE_VERSION,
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
  assert.equal(state.sets.enroute.ringSpacing, 10);
  assert.equal(state.sets.enroute.maps.awy, false);
  assert.equal(state.sets.enroute.maps.geo, true);
  assert.equal("retired" in state.sets.enroute, false);
  assert.deepEqual(state.sets.terminal, DEFAULT_SCOPE_SETTINGS.terminal);
  assert.deepEqual(state.sets.plain, DEFAULT_SCOPE_SETTINGS.plain);
});

test("anything saved for the looks as they were is dropped, so the visit starts plain", () => {
  const v1 = JSON.stringify({
    v: 1,
    data: {
      preset: "enroute",
      sets: {
        terminal: { ...DEFAULT_SCOPE_SETTINGS.terminal, range: 60 },
        enroute: { ...DEFAULT_SCOPE_SETTINGS.enroute, range: 150 },
      },
    },
  });
  assert.equal(parseStoredScope(v1), DEFAULT_SCOPE_STATE);
  // Unversioned or oddly versioned saves are no better.
  for (const v of [undefined, 0, 2, "3", null]) {
    const raw = JSON.stringify({ v, data: { preset: "terminal", sets: {} } });
    assert.equal(parseStoredScope(raw), DEFAULT_SCOPE_STATE, String(v));
  }
});

test("a save without a plain set, or a broken one, gets the plain defaults", () => {
  const sets = {
    terminal: { ...DEFAULT_SCOPE_SETTINGS.terminal, range: 60 },
    enroute: { ...DEFAULT_SCOPE_SETTINGS.enroute, range: 150 },
  };
  const missing = parseStoredScope(
    JSON.stringify({ v: SCOPE_STORAGE_VERSION, data: { preset: "terminal", sets } }),
  );
  assert.equal(missing.preset, "terminal");
  assert.deepEqual(missing.sets.plain, DEFAULT_SCOPE_SETTINGS.plain);
  assert.equal(missing.sets.terminal.range, 60);
  assert.equal(missing.sets.enroute.range, 150);

  const broken = parseStoredScope(
    JSON.stringify({ v: SCOPE_STORAGE_VERSION, data: { preset: "plain", sets: { ...sets, plain: "big" } } }),
  );
  assert.equal(broken.preset, "plain");
  assert.deepEqual(broken.sets.plain, DEFAULT_SCOPE_SETTINGS.plain);
  assert.equal(broken.sets.terminal.range, 60);

  const partly = parseStoredScope(
    JSON.stringify({
      v: SCOPE_STORAGE_VERSION,
      data: { preset: "plain", sets: { ...sets, plain: { range: "far", history: 3, ptl: 9 } } },
    }),
  );
  assert.equal(partly.sets.plain.range, DEFAULT_SCOPE_SETTINGS.plain.range);
  assert.equal(partly.sets.plain.history, 3);
  assert.equal(partly.sets.plain.ptl, 2);
  assert.equal(partly.sets.enroute.range, 150);
});

test("unreadable storage falls back to defaults", () => {
  for (const raw of ["", "not json", "null", "[]", "42", '{"v":1}', '{"v":1,"data":5}']) {
    assert.deepEqual(parseStoredScope(raw), DEFAULT_SCOPE_STATE, raw);
  }
  const badPreset = parseStoredScope(
    JSON.stringify({ v: SCOPE_STORAGE_VERSION, data: { preset: "oceanic", sets: {} } }),
  );
  assert.equal(badPreset.preset, "plain");
});

test("a saved state reads back as it was written", () => {
  const state = withRange(switchPreset(DEFAULT_SCOPE_STATE, "enroute"), "enroute", 150);
  const raw = serializeScope(state);

  assert.equal(SCOPE_STORAGE_KEY, "aeris:scope");
  assert.equal(SCOPE_STORAGE_VERSION, 3);
  assert.equal(JSON.parse(raw).v, SCOPE_STORAGE_VERSION);
  assert.deepEqual(parseStoredScope(raw), state);

  const plain = updateScopeSetting(
    withRange(withRange(DEFAULT_SCOPE_STATE, "plain", 60), "terminal", 50),
    "history",
    8,
  );
  assert.deepEqual(parseStoredScope(serializeScope(plain)), plain);
});

test("switching preset keeps each look's own settings", () => {
  const terminal60 = withRange(TERMINAL, "terminal", 60);
  const enroute = switchPreset(terminal60, "enroute");

  assert.equal(enroute.preset, "enroute");
  assert.equal(enroute.sets.enroute.range, 60);
  assert.equal(switchPreset(enroute, "terminal").sets.terminal.range, 60);
  assert.equal(switchPreset(terminal60, "terminal"), terminal60);
});

test("a change touches only the look on screen and stays within limits", () => {
  const changed = updateScopeSetting(TERMINAL, "range", 400);

  assert.equal(changed.sets.terminal.range, 250);
  assert.equal(changed.sets.enroute, DEFAULT_SCOPE_STATE.sets.enroute);
  assert.equal(
    updateScopeSetting(TERMINAL, "range", 30),
    TERMINAL,
  );

  const maps: ScopeSettings["maps"] = { ...DEFAULT_SCOPE_SETTINGS.terminal.maps, awy: true };
  assert.equal(updateScopeSetting(changed, "maps", maps).sets.terminal.maps.awy, true);

  // The plain look keeps its own set too.
  const plain = updateScopeSetting(DEFAULT_SCOPE_STATE, "range", 60);
  assert.equal(plain.sets.plain.range, 60);
  assert.equal(plain.sets.terminal, DEFAULT_SCOPE_STATE.sets.terminal);
  assert.equal(plain.sets.enroute, DEFAULT_SCOPE_STATE.sets.enroute);
  assert.equal(switchPreset(switchPreset(plain, "enroute"), "plain").sets.plain.range, 60);
});

test("reset puts only the look on screen back to its defaults", () => {
  const both = withRange(withRange(TERMINAL, "terminal", 60), "enroute", 150);
  const reset = resetScopeSet(both);

  assert.equal(reset.preset, "terminal");
  assert.equal(reset.sets.terminal.range, 30);
  assert.equal(reset.sets.enroute.range, 150);

  const plain = resetScopeSet(withRange(switchPreset(both, "plain"), "plain", 80));
  assert.equal(plain.sets.plain, DEFAULT_SCOPE_SETTINGS.plain);
  assert.equal(plain.sets.terminal.range, 60);
  assert.equal(plain.sets.enroute.range, 150);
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
  assert.equal(formatScopeQuery(withRange(DEFAULT_SCOPE_STATE, "plain", 60)), "?range=60");
  assert.equal(formatScopeQuery(withRange(DEFAULT_SCOPE_STATE, "plain", 25.3)), "");
  assert.equal(formatScopeQuery(TERMINAL), "?mode=trml");
  assert.equal(formatScopeQuery(withRange(TERMINAL, "terminal", 60)), "?range=60&mode=trml");
  assert.equal(formatScopeQuery(withRange(TERMINAL, "terminal", 30.3)), "?mode=trml");
  assert.equal(formatScopeQuery(enroute), "?mode=enrt");
  assert.equal(formatScopeQuery(withRange(enroute, "enroute", 80)), "?range=80&mode=enrt");
  // The other looks' ranges are not this view's business.
  assert.equal(formatScopeQuery(withRange(DEFAULT_SCOPE_STATE, "enroute", 60)), "");
  assert.equal(formatScopeQuery(withRange(TERMINAL, "plain", 60)), "?mode=trml");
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
  assert.deepEqual(parseScopeQuery("?mode=plain"), { preset: "plain" });
  assert.deepEqual(parseScopeQuery("?mode=trml"), { preset: "terminal" });
  assert.deepEqual(parseScopeQuery("?mode=enrt&range=30"), { range: 30, preset: "enroute" });
});

test("each look's address opens that look", () => {
  for (const state of [DEFAULT_SCOPE_STATE, TERMINAL, switchPreset(DEFAULT_SCOPE_STATE, "enroute")]) {
    const query = formatScopeQuery(withRange(state, state.preset, 100));
    const visit = applyScopeQuery(DEFAULT_SCOPE_STATE, parseScopeQuery(query));
    assert.equal(visit.preset, state.preset, query);
    assert.equal(visit.sets[state.preset].range, 100, query);
  }
  // No mode keeps the saved look; mode=plain asks for the plain one over it.
  assert.equal(applyScopeQuery(TERMINAL, parseScopeQuery("")).preset, "terminal");
  assert.equal(applyScopeQuery(TERMINAL, parseScopeQuery("?mode=plain")).preset, "plain");
});

test("the address wins over the saved settings for the visit", () => {
  const saved = withRange(TERMINAL, "terminal", 60);
  const visit = applyScopeQuery(saved, { range: 100, preset: "enroute" });

  assert.equal(visit.preset, "enroute");
  assert.equal(visit.sets.enroute.range, 100);
  assert.equal(visit.sets.terminal.range, 60);
  assert.equal(applyScopeQuery(saved, {}), saved);
  assert.equal(applyScopeQuery(saved, { range: 40 }).sets.terminal.range, 40);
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
