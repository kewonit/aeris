import assert from "node:assert/strict";
import test from "node:test";

import { NextRequest } from "next/server";

import type { ScopeAirport } from "@/lib/scope/types";
import { GET } from "./route";

function get(query: string) {
  return GET(new NextRequest(`https://aeris.edbn.me/api/scope/airport${query}`));
}

test("a bad code is refused", async () => {
  for (const query of ["", "?code=", "?code=jf", "?code=kjfkx", "?code=../x", "?code=j%20k"]) {
    const response = await get(query);
    assert.equal(response.status, 400, query);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
  }
});

test("an unknown one is not found", async () => {
  for (const code of ["ZZZZ", "qqq"]) {
    const response = await get(`?code=${code}`);
    assert.equal(response.status, 404, code);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
  }
});

test("a known one is cached for a day", async () => {
  for (const code of ["jfk", "KJFK"]) {
    const response = await get(`?code=${code}`);
    assert.equal(response.status, 200, code);
    assert.equal(
      response.headers.get("Cache-Control"),
      "public, max-age=86400, s-maxage=86400",
    );
    const body = (await response.json()) as ScopeAirport;
    assert.equal(body.iata, "JFK");
    assert.equal(body.icao, "KJFK");
    assert.ok(body.feeds.length > 0 && body.runways.length > 0);
  }
});
