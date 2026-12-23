import type { Viewport } from "next";
import { scopeConsole, scopeMono } from "@/components/scope/scope-font";
import { SCOPE_THEME_COLOR } from "@/lib/scope/palette";
import "./scope.css";
import "./scope-panels.css";
import "./scope-plain.css";
import "./scope-plain-panel.css";
import "./scope-plain-panels.css";

/** The scope is always dark glass, whatever the site's theme. */
export const viewport: Viewport = {
  themeColor: SCOPE_THEME_COLOR,
  colorScheme: "dark",
};

export default function ScopeLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // The scope's fonts are loaded here, not on <html>, so other pages don't fetch them.
  return <div className={`${scopeMono.variable} ${scopeConsole.variable}`}>{children}</div>;
}
