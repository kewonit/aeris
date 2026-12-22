import type { AtcAirport } from "@/components/atc/types";
import type { AtcFeedType } from "@/lib/atc-types";
import { SITE_NAME, SITE_URL } from "@/lib/seo";

/*
 * How /atc and its tower pages present themselves to search and to links:
 * their paths, titles, descriptions and structured data. Pure, so the
 * server pages and the radio itself (which retitles the page as you change
 * tower) say the same thing.
 */

export const ATC_PATH = "/atc";

/** Towers worth a first listen, shown before a country is picked. */
export const ATC_FEATURED_TOWERS = [
  "KJFK",
  "KLAX",
  "KSFO",
  "EGLL",
  "EHAM",
  "RJTT",
  "YSSY",
  "CYYZ",
  "EIDW",
];

export const ATC_INDEX_TITLE = "Live ATC: listen to air traffic control live";
export const ATC_INDEX_DESCRIPTION =
  "Listen to live air traffic control from towers around the world, over a live 3D map of the traffic around them. Pick a tower on the map, by country or by search.";

/** A tower's own page: its airport's IATA code, lowercase, like /city. */
export function atcTowerPath(iata: string): string {
  return `${ATC_PATH}/${iata.toLowerCase()}`;
}

/** The tower a path is for, if it is a tower's own page. */
export function towerAtPath<T extends Pick<AtcAirport, "iata">>(
  airports: readonly T[],
  path: string | null,
): T | undefined {
  return path === null
    ? undefined
    : airports.find((airport) => atcTowerPath(airport.iata) === path);
}

type TowerFacts = Pick<AtcAirport, "iata" | "icao" | "name" | "city" | "feeds">;

/** What each kind of feed is called in a title or a list. */
const ROLE: Record<AtcFeedType, string> = {
  tower: "tower",
  ground: "ground",
  approach: "approach",
  departure: "departure",
  atis: "ATIS",
  center: "center",
  combined: "tower and approach",
};

function joinWords(words: string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** The kinds of feed a tower has, in feed order, at most `max` of them. */
function roles(airport: TowerFacts, max: number): string[] {
  const seen: string[] = [];
  for (const feed of airport.feeds) {
    for (const word of ROLE[feed.type].split(" and ")) {
      if (!seen.includes(word)) seen.push(word);
    }
  }
  return seen.slice(0, max);
}

/** "JFK live ATC: New York tower, ground and approach", for the title tag. */
export function atcTowerTitle(airport: TowerFacts): string {
  const head = `${airport.iata} live ATC: ${airport.city}`;
  // Room for " | Aeris" inside the 60 or so characters a result shows.
  for (let max = 3; max >= 1; max -= 1) {
    const title = `${head} ${joinWords(roles(airport, max))}`;
    if (title.length <= 52) return title;
  }
  return head;
}

/**
 * "Listen to John F. Kennedy International air traffic control live: Tower
 * 119.100, Ground 121.900 and approach...", kept to a result's 160 or so.
 */
export function atcTowerDescription(airport: TowerFacts): string {
  const end = `, over a live 3D map of the traffic around ${airport.city}.`;
  const start = `Listen to ${airport.name} air traffic control live`;
  const feeds = airport.feeds.map(
    (f) => `${f.name}${f.frequency ? ` ${f.frequency}` : ""}`,
  );
  for (let count = Math.min(feeds.length, 3); count >= 1; count -= 1) {
    const rest = feeds.length - count;
    const listed = [...feeds.slice(0, count), ...(rest > 0 ? [`${rest} more`] : [])];
    const text = `${start}: ${joinWords(listed)}${end}`;
    if (text.length <= 160) return text;
  }
  const short = `${start}${end}`;
  return short.length <= 160 ? short : `${start}.`;
}

const WEBSITE = { "@id": `${SITE_URL}/#website` };

function breadcrumbs(items: { name: string; path: string }[]) {
  return {
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: item.name,
      item: `${SITE_URL}${item.path}`,
    })),
  };
}

/** Structured data for a tower's page: the page, its airport, the way back. */
export function atcTowerJsonLd(airport: AtcAirport) {
  const url = `${SITE_URL}${atcTowerPath(airport.iata)}`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": url,
        url,
        name: atcTowerTitle(airport),
        description: atcTowerDescription(airport),
        inLanguage: "en",
        isPartOf: WEBSITE,
        about: {
          "@type": "Airport",
          name: airport.name,
          iataCode: airport.iata,
          icaoCode: airport.icao,
          address: {
            "@type": "PostalAddress",
            addressLocality: airport.city,
            addressCountry: airport.country,
          },
          geo: {
            "@type": "GeoCoordinates",
            latitude: airport.lat,
            longitude: airport.lng,
          },
        },
      },
      breadcrumbs([
        { name: SITE_NAME, path: "" },
        { name: "Live ATC", path: ATC_PATH },
        { name: `${airport.iata} live ATC`, path: atcTowerPath(airport.iata) },
      ]),
    ],
  };
}

/** Structured data for /atc: a collection of towers, led by the popular ones. */
export function atcIndexJsonLd(featured: AtcAirport[], towerCount: number) {
  const url = `${SITE_URL}${ATC_PATH}`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage",
        "@id": url,
        url,
        name: ATC_INDEX_TITLE,
        description: ATC_INDEX_DESCRIPTION,
        inLanguage: "en",
        isPartOf: WEBSITE,
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: towerCount,
          itemListElement: featured.map((airport, i) => ({
            "@type": "ListItem",
            position: i + 1,
            name: `${airport.iata} live ATC, ${airport.city}`,
            url: `${SITE_URL}${atcTowerPath(airport.iata)}`,
          })),
        },
      },
      breadcrumbs([
        { name: SITE_NAME, path: "" },
        { name: "Live ATC", path: ATC_PATH },
      ]),
    ],
  };
}
