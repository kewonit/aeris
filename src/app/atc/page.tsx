import type { Metadata } from "next";
import { AtcRadio } from "@/components/atc/atc-radio";
import type { AtcAirport } from "@/components/atc/types";
import {
  ATC_FEATURED_TOWERS,
  ATC_INDEX_DESCRIPTION,
  ATC_INDEX_TITLE,
  ATC_PATH,
  atcIndexJsonLd,
} from "@/lib/atc-seo";
import { atcTowers } from "@/lib/atc-towers";
import { serializeJsonLd, SITE_NAME, SITE_URL } from "@/lib/seo";

const PAGE_URL = `${SITE_URL}${ATC_PATH}`;
const SOCIAL_IMAGE = {
  url: `${SITE_URL}/opengraph-image`,
  width: 1200,
  height: 630,
  alt: `${ATC_INDEX_TITLE} | ${SITE_NAME}`,
};

export const metadata: Metadata = {
  title: ATC_INDEX_TITLE,
  description: ATC_INDEX_DESCRIPTION,
  keywords: [
    "live ATC",
    "listen to air traffic control",
    "air traffic control radio",
    "ATC audio",
    "live tower frequency",
    "airport scanner",
  ],
  alternates: { canonical: PAGE_URL },
  openGraph: {
    type: "website",
    locale: "en_US",
    url: PAGE_URL,
    siteName: SITE_NAME,
    title: `${ATC_INDEX_TITLE} | ${SITE_NAME}`,
    description: ATC_INDEX_DESCRIPTION,
    images: [SOCIAL_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: `${ATC_INDEX_TITLE} | ${SITE_NAME}`,
    description: ATC_INDEX_DESCRIPTION,
    images: [SOCIAL_IMAGE],
  },
};

export default function AtcPage() {
  const { airports, countries } = atcTowers();
  const featured = ATC_FEATURED_TOWERS.map((icao) =>
    airports.find((a) => a.icao === icao),
  ).filter((a): a is AtcAirport => !!a);
  return (
    <>
      <script
        id="atc-jsonld"
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: serializeJsonLd(atcIndexJsonLd(featured, airports.length)),
        }}
      />
      <AtcRadio airports={airports} countries={countries} />
    </>
  );
}
