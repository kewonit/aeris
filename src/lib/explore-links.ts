import { lookupAtcFeeds } from "@/lib/atc-lookup";
import { ATC_PATH, atcTowerPath } from "@/lib/atc-seo";
import { SCOPE_PATH, scopePath } from "@/lib/scope/seo";

export type ExploreLink = { href: string; description: string };

/**
 * Where the map's links to the radar scope and the radio go: the airport on
 * the map where there is a page for it, else each page's own front door.
 * Searched places that are not airports have no scope, and most airports
 * have no radio.
 */
export function exploreLinks(iata: string): { scope: ExploreLink; radio: ExploreLink } {
  const code = iata.trim().toUpperCase();
  const airport = /^[A-Z]{3}$/.test(code);
  return {
    scope: airport
      ? { href: scopePath(code), description: `Live landings and departures at ${code}` }
      : { href: SCOPE_PATH, description: "Live landings and departures at any airport" },
    radio:
      airport && lookupAtcFeeds(code).length > 0
        ? { href: atcTowerPath(code), description: `Listen to the controllers at ${code}` }
        : { href: ATC_PATH, description: "Listen to controllers at towers around the world" },
  };
}
