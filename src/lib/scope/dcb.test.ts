import assert from "node:assert/strict";
import test from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { Dcb, type DcbProps } from "@/components/scope/chrome/dcb";
import { HelpSheet } from "@/components/scope/chrome/help-sheet";
import { SitePanel } from "@/components/scope/chrome/site-panel";
import {
  DCB_BUTTONS,
  DCB_CELLS,
  DCB_SHEET_KEYS,
  altFilterValue,
  buttonLabel,
  dcbButtonVisible,
  dcbCellOrder,
  modeValue,
  rblValue,
  spinnerStep,
  spinnerView,
  type DcbButtonKey,
} from "./dcb";
import { DEFAULT_SCOPE_SETTINGS } from "./settings";
import type { ScopeAirport, ScopeSettings } from "./types";

function settings(overrides: Partial<ScopeSettings> = {}): ScopeSettings {
  const base = DEFAULT_SCOPE_SETTINGS.terminal;
  return {
    ...base,
    maps: { ...base.maps },
    brite: { ...base.brite },
    altFilter: { ...base.altFilter },
    ...overrides,
  };
}

/* ── Values ───────────────────────────────────────────────────────────── */

test("the range button shows the range in whole miles", () => {
  const view = spinnerView("range", settings({ range: 37.6 }), "terminal");
  assert.equal(view.label, "RANGE");
  assert.equal(view.value, "38");
  assert.equal(view.valueText, "Range, 38 nautical miles");
});

test("a tool at zero reads OFF", () => {
  const s = settings({ ringSpacing: 0, jRing: 0, ptl: 0, brite: { map: 0, data: 90, wx: 30 } });
  assert.equal(spinnerView("rr", s, "terminal").value, "OFF");
  assert.equal(spinnerView("jring", s, "terminal").value, "OFF");
  assert.equal(spinnerView("ptl", s, "terminal").value, "OFF");
  assert.equal(spinnerView("briteMap", s, "terminal").value, "OFF");
  assert.equal(spinnerView("rr", s, "terminal").valueText, "Range rings, off");
});

test("track lines read in minutes with one decimal", () => {
  assert.equal(spinnerView("ptl", settings({ ptl: 1 }), "terminal").value, "1.0");
  assert.equal(spinnerView("ptl", settings({ ptl: 1.5 }), "terminal").value, "1.5");
});

test("the altitude filter reads as two three-digit levels in hundreds of feet", () => {
  assert.equal(altFilterValue({ lo: 1, hi: 240 }), "001 240");
  const s = settings({ altFilter: { lo: 1, hi: 240 } });
  assert.equal(spinnerView("altLo", s, "terminal").value, "001");
  assert.equal(spinnerView("altHi", s, "terminal").valueText, "Highest altitude shown, 24,000 feet");
});

test("a spinner tells assistive technology its value in words", () => {
  assert.equal(spinnerView("ptl", settings({ ptl: 1 }), "terminal").valueText, "Line ahead, 1 minute");
  assert.equal(
    spinnerView("rr", settings({ ringSpacing: 10 }), "terminal").valueText,
    "Range rings, every 10 nautical miles",
  );
  assert.equal(
    spinnerView("ldrDir", settings({ leaderDir: "NE" }), "terminal").valueText,
    "Label side, northeast",
  );
  assert.equal(spinnerView("history", settings({ history: 1 }), "terminal").valueText, "Trail, 1 dot");
});

test("character sizes are counted from one", () => {
  const s = settings({ charSize: 0, listSize: 2 });
  assert.equal(spinnerView("charData", s, "terminal").value, "1");
  assert.equal(spinnerView("charList", s, "terminal").value, "3");
});

test("the MODE and RBL buttons letter their state", () => {
  assert.equal(modeValue("terminal"), "TRML");
  assert.equal(modeValue("enroute"), "ENRT");
  assert.equal(rblValue({ count: 0, armed: true }), "ARMED");
  assert.equal(rblValue({ count: 2, armed: false }), "2");
  assert.equal(rblValue({ count: 0, armed: false }), "");
});

/* ── Steps ────────────────────────────────────────────────────────────── */

test("stepping the range up lengthens it along the ladder, and Shift by a mile", () => {
  const s = settings({ range: 40 });
  assert.deepEqual(spinnerStep("range", s, "terminal", { dir: 1 }), { key: "range", value: 50 });
  assert.deepEqual(spinnerStep("range", s, "terminal", { dir: -1 }), { key: "range", value: 30 });
  assert.deepEqual(spinnerStep("range", s, "terminal", { dir: 1, fine: true }), { key: "range", value: 41 });
});

test("page keys step five times, and Home and End go to the limits", () => {
  const s = settings({ range: 40 });
  assert.deepEqual(spinnerStep("range", s, "terminal", { dir: 1, times: 5 }), { key: "range", value: 120 });
  assert.deepEqual(spinnerStep("range", s, "terminal", { to: "min" }), { key: "range", value: 5 });
  assert.deepEqual(spinnerStep("range", s, "terminal", { to: "max" }), { key: "range", value: 250 });
});

test("a step past a limit changes nothing", () => {
  assert.equal(spinnerStep("rr", settings({ ringSpacing: 20 }), "terminal", { dir: 1 }), null);
  const dim = settings({ brite: { map: 80, data: 40, wx: 30 } });
  assert.equal(spinnerStep("briteData", dim, "terminal", { dir: -1 }), null);
});

test("a brightness step keeps the other two levels", () => {
  const s = settings({ brite: { map: 80, data: 90, wx: 30 } });
  assert.deepEqual(spinnerStep("briteMap", s, "terminal", { dir: 1 }), {
    key: "brite",
    value: { map: 85, data: 90, wx: 30 },
  });
});

test("altitude filter steps land on tens, and Shift steps by one", () => {
  const s = settings({ altFilter: { lo: 1, hi: 240 } });
  assert.deepEqual(spinnerStep("altLo", s, "terminal", { dir: 1 }), {
    key: "altFilter",
    value: { lo: 10, hi: 240 },
  });
  assert.deepEqual(spinnerStep("altLo", s, "terminal", { dir: 1, fine: true }), {
    key: "altFilter",
    value: { lo: 2, hi: 240 },
  });
});

test("the altitude filter's two ends never cross", () => {
  const s = settings({ altFilter: { lo: 235, hi: 240 } });
  assert.deepEqual(spinnerStep("altLo", s, "terminal", { dir: 1 }), {
    key: "altFilter",
    value: { lo: 240, hi: 240 },
  });
  assert.deepEqual(spinnerStep("altHi", s, "terminal", { dir: -1, times: 5 }), {
    key: "altFilter",
    value: { lo: 235, hi: 235 },
  });
  assert.equal(spinnerStep("altLo", settings({ altFilter: { lo: 240, hi: 240 } }), "terminal", { dir: 1 }), null);
});

test("leader direction runs round from NW back to AUTO", () => {
  assert.deepEqual(spinnerStep("ldrDir", settings({ leaderDir: "NW" }), "terminal", { dir: 1 }), {
    key: "leaderDir",
    value: "auto",
  });
  assert.deepEqual(spinnerStep("ldrDir", settings({ leaderDir: "auto" }), "terminal", { dir: -1 }), {
    key: "leaderDir",
    value: "NW",
  });
});

test("track lines step through the look's own lengths", () => {
  const s = settings({ ptl: 1 });
  assert.deepEqual(spinnerStep("ptl", s, "terminal", { dir: 1 }), { key: "ptl", value: 1.5 });
  assert.deepEqual(spinnerStep("ptl", s, "enroute", { dir: 1 }), { key: "ptl", value: 2 });
});

/* ── Layout ───────────────────────────────────────────────────────────── */

function shown(layout: "phone" | "medium" | "wide", shifted: boolean): DcbButtonKey[] {
  return dcbCellOrder(shifted).flat().filter((k) => dcbButtonVisible(k, layout, shifted));
}

test("a phone keeps back, plain, range, site and comm in the bar, and MENU for the rest", () => {
  assert.deepEqual(shown("phone", false), ["back", "plain", "range", "site", "comm", "menu"]);
});

test("the way back to the plain view follows the way back to the map, at every width", () => {
  for (const layout of ["phone", "medium", "wide"] as const) {
    for (const shifted of [false, true]) {
      assert.deepEqual(shown(layout, shifted).slice(0, 2), ["back", "plain"], `${layout} ${shifted}`);
    }
  }
});

test("a medium screen shows the main bar, or shifted the auxiliary one in its place", () => {
  assert.deepEqual(shown("medium", false), [
    "back",
    "plain",
    "range",
    "offcntr",
    "rr",
    "maps",
    "wx",
    "brite",
    "ldrdir",
    "ldrlen",
    "char",
    "mode",
    "site",
    "comm",
    "help",
    "shift",
  ]);
  assert.deepEqual(shown("medium", true), [
    "back",
    "plain",
    "history",
    "ptl",
    "altfil",
    "rbl",
    "jring",
    "ca",
    "site",
    "comm",
    "help",
    "shift",
  ]);
});

test("a wide screen shows every control, with no SHIFT or MENU", () => {
  assert.deepEqual(
    shown("wide", false),
    DCB_BUTTONS.filter((k) => k !== "shift" && k !== "menu"),
  );
});

test("each look letters its controls its own way, a word or two apiece", () => {
  assert.equal(spinnerView("rr", settings(), "terminal").label, "RR");
  assert.equal(spinnerView("rr", settings(), "enroute").label, "RINGS");
  assert.equal(buttonLabel("char", "terminal"), "CHAR SIZE");
  assert.equal(buttonLabel("ca", "enroute"), "STCA");
  // The narrowest key on a wide bar holds eight characters.
  for (const key of ["plain", "maps", "wx", "brite", "site", "altfil", "rbl", "comm", "help"] as const) {
    for (const preset of ["terminal", "enroute"] as const) {
      assert.ok(buttonLabel(key, preset).split(" ").every((word) => word.length <= 7), key);
    }
  }
});

test("a cell holds one key or two halves, and its halves come and go together", () => {
  assert.ok(DCB_CELLS.every((cell) => cell.length === 1 || cell.length === 2));
  assert.equal(new Set(DCB_BUTTONS).size, DCB_BUTTONS.length);
  for (const layout of ["phone", "medium", "wide"] as const) {
    for (const shifted of [false, true]) {
      for (const cell of DCB_CELLS) {
        const seen = new Set(cell.map((key) => dcbButtonVisible(key, layout, shifted)));
        assert.equal(seen.size, 1, `${cell.join("/")} ${layout} ${shifted}`);
      }
    }
  }
  // Shifting moves cells about and loses none.
  assert.deepEqual([...dcbCellOrder(true)].flat().sort(), [...DCB_BUTTONS].sort());
  // The phone's sheet leaves the single maps to its MAPS menu.
  assert.ok(DCB_SHEET_KEYS.includes("maps") && !DCB_SHEET_KEYS.includes("fix"));
});

/* ── The components, drawn on the server ──────────────────────────────── */

function dcbProps(overrides: Partial<DcbProps> = {}): DcbProps {
  const noop = () => {};
  return {
    preset: "terminal",
    settings: settings(),
    siteIata: "JFK",
    backHref: "/city/jfk",
    airspaceAvailable: true,
    availability: { fix: true, nav: true, awy: true },
    offCentre: false,
    rbl: { count: 0, armed: false },
    comm: { label: "TWR", available: true },
    menu: null,
    onMenu: noop,
    panel: null,
    onPanel: noop,
    onUpdate: noop,
    onPreset: noop,
    onPlainView: noop,
    onRecentre: noop,
    onRblArm: noop,
    onRblClear: noop,
    ...overrides,
  };
}

test("the bar lays out the controls in STARS order, label over value", () => {
  const html = renderToStaticMarkup(createElement(Dcb, dcbProps()));
  const keys = [...html.matchAll(/data-dcb-key="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(keys, DCB_BUTTONS);
  assert.match(html, /role="toolbar" aria-label="Scope controls"/);
  assert.match(html, /<span class="scope-dcb-label">RANGE<\/span><span class="scope-dcb-value">30<\/span>/);
  assert.match(html, /aria-valuetext="Range, 30 nautical miles"/);
  assert.match(html, /‹<span class="hidden sm:inline"> AERIS<\/span>/);
  for (const label of ["PLAIN", "RR", "MAPS", "WX", "BRITE", "LDR DIR", "LDR", "MODE", "SITE", "HISTORY", "PTL",
    "FILTER", "RBL", "J-RING", "CA", "COMM", "HELP"]) {
    assert.match(html, new RegExp(`class="scope-dcb-label">${label}<`), label);
  }
  // Two words go on two lines, and the maps by number over name.
  assert.match(html, /<span class="block">OFF<\/span><span class="block"> CNTR<\/span>/);
  assert.match(html, /<span class="scope-dcb-label">2<\/span><span class="scope-dcb-value">RUNWAY<\/span>/);
  assert.match(html, /title="Back to the plain view" data-tone="neutral"[^>]*data-dcb-key="plain"/);
  // MODE swaps only the two controller looks.
  assert.match(html, /aria-label="Mode, US approach"/);
  // Centred, OFF CNTR has nothing to do.
  assert.match(html, /aria-label="OFF CNTR: recentre on the airport" aria-disabled="true"/);
});

test("an open menu draws its row under the bar and says why a map is missing", () => {
  const html = renderToStaticMarkup(
    createElement(
      Dcb,
      dcbProps({
        menu: "maps",
        airspaceAvailable: false,
        availability: { fix: false, nav: true, awy: false },
      }),
    ),
  );
  assert.match(html, /role="group" aria-label="Maps"/);
  assert.match(html, /title="No fixes here: US data only" aria-pressed="false" aria-disabled="true"/);
  assert.match(html, /title="Airspace needs an OpenAIP key on this server"/);
  assert.match(html, />DONE</);
  assert.match(html, /aria-expanded="true"[^>]*data-dcb-key="maps"/);
});

test("COMM without audio nearby is disabled and says why", () => {
  const html = renderToStaticMarkup(
    createElement(Dcb, dcbProps({ comm: { label: "NA", available: false } })),
  );
  assert.match(html, /title="No live audio near this airport" aria-label="COMM, radio, NA"[^>]*aria-disabled="true"/);
});

const AIRPORT: ScopeAirport = {
  iata: "JFK",
  icao: "KJFK",
  name: "John F Kennedy International Airport",
  city: "New York",
  country: "US",
  lat: 40.6398,
  lng: -73.7789,
  elevationFt: 13,
  runways: [],
  feeds: [],
  nearby: [
    { iata: "LGA", icao: "KLGA", city: "New York", lat: 40.7772, lng: -73.8726, distanceNm: 9.4 },
    { iata: "BOS", icao: "KBOS", city: "Boston", lat: 42.3643, lng: -71.0052, distanceNm: 162.6 },
  ],
};

test("the site panel lists nearby airports, then featured ones, as links to their scopes", () => {
  const html = renderToStaticMarkup(
    createElement(SitePanel, {
      airport: AIRPORT,
      featured: [
        { iata: "JFK", city: "New York" },
        { iata: "LHR", city: "London" },
      ],
      status: "ILL SITE",
      onPick: () => {},
      onClose: () => {},
      variant: "controller",
    }),
  );
  assert.match(html, />AIRPORT</);
  assert.match(html, /aria-label="Search airports"/);
  assert.ok(html.indexOf("NEARBY") < html.indexOf("FEATURED"));
  assert.match(html, /href="\/scope\/bos"/);
  assert.match(html, />BOSTON</);
  assert.match(html, />163NM</);
  assert.match(html, /href="\/scope\/jfk"[^>]*aria-current="page"/);
  assert.match(html, /role="status"[^>]*>ILL SITE</);
});

test("the help sheet takes a block apart in the scope's own lettering", () => {
  const terminal = renderToStaticMarkup(createElement(HelpSheet, { preset: "terminal", onClose: () => {} }));
  assert.match(terminal, /Reading the scope/);
  assert.match(terminal, /aria-modal="true"/);
  assert.match(terminal, />UAL899</);
  assert.match(terminal, />045  25 H</);
  assert.match(terminal, />045  25</);
  assert.match(terminal, /This is not radar and not an air traffic control system/);
  assert.match(terminal, /Typeface: Aeris Scope/);

  const enroute = renderToStaticMarkup(createElement(HelpSheet, { preset: "enroute", onClose: () => {} }));
  assert.match(enroute, />BAW2345</);
  assert.match(enroute, />230 ↑ 310</);
  assert.match(enroute, />45H B772</);
  assert.match(enroute, /SIL Open Font License/);
});
