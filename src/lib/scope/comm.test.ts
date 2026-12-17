import assert from "node:assert/strict";
import test from "node:test";
import type { AtcFeed, AtcFeedType } from "@/lib/atc-types";
import {
  commLabel,
  commRowText,
  commStatus,
  feedRole,
  plainCommStatus,
  plainFeedDetail,
  plainFeedDoes,
  plainFeedFrom,
  plainFeedKind,
  plainListenLabel,
  radioIata,
  toAtcFeed,
} from "./comm";
import type { ScopeFeed } from "./types";

const APP: ScopeFeed = {
  id: "kjfk-app-final",
  name: "NY Approach (Final)",
  frequency: "128.125",
  type: "approach",
  mountPoint: "kjfk_app_final",
  icao: "KJFK",
  from: null,
  distanceNm: 0,
};

const BORROWED: ScopeFeed = {
  ...APP,
  id: "kewr-twr",
  name: "Newark Tower",
  frequency: "118.300",
  type: "tower",
  mountPoint: "kewr_twr",
  icao: "KEWR",
  from: "EWR",
  distanceNm: 13,
};

test("a feed's stream address is rebuilt from its mount point", () => {
  const feed = toAtcFeed(APP);
  assert.equal(feed.streamUrl, "https://www.liveatc.net/play/kjfk_app_final.pls");
  assert.equal(feed.icao, "KJFK");
  assert.equal(feed.id, APP.id);
  assert.equal(feed.mountPoint, APP.mountPoint);
});

test("feeds read as APP, TWR, GND", () => {
  assert.equal(feedRole("approach"), "APP");
  assert.equal(feedRole("tower"), "TWR");
  assert.equal(feedRole("ground"), "GND");
  assert.equal(feedRole("departure"), "DEP");
  assert.equal(feedRole("center"), "CTR");
  assert.equal(feedRole("combined"), "TWR/APP");
  assert.equal(feedRole("atis"), "ATIS");
});

test("a frequency row marks the current feed and leads a lent one with its airport", () => {
  assert.equal(commRowText(APP, true), "> APP 128.125 NY APPROACH (FINAL)");
  assert.equal(commRowText(BORROWED, false), "  EWR TWR 118.300 NEWARK TOWER");
});

test("the radio button says the position on air, off, or that there is no feed", () => {
  const playing: AtcFeed = toAtcFeed(APP);
  assert.equal(commLabel({ feed: playing, status: "playing" }, [APP]), "APP");
  assert.equal(commLabel({ feed: playing, status: "loading" }, [APP]), "APP");
  assert.equal(commLabel({ feed: null, status: "idle" }, [APP]), "OFF");
  assert.equal(commLabel({ feed: playing, status: "error" }, [APP]), "OFF");
  assert.equal(commLabel({ feed: null, status: "idle" }, []), "NA");
});

test("the player's state reads in the panel's words", () => {
  assert.equal(commStatus("idle"), "OFF");
  assert.equal(commStatus("loading"), "TUNING");
  assert.equal(commStatus("playing"), "ON AIR");
  assert.equal(commStatus("blocked"), "PRESS LISTEN");
  assert.equal(commStatus("error"), "NO SIGNAL");
});

test("the radio page is the airport's own, else the lending airport's", () => {
  assert.equal(radioIata("JFK", [APP, BORROWED]), "JFK");
  assert.equal(radioIata("LGA", [BORROWED]), "EWR");
  assert.equal(radioIata("LGA", []), null);
});

/* ── The plain view's words ───────────────────────────────────────────── */

const TYPES: readonly AtcFeedType[] = ["approach", "tower", "departure", "ground", "center", "atis", "combined"];

test("each position has a name a visitor knows", () => {
  assert.equal(plainFeedKind("approach"), "Approach");
  assert.equal(plainFeedKind("tower"), "Tower");
  assert.equal(plainFeedKind("departure"), "Departure");
  assert.equal(plainFeedKind("ground"), "Ground");
  assert.equal(plainFeedKind("center"), "Centre");
  assert.equal(plainFeedKind("atis"), "Weather recording (ATIS)");
  assert.equal(plainFeedKind("combined"), "Tower and approach");
});

test("each position says what it does in one sentence", () => {
  assert.equal(plainFeedDoes("approach"), "Lines aircraft up to land.");
  assert.equal(plainFeedDoes("tower"), "Clears aircraft to land and take off.");
  assert.equal(plainFeedDoes("departure"), "Looks after aircraft that have just left.");
  assert.equal(plainFeedDoes("ground"), "Moves aircraft between the gate and the runway.");
  assert.equal(plainFeedDoes("center"), "Handles aircraft at cruising height.");
  assert.equal(plainFeedDoes("atis"), "A recorded loop of the airport’s weather and runways.");
  for (const type of TYPES) {
    const does = plainFeedDoes(type);
    assert.match(does, /^[A-Z][^.]*\.$/, `${type} is one sentence`);
    assert.ok(!does.includes("·"), `${type} has no middle dot`);
  }
});

test("a feed's own name and frequency follow, in its own case", () => {
  assert.equal(plainFeedDetail(APP), "NY Approach (Final), 128.125");
  assert.equal(plainFeedDetail({ name: " Gander Oceanic ", frequency: "" }), "Gander Oceanic");
});

test("a lent feed says which airport it comes from, by city", () => {
  const lga = {
    city: "New York",
    nearby: [
      { iata: "EWR", city: "Newark" },
      { iata: "JFK", city: "New York" },
    ],
  };
  assert.equal(plainFeedFrom(APP, lga), null);
  assert.equal(plainFeedFrom(BORROWED, lga), "from Newark");
  assert.equal(plainFeedFrom({ from: "JFK" }, lga), "from New York JFK");
  assert.equal(plainFeedFrom({ from: "isp" }, lga), "from ISP");
});

test("the player's state reads in plain words", () => {
  assert.equal(plainCommStatus("idle"), "Off");
  assert.equal(plainCommStatus("loading"), "Connecting…");
  assert.equal(plainCommStatus("playing"), "Live");
  assert.equal(plainCommStatus("blocked"), "Press Listen to start");
  assert.equal(plainCommStatus("error"), "No signal right now");
});

test("the plain view's one button stops what plays or connects, and listens otherwise", () => {
  const feed = toAtcFeed(APP);
  assert.equal(plainListenLabel({ feed, status: "playing" }), "Stop");
  assert.equal(plainListenLabel({ feed, status: "loading" }), "Stop");
  assert.equal(plainListenLabel({ feed, status: "blocked" }), "Listen");
  assert.equal(plainListenLabel({ feed, status: "error" }), "Listen");
  assert.equal(plainListenLabel({ feed: null, status: "idle" }), "Listen");
});
