import assert from "node:assert/strict";
import test from "node:test";
import type { AtcFeed } from "@/lib/atc-types";
import { commLabel, commRowText, commStatus, feedRole, radioIata, toAtcFeed } from "./comm";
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
