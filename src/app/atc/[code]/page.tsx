import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { AtcRadio } from "@/components/atc/atc-radio";
import {
  ATC_FEATURED_TOWERS,
  atcTowerDescription,
  atcTowerJsonLd,
  atcTowerPath,
  atcTowerTitle,
} from "@/lib/atc-seo";
import { atcTowers, findAtcTower } from "@/lib/atc-towers";
import { serializeJsonLd, SITE_NAME, SITE_URL } from "@/lib/seo";

/**
 * The popular towers are built ahead; the rest are built on their first
 * visit and kept, like the city pages.
 */
export async function generateStaticParams() {
  const { airports } = atcTowers();
  return ATC_FEATURED_TOWERS.map((icao) => airports.find((a) => a.icao === icao))
    .filter((a) => !!a)
    .map((a) => ({ code: a.iata.toLowerCase() }));
}

export const dynamicParams = true;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ code: string }>;
}): Promise<Metadata> {
  const { code } = await params;
  const tower = findAtcTower(code);
  if (!tower) {
    return { title: "Tower not found", robots: { index: false, follow: true } };
  }
  const title = atcTowerTitle(tower);
  const description = atcTowerDescription(tower);
  const path = atcTowerPath(tower.iata);
  const socialImage = {
    url: `${SITE_URL}/opengraph-image`,
    width: 1200,
    height: 630,
    alt: `${title} | ${SITE_NAME}`,
  };
  return {
    title,
    description,
    keywords: [
      `${tower.iata} live ATC`,
      `${tower.icao} live ATC`,
      `${tower.city} air traffic control`,
      `${tower.name} tower frequency`,
      `listen to ${tower.iata} tower`,
    ],
    alternates: { canonical: path },
    openGraph: {
      type: "website",
      locale: "en_US",
      url: `${SITE_URL}${path}`,
      siteName: SITE_NAME,
      title: `${title} | ${SITE_NAME}`,
      description,
      images: [socialImage],
    },
    twitter: {
      card: "summary_large_image",
      title: `${title} | ${SITE_NAME}`,
      description,
      images: [socialImage],
    },
  };
}

export default async function AtcTowerPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const tower = findAtcTower(code);
  if (!tower) notFound();
  // One address per tower: the lowercase IATA code.
  if (code !== tower.iata.toLowerCase()) permanentRedirect(atcTowerPath(tower.iata));

  const { airports, countries } = atcTowers();
  return (
    <>
      <script
        id="atc-tower-jsonld"
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(atcTowerJsonLd(tower)) }}
      />
      <AtcRadio airports={airports} countries={countries} initialIcao={tower.icao} />
    </>
  );
}
