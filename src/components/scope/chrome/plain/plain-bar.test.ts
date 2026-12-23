import assert from "node:assert/strict";
import test from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { PLAIN_COUNT_UNSET, PlainBar, plainPlaceName, type PlainBarProps } from "./plain-bar";
import {
  PlainControls,
  plainFeedState,
  plainRangeText,
  plainStatusSentence,
  type PlainControlsProps,
} from "./plain-controls";

const noop = () => {};

function barProps(overrides: Partial<PlainBarProps> = {}): PlainBarProps {
  return {
    airport: { iata: "JFK", name: "John F Kennedy International Airport", city: "New York" },
    counts: { arriving: 6, departing: 4, passing: 48 },
    filter: null,
    onFilter: noop,
    onOpenAirport: noop,
    airportOpen: false,
    backHref: "/city/jfk",
    radio: { available: true, playing: false, open: false },
    onRadio: noop,
    onKey: noop,
    onControllerView: noop,
    ...overrides,
  };
}

function controlsProps(overrides: Partial<PlainControlsProps> = {}): PlainControlsProps {
  return {
    rangeNm: 40,
    canWiden: true,
    canNarrow: true,
    onRange: noop,
    offCentre: false,
    onRecentre: noop,
    layers: { weather: false, names: true, rings: true },
    onLayer: noop,
    status: { feed: "ok", lagMs: 7_200, provider: "adsb.lol" },
    ...overrides,
  };
}

const bar = (overrides: Partial<PlainBarProps> = {}) =>
  renderToStaticMarkup(createElement(PlainBar, barProps(overrides)));
const controls = (overrides: Partial<PlainControlsProps> = {}) =>
  renderToStaticMarkup(createElement(PlainControls, controlsProps(overrides)));

/** A count button's markup, by the activity it filters. */
function countButton(html: string, kind: string): string {
  const match = html.match(new RegExp(`<button[^>]*data-kind="${kind}"[^>]*>.*?</button>`));
  assert.ok(match, `no ${kind} button`);
  return match[0];
}

/* ── The bar ──────────────────────────────────────────────────────────── */

test("the bar names the airport by city and code, as a button that opens the search", () => {
  const html = bar();
  assert.match(html, /role="toolbar" aria-label="Radar controls"/);
  assert.match(html, /class="scope-plain-city font-medium">New York</);
  assert.match(html, /class="scope-plain-code text-muted-foreground">JFK</);
  assert.match(html, /aria-label="New York JFK, change airport" aria-haspopup="dialog" aria-expanded="false"/);
  assert.match(bar({ airportOpen: true }), /aria-expanded="true"/);
});

test("the place falls back to the airport's name, and to the code alone", () => {
  assert.deepEqual(plainPlaceName({ iata: "lhr", name: "Heathrow", city: "London" }), {
    place: "London",
    code: "LHR",
  });
  assert.deepEqual(plainPlaceName({ iata: "XYZ", name: "Somewhere Field", city: "" }), {
    place: "Somewhere Field",
    code: "XYZ",
  });
  assert.deepEqual(plainPlaceName({ iata: "XYZ", name: "", city: "" }), { place: "", code: "XYZ" });
});

test("back goes to the Aeris map, the word hidden on a phone", () => {
  const html = bar();
  assert.match(html, /aria-label="Back to the Aeris map"[^>]*href="\/city\/jfk"/);
  assert.match(html, /<span class="hidden sm:inline">Aeris<\/span>/);
});

test("the counts are the key: a coloured mark, the number, and a word", () => {
  const html = bar();
  assert.match(html, /role="group" aria-label="Show only"/);
  const words = [
    ["arriving", "6", "landing"],
    ["departing", "4", "leaving"],
    ["passing", "48", "passing over"],
  ];
  for (const [kind, n, word] of words) {
    const button = countButton(html, kind);
    assert.match(button, /class="scope-plain-mark"/);
    assert.match(button, new RegExp(`class="scope-plain-num scope-text">${n}<`));
    assert.match(button, new RegExp(`class="scope-plain-word">${word}<`));
    assert.match(button, new RegExp(`aria-label="${n} ${word}"`));
  }
  // In the bar's order: landing, leaving, passing over.
  assert.ok(html.indexOf(">landing<") < html.indexOf(">leaving<"));
  assert.ok(html.indexOf(">leaving<") < html.indexOf(">passing over<"));
});

test("before the first sweep the counts show a dash, with the words in place", () => {
  const html = bar({ counts: null });
  for (const [kind, word] of [
    ["arriving", "landing"],
    ["departing", "leaving"],
    ["passing", "passing over"],
  ]) {
    const button = countButton(html, kind);
    assert.match(button, new RegExp(`class="scope-plain-num scope-text">${PLAIN_COUNT_UNSET}<`));
    assert.match(button, new RegExp(`class="scope-plain-word">${word}<`));
    assert.match(button, new RegExp(`aria-label="${word}"`));
  }
  assert.doesNotMatch(html, /data-filter=/);
});

test("aria-pressed follows the filter, and the counts say which is on", () => {
  const none = bar();
  for (const kind of ["arriving", "departing", "passing"]) {
    assert.match(countButton(none, kind), /aria-pressed="false"/);
  }
  const departing = bar({ filter: "departing" });
  assert.match(departing, /class="scope-plain-counts text-small" data-filter="departing"/);
  assert.match(countButton(departing, "departing"), /aria-pressed="true"/);
  assert.match(countButton(departing, "departing"), /title="Show every aircraft"/);
  assert.match(countButton(departing, "arriving"), /aria-pressed="false"/);
  assert.match(countButton(departing, "arriving"), /title="Show only aircraft landing"/);
  assert.match(countButton(departing, "passing"), /aria-pressed="false"/);
});

test("the radio is disabled and says why where there is no audio", () => {
  const html = bar({ radio: { available: false, playing: false, open: false } });
  assert.match(
    html,
    /class="scope-plain-btn scope-plain-radio" aria-haspopup="dialog" aria-expanded="false" aria-disabled="true" title="No live radio near this airport"/,
  );
});

test("the radio opens its panel, and shows that it is playing", () => {
  const off = bar();
  assert.match(off, /scope-plain-radio" aria-haspopup="dialog" aria-expanded="false" title="Listen to air traffic control \(Space plays it\)"/);
  assert.doesNotMatch(off, /scope-plain-radio"[^>]*aria-disabled/);
  assert.doesNotMatch(off, /data-playing/);
  const on = bar({ radio: { available: true, playing: true, open: true } });
  assert.match(on, /scope-plain-radio" aria-haspopup="dialog" aria-expanded="true" data-playing="" title="The radio is on \(Space stops it\)"/);
  assert.match(on, /<span>Radio<\/span>/);
});

test("the key and the controller view are named for what they open", () => {
  const html = bar();
  assert.match(html, /aria-label="How to read this" title="How to read this \(\?\)"[^>]*>\?<\/button>/);
  assert.match(html, /class="scope-plain-btn scope-plain-view hidden sm:inline-flex"[^>]*>Controller view<\/button>/);
});

test("one item in the bar takes Tab, the rest the arrow keys", () => {
  const html = bar();
  const items = [...html.matchAll(/tabindex="(-?\d)"[^>]*data-plain-item=""/g)].map((m) => m[1]);
  assert.equal(items.length, 8);
  assert.deepEqual(items, ["0", "-1", "-1", "-1", "-1", "-1", "-1", "-1"]);
});

/* ── The controls ─────────────────────────────────────────────────────── */

test("the range is a readout in nautical miles, then zoom out and zoom in, as on a map", () => {
  const html = controls();
  assert.match(html, /<output class="scope-plain-range-value scope-text" aria-live="polite">/);
  assert.match(html, /<span aria-hidden="true">40 nmi<\/span><span class="sr-only">Out to 40 nautical miles<\/span>/);
  assert.match(html, /aria-label="Zoom out" title="Zoom out \(−\)"/);
  assert.match(html, /aria-label="Zoom in" title="Zoom in \(\+\)"/);
  // The readout comes first, beside the buttons, not between them.
  const readout = html.indexOf("scope-plain-range-value");
  const out = html.indexOf('aria-label="Zoom out"');
  const into = html.indexOf('aria-label="Zoom in"');
  assert.ok(readout < out && out < into);
  assert.equal(plainRangeText(37.6), "38 nmi");
  assert.equal(plainRangeText(250), "250 nmi");
});

test("zoom in shrinks the range and zoom out grows it, the way the keys do", () => {
  const steps: number[] = [];
  const element = PlainControls(controlsProps({ onRange: (step) => steps.push(step) }));
  const buttons: { props: { "aria-label"?: string; onClick?: () => void } }[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(walk);
    const el = node as { type?: unknown; props?: { children?: unknown; "aria-label"?: string; onClick?: () => void } };
    if (el.type === "button" && el.props) buttons.push(el as (typeof buttons)[number]);
    walk(el.props?.children);
  };
  walk(element);
  const press = (label: string) => buttons.find((b) => b.props["aria-label"] === label)?.props.onClick?.();
  press("Zoom in");
  press("Zoom out");
  assert.deepEqual(steps, [-1, 1]);
});

test("a step past either end of the range is disabled, not removed", () => {
  const html = controls({ canWiden: false, canNarrow: true });
  assert.match(html, /aria-label="Zoom out" title="Zoom out \(−\)" aria-disabled="true"/);
  assert.doesNotMatch(html, /aria-label="Zoom in" title="Zoom in \(\+\)" aria-disabled/);
  const narrowest = controls({ canWiden: true, canNarrow: false });
  assert.match(narrowest, /aria-label="Zoom in" title="Zoom in \(\+\)" aria-disabled="true"/);
});

test("recentre is there only when the view is off the airport", () => {
  assert.doesNotMatch(controls(), /Recentre/);
  const html = controls({ offCentre: true });
  assert.match(html, /aria-label="Recentre on the airport" title="Recentre on the airport \(Home\)"/);
  assert.match(html, /<span class="hidden sm:inline">Recentre<\/span>/);
});

test("layers open from one button, closed at first", () => {
  const html = controls();
  assert.match(html, /aria-expanded="false"[^>]*>.*?<span>Layers<\/span><\/button>/);
  assert.doesNotMatch(html, /role="switch"/);
});

test("everything over the glass is marked, so labels keep out from under it", () => {
  assert.match(bar(), /class="scope-plain-bar /);
  const html = controls();
  assert.match(html, /class="scope-plain-status [^"]*" data-scope-chrome=""/);
  assert.match(html, /class="scope-plain-controls scope-plain-tools [^"]*" data-scope-chrome=""/);
  // The foot spans the glass and lets presses through: it is not chrome itself.
  assert.doesNotMatch(html, /class="scope-plain-foot[^"]*" data-scope-chrome/);
});

test("the status line is one sentence, with the provider on hover", () => {
  const html = controls();
  assert.match(html, /data-feed="ok" title="Aircraft data from adsb.lol">Live, 7 s behind<\/p>/);
  // Changes of state are said once, without the delay ticking over.
  assert.match(html, /<span role="status" class="sr-only">Live<\/span>/);
  assert.doesNotMatch(
    controls({ status: { feed: "connecting", lagMs: null, provider: null } }),
    /class="scope-plain-status[^>]*title=/,
  );
  for (const [feed, words] of [
    ["connecting", "Connecting…"],
    ["limited", "Fewer aircraft than usual: the data source is limiting requests"],
    ["lost", "Connection lost. Trying again."],
    ["offline", "You are offline."],
  ] as const) {
    const out = controls({ status: { feed, lagMs: 5_000, provider: null } });
    assert.match(out, new RegExp(`data-feed="${feed}">${words.replace(".", "\\.")}</p>`));
  }
});

test("the status sentence for each state of the feed", () => {
  assert.equal(plainStatusSentence({ feed: "ok", lagMs: 7_200 }), "Live, 7 s behind");
  assert.equal(plainStatusSentence({ feed: "ok", lagMs: 6_500 }), "Live, 7 s behind");
  assert.equal(plainStatusSentence({ feed: "ok", lagMs: 2_000 }), "Live, 2 s behind");
  assert.equal(plainStatusSentence({ feed: "ok", lagMs: 1_999 }), "Live");
  assert.equal(plainStatusSentence({ feed: "ok", lagMs: 0 }), "Live");
  assert.equal(plainStatusSentence({ feed: "ok", lagMs: null }), "Live");
  assert.equal(plainStatusSentence({ feed: "ok", lagMs: Number.NaN }), "Live");
  assert.equal(plainStatusSentence({ feed: "ok", lagMs: 185_000 }), "Live, 3 min behind");
  assert.equal(plainStatusSentence({ feed: "connecting", lagMs: 7_000 }), "Connecting…");
  assert.equal(
    plainStatusSentence({ feed: "limited", lagMs: null }),
    "Fewer aircraft than usual: the data source is limiting requests",
  );
  assert.equal(plainStatusSentence({ feed: "lost", lagMs: null }), "Connection lost. Trying again.");
  assert.equal(plainStatusSentence({ feed: "offline", lagMs: null }), "You are offline.");
});

test("the feed's state comes from the page's feed, offline first", () => {
  const feed = { online: true, rateLimited: false, source: "adsb" };
  assert.equal(plainFeedState(feed), "ok");
  assert.equal(plainFeedState({ ...feed, source: null }), "connecting");
  assert.equal(plainFeedState({ ...feed, source: "none" }), "lost");
  assert.equal(plainFeedState({ ...feed, rateLimited: true }), "limited");
  assert.equal(plainFeedState({ ...feed, online: false, rateLimited: true }), "offline");
});

/* ── Words ────────────────────────────────────────────────────────────── */

test("no middle dot anywhere in the plain chrome", () => {
  const outputs = [
    bar(),
    bar({ counts: null, filter: "passing", radio: { available: false, playing: false, open: false } }),
    bar({ airport: { iata: "XYZ", name: "", city: "" }, radio: { available: true, playing: true, open: true } }),
    controls(),
    controls({ offCentre: true, canWiden: false, onControllerView: noop }),
    ...(["ok", "connecting", "limited", "lost", "offline"] as const).map((feed) =>
      controls({ status: { feed, lagMs: 12_000, provider: "adsb.fi" } }),
    ),
  ];
  for (const html of outputs) assert.doesNotMatch(html, /·/);
});
