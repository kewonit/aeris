import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  PLAIN_COUNT_UNSET,
  PLAIN_COUNT_WORDS,
  PlainCamera,
  PlainCounts,
  plainFeedNotice,
  plainFeedState,
  PlainMenuControls,
  PlainPlaceControls,
  plainPlaceName,
} from "./plain-controls";
import { PlainCredits } from "./plain-credits";
import { PlainHelp } from "./plain-help";

const noop = () => {};

type Props<T extends (props: never) => unknown> = Parameters<T>[0];

const counts = (over: Partial<Props<typeof PlainCounts>> = {}) =>
  renderToStaticMarkup(
    createElement(PlainCounts, {
      counts: { arriving: 6, departing: 4, passing: 48 },
      filter: null,
      onFilter: noop,
      feed: "ok",
      provider: "adsb.lol",
      ...over,
    }),
  );
const camera = (over: Partial<Props<typeof PlainCamera>> = {}) =>
  renderToStaticMarkup(
    createElement(PlainCamera, {
      rangeNm: 30,
      canWiden: true,
      canNarrow: true,
      onRange: noop,
      offCentre: false,
      onRecentre: noop,
      ...over,
    }),
  );
const menu = (radio: Props<typeof PlainMenuControls>["radio"]) =>
  renderToStaticMarkup(
    createElement(PlainMenuControls, {
      radio,
      onRadio: noop,
      onHelp: noop,
      layers: { weather: false, airports: false, rings: true },
      onLayer: noop,
      onControllerView: noop,
    }),
  );

/** The one button whose markup matches. */
function button(html: string, match: RegExp): string {
  const found = (html.match(/<button[^>]*>.*?<\/button>/g) ?? []).filter((b) => match.test(b));
  assert.equal(found.length, 1, `${match}`);
  return found[0];
}

test("the place is the city and the code, then the airport's name, then the code alone", () => {
  assert.deepEqual(plainPlaceName({ iata: "lhr", name: "Heathrow", city: "London" }), { place: "London", code: "LHR" });
  assert.deepEqual(plainPlaceName({ iata: "XYZ", name: "Somewhere Field", city: "" }), {
    place: "Somewhere Field",
    code: "XYZ",
  });
  assert.deepEqual(plainPlaceName({ iata: "XYZ", name: "", city: "" }), { place: "", code: "XYZ" });
});

test("the airport opens the search, and back goes to its Aeris map", () => {
  const html = renderToStaticMarkup(
    createElement(PlainPlaceControls, {
      airport: { iata: "JFK", name: "John F Kennedy", city: "New York" },
      backHref: "/city/jfk",
      open: false,
      onOpen: noop,
    }),
  );
  assert.match(button(html, /change airport/), /aria-label="New York JFK, change airport" aria-haspopup="dialog" aria-expanded="false"/);
  assert.match(html, /<a[^>]*aria-label="Back to the Aeris map"[^>]*href="\/city\/jfk"/);
});

test("the counts are the colour key: a mark, the number and a word, landing first", () => {
  const html = counts();
  assert.deepEqual(PLAIN_COUNT_WORDS.map((w) => w.word), ["landing", "leaving", "passing"]);
  for (const [kind, n, word] of [["arriving", 6, "landing"], ["departing", 4, "leaving"], ["passing", 48, "passing"]]) {
    const b = button(html, new RegExp(`data-kind="${kind}"`));
    assert.match(b, new RegExp(`aria-pressed="false" aria-label="${n} ${word}"`));
    assert.match(b, new RegExp(`>${n}</span>${word}`));
  }
});

test("before the first sweep each count is a dash and its label only the word", () => {
  const b = button(counts({ counts: null }), /data-kind="arriving"/);
  assert.match(b, new RegExp(`>${PLAIN_COUNT_UNSET}</span>landing`));
  assert.match(b, /aria-label="landing"/);
});

test("a filter presses its count and fades the others", () => {
  const html = counts({ filter: "arriving" });
  const landing = button(html, /data-kind="arriving"/);
  assert.match(landing, /aria-pressed="true"/);
  assert.doesNotMatch(landing, /opacity-45/);
  assert.match(button(html, /data-kind="departing"/), /aria-pressed="false".*|opacity-45/);
  assert.match(button(html, /data-kind="passing"/), /opacity-45/);
});

test("the feed speaks up only when something is wrong, and is still connecting until aircraft are drawn", () => {
  const live = { online: true, rateLimited: false, source: "adsb.lol" };
  assert.equal(plainFeedState(live), "ok");
  assert.equal(plainFeedState(live, false), "connecting");
  assert.equal(plainFeedState({ ...live, source: null }), "connecting");
  assert.equal(plainFeedState({ ...live, source: "none" }), "lost");
  assert.equal(plainFeedState({ ...live, rateLimited: true }), "limited");
  assert.equal(plainFeedState({ online: false, rateLimited: true, source: "none" }), "offline");
  assert.equal(plainFeedNotice("ok"), null);
  assert.match(counts(), /<p role="status" class="sr-only"><\/p>/);
  assert.match(counts({ feed: "lost" }), /role="status" class="[^"]*text-label text-warning[^"]*"[^>]*>Connection lost, trying again</);
});

test("the camera's buttons say what they do, and stop at each end", () => {
  const html = camera({ canWiden: false });
  assert.match(button(html, /Zoom out/), /aria-disabled="true"/);
  assert.doesNotMatch(button(html, /Zoom in/), /aria-disabled="true"/);
  // There is nothing to centre until the map has been moved.
  assert.match(button(html, /Centre on the airport/), /aria-disabled="true"/);
  assert.doesNotMatch(button(camera({ offCentre: true }), /Centre on the airport/), /aria-disabled="true"/);
  assert.match(html, /Showing 30 nautical miles around the airport/);
});

test("the radio button is there only where there is a radio", () => {
  assert.match(menu({ available: true, playing: false, open: false }), /data-opens="comm"/);
  assert.doesNotMatch(menu({ available: false, playing: false, open: false }), /data-opens="comm"/);
  // The layers start folded behind one button.
  assert.doesNotMatch(menu({ available: true, playing: false, open: false }), /Distance rings|Controller view/);
});

test("the map's credits are always in the page, folded on a phone behind a labelled button", () => {
  const html = renderToStaticMarkup(createElement(PlainCredits, { showGeography: true, flightSource: "adsb" }));
  assert.match(html, /<button[^>]*sm:hidden[^>]*aria-label="Map credits" aria-expanded="false"/);
  assert.match(html, /OpenStreetMap/);
  assert.match(html, /adsb\.lol/);
});

test("the help says what the colours mean and that this is not real radar", () => {
  const help = (radioAvailable: boolean) =>
    renderToStaticMarkup(createElement(PlainHelp, { onClose: noop, onControllerView: noop, radioAvailable }));
  const html = help(true);
  assert.match(html, /role="dialog" aria-modal="true"/);
  for (const words of ["Green is landing here", "Amber is leaving here", "not an air traffic control system", "Never use it for navigation"]) {
    assert.ok(html.replace(/\s+/g, " ").includes(words), words);
  }
  assert.match(html, /Radio on or off/);
  assert.doesNotMatch(help(false), /Radio on or off/);
  assert.doesNotMatch(html, /·/);
});
