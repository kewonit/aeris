import assert from "node:assert/strict";
import test from "node:test";

import { AIRPORTS } from "@/lib/airports";
import { atcTowers } from "@/lib/atc-towers";
import { buildScopeAirport, findScopeAirport } from "./airport";
import {
  SCOPE_FEATURED,
  SCOPE_INDEX_DESCRIPTION,
  SCOPE_INDEX_METADATA,
  SCOPE_INDEX_TITLE,
  scopeAirportJsonLd,
  scopeAirportMetadata,
  scopeDescription,
  scopeDocumentTitle,
  scopeIndexed,
  scopeIndexJsonLd,
  scopeKeywords,
  scopePath,
  scopeTitle,
} from "./seo";

const towers = atcTowers().airports;
const scopes = AIRPORTS.map(buildScopeAirport);

function scope(code: string) {
  return buildScopeAirport(findScopeAirport(code)!);
}

test("each scope has one lowercase address of its own", () => {
  assert.equal(scopePath("JFK"), "/scope/jfk");
  assert.equal(scopePath("jfk"), "/scope/jfk");
  const paths = scopes.map((a) => scopePath(a.iata));
  assert.equal(new Set(paths).size, scopes.length);
  assert.ok(paths.every((p) => p === p.toLowerCase()));
});

test("every airport's title names it and fits a search result", () => {
  assert.ok(towers.length > 500, `${towers.length} airports with feeds`);
  for (const a of scopes) {
    const title = scopeTitle(a);
    assert.ok(title.startsWith(`${a.iata} radar scope`), title);
    // " | Aeris" follows, inside the 60 or so characters shown.
    assert.ok(scopeDocumentTitle(a).length <= 60, title);
    assert.ok(title.includes(a.city) || title === `${a.iata} radar scope, live`, title);
  }
  // Every airport with live audio keeps its city in the title.
  for (const a of towers) assert.ok(scopeTitle(a).includes(a.city), scopeTitle(a));
  assert.equal(scopeTitle(scope("jfk")), "JFK radar scope: live air traffic around New York");
  assert.equal(
    scopeDocumentTitle({ iata: "SYD", city: "Sydney (Mascot)" }),
    "SYD radar scope: live traffic around Sydney (Mascot) | Aeris",
  );
  assert.ok(SCOPE_INDEX_TITLE.length <= 52);
});

test("every description fits and promises audio only where there is a feed", () => {
  for (const a of scopes) {
    const description = scopeDescription(a);
    assert.ok(description.length <= 160, `${description.length}: ${description}`);
    assert.ok(description.startsWith("Watch live traffic around "), description);
    const own = a.feeds.some((f) => f.from === null);
    assert.equal(/audio/.test(description), own, description);
  }
  assert.equal(
    scopeDescription(scope("jfk")),
    "Watch live traffic around John F. Kennedy International Airport on an ATC-style radar scope, with live approach and tower audio.",
  );
  // A neighbour's lent radio is not promised as the airport's own.
  const lcy = scope("lcy");
  assert.ok(lcy.feeds.length > 0);
  assert.doesNotMatch(scopeDescription(lcy), /audio/);
  assert.ok(SCOPE_INDEX_DESCRIPTION.length <= 160);
});

test("a scope's keywords name its codes and city", () => {
  assert.deepEqual(scopeKeywords(scope("jfk")), [
    "JFK radar scope",
    "KJFK radar",
    "New York approach radar",
    "JFK live ATC radar",
    "JFK ADS-B radar",
  ]);
});

test("a scope's structured data describes its airport and the way back", () => {
  const [page, crumbs] = scopeAirportJsonLd(scope("jfk"))["@graph"] as unknown as [
    {
      url: string;
      isPartOf: { "@id": string };
      about: { iataCode: string; icaoCode: string; geo: { latitude: number; longitude: number } };
    },
    { itemListElement: { name: string; item: string }[] },
  ];
  assert.equal(page.url, "https://aeris.edbn.me/scope/jfk");
  assert.equal(page.isPartOf["@id"], "https://aeris.edbn.me/#website");
  assert.equal(page.about.iataCode, "JFK");
  assert.equal(page.about.icaoCode, "KJFK");
  assert.ok(Math.abs(page.about.geo.latitude - 40.64) < 0.05);
  assert.deepEqual(
    crumbs.itemListElement.map((c) => c.item),
    ["https://aeris.edbn.me", "https://aeris.edbn.me/scope", "https://aeris.edbn.me/scope/jfk"],
  );
  assert.equal(crumbs.itemListElement[2].name, "JFK radar scope");

  const featured = SCOPE_FEATURED.map((iata) => ({ iata, city: scope(iata).city }));
  const [index] = scopeIndexJsonLd(featured)["@graph"] as unknown as [
    { url: string; mainEntity: { numberOfItems: number; itemListElement: { url: string }[] } },
  ];
  assert.equal(index.url, "https://aeris.edbn.me/scope");
  assert.equal(index.mainEntity.numberOfItems, SCOPE_FEATURED.length);
  assert.equal(index.mainEntity.itemListElement[0].url, "https://aeris.edbn.me/scope/jfk");
  assert.equal(SCOPE_INDEX_METADATA.alternates?.canonical, "https://aeris.edbn.me/scope");
});

test("only airports with live audio, and the featured ones, ask to be indexed", () => {
  for (const iata of SCOPE_FEATURED) assert.ok(scopeIndexed(scope(iata)), iata);
  for (const { iata } of towers) assert.ok(scopeIndexed(scope(iata)), iata);
  assert.ok(scopeIndexed({ iata: "LHR", feeds: [] }));
  assert.ok(!scopeIndexed({ iata: "ZZZ", feeds: [] }));

  const jfk = scopeAirportMetadata(scope("jfk"));
  assert.equal(jfk.robots, undefined, "inherits the site's robots");
  assert.equal(jfk.alternates?.canonical, "https://aeris.edbn.me/scope/jfk");

  // Lent audio, or none at all: a scope still, but not one to index.
  for (const code of ["lcy", "stn"]) {
    assert.deepEqual(scopeAirportMetadata(scope(code)).robots, { index: false, follow: true });
  }
  const indexed = scopes.filter(scopeIndexed).length;
  assert.equal(indexed, towers.length, "the featured ones all have audio of their own");
});
