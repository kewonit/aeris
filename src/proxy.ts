import { NextResponse, type NextRequest } from "next/server";
import { buildLegacyCityRedirectTarget } from "@/lib/city-routing";

export function proxy(request: NextRequest) {
  // One address per scope, in lowercase. Done here rather than in the page
  // so the look and range in the query come along.
  const { pathname } = request.nextUrl;
  if (pathname.startsWith("/scope/")) {
    if (pathname === pathname.toLowerCase()) return NextResponse.next();
    const url = request.nextUrl.clone();
    url.pathname = pathname.toLowerCase();
    return NextResponse.redirect(url, 308);
  }

  const code = request.nextUrl.searchParams.get("city");
  const target = code
    ? buildLegacyCityRedirectTarget(code, request.nextUrl.searchParams)
    : null;

  if (!target) {
    return NextResponse.next();
  }

  return NextResponse.redirect(new URL(target, request.url), 308);
}

export const config = {
  matcher: [
    "/scope/:code",
    {
      source: "/",
      has: [{ type: "query", key: "city" }],
    },
  ],
};
