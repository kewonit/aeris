import type { MetadataRoute } from "next";
import { ATC_PATH, atcTowerPath } from "@/lib/atc-seo";
import { atcTowers } from "@/lib/atc-towers";
import { CITIES } from "@/lib/cities";
import { SCOPE_PATH, scopePath } from "@/lib/scope/seo";
import { SITE_URL } from "@/lib/seo";

export default function sitemap(): MetadataRoute.Sitemap {
  const towers = atcTowers().airports;
  return [
    { url: SITE_URL },
    { url: `${SITE_URL}${ATC_PATH}` },
    ...towers.map((tower) => ({
      url: `${SITE_URL}${atcTowerPath(tower.iata)}`,
    })),
    // Every airport has a scope, but only those with live audio are indexed.
    { url: `${SITE_URL}${SCOPE_PATH}` },
    ...towers.map((tower) => ({
      url: `${SITE_URL}${scopePath(tower.iata)}`,
    })),
    ...CITIES.map((city) => ({
      url: `${SITE_URL}/city/${city.iata.toLowerCase()}`,
    })),
  ];
}
