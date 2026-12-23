import type { ScopeTarget } from "./types";

/*
 * What pilots and controllers call an airline on the radio, where that
 * is not the airline's own name: British Airways is "Speedbird", Aer
 * Lingus "Shamrock". From the FAA's list of ICAO three-letter designators
 * and their telephony designators (Order JO 7340.2, Contractions,
 * chapter 3), which is reissued every 112 days and should be checked
 * against when this table is touched. Airlines whose radio name is their
 * own ("Delta", "United") are left out: there is nothing to tell.
 */

export const TELEPHONY: Readonly<Record<string, string>> = {
  AFR: "Airfrans", // Air France
  AXM: "Red Cap", // AirAsia
  BAN: "Penguin", // British Antarctic Survey
  BAW: "Speedbird", // British Airways
  BCS: "Postman", // European Air Transport Leipzig
  BOX: "German Cargo", // AeroLogic
  CKS: "Connie", // Kalitta Air
  EIN: "Shamrock", // Aer Lingus
  EJA: "Execjet", // NetJets
  EJU: "Alpine", // easyJet Europe
  EXS: "Channex", // Jet2.com
  EZY: "Easy", // easyJet UK
  GTI: "Giant", // Atlas Air
  IGO: "Ifly", // IndiGo
  KLC: "City", // KLM Cityhopper
  NAX: "Nor Shuttle", // Norwegian Air Shuttle
  NKS: "Spirit Wings", // Spirit Airlines
  NOZ: "Nordic", // Norwegian Air Shuttle AOC
  NSZ: "Rednose", // Norwegian Air Sweden
  RCH: "Reach", // US Air Force Air Mobility Command
  SAA: "Springbok", // South African Airways
  SHT: "Shuttle", // British Airways Shuttle
  TOM: "Tomjet", // TUI Airways
  XAX: "Xanadu", // AirAsia X
  XMS: "Santa", // British Airways Santa flights
};

/** The flight identifier after the designator: a digit, then up to four letters or digits. */
const FLIGHT_ID = /^\d[0-9A-Z]{0,4}$/;

/**
 * The callsign as it is said on the radio: "Speedbird 117", with "heavy"
 * or "super" after it for the biggest aircraft, as the crew would say it.
 * Null when the airline's radio name is its own, or the callsign carries
 * no flight identifier.
 */
export function radioName(t: Pick<ScopeTarget, "callsign" | "wake">): string | null {
  const callsign = t.callsign?.trim().toUpperCase();
  if (!callsign || callsign.length < 4) return null;
  const name = TELEPHONY[callsign.slice(0, 3)];
  const id = callsign.slice(3);
  if (!name || !FLIGHT_ID.test(id)) return null;
  // Leading zeros dropped, as the flight's own name drops them.
  const spoken = id.replace(/^0+(?=\d)/, "");
  const suffix = t.wake === "J" ? " super" : t.wake === "H" ? " heavy" : "";
  return `${name} ${spoken}${suffix}`;
}
