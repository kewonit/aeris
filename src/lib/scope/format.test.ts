import assert from "node:assert/strict";
import test from "node:test";

import {
  blinkOn,
  blockLevel,
  controllerRole,
  emergencyKind,
  emergencyLabel,
  formatAltitude,
  formatBlock,
  formatSpeedTens,
  nextTrend,
  PLAIN_NAME_MAX_CHARS,
  positionSymbol,
  plainName,
  pressureCorrectionFt,
  timeSharePhase,
  type FormatContext,
} from "./format";
import type { DataBlock, ScopeTarget } from "./types";

function target(over: Partial<ScopeTarget> = {}): ScopeTarget {
  return {
    id: "a1b2c3",
    callsign: "UAL899",
    registration: null,
    lng: -73.8,
    lat: 40.6,
    altitudeFt: 18_000,
    verticalRateFpm: 0,
    trend: 0,
    groundSpeedKt: 310,
    trackDeg: 90,
    squawk: "4521",
    typeCode: "B77W",
    wake: "H",
    emergency: null,
    ident: false,
    vfr: false,
    selectedAltFt: null,
    source: "adsb",
    status: "tracked",
    positionAgeMs: 0,
    filtered: false,
    distanceNm: 12,
    bearingDeg: 45,
    history: [],
    ...over,
  };
}

/** The airport's own arrival, unless a test says otherwise. */
function ctx(over: Partial<FormatContext> = {}): FormatContext {
  return {
    role: "A",
    preset: "terminal",
    selected: false,
    nowMs: 0,
    reducedMotion: false,
    alert: "none",
    ...over,
  };
}

function block(t: ScopeTarget, c: Partial<FormatContext> = {}): DataBlock {
  const formatted = formatBlock(t, ctx(c));
  assert.ok(formatted, "expected a block");
  return formatted;
}

function lines(b: DataBlock): string[] {
  return b.lines.map((line) => line.map((s) => s.text).join(""));
}

test("an altitude reads as three digits of hundreds of feet", () => {
  assert.equal(formatAltitude(4_500), "045");
  assert.equal(formatAltitude(18_000), "180");
  assert.equal(formatAltitude(36_049), "360");
  assert.equal(formatAltitude(0), "000");
  assert.equal(formatAltitude(140_000), "999");
});

test("a negative altitude reads N02 and a missing one XXX", () => {
  assert.equal(formatAltitude(-200), "N02");
  assert.equal(formatAltitude(-30), "000");
  assert.equal(formatAltitude(null), "XXX");
  assert.equal(formatAltitude(Number.NaN), "XXX");
  assert.deepEqual(lines(block(target({ altitudeFt: null })))[1].slice(0, 3), "XXX");
});

test("ground speed reads as two digits of tens of knots", () => {
  assert.equal(formatSpeedTens(254), "25");
  assert.equal(formatSpeedTens(310), "31");
  assert.equal(formatSpeedTens(45), "05");
  assert.equal(formatSpeedTens(1_200), "99");
  assert.equal(formatSpeedTens(null), "  ");
});

test("a climb arrow appears at 500 ft/min and stays until 200", () => {
  assert.equal(nextTrend(0, 499), 0);
  assert.equal(nextTrend(0, 500), 1);
  assert.equal(nextTrend(1, 300), 1);
  assert.equal(nextTrend(1, 200), 1);
  assert.equal(nextTrend(1, 199), 0);
  assert.equal(nextTrend(0, -500), -1);
  assert.equal(nextTrend(-1, -250), -1);
  assert.equal(nextTrend(-1, -100), 0);
  assert.equal(nextTrend(1, -600), -1);
  assert.equal(nextTrend(1, null), 0);
  // Only the en-route label shows it: a US approach scope has none.
  assert.equal(lines(block(target({ trend: 1 }), { preset: "enroute" }))[1], "180 ↑");
  assert.equal(lines(block(target({ trend: -1 }), { preset: "enroute" }))[1], "180 ↓");
  assert.equal(lines(block(target({ trend: 1, typeCode: null })))[1], "180  31 H");
});

test("time-share and blink run on the clock", () => {
  assert.equal(timeSharePhase(0), 0);
  assert.equal(timeSharePhase(1_999), 0);
  assert.equal(timeSharePhase(2_000), 1);
  assert.equal(timeSharePhase(2_999), 1);
  assert.equal(timeSharePhase(3_000), 0);
  assert.equal(timeSharePhase(-1), 1);
  assert.equal(blinkOn(0), true);
  assert.equal(blinkOn(499), true);
  assert.equal(blinkOn(500), false);
  assert.equal(blinkOn(1_000), true);
});

test("a terminal block shows altitude and speed for two seconds, runway and type for one", () => {
  const t = target();
  const at = (nowMs: number) => lines(block(t, { nowMs }))[1];
  assert.deepEqual(lines(block(t, { nowMs: 0 }))[0], "UAL899");
  assert.equal(at(0).trimEnd(), "180  31 H");
  assert.equal(at(1_999).trimEnd(), "180  31 H");
  assert.equal(at(2_000), "180  B77W");
  assert.equal(at(2_999), "180  B77W");
  assert.equal(at(3_000).trimEnd(), "180  31 H");
  // Lined up with a runway, that takes the altitude's place.
  assert.equal(lines(block(t, { nowMs: 2_000, runway: "04R" }))[1], "04R  B77W");
  assert.equal(lines(block(t, { nowMs: 2_000, runway: "9" }))[1], "9    B77W");
  // Both halves are one width, so the block does not jump as it cycles.
  assert.equal(at(0).length, at(2_000).length);
});

test("a block with no type never time-shares", () => {
  const t = target({ typeCode: null });
  for (const nowMs of [0, 2_000, 2_500]) {
    assert.equal(lines(block(t, { nowMs }))[1], "180  31 H");
  }
});

test("speed holds while alerting, coasting or under reduced motion", () => {
  const t = target();
  assert.equal(lines(block(t, { nowMs: 2_500, reducedMotion: true }))[1], "180  31 H");
  assert.equal(lines(block(t, { nowMs: 2_500, alert: "active" }))[2], "180  31 H");
  assert.equal(
    lines(block(target({ squawk: "7700", emergency: "emergency" }), { nowMs: 2_500 }))[2],
    "180  31 H",
  );
  assert.equal(lines(block(target({ status: "coast" }), { nowMs: 2_500 }))[1], "180  CST");
});

test("a heavy, a super and a 757 read H, J and F", () => {
  const read = (typeCode: string, wake: ScopeTarget["wake"]) =>
    lines(block(target({ typeCode, wake })))[1].trimEnd();
  assert.equal(read("B77W", "H"), "180  31 H");
  assert.equal(read("A388", "J"), "180  31 J");
  assert.equal(read("B752", "M"), "180  31 F");
  assert.equal(read("B738", "M"), "180  31");
});

test("a VFR aircraft shows its altitude alone, and its name to whoever points at it", () => {
  const vfr = target({
    callsign: "N24614",
    altitudeFt: 2_200,
    trend: -1,
    groundSpeedKt: 120,
    typeCode: null,
    wake: "L",
    vfr: true,
    squawk: "1200",
  });
  assert.deepEqual(lines(block(vfr, { role: null })), ["022"]);
  assert.deepEqual(lines(block(vfr, { role: null, hovered: true })), ["N24614", "022  12"]);
  assert.equal(positionSymbol(vfr, null), "V");
  assert.deepEqual(lines(block(vfr, { role: null, preset: "enroute" })), ["N24614", "022 ↓"]);
});

test("emergencies come from the squawk first, then the broadcast status", () => {
  assert.equal(emergencyKind("7500", null), "hijack");
  assert.equal(emergencyKind("7600", null), "radio");
  assert.equal(emergencyKind("7601", null), "radio");
  assert.equal(emergencyKind("7700", "minfuel"), "emergency");
  assert.equal(emergencyKind("7400", null), "lostLink");
  assert.equal(emergencyKind("7777", null), null);
  assert.equal(emergencyKind("4521", "unlawful"), "hijack");
  assert.equal(emergencyKind(null, "nordo"), "radio");
  assert.equal(emergencyKind(null, "general"), "emergency");
  assert.equal(emergencyKind(null, "downed"), "emergency");
  assert.equal(emergencyKind(null, "minfuel"), "minFuel");
  assert.equal(emergencyKind(null, "lifeguard"), "medical");
  assert.equal(emergencyKind(null, "none"), null);
  assert.equal(emergencyKind(null, undefined), null);
  assert.equal(emergencyLabel("radio", "terminal"), "RF");
  assert.equal(emergencyLabel("radio", "enroute"), "CF");
  assert.equal(emergencyLabel("hijack", "terminal"), "HJ");
  assert.equal(emergencyLabel("hijack", "enroute"), "HI");
});

test("squawk 7700 reads EM on a blinking red line", () => {
  const t = target({ squawk: "7700", emergency: "emergency" });
  const b = block(t);
  assert.deepEqual(b.lines[0], [{ text: "EM", color: "alert", blink: true }]);
  assert.equal(lines(b)[1], "UAL899");
  // Acknowledged, it stays red but steady.
  assert.deepEqual(block(t, { emergencyAcked: true }).lines[0], [
    { text: "EM", color: "alert" },
  ]);
});

test("minimum fuel and medical read in steady caution yellow", () => {
  assert.deepEqual(block(target({ emergency: "minFuel" })).lines[0], [
    { text: "MF", color: "caution" },
  ]);
  assert.deepEqual(block(target({ emergency: "medical" })).lines[0], [
    { text: "ME", color: "caution" },
  ]);
});

test("a conflict alert reads CA, blinking until acknowledged; STCA en route", () => {
  assert.deepEqual(block(target(), { alert: "active" }).lines[0], [
    { text: "CA", color: "alert", blink: true },
  ]);
  assert.deepEqual(block(target(), { alert: "acked" }).lines[0], [
    { text: "CA", color: "alert" },
  ]);
  assert.equal(lines(block(target(), { alert: "active", preset: "enroute" }))[0], "STCA");
  assert.equal(
    lines(block(target({ emergency: "emergency" }), { alert: "active" }))[0],
    "EM CA",
  );
});

test("an ident blinks ID after the callsign", () => {
  const b = block(target({ ident: true }));
  assert.deepEqual(b.lines[0], [
    { text: "UAL899", color: "dataSelected" },
    { text: " ID", color: "dataSelected", blink: true },
  ]);
});

test("an aircraft with no callsign gets squawk over altitude", () => {
  const t = target({ callsign: null, trend: 1 });
  const b = block(t);
  assert.equal(b.level, "limited");
  assert.deepEqual(lines(b), ["4521", "180"]);
  assert.deepEqual(lines(block(t, { preset: "enroute" })), ["4521", "180 ↑"]);
  // Selected, it adds its speed and type.
  assert.deepEqual(lines(block(t, { selected: true })), ["4521", "180  31 H"]);
  // With no code either there is only the height, and picked, the address.
  const bare = target({ callsign: null, squawk: null, typeCode: null });
  assert.deepEqual(lines(block(bare)), ["180"]);
  assert.deepEqual(lines(block(bare, { selected: true })), ["A1B2C3", "180  31 H"]);
});

test("callsigns are cut to the block's width", () => {
  const t = target({ callsign: "ABCDEFGHIJ", typeCode: null });
  assert.equal(lines(block(t))[0], "ABCDEFG");
  assert.equal(lines(block(t, { preset: "enroute" }))[0], "ABCDEFGH");
});

test("a picked terminal block turns cyan and keeps to two lines", () => {
  const t = target({ selectedAltFt: 24_000, typeCode: null });
  assert.deepEqual(lines(block(t)), ["UAL899", "180  31 H"]);
  const full = block(t, { selected: true });
  assert.equal(full.level, "full");
  assert.deepEqual(lines(full), ["UAL899", "180  31 H"]);
  assert.ok(full.lines.every((line) => line.every((s) => s.color === "highlight")));
  // En route it is a bare level beside the actual one, never S240.
  const enroute = lines(block(t, { selected: true, preset: "enroute" }));
  assert.ok(enroute.every((line) => !line.includes("S240")));
});

test("en route, the selected level shows only 300 ft from the level", () => {
  const tap = target({
    callsign: "TAP1234",
    altitudeFt: 36_000,
    trend: -1,
    selectedAltFt: 24_000,
    groundSpeedKt: 430,
    typeCode: "A20N",
    wake: "M",
  });
  assert.deepEqual(lines(block(tap, { preset: "enroute" })), [
    "TAP1234",
    "360 ↓ 240",
    "43M A20N",
  ]);
  const near = (altitudeFt: number) =>
    lines(block(target({ altitudeFt, selectedAltFt: 24_000 }), { preset: "enroute" }))[1];
  assert.equal(near(24_200), "242");
  assert.equal(near(24_300), "243   240");
  assert.equal(near(23_700), "237   240");
});

test("an en-route selected label is a plaque with its squawk", () => {
  const b = block(target(), { preset: "enroute", selected: true });
  assert.equal(b.plaque, true);
  assert.deepEqual(lines(b), ["UAL899", "180", "31H B77W", "4521"]);
  assert.equal(block(target(), { preset: "enroute" }).plaque, false);
  assert.equal(block(target(), { selected: true }).plaque, false);
});

test("a coasting target reads CST", () => {
  const coast = target({ status: "coast", typeCode: null });
  const b = block(coast);
  assert.deepEqual(lines(b), ["UAL899", "180  CST"]);
  const others = block(coast, { role: null });
  assert.deepEqual(lines(others), ["180  CST"]);
  assert.ok(others.lines.every((line) => line.every((s) => s.color === "dataDim")));
  assert.deepEqual(lines(block(target({ status: "coast" }), { preset: "enroute" })), [
    "UAL899",
    "180",
    "CST B77W",
  ]);
});

test("a filtered target has no block unless selected", () => {
  const t = target({ filtered: true });
  assert.equal(blockLevel(t, false), null);
  assert.equal(formatBlock(t, ctx()), null);
  assert.equal(blockLevel(t, true), "full");
  // Under the pointer it is written out, wherever it flies.
  assert.equal(blockLevel(t, false, null, true), "standard");
});

test("the airport's own traffic gets a full label, anyone else's a short one", () => {
  const t = target({ typeCode: null });
  assert.equal(blockLevel(t, false, "D"), "standard");
  assert.equal(blockLevel(t, false, null), "partial");
  assert.equal(blockLevel(target({ vfr: true }), false, null), "limited");

  const own = block(t, { role: "D" });
  assert.deepEqual(lines(own), ["UAL899", "180  31 H"]);
  assert.ok(own.lines.every((line) => line.every((s) => s.color === "dataSelected")));
  const other = block(t, { role: null });
  assert.deepEqual(lines(other), ["180  31"]);
  assert.ok(other.lines.every((line) => line.every((s) => s.color === "data")));

  // En route: bright and three lines for its own, grey with flight and level for the rest.
  const sector = block(target(), { role: null, preset: "enroute" });
  assert.deepEqual(lines(sector), ["UAL899", "180"]);
  assert.ok(sector.lines.every((line) => line.every((s) => s.color === "dataDim")));
  assert.equal(lines(block(target(), { preset: "enroute" })).length, 3);
});

test("the letter on a target says which controller would have it", () => {
  assert.equal(controllerRole({ kind: "arriving" }), "A");
  assert.equal(controllerRole({ kind: "departing" }), "D");
  assert.equal(controllerRole({ kind: "passing" }), null);
  assert.equal(controllerRole(undefined), null);
  assert.equal(positionSymbol(target(), "A"), "A");
  assert.equal(positionSymbol(target({ vfr: true }), "D"), "D");
  assert.equal(positionSymbol(target({ vfr: true }), null), "V");
  assert.equal(positionSymbol(target(), null), "*");
});

test("no block ever carries a destination or an assigned altitude", () => {
  // Type and callsign chosen so that only an assigned altitude could
  // print as A + three digits.
  const t = target({ selectedAltFt: 24_000, callsign: "DAL1", typeCode: "B739" });
  for (const preset of ["terminal", "enroute"] as const) {
    for (const selected of [false, true]) {
      for (const nowMs of [0, 2_500]) {
        for (const status of ["tracked", "coast"] as const) {
          const b = block({ ...t, status }, { preset, selected, nowMs });
          for (const line of lines(b)) {
            assert.doesNotMatch(line, /A\d{3}/);
            assert.ok(line.length <= (preset === "terminal" ? 9 : 10), line);
          }
          assert.ok(b.lines.length <= (preset === "terminal" ? 3 : 4));
        }
      }
    }
  }
});

test("1003 hPa corrects by about 281 ft", () => {
  assert.ok(Math.abs(pressureCorrectionFt(1003) - 281) < 2);
  assert.ok(Math.abs(pressureCorrectionFt(1030) + 454) < 2);
  assert.ok(Math.abs(pressureCorrectionFt(1013.25)) < 1e-9);
});

test("a block's key changes only when what it draws changes", () => {
  const key = (t: ScopeTarget, c: Partial<FormatContext> = {}) => block(t, c).key;
  const base = key(target());
  // Same drawing: another moment in the same phase, another place, the
  // same altitude to the hundred.
  assert.equal(key(target(), { nowMs: 1_500 }), base);
  assert.equal(key(target({ lng: 2, lat: 50, distanceNm: 80, positionAgeMs: 900 })), base);
  assert.equal(key(target({ altitudeFt: 18_030 })), base);
  assert.equal(key(target({ registration: "N123" })), base);
  // A different drawing.
  assert.notEqual(key(target(), { nowMs: 2_500 }), base);
  assert.notEqual(key(target({ altitudeFt: 18_100 })), base);
  assert.notEqual(key(target(), { selected: true }), base);
  assert.notEqual(key(target({ ident: true })), base);
  // Blink alone changes it.
  assert.notEqual(key(target(), { alert: "active" }), key(target(), { alert: "acked" }));
  // So does colour alone: selected, with nothing more to show.
  const bare = target({ typeCode: null, squawk: null });
  assert.deepEqual(lines(block(bare, { selected: true })), lines(block(bare)));
  assert.notEqual(key(bare, { selected: true }), key(bare));
});

/* ── The plain view's names ───────────────────────────────────────────── */

const named = (callsign: string | null, registration: string | null = null) =>
  plainName(target({ callsign, registration }));

test("the plain name falls back to the callsign, then the registration, then nothing", () => {
  assert.equal(named("BAW11"), "British Airways 11");
  assert.equal(named(" jbu309 "), "JetBlue 309");
  assert.equal(named("DAL0045"), "Delta 45");
  // No airline match: the callsign as broadcast.
  assert.equal(named("N24614"), "N24614");
  // An airline without a flight number is not "British Airways".
  assert.equal(named("BAW"), "BAW");
  // No callsign: the registration. Neither: nothing, never the address.
  assert.equal(named(null, "N801DZ"), "N801DZ");
  assert.equal(named("  ", " G-EUPT "), "G-EUPT");
  assert.equal(named(null), null);
  assert.equal(named(null, ""), null);
});

test("an airline goes by the name people say, and its flight number", () => {
  assert.equal(named("AAL1234"), "American 1234");
  assert.equal(named("DAL1523"), "Delta 1523");
  assert.equal(named("UAL2759"), "United 2759");
  assert.equal(named("RPA4591"), "Republic 4591");
  assert.equal(named("SIA3210"), "Singapore 3210");
  // Names that are already what people say stay whole.
  assert.equal(named("EDV5284"), "Endeavor Air 5284");
  // An alphanumeric callsign keeps its airline's name: "EZY92AG" says nothing to a visitor.
  assert.equal(named("EZY92AG"), "easyJet 92AG");
  assert.equal(named("BAW5L"), "British Airways 5L");
});

test("no plain name is longer than a label can hold", () => {
  assert.equal(PLAIN_NAME_MAX_CHARS, 20);
  for (const callsign of ["BAW117", "BAW2345", "VIR153", "JZA532", "BGA1", "UBA101", "CSN303", "THY4", "AAL1234"]) {
    const name = named(callsign);
    assert.ok(name && name.length <= PLAIN_NAME_MAX_CHARS, `${callsign}: ${name}`);
  }
});

test("the plain view has no data block", () => {
  const t = target();
  assert.equal(formatBlock(t, ctx({ preset: "plain" })), null);
  assert.equal(formatBlock(t, ctx({ preset: "plain", selected: true })), null);
  assert.equal(emergencyLabel("radio", "plain"), "RF");
});
