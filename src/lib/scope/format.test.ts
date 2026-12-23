import assert from "node:assert/strict";
import test from "node:test";

import {
  blinkOn,
  blockLevel,
  emergencyKind,
  emergencyLabel,
  formatAltitude,
  formatBlock,
  formatSpeedTens,
  nextTrend,
  PLAIN_NAME_MAX_CHARS,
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

function ctx(over: Partial<FormatContext> = {}): FormatContext {
  return {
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
  assert.equal(lines(block(target({ trend: 1, typeCode: null })))[1], "180↑ 31H");
  assert.equal(lines(block(target({ trend: -1, typeCode: null })))[1], "180↓ 31H");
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

test("a terminal block shows speed for two seconds and type for one", () => {
  const t = target();
  const at = (nowMs: number) => lines(block(t, { nowMs }))[1];
  assert.deepEqual(lines(block(t, { nowMs: 0 }))[0], "UAL899");
  assert.equal(at(0).trimEnd(), "180  31H");
  assert.equal(at(1_999).trimEnd(), "180  31H");
  assert.equal(at(2_000), "180  B77W");
  assert.equal(at(2_999), "180  B77W");
  assert.equal(at(3_000).trimEnd(), "180  31H");
  // Both halves are one width, so the block does not jump as it cycles.
  assert.equal(at(0).length, at(2_000).length);
});

test("a block with no type never time-shares", () => {
  const t = target({ typeCode: null });
  for (const nowMs of [0, 2_000, 2_500]) {
    assert.equal(lines(block(t, { nowMs }))[1], "180  31H");
  }
});

test("speed holds while alerting, coasting or under reduced motion", () => {
  const t = target();
  assert.equal(lines(block(t, { nowMs: 2_500, reducedMotion: true }))[1], "180  31H");
  assert.equal(lines(block(t, { nowMs: 2_500, alert: "active" }))[2], "180  31H");
  assert.equal(
    lines(block(target({ squawk: "7700", emergency: "emergency" }), { nowMs: 2_500 }))[2],
    "180  31H",
  );
  assert.equal(lines(block(target({ status: "coast" }), { nowMs: 2_500 }))[1], "180  CST");
});

test("a heavy, a super and a 757 read H, J and F", () => {
  const read = (typeCode: string, wake: ScopeTarget["wake"]) =>
    lines(block(target({ typeCode, wake })))[1].trimEnd();
  assert.equal(read("B77W", "H"), "180  31H");
  assert.equal(read("A388", "J"), "180  31J");
  assert.equal(read("B752", "M"), "180  31F");
  assert.equal(read("B738", "M"), "180  31");
});

test("a VFR aircraft reads V before its wake letter", () => {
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
  assert.deepEqual(lines(block(vfr)), ["N24614", "022↓ 12V"]);
  const heavyVfr = target({ typeCode: null, vfr: true });
  assert.equal(lines(block(heavyVfr))[1], "180  31VH");
  // En route has no VFR letter.
  assert.equal(lines(block(vfr, { preset: "enroute" }))[2], "12L");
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
    { text: "UAL899", color: "data" },
    { text: " ID", color: "data", blink: true },
  ]);
});

test("an aircraft with no callsign gets squawk over altitude", () => {
  const t = target({ callsign: null, trend: 1 });
  const b = block(t);
  assert.equal(b.level, "limited");
  assert.deepEqual(lines(b), ["4521", "180↑"]);
  assert.deepEqual(lines(block(t, { preset: "enroute" })), ["4521", "180 ↑"]);
  // Selected, it adds its speed and its address.
  assert.deepEqual(lines(block(t, { selected: true })), ["4521", "180↑ 31", "A1B2C3"]);
});

test("callsigns are cut to the block's width", () => {
  const t = target({ callsign: "ABCDEFGHIJ", typeCode: null });
  assert.equal(lines(block(t))[0], "ABCDEFG");
  assert.equal(lines(block(t, { preset: "enroute" }))[0], "ABCDEFGH");
});

test("selected altitude reads S240 on a full terminal block only", () => {
  const t = target({ selectedAltFt: 24_000, typeCode: null });
  assert.deepEqual(lines(block(t)), ["UAL899", "180  31H"]);
  const full = block(t, { selected: true });
  assert.equal(full.level, "full");
  assert.deepEqual(lines(full), ["UAL899", "180  31H", "4521 S240"]);
  assert.ok(full.lines.every((line) => line.every((s) => s.color === "dataSelected")));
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
  assert.ok(b.lines.every((line) => line.every((s) => s.color === "dataDim")));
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
  assert.equal(blockLevel(target(), false), "standard");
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

/* ── The plain label ──────────────────────────────────────────────────── */

function plain(t: ScopeTarget, c: Partial<FormatContext> = {}): DataBlock {
  return block(t, { preset: "plain", ...c });
}

const jetBlue = (over: Partial<ScopeTarget> = {}) =>
  target({
    callsign: "JBU309",
    altitudeFt: 3_040,
    trend: -1,
    groundSpeedKt: 163,
    typeCode: "A320",
    wake: "M",
    ...over,
  });

test("a plain label is the flight's name over its height and speed", () => {
  const b = plain(jetBlue());
  assert.deepEqual(lines(b), ["JetBlue 309", "↓ 3,000 ft  160 kt"]);
  assert.deepEqual(b.styles, ["lead", "body"]);
  assert.equal(b.level, "standard");
  assert.equal(b.plaque, false);
  assert.deepEqual(b.lines, [
    [{ text: "JetBlue 309", color: "data" }],
    [{ text: "↓ 3,000 ft  160 kt", color: "dataDim" }],
  ]);
});

test("a plain label's height rounds to the hundred and its speed to the ten", () => {
  const second = (over: Partial<ScopeTarget>) => lines(plain(jetBlue({ trend: 0, ...over })))[1];
  assert.equal(second({ altitudeFt: 36_049, groundSpeedKt: 484 }), "36,000 ft  480 kt");
  assert.equal(second({ altitudeFt: 36_050, groundSpeedKt: 485 }), "36,100 ft  490 kt");
  assert.equal(second({ altitudeFt: 950, groundSpeedKt: 4 }), "1,000 ft  0 kt");
  assert.equal(second({ altitudeFt: 40 }), "0 ft  160 kt");
  // Below sea level on a low-pressure day, it never reads negative.
  assert.equal(second({ altitudeFt: -250 }), "0 ft  160 kt");
});

test("level flight has no arrow; climbing and descending do", () => {
  const second = (trend: ScopeTarget["trend"]) => lines(plain(jetBlue({ trend })))[1];
  assert.equal(second(0), "3,000 ft  160 kt");
  assert.equal(second(1), "↑ 3,000 ft  160 kt");
  assert.equal(second(-1), "↓ 3,000 ft  160 kt");
});

test("an unknown height or speed is left out, never guessed", () => {
  assert.deepEqual(lines(plain(jetBlue({ altitudeFt: null }))), ["JetBlue 309", "160 kt"]);
  assert.deepEqual(lines(plain(jetBlue({ altitudeFt: Number.NaN }))), ["JetBlue 309", "160 kt"]);
  assert.deepEqual(lines(plain(jetBlue({ groundSpeedKt: null }))), ["JetBlue 309", "↓ 3,000 ft"]);
  const neither = plain(jetBlue({ altitudeFt: null, groundSpeedKt: null }));
  assert.deepEqual(lines(neither), ["JetBlue 309"]);
  assert.deepEqual(neither.styles, ["lead"]);
});

test("a coasting aircraft is dimmed and drops its speed", () => {
  const b = plain(jetBlue({ status: "coast" }));
  assert.deepEqual(lines(b), ["JetBlue 309", "↓ 3,000 ft"]);
  assert.ok(b.lines.every((line) => line.every((s) => s.color === "dataDim")));
  assert.ok(plain(jetBlue({ status: "coast" }), { selected: true }).lines[0].every((s) => s.color === "dataDim"));
});

test("the short tier is the name alone, in its boarding-pass form", () => {
  const b = plain(jetBlue(), { plainTier: "short" });
  assert.deepEqual(lines(b), ["B6 309"]);
  assert.deepEqual(b.styles, ["lead"]);
  assert.equal(lines(plain(target({ callsign: "BAW117" }), { plainTier: "short" }))[0], "BA 117");
  assert.equal(lines(plain(target({ callsign: "N24614" }), { plainTier: "short" }))[0], "N24614");
  // The default tier is full.
  assert.equal(plain(jetBlue()).lines.length, 2);
  assert.equal(plain(jetBlue(), { plainTier: "full" }).key, plain(jetBlue()).key);
});

test("a selected aircraft always gets the full label, brighter", () => {
  const b = plain(jetBlue(), { selected: true, plainTier: "short" });
  assert.equal(b.level, "full");
  assert.deepEqual(lines(b), ["JetBlue 309", "↓ 3,000 ft  160 kt"]);
  assert.deepEqual(b.lines[0], [{ text: "JetBlue 309", color: "dataSelected" }]);
  assert.deepEqual(b.lines[1], [{ text: "↓ 3,000 ft  160 kt", color: "dataDim" }]);
});

test("the plain name falls back to the callsign, then the registration, then nothing", () => {
  assert.equal(plainName(target({ callsign: "BAW11" }), "long"), "British Airways 11");
  assert.equal(plainName(target({ callsign: " jbu309 " }), "long"), "JetBlue 309");
  assert.equal(plainName(target({ callsign: "DAL0045" }), "short"), "DL 45");
  // No airline match: the callsign as broadcast, in both forms.
  assert.equal(plainName(target({ callsign: "N24614" }), "long"), "N24614");
  assert.equal(plainName(target({ callsign: "N24614" }), "short"), "N24614");
  // An airline without a flight number is not "British Airways".
  assert.equal(plainName(target({ callsign: "BAW" }), "long"), "BAW");
  // An alphanumeric callsign is not a ticketed flight number.
  assert.equal(plainName(target({ callsign: "BAW5L" }), "long"), "British Airways 5L");
  assert.equal(plainName(target({ callsign: "BAW5L" }), "short"), "BAW5L");
  assert.equal(plainName(target({ callsign: "BAW45L" }), "long"), "BAW45L");
  // No callsign: the registration. Neither: nothing, never the address.
  assert.equal(plainName(target({ callsign: null, registration: "N801DZ" }), "long"), "N801DZ");
  assert.equal(plainName(target({ callsign: "  ", registration: " G-EUPT " }), "short"), "G-EUPT");
  assert.equal(plainName(target({ callsign: null, registration: null }), "long"), null);
  assert.equal(plainName(target({ callsign: null, registration: "" }), "short"), null);
});

test("an airline goes by the name people say, and its flight number", () => {
  assert.equal(plainName(target({ callsign: "AAL1234" }), "long"), "American 1234");
  assert.equal(plainName(target({ callsign: "DAL1523" }), "long"), "Delta 1523");
  assert.equal(plainName(target({ callsign: "UAL2759" }), "long"), "United 2759");
  assert.equal(plainName(target({ callsign: "RPA4591" }), "long"), "Republic 4591");
  assert.equal(plainName(target({ callsign: "SIA3210" }), "long"), "Singapore 3210");
  // Names that are already what people say stay whole.
  assert.equal(plainName(target({ callsign: "EDV5284" }), "long"), "Endeavor Air 5284");
  // The short form is the boarding pass's, as before.
  assert.equal(plainName(target({ callsign: "DAL1523" }), "short"), "DL 1523");
});

test("a name over 18 characters takes the short form", () => {
  assert.equal(PLAIN_NAME_MAX_CHARS, 18);
  // "British Airways 11" is exactly 18.
  assert.equal(plainName(target({ callsign: "BAW11" }), "long"), "British Airways 11");
  assert.equal(plainName(target({ callsign: "BAW117" }), "long"), "BA 117");
  assert.equal(plainName(target({ callsign: "VIR15" }), "long"), "Virgin Atlantic 15");
  assert.equal(plainName(target({ callsign: "VIR153" }), "long"), "VS 153");
  assert.equal(plainName(target({ callsign: "JZA532" }), "long"), "QK 532");
  // Too long and no airline code: the callsign.
  assert.equal(plainName(target({ callsign: "BGA1" }), "long"), "BGA1");
  assert.deepEqual(lines(plain(target({ callsign: "UBA101", trend: 0 }))), ["UB 101", "18,000 ft  310 kt"]);
});

test("an aircraft with nothing to call it keeps its mark and no label", () => {
  const nameless = target({ callsign: null, registration: null });
  assert.equal(formatBlock(nameless, ctx({ preset: "plain" })), null);
  assert.equal(formatBlock(nameless, ctx({ preset: "plain", selected: true })), null);
  // A private aircraft shows its registration.
  assert.deepEqual(lines(plain(target({ callsign: null, registration: "N801DZ", trend: 0 }))), [
    "N801DZ",
    "18,000 ft  310 kt",
  ]);
});

test("a plain label never carries a code, a blink or a time-share", () => {
  const busy = target({
    callsign: "UAL899",
    squawk: "7700",
    emergency: "emergency",
    ident: true,
    vfr: true,
    selectedAltFt: 24_000,
    trend: 1,
  });
  for (const selected of [false, true]) {
    for (const nowMs of [0, 500, 2_500]) {
      for (const alert of ["none", "active", "acked"] as const) {
        for (const emergencyShown of [false, true]) {
          const b = plain(busy, { selected, nowMs, alert, emergencyShown });
          for (const line of lines(b)) {
            assert.doesNotMatch(line, /7700|B77W|\bEM\b|\bCA\b|\bID\b|S240|31H|·/, line);
          }
          assert.ok(b.lines.every((line) => line.every((s) => !s.blink)));
          assert.equal(b.key, plain(busy, { selected, nowMs: nowMs + 1_000, alert, emergencyShown }).key);
        }
      }
    }
  }
});

test("a plain label is lettered in the data colours, never in an activity colour", () => {
  const colours = new Set(
    [plain(jetBlue()), plain(jetBlue(), { selected: true }), plain(jetBlue(), { plainTier: "short" })]
      .flatMap((b) => b.lines.flat().map((s) => s.color)),
  );
  assert.deepEqual([...colours].sort(), ["data", "dataDim", "dataSelected"]);
});

test("a held emergency adds one steady word, never the code", () => {
  const t = jetBlue({ squawk: "7700", emergency: "emergency" });
  const b = plain(t, { emergencyShown: true });
  assert.deepEqual(lines(b), ["JetBlue 309", "↓ 3,000 ft  160 kt", "priority"]);
  assert.deepEqual(b.lines[2], [{ text: "priority", color: "alert" }]);
  assert.deepEqual(b.styles, ["lead", "body", "body"]);
  // Not yet held: nothing.
  assert.deepEqual(lines(plain(t)), ["JetBlue 309", "↓ 3,000 ft  160 kt"]);
  // On a short label it still shows, under the name.
  assert.deepEqual(lines(plain(t, { emergencyShown: true, plainTier: "short" })), ["B6 309", "priority"]);
  // A hijack code, and an emergency already over, get nothing.
  assert.equal(plain(jetBlue({ squawk: "7500", emergency: "hijack" }), { emergencyShown: true }).lines.length, 2);
  assert.equal(plain(jetBlue(), { emergencyShown: true }).lines.length, 2);
});

test("a plain label's key changes only when what it draws changes", () => {
  const key = (t: ScopeTarget, c: Partial<FormatContext> = {}) => plain(t, c).key;
  const base = key(jetBlue());
  assert.equal(key(jetBlue({ altitudeFt: 3_020, groundSpeedKt: 158, squawk: "1234" })), base);
  assert.equal(key(jetBlue({ lng: 2, lat: 50, typeCode: "B738" })), base);
  assert.notEqual(key(jetBlue({ altitudeFt: 3_100 })), base);
  assert.notEqual(key(jetBlue({ trend: 0 })), base);
  assert.notEqual(key(jetBlue(), { selected: true }), base);
  assert.notEqual(key(jetBlue(), { plainTier: "short" }), base);
  // The lettering is part of the drawing: the same text as a controller's
  // body line is a different sprite.
  const named = target({ callsign: "N24614", altitudeFt: null, groundSpeedKt: null });
  const lead = plain(named);
  assert.deepEqual(lead.styles, ["lead"]);
  assert.notEqual(lead.key, blockKeyOfBody(lead));
});

/** The key the same lines would have with no lettering given. */
function blockKeyOfBody(b: DataBlock): string {
  return b.lines.map((line) => line.map((s) => `${s.text}\u001f${s.color}\u001f0`).join("\u001e")).join("\u001d");
}

test("the plain preset leaves the controller labels as they were", () => {
  const t = target();
  assert.deepEqual(lines(block(t)), ["UAL899", "180  31H "]);
  assert.equal(block(t).styles, undefined);
  assert.equal(block(t, { preset: "enroute" }).styles, undefined);
  // Plain-only context changes nothing for a controller.
  assert.equal(block(t, { plainTier: "short", emergencyShown: true }).key, block(t).key);
  assert.equal(emergencyLabel("radio", "plain"), "RF");
});
