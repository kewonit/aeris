import { B612_Mono } from "next/font/google";
import localFont from "next/font/local";

/*
 * The scope's lettering. The en-route look is set in B612 Mono, drawn for
 * cockpit displays (Airbus and ONERA), and a US approach scope in Aeris
 * Scope: wide, one-pixel capitals, drawn for Aeris in tools/scope-font.
 * Both are self-hosted by next/font, so the CSP's font-src 'self' holds.
 */
export const scopeMono = B612_Mono({
  weight: ["400", "700"],
  subsets: ["latin"],
  display: "swap",
  variable: "--font-scope",
});

export const scopeConsole = localFont({
  src: "./fonts/aeris-scope.woff",
  weight: "400",
  display: "swap",
  variable: "--font-scope-console",
  // Most visits stay on the plain view, which has no use for it.
  preload: false,
  adjustFontFallback: false,
  fallback: ["ui-monospace", "monospace"],
});
