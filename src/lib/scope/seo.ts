import type { Metadata } from "next";
import type { AtcFeedType } from "@/lib/atc-types";
import { SITE_NAME, SITE_URL } from "@/lib/seo";
import type { ScopeAirport } from "./types";

/*
 * How /scope and its airport pages present themselves to search and to
 * links: paths, titles, descriptions, robots and structured data. Pure and
 * free of the airport database, so the server pages and the scope itself
 * (which retitles the page as you change airport) say the same thing.
 */

export const SCOPE_PATH = "/scope";

/** Busy airports with live audio, built ahead and offered as sites. */
export const SCOPE_FEATURED: readonly string[] = [
  "JFK",
  "LAX",
  "SFO",
  "ORD",
  "ATL",
  "BOS",
  "SEA",
  "YYZ",
  "LHR",
  "AMS",
  "ZRH",
  "DUB",
  "HND",
  "SYD",
];

/** The airport /scope itself opens on. */
export const SCOPE_INDEX_IATA = "JFK";

export const SCOPE_INDEX_TITLE = "Live ATC radar scope: watch approach control";
export const SCOPE_INDEX_DESCRIPTION =
  "Watch live air traffic the way an approach controller does: a radar scope with data blocks, range rings and live ATC audio, centred on any airport.";

/** An airport's scope: its IATA code, lowercase, like /atc and /city. */
export function scopePath(iata: string): string {
  return `${SCOPE_PATH}/${iata.toLowerCase()}`;
}

type Named = { iata: string; city: string };
type Feeds = { feeds: readonly { type: AtcFeedType; from: string | null }[] };

/** Room for " | Aeris" inside the 60 or so characters a result shows. */
const TITLE_MAX = 52;
const DESCRIPTION_MAX = 160;

/** "JFK radar scope: live air traffic around New York", for the title tag. */
export function scopeTitle({ iata, city }: Named): string {
  const fallback = `${iata} radar scope, live`;
  if (!city.trim()) return fallback;
  const forms = [
    `${iata} radar scope: live air traffic around ${city}`,
    `${iata} radar scope: live traffic around ${city}`,
    `${iata} radar scope: ${city} live`,
    `${iata} radar scope: ${city}`,
  ];
  return forms.find((title) => title.length <= TITLE_MAX) ?? fallback;
}

/** The whole document title, as the root layout's template writes it. */
export function scopeDocumentTitle(airport: Named): string {
  return `${scopeTitle(airport)} | ${SITE_NAME}`;
}

/** What each kind of feed is called, in the order a scope cares about. */
const ROLES: Record<AtcFeedType, readonly string[]> = {
  approach: ["approach"],
  combined: ["approach", "tower"],
  tower: ["tower"],
  departure: ["departure"],
  center: ["center"],
  ground: ["ground"],
  atis: ["ATIS"],
};
const ROLE_ORDER = ["approach", "tower", "departure", "center", "ground", "ATIS"];

/** Feeds of the airport's own: a lent neighbour's audio isn't promised. */
function ownFeeds(airport: Feeds) {
  return airport.feeds.filter((feed) => feed.from === null);
}

/** ", with live approach and tower audio", or "" with no feed of its own. */
function audioClause(airport: Feeds): string {
  const present = new Set(ownFeeds(airport).flatMap((feed) => ROLES[feed.type]));
  const words = ROLE_ORDER.filter((role) => present.has(role)).slice(0, 2);
  return words.length ? `, with live ${words.join(" and ")} audio` : "";
}

/**
 * "Watch live traffic around John F. Kennedy International Airport on an
 * ATC-style radar scope, with live approach and tower audio.", the longest
 * form that fits a result's 160 or so.
 */
export function scopeDescription(
  airport: Pick<ScopeAirport, "iata" | "name"> & Feeds,
): string {
  const audio = audioClause(airport);
  const forms = (place: string) => [
    `Watch live traffic around ${place} on an ATC-style radar scope: callsigns, altitudes and speeds${audio}. Public ADS-B data, not for navigation.`,
    `Watch live traffic around ${place} on an ATC-style radar scope${audio}. Public ADS-B data, not for navigation.`,
    `Watch live traffic around ${place} on an ATC-style radar scope${audio}.`,
  ];
  const all = [...forms(airport.name), ...forms(airport.iata)];
  return all.find((text) => text.length <= DESCRIPTION_MAX) ?? all[all.length - 1];
}

export function scopeKeywords(
  airport: Pick<ScopeAirport, "iata" | "icao" | "city">,
): string[] {
  const { iata, icao, city } = airport;
  return [
    `${iata} radar scope`,
    ...(icao ? [`${icao} radar`] : []),
    `${city} approach radar`,
    `${iata} live ATC radar`,
    `${iata} ADS-B radar`,
  ];
}

/**
 * Whether a scope asks to be indexed: the ones with live audio of their own
 * and the featured ones. Every other airport has a scope too, but thousands
 * of near-identical pages would only dilute the good ones.
 */
export function scopeIndexed(airport: { iata: string } & Feeds): boolean {
  return ownFeeds(airport).length > 0 || SCOPE_FEATURED.includes(airport.iata);
}

function socialImage(alt: string) {
  return { url: `${SITE_URL}/opengraph-image`, width: 1200, height: 630, alt };
}

/** Metadata for an airport's scope page. */
export function scopeAirportMetadata(airport: ScopeAirport): Metadata {
  const title = scopeTitle(airport);
  const description = scopeDescription(airport);
  const url = `${SITE_URL}${scopePath(airport.iata)}`;
  const image = socialImage(`${title} | ${SITE_NAME}`);
  return {
    title,
    description,
    keywords: scopeKeywords(airport),
    alternates: { canonical: url },
    // Left out when indexed, so the root layout's robots (and its googleBot
    // previews) carry through.
    ...(scopeIndexed(airport) ? {} : { robots: { index: false, follow: true } }),
    openGraph: {
      type: "website",
      locale: "en_US",
      url,
      siteName: SITE_NAME,
      title: `${title} | ${SITE_NAME}`,
      description,
      images: [image],
    },
    twitter: {
      card: "summary_large_image",
      title: `${title} | ${SITE_NAME}`,
      description,
      images: [image],
    },
  };
}

const INDEX_URL = `${SITE_URL}${SCOPE_PATH}`;
const INDEX_IMAGE = socialImage(`${SCOPE_INDEX_TITLE} | ${SITE_NAME}`);

/** Metadata for /scope. */
export const SCOPE_INDEX_METADATA: Metadata = {
  title: SCOPE_INDEX_TITLE,
  description: SCOPE_INDEX_DESCRIPTION,
  keywords: [
    "ATC radar scope",
    "live radar scope",
    "approach control radar",
    "air traffic control radar",
    "live ATC radar",
    "ADS-B radar",
  ],
  alternates: { canonical: INDEX_URL },
  openGraph: {
    type: "website",
    locale: "en_US",
    url: INDEX_URL,
    siteName: SITE_NAME,
    title: `${SCOPE_INDEX_TITLE} | ${SITE_NAME}`,
    description: SCOPE_INDEX_DESCRIPTION,
    images: [INDEX_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: `${SCOPE_INDEX_TITLE} | ${SITE_NAME}`,
    description: SCOPE_INDEX_DESCRIPTION,
    images: [INDEX_IMAGE],
  },
};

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

/** Structured data for an airport's scope: the page, its airport, the way back. */
export function scopeAirportJsonLd(airport: ScopeAirport) {
  const url = `${SITE_URL}${scopePath(airport.iata)}`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": url,
        url,
        name: scopeTitle(airport),
        description: scopeDescription(airport),
        inLanguage: "en",
        isPartOf: WEBSITE,
        about: {
          "@type": "Airport",
          name: airport.name,
          iataCode: airport.iata,
          ...(airport.icao ? { icaoCode: airport.icao } : {}),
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
        { name: "Radar scope", path: SCOPE_PATH },
        { name: `${airport.iata} radar scope`, path: scopePath(airport.iata) },
      ]),
    ],
  };
}

/** Structured data for /scope: a collection of scopes, led by the featured ones. */
export function scopeIndexJsonLd(featured: readonly Named[]) {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage",
        "@id": INDEX_URL,
        url: INDEX_URL,
        name: SCOPE_INDEX_TITLE,
        description: SCOPE_INDEX_DESCRIPTION,
        inLanguage: "en",
        isPartOf: WEBSITE,
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: featured.length,
          itemListElement: featured.map((airport, i) => ({
            "@type": "ListItem",
            position: i + 1,
            name: `${airport.iata} radar scope, ${airport.city}`,
            url: `${SITE_URL}${scopePath(airport.iata)}`,
          })),
        },
      },
      breadcrumbs([
        { name: SITE_NAME, path: "" },
        { name: "Radar scope", path: SCOPE_PATH },
      ]),
    ],
  };
}
