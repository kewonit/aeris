import assert from "node:assert/strict";
import test from "node:test";

import { cpa, createStcaState, detectConflicts, suppression, type StcaContext } from "./conflicts";
import type { LngLat, ScopeAlert, ScopeTarget } from "./types";

const ORIGIN: LngLat = [-73.7789, 40.6398];
const COS0 = Math.cos((ORIGIN[1] * Math.PI) / 180);
const CTX: StcaContext = {
  preset: "terminal",
  origin: ORIGIN,
  fieldElevationFt: 13,
  runwayHeadings: [31, 121],
};

/** A target `x` nm east and `y` nm north of the field. */
function at(id: string, x: number, y: number, over: Partial<ScopeTarget> = {}): ScopeTarget {
  return {
    id,
    callsign: id.toUpperCase(),
    registration: null,
    lng: ORIGIN[0] + x / (60 * COS0),
    lat: ORIGIN[1] + y / 60,
    altitudeFt: 11_000,
    verticalRateFpm: 0,
    trend: 0,
    groundSpeedKt: 250,
    trackDeg: 0,
    squawk: "1234",
    typeCode: "B738",
    wake: "M",
    emergency: null,
    ident: false,
    vfr: false,
    selectedAltFt: null,
    source: "adsb",
    status: "tracked",
    positionAgeMs: 1_000,
    filtered: false,
    distanceNm: Math.hypot(x, y),
    bearingDeg: 0,
    history: [],
    ...over,
  };
}

/** Fly a target straight for `s` seconds, levelling at its selected altitude. */
function fly(t: ScopeTarget, s: number): ScopeTarget {
  const gs = t.groundSpeedKt ?? 0;
  const trk = ((t.trackDeg ?? 0) * Math.PI) / 180;
  const nm = (gs * s) / 3600;
  let alt = t.altitudeFt;
  let rate = t.verticalRateFpm ?? 0;
  if (alt !== null) {
    alt += (rate * s) / 60;
    const sel = t.selectedAltFt;
    if (sel !== null && ((rate > 0 && alt >= sel) || (rate < 0 && alt <= sel))) {
      alt = sel;
      rate = 0;
    }
  }
  return {
    ...t,
    lng: t.lng + (nm * Math.sin(trk)) / (60 * COS0),
    lat: t.lat + (nm * Math.cos(trk)) / 60,
    altitudeFt: alt,
    verticalRateFpm: rate,
  };
}

/** Run `cycles` five-second cycles, flying the targets between them. */
function run(targets: ScopeTarget[], cycles: number, ctx: StcaContext = CTX): ScopeAlert[][] {
  const state = createStcaState();
  const out: ScopeAlert[][] = [];
  let now = targets;
  for (let c = 0; c < cycles; c++) {
    out.push(detectConflicts(state, now, ctx, c * 5_000));
    now = now.map((t) => fly(t, 5));
  }
  return out;
}

test("CPA of crossing tracks matches the closed form", () => {
  const a = at("a", -10, 0, { trackDeg: 90, groundSpeedKt: 300, altitudeFt: 10_000, verticalRateFpm: 1_000 });
  const b = at("b", 0, -9, { trackDeg: 0, groundSpeedKt: 240, altitudeFt: 12_000 });
  const r = [10, -9];
  const w = [-300, 240];
  const t = -(r[0] * w[0] + r[1] * w[1]) / (w[0] * w[0] + w[1] * w[1]);
  const d = Math.hypot(r[0] + w[0] * t, r[1] + w[1] * t);
  const vert = Math.abs(2_000 - 1_000 * 60 * t);

  const c = cpa(a, b, ORIGIN);
  assert.ok(Math.abs(c.tS - t * 3600) < 1e-6, `${c.tS}`);
  assert.ok(Math.abs(c.distNm - d) < 1e-6, `${c.distNm}`);
  assert.ok(Math.abs(c.vertFt - vert) < 1e-6, `${c.vertFt}`);
  assert.ok(Math.abs(c.nowNm - Math.hypot(10, 9)) < 1e-6);
  assert.equal(c.diverging, false);
});

test("diverging aircraft are closest now", () => {
  const a = at("a", 0, 0, { trackDeg: 270, groundSpeedKt: 300 });
  const b = at("b", 3, 0, { trackDeg: 90, groundSpeedKt: 300 });
  const c = cpa(a, b, ORIGIN);
  assert.equal(c.diverging, true);
  assert.equal(c.tS, 0);
  assert.ok(Math.abs(c.distNm - 3) < 1e-6);
  assert.equal(c.distNm, c.nowNm);
});

test("head-on aircraft alert once three of five cycles agree", () => {
  const cycles = run(
    [
      at("aaa111", 16, 20, { trackDeg: 90 }),
      at("bbb222", 24, 20, { trackDeg: 270 }),
    ],
    3,
  );
  assert.equal(cycles[0].length, 0);
  assert.equal(cycles[1].length, 0);
  assert.equal(cycles[2].length, 1);
  const [alert] = cycles[2];
  assert.equal(alert.id, "aaa111|bbb222");
  assert.equal(alert.kind, "ca");
  assert.equal(alert.a, "aaa111");
  assert.equal(alert.firstAtMs, 10_000);
  assert.ok(alert.cpaNm < 0.05);
  assert.ok(Math.abs(alert.cpaS - 47.6) < 1, `${alert.cpaS}`);
  assert.equal(alert.vertAtCpaFt, 0);
});

test("the plain view, alerts switched on, judges as a terminal scope", () => {
  const pair = [
    at("aaa111", 16, 20, { trackDeg: 90 }),
    at("bbb222", 24, 20, { trackDeg: 270 }),
  ];
  assert.deepEqual(run(pair, 4, { ...CTX, preset: "plain" }), run(pair, 4));
  // 1.5 nm apart and parting fast: past the terminal 1.25 nm, inside the en-route 2.
  const a = at("a", 20, 20, { trackDeg: 270 });
  const b = at("b", 21.5, 20, { trackDeg: 90 });
  assert.equal(suppression(a, b, { ...CTX, preset: "plain" }), "diverging");
  assert.equal(suppression(a, b, CTX), "diverging");
  assert.equal(suppression(a, b, { ...CTX, preset: "enroute" }), null);
});

test("one cycle never alerts, however close the pair", () => {
  const state = createStcaState();
  const targets = [
    at("a", 19.6, 20, { trackDeg: 90 }),
    at("b", 20.4, 20, { trackDeg: 270 }),
  ];
  for (const now of [0, 1_000, 2_500, 4_999]) {
    assert.deepEqual(detectConflicts(state, targets, CTX, now), []);
  }
  const first = detectConflicts(state, targets, CTX, 4_999);
  assert.equal(detectConflicts(state, targets, CTX, 3_000), first);
});

test("a pair parting slowly never alerts, close as it is", () => {
  // Two departures 1.2 nm apart on headings 20° apart at 250 kt: about 87 kt
  // opening, too slow for the fast-diverging rule, and inside 2 nm / 500 ft
  // for six cycles.
  const pair = [
    at("a", 20, 20, { trackDeg: 350, altitudeFt: 6_000 }),
    at("b", 21.2, 20, { trackDeg: 10, altitudeFt: 6_300 }),
  ];
  assert.ok(run(pair, 10).every((alerts) => alerts.length === 0));
});

test("parallel finals in a corridor never alert", () => {
  const h = (31 * Math.PI) / 180;
  const pos = (along: number, cross: number): [number, number] => [
    along * Math.sin(h) + cross * Math.cos(h),
    along * Math.cos(h) - cross * Math.sin(h),
  ];
  const final = (id: string, along: number, cross: number, alt: number) => {
    const [x, y] = pos(along, cross);
    return at(id, x, y, { trackDeg: 31, groundSpeedKt: 150, altitudeFt: alt });
  };
  const pair = [final("a", -8, -0.6, 2_500), final("b", -8.2, 0.6, 2_600)];
  assert.equal(suppression(pair[0], pair[1], CTX), "final");
  assert.ok(run(pair, 6).every((alerts) => alerts.length === 0));

  // The same pair high above the glide path is no longer on final.
  const high = [final("a", -8, -0.6, 9_000), final("b", -8.2, 0.6, 9_100)];
  assert.equal(suppression(high[0], high[1], CTX), null);
  assert.equal(run(high, 3)[2].length, 1);
});

test("a formation never alerts", () => {
  const lead = at("a", 20, 20, { trackDeg: 270, groundSpeedKt: 420, altitudeFt: 15_000 });
  const wing = at("b", 20.3, 20.1, { trackDeg: 272, groundSpeedKt: 430, altitudeFt: 15_200 });
  assert.equal(suppression(lead, wing, CTX), "formation");
  assert.ok(run([lead, wing], 6).every((alerts) => alerts.length === 0));
});

test("aircraft low over the field never alert", () => {
  const a = at("a", -2, 5, { trackDeg: 90, altitudeFt: 1_500 });
  const b = at("b", 2, 5, { trackDeg: 270, altitudeFt: 1_600 });
  assert.equal(suppression(a, b, CTX), "low");
  assert.ok(run([a, b], 6).every((alerts) => alerts.length === 0));
});

test("a VFR code never alerts", () => {
  const a = at("a", 16, 20, { trackDeg: 90, vfr: true, squawk: "1200" });
  const b = at("b", 24, 20, { trackDeg: 270 });
  assert.equal(suppression(a, b, CTX), "vfr");
  assert.ok(run([a, b], 6).every((alerts) => alerts.length === 0));
});

test("an MLAT target never alerts", () => {
  const a = at("a", 16, 20, { trackDeg: 90, source: "mlat" });
  const b = at("b", 24, 20, { trackDeg: 270 });
  assert.equal(suppression(a, b, CTX), "ineligible");
  assert.ok(run([a, b], 6).every((alerts) => alerts.length === 0));
});

test("a stale, coasting, slow or filtered target is not eligible", () => {
  const b = at("b", 24, 20, { trackDeg: 270 });
  for (const over of [
    { positionAgeMs: 12_000 },
    { status: "coast" as const },
    { status: "new" as const },
    { groundSpeedKt: 40 },
    { altitudeFt: null },
    { filtered: true },
  ]) {
    assert.equal(suppression(at("a", 16, 20, { trackDeg: 90, ...over }), b, CTX), "ineligible");
  }
});

test("a climb its selected altitude stops short does not alert", () => {
  const climber = (sel: number | null) =>
    at("a", 17, 20, { trackDeg: 90, altitudeFt: 9_000, verticalRateFpm: 2_000, selectedAltFt: sel });
  const level = at("b", 20, 17, { trackDeg: 0, altitudeFt: 11_000 });
  assert.ok(run([climber(10_000), level], 6).every((alerts) => alerts.length === 0));
  // Without the selected altitude the same climb runs into the level aircraft.
  assert.equal(run([climber(null), level], 3)[2].length, 1);
});

test("an alert clears after three clean cycles", () => {
  const state = createStcaState();
  let a = at("a", 16, 20, { trackDeg: 90 });
  let b = at("b", 24, 20, { trackDeg: 270 });
  const seen: ScopeAlert[][] = [];
  for (let c = 0; c < 6; c++) {
    // From the fourth cycle b is 3,000 ft above, level: no longer a conflict.
    if (c === 3) b = { ...b, altitudeFt: 14_000 };
    seen.push(detectConflicts(state, [a, b], CTX, c * 5_000));
    a = fly(a, 5);
    b = fly(b, 5);
  }
  assert.equal(seen[2].length, 1);
  assert.equal(seen[3].length, 1);
  assert.equal(seen[4].length, 1);
  assert.equal(seen[4][0].firstAtMs, seen[2][0].firstAtMs);
  assert.equal(seen[5].length, 0);
});

test("an alert ends as soon as the pair is fast diverging", () => {
  const state = createStcaState();
  let a = at("a", 16, 20, { trackDeg: 90 });
  let b = at("b", 24, 20, { trackDeg: 270 });
  for (let c = 0; c < 3; c++) {
    detectConflicts(state, [a, b], CTX, c * 5_000);
    a = fly(a, 5);
    b = fly(b, 5);
  }
  assert.equal(state.alerts.length, 1);
  // Turned away from each other, 2 nm apart.
  a = at("a", 19, 20, { trackDeg: 270 });
  b = at("b", 21, 20, { trackDeg: 90 });
  assert.equal(detectConflicts(state, [a, b], CTX, 15_000).length, 0);
});

test("600 targets are checked within 50 ms", () => {
  let seed = 7;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const targets = Array.from({ length: 600 }, (_, i) =>
    at(`t${i}`, (rand() - 0.5) * 120, (rand() - 0.5) * 120, {
      altitudeFt: 2_500 + Math.round(rand() * 37_500),
      groundSpeedKt: 150 + rand() * 350,
      trackDeg: rand() * 360,
      verticalRateFpm: rand() < 0.4 ? (rand() - 0.5) * 4_000 : 0,
    }),
  );
  detectConflicts(createStcaState(), targets, CTX, 0); // warm up
  const state = createStcaState();
  const t0 = performance.now();
  for (let c = 0; c < 5; c++) {
    const alerts = detectConflicts(state, targets, CTX, c * 5_000);
    assert.ok(alerts.length <= 8);
  }
  const perCycle = (performance.now() - t0) / 5;
  assert.ok(perCycle < 50, `${perCycle.toFixed(1)} ms`);
});
