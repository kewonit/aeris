import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { RadarScope } from "@/components/scope/radar-scope";
import { isAirspaceConfigured } from "@/lib/airspace-config";
import { buildScopeAirport, findScopeAirport, scopeFeatured } from "@/lib/scope/airport";
import {
  SCOPE_INDEX_IATA,
  SCOPE_INDEX_METADATA,
  scopeIndexJsonLd,
} from "@/lib/scope/seo";
import { serializeJsonLd } from "@/lib/seo";

export const metadata: Metadata = SCOPE_INDEX_METADATA;

/** /scope opens on JFK, under the index's own title and address. */
export default function ScopePage() {
  const airport = findScopeAirport(SCOPE_INDEX_IATA);
  if (!airport) notFound();
  const featured = scopeFeatured();
  return (
    <>
      <script
        id="scope-jsonld"
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(scopeIndexJsonLd(featured)) }}
      />
      <RadarScope
        airport={buildScopeAirport(airport)}
        featured={featured}
        airspaceAvailable={isAirspaceConfigured()}
      />
    </>
  );
}
