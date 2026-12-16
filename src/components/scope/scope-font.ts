import { B612_Mono } from "next/font/google";

/*
 * B612 Mono, drawn for cockpit displays (Airbus and ONERA): legible at small
 * sizes on a dark screen, like a scope's lettering. Self-hosted by
 * next/font, so the CSP's font-src 'self' holds. The canvas reads it through
 * --font-scope.
 */
export const scopeMono = B612_Mono({
  weight: ["400", "700"],
  subsets: ["latin"],
  display: "swap",
  variable: "--font-scope",
});
