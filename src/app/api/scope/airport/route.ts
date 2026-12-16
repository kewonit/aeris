import { NextResponse, type NextRequest } from "next/server";
import { buildScopeAirport, findScopeAirport } from "@/lib/scope/airport";

/**
 * GET /api/scope/airport?code=JFK
 *
 * The record a scope needs to move to another airport (IATA or ICAO, any
 * case): the same one its page ships. Static data from the airport and feed
 * databases, so a day's cache is safe.
 */

const VALID_CODE = /^[A-Za-z0-9]{3,4}$/;
const NO_STORE = { "Cache-Control": "no-store" };
const DAY = "public, max-age=86400, s-maxage=86400";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const code = request.nextUrl.searchParams.get("code")?.trim() ?? "";
  if (!VALID_CODE.test(code)) {
    return NextResponse.json(
      { error: "Invalid or missing 'code' (IATA or ICAO airport code)" },
      { status: 400, headers: NO_STORE },
    );
  }
  const airport = findScopeAirport(code);
  if (!airport) {
    return NextResponse.json(
      { error: "Unknown airport" },
      { status: 404, headers: NO_STORE },
    );
  }
  return NextResponse.json(buildScopeAirport(airport), {
    headers: { "Cache-Control": DAY },
  });
}
