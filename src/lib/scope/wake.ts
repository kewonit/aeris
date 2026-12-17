import type { ScopeTarget, WakeCategory } from "./types";

/*
 * Wake turbulence category for a target: from its ICAO type designator
 * first, since that is the only thing that tells a Super from a Heavy or a
 * 757 from any other Medium, then from the ADS-B emitter category, else
 * nothing. The type comes from a registration database, not the aircraft.
 *
 * The tables were compiled from ICAO Doc 8643 (Aircraft Type Designators)
 * and should be refreshed from it. ICAO weights: Light up to 7,000 kg,
 * Medium up to 136,000 kg, Heavy above; Super is the types Doc 8643 lists
 * as such. The An-225 is here as the FAA's second Super.
 */

const SUPER = new Set(["A388", "A225"]);

const HEAVY = new Set([
  // Airbus
  "A306", "A30B", "A310", "A332", "A333", "A337", "A338", "A339",
  "A342", "A343", "A345", "A346", "A359", "A35K", "A3ST", "A400",
  // Boeing
  "B703", "B741", "B742", "B743", "B744", "B748", "B74D", "B74R",
  "B74S", "BLCF", "B762", "B763", "B764", "B772", "B773", "B77L",
  "B77W", "B778", "B779", "B788", "B789", "B78X",
  // McDonnell Douglas, Lockheed and others
  "DC10", "MD11", "DC85", "DC86", "DC87", "L101", "CONC", "VC10",
  // Antonov, Ilyushin, Tupolev
  "A124", "AN22", "IL62", "IL76", "IL86", "IL96", "TU95", "T160",
  // Military heavies
  "KC10", "K35R", "K35E", "C135", "E3TF", "E3CF", "E6", "C5", "C5M",
  "C17", "C141", "B52",
]);

const MEDIUM = new Set([
  // Airliners
  "A318", "A319", "A320", "A321", "A19N", "A20N", "A21N", "BCS1",
  "BCS3", "B712", "B721", "B722", "B732", "B733", "B734", "B735",
  "B736", "B737", "B738", "B739", "B37M", "B38M", "B39M", "B3XM",
  // The 757 is Medium by weight; the terminal scope marks it apart.
  "B752", "B753",
  "DC93", "DC94", "DC95", "MD81", "MD82", "MD83", "MD87", "MD88",
  "MD90", "F28", "F70", "F100", "B461", "B462", "B463", "RJ70",
  "RJ85", "RJ1H", "SU95", "T154", "T204", "YK42",
  // Regional jets and turboprops
  "E135", "E145", "E35L", "E170", "E175", "E75L", "E75S", "E190",
  "E195", "E290", "E295", "CRJ1", "CRJ2", "CRJ7", "CRJ9", "CRJX",
  "AT43", "AT45", "AT72", "AT75", "AT76", "DH8A", "DH8B", "DH8C",
  "DH8D", "SF34", "SB20", "D328", "J328", "JS32", "JS41", "B190",
  "AN12", "AN24", "AN26", "C130", "C30J", "C295", "CN35", "P8",
  // Business jets over 7,000 kg
  "C560", "C56X", "C650", "C680", "C68A", "C700", "C750", "C25C",
  "CL30", "CL35", "CL60", "GLF4", "GLF5", "GLF6", "G280", "GALX",
  "ASTR", "GLEX", "GL5T", "GL7T", "FA10", "FA20", "FA50", "FA7X",
  "FA8X", "F900", "F2TH", "LJ35", "LJ45", "LJ60", "LJ75", "H25B",
  "H25C", "E55P", "E545", "E550", "PC24", "BE40",
]);

const LIGHT = new Set([
  // Cessna singles and twins
  "C150", "C152", "C162", "C170", "C172", "C175", "C177", "C180",
  "C182", "C185", "C195", "C205", "C206", "C207", "C208", "C210",
  "C303", "C310", "C337", "C340", "C402", "C404", "C414", "C421",
  "C425", "C441",
  // Light jets up to 7,000 kg
  "C500", "C501", "C510", "C525", "C25A", "C25B", "C25M", "C550",
  "C551", "EA50", "E50P", "HDJT", "SF50",
  // Piper
  "PA18", "PA24", "PA27", "PA30", "PA31", "PA32", "PA34", "PA38",
  "PA44", "PA46", "P28A", "P28B", "P28R", "P28T", "P32R", "P46T",
  // Cirrus, Diamond, Beech, Mooney and others
  "SR20", "SR22", "S22T", "DV20", "DA40", "DA42", "DA62", "BE19",
  "BE23", "BE33", "BE35", "BE36", "BE55", "BE58", "BE76", "BE9L",
  "BE9T", "BE10", "BE20", "B350", "M20P", "M20T", "AA5", "TB10",
  "TB20", "DR40", "P68", "GA8", "KODI",
  // Turboprop utility and trainers
  "PC6T", "PC7", "PC9", "PC12", "PC21", "TBM7", "TBM8", "TBM9",
  "DHC2", "DHC3", "DHC6", "BN2P",
  // Helicopters
  "R22", "R44", "R66", "B06", "B407", "B429", "B212", "B412", "EC30",
  "EC35", "EC45", "AS50", "AS55", "A109", "A119", "A139", "S76",
  "H500",
]);

/** Boeing 757s, which a US terminal scope marks with F. */
const B757 = new Set(["B752", "B753"]);

function designator(typeCode: string | null | undefined): string | null {
  const code = typeCode?.trim().toUpperCase();
  return code ? code : null;
}

/**
 * Emitter category in this repo's numbering (readsb A1–A7 → 2–8, B1–B7 →
 * 9–15): light, small, large, high-vortex, heavy, then glider and
 * ultralight. A heavy emitter may be a Super; only the type can tell.
 */
function categoryWake(category: number | null | undefined): WakeCategory | null {
  switch (category) {
    case 2:
    case 9:
    case 12:
      return "L";
    case 3:
    case 4:
    case 5:
      return "M";
    case 6:
      return "H";
    default:
      return null;
  }
}

export function wakeCategory(
  typeCode: string | null | undefined,
  category: number | null | undefined,
): WakeCategory | null {
  const code = designator(typeCode);
  if (code) {
    if (SUPER.has(code)) return "J";
    if (HEAVY.has(code)) return "H";
    if (MEDIUM.has(code)) return "M";
    if (LIGHT.has(code)) return "L";
  }
  return categoryWake(category);
}

export function isSuper(typeCode: string | null | undefined): boolean {
  const code = designator(typeCode);
  return code !== null && SUPER.has(code);
}

export function isB757(typeCode: string | null | undefined): boolean {
  const code = designator(typeCode);
  return code !== null && B757.has(code);
}

/**
 * How big the plain view draws an aircraft's mark: a helicopter has its
 * own shape, a light aircraft is small, a Heavy or Super large, and an
 * airliner or anything unknown in between.
 */
export function markSize(
  t: Pick<ScopeTarget, "wake" | "rotorcraft">,
): "small" | "medium" | "large" | "rotor" {
  if (t.rotorcraft) return "rotor";
  if (t.wake === "L") return "small";
  if (t.wake === "H" || t.wake === "J") return "large";
  return "medium";
}

/**
 * The letter a STARS-like scope prints after ground speed: J for a Super,
 * H for a Heavy, F for a 757, nothing for the rest.
 */
export function terminalWakeSuffix(
  t: Pick<ScopeTarget, "typeCode" | "wake">,
): string {
  if (t.wake === "J") return "J";
  if (t.wake === "H") return "H";
  return isB757(t.typeCode) ? "F" : "";
}
