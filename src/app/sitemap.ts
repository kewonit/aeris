import type { MetadataRoute } from "next";
import { ATC_PATH, atcTowerPath } from "@/lib/atc-seo";
import { atcTowers } from "@/lib/atc-towers";
import { CITIES } from "@/lib/cities";
import { SITE_URL } from "@/lib/seo";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: SITE_URL },
    { url: `${SITE_URL}${ATC_PATH}` },
    ...atcTowers().airports.map((tower) => ({
      url: `${SITE_URL}${atcTowerPath(tower.iata)}`,
    })),
    ...CITIES.map((city) => ({
      url: `${SITE_URL}/city/${city.iata.toLowerCase()}`,
    })),
  ];
}
