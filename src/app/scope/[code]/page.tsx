import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { RadarScope } from "@/components/scope/radar-scope";
import { isAirspaceConfigured } from "@/lib/airspace-config";
import {
  buildScopeAirport,
  findScopeAirport,
  SCOPE_FEATURED,
  scopeFeatured,
} from "@/lib/scope/airport";
import { scopeAirportJsonLd, scopeAirportMetadata, scopePath } from "@/lib/scope/seo";
import { serializeJsonLd } from "@/lib/seo";

/**
 * The featured scopes are built ahead; any other airport's is built on its
 * first visit and kept, like the tower pages.
 */
export async function generateStaticParams() {
  return SCOPE_FEATURED.map((iata) => ({ code: iata.toLowerCase() }));
}

export const dynamicParams = true;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ code: string }>;
}): Promise<Metadata> {
  const { code } = await params;
  const airport = findScopeAirport(code);
  if (!airport) {
    return { title: "Airport not found", robots: { index: false, follow: true } };
  }
  return scopeAirportMetadata(buildScopeAirport(airport));
}

export default async function ScopeAirportPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const airport = findScopeAirport(code);
  if (!airport) notFound();
  // One address per scope: the lowercase IATA code. ICAO codes land here too.
  if (code !== airport.iata.toLowerCase()) permanentRedirect(scopePath(airport.iata));

  const record = buildScopeAirport(airport);
  return (
    <>
      <script
        id="scope-jsonld"
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(scopeAirportJsonLd(record)) }}
      />
      <RadarScope
        airport={record}
        featured={scopeFeatured()}
        airspaceAvailable={isAirspaceConfigured()}
      />
    </>
  );
}
