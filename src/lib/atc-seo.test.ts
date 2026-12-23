import assert from "node:assert/strict";
import test from "node:test";

import {
  ATC_FEATURED_TOWERS,
  atcIndexJsonLd,
  atcTowerDescription,
  atcTowerJsonLd,
  atcTowerPath,
  atcTowerTitle,
  towerAtPath,
} from "./atc-seo";
import { atcTowers, findAtcTower } from "./atc-towers";

const { airports } = atcTowers();

test("each tower has one lowercase address of its own", () => {
  assert.equal(atcTowerPath("JFK"), "/atc/jfk");
  const paths = airports.map((a) => atcTowerPath(a.iata));
  assert.equal(new Set(paths).size, airports.length);
  assert.ok(airports.length > 500, `${airports.length} towers`);
});

test("a tower is found by its code in any case", () => {
  assert.equal(findAtcTower("jfk")?.icao, "KJFK");
  assert.equal(findAtcTower("JfK")?.icao, "KJFK");
  assert.equal(findAtcTower("zzz"), undefined);
});

test("an address names its tower, and no other page does", () => {
  for (const a of airports) {
    assert.equal(towerAtPath(airports, atcTowerPath(a.iata)), a);
  }
  for (const path of ["/atc", "/atc/", "/atc/zzz", "/city/jfk", "/", null]) {
    assert.equal(towerAtPath(airports, path), undefined, String(path));
  }
});

test("every tower's title names it and fits a search result", () => {
  for (const a of airports) {
    const title = atcTowerTitle(a);
    assert.ok(title.startsWith(`${a.iata} live ATC: ${a.city}`), title);
    // " | Aeris" follows, inside the 60 or so characters shown.
    assert.ok(title.length + " | Aeris".length <= 60 || title === `${a.iata} live ATC: ${a.city}`, title);
  }
  assert.equal(
    atcTowerTitle(findAtcTower("jfk")!),
    "JFK live ATC: New York tower, approach and ground",
  );
});

test("every tower's description names its feeds and fits a search result", () => {
  for (const a of airports) {
    const description = atcTowerDescription(a);
    assert.ok(description.startsWith(`Listen to ${a.name}`), description);
    assert.ok(description.length <= 160, `${description.length}: ${description}`);
  }
  assert.match(atcTowerDescription(findAtcTower("jfk")!), /Tower 119\.100/);
});

test("a tower's structured data describes its airport and the way back", () => {
  const jfk = findAtcTower("jfk")!;
  const [page, crumbs] = atcTowerJsonLd(jfk)["@graph"] as unknown as [
    { about: { iataCode: string; icaoCode: string }; url: string },
    { itemListElement: { name: string; item: string }[] },
  ];
  assert.equal(page.url, "https://aeris.edbn.me/atc/jfk");
  assert.equal(page.about.iataCode, "JFK");
  assert.equal(page.about.icaoCode, "KJFK");
  assert.deepEqual(
    crumbs.itemListElement.map((c) => c.item),
    ["https://aeris.edbn.me", "https://aeris.edbn.me/atc", "https://aeris.edbn.me/atc/jfk"],
  );
});

test("the index lists the popular towers and counts the rest", () => {
  const featured = ATC_FEATURED_TOWERS.map((icao) => airports.find((a) => a.icao === icao)!);
  const [page] = atcIndexJsonLd(featured, airports.length)["@graph"] as unknown as [
    { mainEntity: { numberOfItems: number; itemListElement: { url: string }[] } },
  ];
  assert.equal(page.mainEntity.numberOfItems, airports.length);
  assert.equal(page.mainEntity.itemListElement[0].url, "https://aeris.edbn.me/atc/jfk");
});
