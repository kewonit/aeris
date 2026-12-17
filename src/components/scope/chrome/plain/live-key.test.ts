import assert from "node:assert/strict";
import test from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { Activity } from "@/lib/scope/activity";
import type { ScopeTarget } from "@/lib/scope/types";
import { LiveKey } from "./live-key";
import { PlainHelp } from "./plain-help";

const TARGET: ScopeTarget = {
  id: "a1b2c3",
  callsign: "JBU309",
  registration: null,
  lng: -73.9,
  lat: 40.7,
  altitudeFt: 3_040,
  verticalRateFpm: -800,
  trend: -1,
  groundSpeedKt: 158,
  trackDeg: 220,
  squawk: "2341",
  typeCode: "A320",
  wake: "M",
  emergency: null,
  ident: false,
  vfr: false,
  selectedAltFt: null,
  source: "adsb",
  status: "tracked",
  positionAgeMs: 1_000,
  filtered: false,
  distanceNm: 8,
  bearingDeg: 40,
  history: [],
};

const ON_FINAL: Activity = { kind: "arriving", runway: "22L", toThresholdNm: 7 };

/** What a reader sees: tags, comments and entities gone, the alternates React would hide left in. */
function text(html: string): string {
  return html
    .replace(/<!-- -->/g, "")
    // A span runs on inside its line; every other element breaks it.
    .replace(/<\/?span[^>]*>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/** Words, not glyphs: an arrow or a sign is not a word to read. */
const words = (s: string) => s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

function renderKey(target: ScopeTarget = TARGET, activity: Activity | null = ON_FINAL): string {
  return renderToStaticMarkup(createElement(LiveKey, { example: { target, activity }, onClose: () => {} }));
}

/* ── LiveKey ──────────────────────────────────────────────────────────── */

test("the key reads the ringed aircraft's own label, as the canvas letters it", () => {
  const html = renderKey();
  assert.match(html, /role="region"/);
  assert.match(html, /<h2[^>]*>Reading the radar<\/h2>/);
  assert.match(html, />JetBlue 309</);
  assert.match(html, />↓ 3,000 ft {2}160 kt</);
  assert.match(html, /class="scope-plain-key-lead"/);
  assert.match(html, /aria-label="Close the key"/);
  // Not a dialog: it takes no focus and traps nothing.
  assert.doesNotMatch(html, /role="dialog"|aria-modal|tabindex|autofocus/i);
});

test("the key names the mark, the trail and the label in this aircraft's terms", () => {
  const html = renderKey();
  assert.match(html, /A plane, pointing where it is heading\./);
  assert.match(html, /class="scope-plain-swatch scope-plain-tone" data-kind="arriving"><\/span>Green: landing here\./);
  assert.match(html, /Where it has been\. Wider gaps mean faster\./);
  assert.match(html, /Its height, going down, and speed in knots: 160 kt is about 185 mph\./);
  assert.match(html, /data-input="touch">Tap any plane for its story\./);
  assert.match(html, /data-input="pointer">Click any plane for its story\./);

  const leaving = renderKey({ ...TARGET, trend: 1, groundSpeedKt: 250 }, { kind: "departing", runway: null, toThresholdNm: null });
  assert.match(leaving, /data-kind="departing"/);
  assert.match(leaving, /Amber: leaving here\./);
  assert.match(leaving, /250 kt is about 290 mph/);
  const over = renderKey(TARGET, null);
  assert.match(over, /Grey: passing over\./);
});

test("the key says it in 50 words or fewer, besides the aircraft's own label", () => {
  for (const html of [renderKey(), renderKey({ ...TARGET, groundSpeedKt: null })]) {
    const shown = text(html)
      // The aircraft's label is the specimen, not the explanation.
      .replace("JetBlue 309", "")
      .replace(/↓ 3,000 ft(?: {1,2}160 kt)?/, "")
      // Only one of the three closing lines shows at a time.
      .replace("Click any plane for its story.", "")
      .replace("Pick any plane for its story.", "");
    assert.ok(words(shown) <= 50, `${words(shown)} words: ${shown}`);
  }
});

test("the key draws the mark the glass draws for this aircraft", () => {
  // An airliner's outline from its nose; a wide-body's is longer.
  assert.match(renderKey(), /<path d="M0 -7L/);
  assert.match(renderKey({ ...TARGET, wake: "H" }), /<path d="M0 -9L/);
  assert.match(renderKey({ ...TARGET, rotorcraft: true }), /<ellipse/);
  // A position that is not ADS-B's is outlined, not filled.
  assert.match(renderKey({ ...TARGET, source: "mlat" }), /<path d="M0 -7L[^"]*Z" fill="none" stroke="currentColor"/);
});

test("no example, no key", () => {
  assert.equal(renderToStaticMarkup(createElement(LiveKey, { example: null, onClose: () => {} })), "");
});

test("no middle dots in the key", () => {
  assert.doesNotMatch(renderKey(), /·/);
});

/* ── PlainHelp ────────────────────────────────────────────────────────── */

const QUESTIONS = [
  "What am I looking at?",
  "What do the colours mean?",
  "What do the numbers mean?",
  "Why do some planes have no name?",
  "Is this real radar?",
  "What does ‘asked for priority’ mean?",
];

function renderHelp(radioAvailable: boolean): string {
  return renderToStaticMarkup(
    createElement(PlainHelp, { onClose: () => {}, onShowKey: () => {}, radioAvailable }),
  );
}

function cards(html: string): string[] {
  return [...html.matchAll(/<section class="scope-plain-help-card"[^>]*>([\s\S]*?)<\/section>/g)].map((m) => m[1]);
}

test("the help asks a newcomer's questions and answers each in 50 words or fewer", () => {
  const html = renderHelp(true);
  assert.match(html, /role="dialog" aria-modal="true"/);
  assert.match(html, />About this radar</);
  assert.match(html, /aria-label="Close help"/);
  for (const question of QUESTIONS) assert.ok(html.includes(`>${question}</h3>`), question);
  const found = cards(html);
  assert.equal(found.length, QUESTIONS.length + 1);
  for (const card of found) {
    assert.ok(words(text(card)) <= 50, `${words(text(card))} words: ${text(card)}`);
  }
});

test("the help explains the colours, the units, and priority as the radar shows them", () => {
  const html = text(renderHelp(false));
  assert.match(html, /Green: landing here\. Amber: leaving here\. Grey: passing over\./);
  assert.match(html, /pick one to fade the rest/);
  assert.match(html, /100 kt is about 115 mph/);
  assert.match(html, /10 nmi is about 12 miles/);
  assert.match(html, /feet above sea level/);
  assert.match(html, /When a label reads priority, the crew has asked controllers/);
  assert.match(html, /does not by itself mean danger/);
});

test("the sound card shows only where there is radio", () => {
  assert.match(renderHelp(true), /Where does the sound come from\?/);
  assert.match(renderHelp(true), /LiveATC\.net/);
  assert.doesNotMatch(renderHelp(false), /Where does the sound come from\?/);
  assert.doesNotMatch(renderHelp(false), /Radio on or off/);
  assert.equal(cards(renderHelp(false)).length, QUESTIONS.length);
});

test("the help keeps the disclaimer: not radar, not for navigation", () => {
  const html = text(renderHelp(true));
  assert.match(html, /this is not radar, and not an air traffic control system/);
  assert.match(html, /\(ADS-B\)/);
  assert.match(html, /volunteers' receivers/);
  assert.match(html, /Never use it for navigation or anything operational/);
  assert.match(html, /SIL Open Font License/);
  assert.match(html, /OurAirports and FAA NASR/);
});

test("the help leads back to the key, and keeps its keys folded away", () => {
  const html = renderHelp(true);
  assert.match(html, /<button type="button" class="scope-plain-button">Show me on a real plane<\/button>/);
  assert.match(html, /<details class="scope-plain-disclosure"><summary[^>]*>[\s\S]*Keys and gestures<\/summary>/);
  assert.doesNotMatch(html, /<details[^>]* open/);
  for (const does of ["Pick a plane", "Zoom out or in", "Move the map", "Back to the airport",
    "Previous or next plane", "Radio on or off", "Change airport", "This help"]) {
    assert.ok(html.includes(`>${does}</dt>`), does);
  }
  assert.match(html, /<kbd class="scope-plain-kbd">Home<\/kbd>/);
  assert.match(html, /<kbd class="scope-plain-kbd">\?<\/kbd>/);
});

test("no middle dots in the help", () => {
  assert.doesNotMatch(renderHelp(true), /·/);
});
