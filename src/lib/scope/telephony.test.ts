import assert from "node:assert/strict";
import test from "node:test";

import { lookupAirline } from "@/lib/airlines";
import { radioName, TELEPHONY } from "./telephony";

test("a callsign is said on the radio by its airline's radio name", () => {
  assert.equal(radioName({ callsign: "BAW117", wake: "M" }), "Speedbird 117");
  assert.equal(radioName({ callsign: "EIN104", wake: "M" }), "Shamrock 104");
  assert.equal(radioName({ callsign: "SAA203", wake: null }), "Springbok 203");
  assert.equal(radioName({ callsign: "NKS1201", wake: "M" }), "Spirit Wings 1201");
  assert.equal(radioName({ callsign: " baw117 ", wake: "M" }), "Speedbird 117");
});

test("a heavy says heavy and a super says super", () => {
  assert.equal(radioName({ callsign: "BAW117", wake: "H" }), "Speedbird 117 heavy");
  assert.equal(radioName({ callsign: "BAW1", wake: "J" }), "Speedbird 1 super");
  assert.equal(radioName({ callsign: "GTI8521", wake: "H" }), "Giant 8521 heavy");
  assert.equal(radioName({ callsign: "EZY45", wake: "L" }), "Easy 45");
});

test("an alphanumeric flight identifier is kept as it is said", () => {
  assert.equal(radioName({ callsign: "BAW5L", wake: "M" }), "Speedbird 5L");
  assert.equal(radioName({ callsign: "BAW91K", wake: "H" }), "Speedbird 91K heavy");
  assert.equal(radioName({ callsign: "BAW012", wake: "M" }), "Speedbird 12");
});

test("nothing is said where the radio name is the airline's own, or there is no flight", () => {
  assert.equal(radioName({ callsign: "DAL1234", wake: "M" }), null);
  assert.equal(radioName({ callsign: "N24614", wake: "L" }), null);
  assert.equal(radioName({ callsign: "BAW", wake: "M" }), null);
  assert.equal(radioName({ callsign: "BAWABC", wake: "M" }), null);
  assert.equal(radioName({ callsign: null, wake: "H" }), null);
  assert.equal(radioName({ callsign: "", wake: "H" }), null);
});

test("the table holds three-letter designators and names in ordinary capitals", () => {
  const entries = Object.entries(TELEPHONY);
  assert.ok(entries.length >= 20);
  for (const [code, name] of entries) {
    assert.match(code, /^[A-Z]{3}$/, code);
    assert.match(name, /^[A-Z][a-z]+( [A-Z][a-z]+)*$/, name);
    // A radio name is worth telling only where it is not the airline's name.
    assert.notEqual(lookupAirline(`${code}1`)?.toLowerCase(), name.toLowerCase(), code);
  }
  // Retired and unverified.
  assert.ok(!Object.values(TELEPHONY).includes("Cactus"));
});
