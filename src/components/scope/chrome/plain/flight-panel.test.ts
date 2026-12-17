import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { RouteAirport } from "@/lib/route-lookup";
import type { ScopeTarget } from "@/lib/scope/types";
import { FlightPanel, type FlightPanelProps } from "./flight-panel";
import { HeightBar } from "./height-bar";
import { RouteLine } from "./route-line";

function target(overrides: Partial<ScopeTarget> = {}): ScopeTarget {
  return {
    id: "a1b2c3",
    callsign: "DAL1234",
    registration: "N801DZ",
    lng: -73.7,
    lat: 40.7,
    altitudeFt: 4500,
    verticalRateFpm: -1210,
    trend: -1,
    groundSpeedKt: 250.4,
    trackDeg: 90,
    squawk: "4521",
    typeCode: "B739",
    wake: "M",
    emergency: null,
    ident: false,
    vfr: false,
    selectedAltFt: 3000,
    source: "adsb",
    status: "tracked",
    positionAgeMs: 2200,
    filtered: false,
    distanceNm: 12,
    bearingDeg: 45,
    history: [],
    ...overrides,
  };
}

function airport(iata: string, municipality: string): RouteAirport {
  return { iata, icao: `K${iata}`, name: `${municipality} Airport`, municipality, countryIso: "US", latitude: 40, longitude: -73 };
}

const JFK = airport("JFK", "New York");
const ATL = airport("ATL", "Atlanta");

function props(overrides: Partial<FlightPanelProps> = {}): FlightPanelProps {
  return {
    target: target(),
    flight: null,
    activity: { kind: "arriving", runway: "22L", toThresholdNm: 9 },
    queue: { runway: "22L", place: 3, of: 4, minutes: 4 },
    emergencyShown: false,
    airport: { iata: "JFK", city: "New York", elevationFt: 13 },
    route: { origin: ATL, destination: JFK, loading: false },
    typeName: "Boeing 737-900",
    followHref: "/city/jfk?fpv=a1b2c3",
    onClose: () => {},
    ...overrides,
  };
}

const render = (overrides: Partial<FlightPanelProps> = {}) =>
  renderToStaticMarkup(createElement(FlightPanel, props(overrides)));

/** The text a sighted reader sees: tags and screen-reader-only text dropped. */
function visible(html: string): string {
  return html
    .replace(/<span class="sr-only">[^<]*<\/span>/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&");
}

test("the panel is a region named for the aircraft, with a close button", () => {
  const html = render();
  const id = html.match(/<section[^>]*class="scope-plain-panel"[^>]*aria-labelledby="([^"]+)"/)?.[1];
  assert.ok(id, "the root is a labelled section with the scope-plain-panel class");
  assert.match(html, new RegExp(`<span id="${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}">Delta Air Lines 1234</span>`));
  assert.match(html, /<button type="button" class="scope-plain-panel-close" aria-label="Close">/);
  assert.doesNotMatch(html, /role="dialog"|aria-modal/);
});

test("the name row gives the name, the callsign beside it, then the type and its size", () => {
  const text = visible(render());
  assert.match(text, /Delta Air Lines 1234 DAL1234/);
  assert.match(text, /Boeing 737-900, airliner/);
  // A callsign that is the name already is not repeated.
  const bare = visible(render({ target: target({ callsign: "N123AB", registration: "N123AB" }), typeName: null, route: { origin: null, destination: null, loading: false } }));
  assert.equal(bare.match(/N123AB/g)?.length, 2, "once as the name, once in the controller rows");
});

test("one sentence says what the aircraft is doing, with its colour only on a mark", () => {
  const html = render();
  assert.match(visible(html), /Lined up for runway 22L, 3rd to land, about 4 minutes out\./);
  assert.match(html, /data-activity="arriving"/);
  assert.match(html, /<span class="scope-plain-panel-dot" aria-hidden="true"><\/span><span>Lined up/);
  const passing = render({ activity: { kind: "passing", runway: null, toThresholdNm: null }, queue: null, target: target({ altitudeFt: 36_000, distanceNm: 22, bearingDeg: 0 }) });
  assert.match(visible(passing), /Passing over at 36,000 feet, 22 nautical miles north of JFK\./);
});

test("the route is drawn with both cities, and this airport's end marked", () => {
  const html = render();
  const text = visible(html);
  assert.match(text, /Atlanta/);
  assert.match(text, /New York/);
  assert.match(html, /<span class="scope-plain-route-end" data-side="to" data-here="">/);
  assert.match(html, /<span class="scope-plain-route-end" data-side="from"><\/span>/);
  // Arriving here: the mark waits by this end.
  assert.match(html, /scope-plain-route-mark" style="left:84%"/);
  assert.match(html, /From Atlanta \(ATL\) to New York \(JFK\), this airport\./);
});

test("while the route is looked up its space is held, and with none known nothing shows", () => {
  const loading = render({ route: { origin: null, destination: null, loading: true } });
  assert.match(loading, /class="scope-plain-route" aria-busy="true"/);
  assert.match(loading, /data-placeholder=""/);
  assert.match(loading, /Looking up the route\./);
  const none = render({ route: { origin: null, destination: null, loading: false } });
  assert.doesNotMatch(none, /scope-plain-route/);
  // A route already known stays drawn while a fresh lookup runs.
  const known = render({ route: { origin: ATL, destination: JFK, loading: true } });
  assert.doesNotMatch(known, /data-placeholder/);
  assert.match(visible(known), /Atlanta/);
});

test("an emergency shows calmly once held, and never for a hijack code", () => {
  const emergency = target({ emergency: "emergency", squawk: "7700" });
  const shown = visible(render({ target: emergency, emergencyShown: true }));
  assert.match(shown, /This crew has asked controllers for priority\. This is common and does not by itself mean danger\./);
  const held = render({ target: emergency, emergencyShown: false });
  assert.doesNotMatch(held, /scope-plain-panel-emergency|priority/);
  const hijack = render({ target: target({ emergency: "hijack", squawk: "7500" }), emergencyShown: true });
  assert.doesNotMatch(hijack, /scope-plain-panel-emergency|hijack|danger/i);
});

test("the radio name is given only when it differs from the airline's", () => {
  const speedbird = visible(render({ target: target({ callsign: "BAW117", wake: "H" }) }));
  assert.match(speedbird, /On the radio: Speedbird 117 heavy/);
  assert.doesNotMatch(visible(render()), /On the radio/);
});

test("height and speed are drawn, with the rate when climbing or descending", () => {
  const climbing = visible(render({ target: target({ altitudeFt: 11_040, verticalRateFpm: 1_290, trend: 1, groundSpeedKt: 372 }) }));
  assert.match(climbing, /11,000 ft/);
  assert.match(climbing, /Climbing 1,300 ft a minute/);
  assert.match(climbing, /370 kt/);
  const level = visible(render({ target: target({ altitudeFt: 36_000, verticalRateFpm: 0, trend: 0 }) }));
  assert.doesNotMatch(level, /Climbing|Descending/);
  const html = renderToStaticMarkup(
    createElement(HeightBar, { altitudeFt: 20_000, verticalRateFpm: -800, trend: -1, groundSpeedKt: 300, groundFt: 5_000 }),
  );
  assert.match(html, /class="scope-plain-height-mark" style="bottom:50.00%"/);
  assert.match(html, /class="scope-plain-height-ground" style="height:12.50%"/);
  assert.match(html, /rotate:180deg/);
  assert.match(html, /<span class="sr-only">feet<\/span>/);
  const unknown = visible(renderToStaticMarkup(
    createElement(HeightBar, { altitudeFt: null, verticalRateFpm: null, trend: 0, groundSpeedKt: null, groundFt: null }),
  ));
  assert.equal(unknown.match(/Not known/g)?.length, 2);
});

test("the controller's rows sit inside a closed disclosure", () => {
  const html = render();
  const details = html.match(/<details class="scope-plain-panel-codes">([\s\S]*?)<\/details>/)?.[1];
  assert.ok(details, "a closed details element");
  assert.match(details, /<summary[^>]*>For controllers/);
  for (const code of ["DAL1234", "B739", "WTC M", "N801DZ", "SQ 4521", "ALT 045", "SEL 030", "GS 250", "VS -1200", "ADS-B 2S"]) {
    assert.ok(details.includes(`<span>${code}</span>`), `${code} is in the disclosure`);
  }
  assert.doesNotMatch(html.replace(details, ""), /SQ 4521|ALT 045/);
});

test("the panel links to flying along on the main map", () => {
  const html = render();
  assert.match(html, /<a class="scope-plain-panel-follow text-small" href="\/city\/jfk\?fpv=a1b2c3" target="_blank" rel="noopener">Fly along in Aeris/);
});

test("rendered on the server, the panel has no photo yet and renders cleanly", () => {
  const html = render();
  // The lookup runs in the browser: the frame is held, empty, with no credit.
  assert.match(html, /<figure class="scope-plain-photo"><div class="scope-plain-photo-frame"><\/div><\/figure>/);
  assert.doesNotMatch(html, /Photo:/);
  assert.doesNotMatch(html, /alt="Delta Air Lines 1234 aircraft"/);
  const route = renderToStaticMarkup(
    createElement(RouteLine, { origin: JFK, destination: null, loading: false, hereIata: "JFK", activity: "departing" }),
  );
  assert.match(route, /data-open="to"/);
  assert.match(visible(route), /New York.*Not known/);
});

test("nothing the panel says uses a middle dot", () => {
  const variants: Partial<FlightPanelProps>[] = [
    {},
    { route: { origin: null, destination: null, loading: true } },
    { route: { origin: JFK, destination: null, loading: false } },
    { target: target({ callsign: "BAW117", wake: "H", emergency: "radio", squawk: "7600" }), emergencyShown: true },
    { target: target({ callsign: null, registration: null }), activity: null, queue: null, typeName: null },
    { target: target({ status: "coast", trend: 1, verticalRateFpm: 2_000 }), activity: { kind: "departing", runway: null, toThresholdNm: null }, queue: null },
  ];
  for (const variant of variants) assert.doesNotMatch(render(variant), /·/);
});
