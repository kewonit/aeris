/*
 * Names for the commonest ICAO aircraft type designators, for the strip's
 * plain line when the feed sends a code ("A21N") and no description.
 * Airliners, regional jets and the business jets seen at big airports;
 * anything else keeps the feed's description, or none.
 */

const TYPE_NAMES: Readonly<Record<string, string>> = {
  // Airbus
  A306: "Airbus A300-600",
  A318: "Airbus A318",
  A319: "Airbus A319",
  A320: "Airbus A320",
  A321: "Airbus A321",
  A19N: "Airbus A319neo",
  A20N: "Airbus A320neo",
  A21N: "Airbus A321neo",
  A332: "Airbus A330-200",
  A333: "Airbus A330-300",
  A338: "Airbus A330-800",
  A339: "Airbus A330-900",
  A343: "Airbus A340-300",
  A346: "Airbus A340-600",
  A359: "Airbus A350-900",
  A35K: "Airbus A350-1000",
  A388: "Airbus A380",
  BCS1: "Airbus A220-100",
  BCS3: "Airbus A220-300",
  // Boeing
  B712: "Boeing 717",
  B737: "Boeing 737-700",
  B738: "Boeing 737-800",
  B739: "Boeing 737-900",
  B37M: "Boeing 737 MAX 7",
  B38M: "Boeing 737 MAX 8",
  B39M: "Boeing 737 MAX 9",
  B3XM: "Boeing 737 MAX 10",
  B744: "Boeing 747-400",
  B748: "Boeing 747-8",
  B752: "Boeing 757-200",
  B753: "Boeing 757-300",
  B762: "Boeing 767-200",
  B763: "Boeing 767-300",
  B764: "Boeing 767-400",
  B772: "Boeing 777-200",
  B77L: "Boeing 777-200LR",
  B773: "Boeing 777-300",
  B77W: "Boeing 777-300ER",
  B788: "Boeing 787-8",
  B789: "Boeing 787-9",
  B78X: "Boeing 787-10",
  MD11: "McDonnell Douglas MD-11",
  // Regional
  AT45: "ATR 42-500",
  AT46: "ATR 42-600",
  AT75: "ATR 72-500",
  AT76: "ATR 72-600",
  CRJ2: "Bombardier CRJ200",
  CRJ7: "Bombardier CRJ700",
  CRJ9: "Bombardier CRJ900",
  CRJX: "Bombardier CRJ1000",
  DH8D: "De Havilland Dash 8-400",
  E135: "Embraer ERJ 135",
  E145: "Embraer ERJ 145",
  E170: "Embraer 170",
  E75L: "Embraer 175",
  E75S: "Embraer 175",
  E190: "Embraer 190",
  E195: "Embraer 195",
  E290: "Embraer E190-E2",
  E295: "Embraer E195-E2",
  // Business and light
  C172: "Cessna 172",
  C208: "Cessna Caravan",
  C25B: "Cessna Citation CJ3",
  C25C: "Cessna Citation CJ4",
  C56X: "Cessna Citation Excel",
  C68A: "Cessna Citation Latitude",
  C700: "Cessna Citation Longitude",
  CL30: "Bombardier Challenger 300",
  CL35: "Bombardier Challenger 350",
  E545: "Embraer Praetor 500",
  E550: "Embraer Praetor 600",
  E55P: "Embraer Phenom 300",
  G280: "Gulfstream G280",
  GLF4: "Gulfstream IV",
  GLF5: "Gulfstream V",
  GLF6: "Gulfstream G650",
  GLEX: "Bombardier Global Express",
  GL7T: "Bombardier Global 7500",
  PC12: "Pilatus PC-12",
};

/** "Airbus A321neo" for "A21N"; null for a code not in the table. */
export function typeNameForCode(code: string | null | undefined): string | null {
  const key = code?.trim().toUpperCase();
  return key ? (TYPE_NAMES[key] ?? null) : null;
}
