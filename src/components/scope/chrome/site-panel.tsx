"use client";

// Scope lettering is typed in capitals, as real consoles are; no class does
// it. The plain view writes in sentence case.

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { useScopeSettings } from "@/hooks/use-scope-settings";
import type { Airport } from "@/lib/airports";
import { scopePath } from "@/lib/scope/seo";
import { isControllerPreset, type ScopeAirport } from "@/lib/scope/types";
import { plainPlaceName } from "./plain/plain-bar";

type AirportSearch = {
  search: (query: string, limit?: number) => Airport[];
  /** Takes airliners, rather than helicopters or seaplanes. */
  isRunway: (airport: Airport) => boolean;
};

const RESULTS = 8;
/** The plain view ranks a wider catch, so a city's main airport is not lost behind its heliports. */
const PLAIN_CATCH = 40;
/** Typed as a code and entered: let the server say whether it is a site. */
const CODE = /^[A-Z0-9]{3,4}$/;

/*
 * The airport list is large, so it loads the first time the panel opens,
 * once per visit.
 */
let searchLoaded: AirportSearch | null = null;
let searchLoading: Promise<AirportSearch> | null = null;

function loadSearch(): Promise<AirportSearch> {
  searchLoading ??= import("@/lib/airports").then(
    (module) => {
      searchLoaded = { search: module.searchAirports, isRunway: module.isRunwayAirport };
      return searchLoaded;
    },
    (error: unknown) => {
      searchLoading = null;
      throw error;
    },
  );
  return searchLoading;
}

export type SitePanelProps = {
  airport: ScopeAirport;
  featured: { iata: string; city: string }[];
  /** A one-line answer to the last pick, such as "NO SCOPE FOR THAT AIRPORT". */
  status: string | null;
  onPick: (iata: string) => void;
  onClose: () => void;
  /** The look it speaks in; left out, the scope's own (plain, or a controller's). */
  variant?: "controller" | "plain";
};

/* ── The plain view's words ───────────────────────────────────────────── */

/** A nearby airport's distance from this one: "9 nmi away". */
export function plainDistance(distanceNm: number): string {
  return `${Math.round(distanceNm).toLocaleString("en-US")} nmi away`;
}

let regionNames: Intl.DisplayNames | null = null;

function countryName(code: string): string {
  const region = code.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(region)) return "";
  regionNames ??= new Intl.DisplayNames(["en"], { type: "region", style: "short" });
  try {
    return regionNames.of(region) ?? region;
  } catch {
    return region;
  }
}

/**
 * The line under a search result, which tells one London from another:
 * the airport's name and its country, "London Heathrow Airport, UK".
 */
export function plainResultDetail(airport: Pick<Airport, "name" | "city" | "country">): string {
  const name = airport.city ? airport.name.trim() : "";
  return [name, countryName(airport.country)].filter(Boolean).join(", ");
}

/**
 * The page's answer to a pick, in words. The page reports it as a
 * controller's console would ("LOADING …", "NO SCOPE FOR THAT AIRPORT",
 * "LOAD FAILED"); the airport being loaded is named when it is known.
 */
export function plainSiteStatus(status: string | null, loadingName: string | null): string | null {
  if (!status) return null;
  if (status.startsWith("LOADING")) return loadingName ? `Loading ${loadingName}…` : "Loading…";
  if (status === "NO SCOPE FOR THAT AIRPORT") return "There is no radar for that airport.";
  if (status === "LOAD FAILED") return "Could not load that airport. Try again.";
  return status;
}

/**
 * The plain view's results, best first: the airport whose code was typed,
 * then the popular and nearby ones a visitor most likely means, then the
 * airports airliners use, then the rest, each in the search's own order.
 */
export function rankPlainResults(
  found: readonly Airport[],
  query: string,
  preferred: ReadonlySet<string>,
  isRunway: (airport: Airport) => boolean,
  limit: number,
): Airport[] {
  const code = query.trim().toUpperCase();
  const rank = (a: Airport) => (a.iata === code ? 0 : preferred.has(a.iata) ? 1 : isRunway(a) ? 2 : 3);
  return found
    .filter((a) => a.iata)
    .map((airport, at) => ({ airport, at, rank: rank(airport) }))
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .slice(0, limit)
    .map((r) => r.airport);
}

/** The search's own state, when it has no rows to show. */
export function plainSearchState(state: { failed: boolean; ready: boolean; matches: number }): string | null {
  if (state.failed) return "Search failed. Try again.";
  if (!state.ready) return "Searching…";
  if (state.matches === 0) return "No airport matches that.";
  return null;
}

/* ── Rows ─────────────────────────────────────────────────────────────── */

/**
 * A plain click changes site without leaving; a click meant for a new
 * tab, or one something else has handled, is left to the browser.
 */
function changesInPlace(event: ReactMouseEvent<HTMLAnchorElement>): boolean {
  return !(
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  );
}

function SiteRow({
  iata,
  city,
  detail,
  current,
  onPick,
}: {
  iata: string;
  city: string;
  detail: string;
  current: boolean;
  onPick: (iata: string) => void;
}) {
  // A link to the airport's own scope, so it opens in a new tab and search
  // engines follow it; a plain click changes site without leaving.
  return (
    <li>
      <a
        href={scopePath(iata)}
        data-site-row=""
        aria-current={current ? "page" : undefined}
        onClick={(event) => {
          if (!changesInPlace(event)) return;
          event.preventDefault();
          onPick(iata);
        }}
        className="scope-row flex items-center gap-3 px-3 py-1.5"
      >
        <span className="w-[3ch] shrink-0">{iata}</span>
        <span className="min-w-0 max-w-[45%] shrink-0 truncate">{city.toUpperCase()}</span>
        <span className="scope-fg-dim min-w-0 flex-1 truncate">{detail}</span>
      </a>
    </li>
  );
}

function CloseGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function SearchGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" className="scope-plain-site-glass">
      <circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M9.25 9.25 12.5 12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function CurrentGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className="scope-plain-site-here">
      <path
        d="M2.5 6.25 5 8.75l4.5-5.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The plain view's row: the city a visitor knows, the code on the right, and a line to tell it apart. */
function PlainSiteRow({
  iata,
  city,
  detail,
  current,
  onPick,
}: {
  iata: string;
  city: string;
  detail: string;
  current: boolean;
  onPick: (iata: string, city: string) => void;
}) {
  return (
    <li>
      <a
        href={scopePath(iata)}
        data-site-row=""
        aria-current={current ? "page" : undefined}
        onClick={(event) => {
          if (!changesInPlace(event)) return;
          event.preventDefault();
          onPick(iata, city);
        }}
        className="scope-plain-site-row"
      >
        <span className="scope-plain-site-city text-small text-foreground">
          <span className="min-w-0 truncate">{city}</span>
          {current ? <CurrentGlyph /> : null}
        </span>
        <span className="scope-plain-site-code scope-text text-label text-muted-foreground">{iata}</span>
        {detail ? (
          <span className="scope-plain-site-detail truncate text-label text-muted-foreground">{detail}</span>
        ) : null}
      </a>
    </li>
  );
}

/* ── The panel ────────────────────────────────────────────────────────── */

/**
 * AIRPORT: change the airport the scope is centred on. Search every airport
 * by code, city or name, or pick a nearby or featured one. A side panel on
 * a wide screen, the whole glass on a phone. The plain view's is the same
 * panel in words, under the place name it opens from (scope-plain-panels.css).
 */
export function SitePanel({ airport, featured, status, onPick, onClose, variant }: SitePanelProps) {
  const { preset } = useScopeSettings();
  const plain = (variant ?? (isControllerPreset(preset) ? "controller" : "plain")) === "plain";
  const panelRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const inputId = useId();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<AirportSearch | null>(() => searchLoaded);
  const [failed, setFailed] = useState(false);
  // The airport last picked, as the plain view names it while it loads.
  const [loadingName, setLoadingName] = useState<string | null>(null);

  // Focus goes to the search field and comes back where it was on close,
  // unless the user has since put it somewhere else.
  useEffect(() => {
    const panel = panelRef.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    inputRef.current?.focus();
    return () => {
      const active = document.activeElement;
      const lost = !active || active === document.body || panel?.contains(active);
      if (lost && previous?.isConnected) previous.focus();
    };
  }, []);

  useEffect(() => {
    let alive = true;
    loadSearch().then(
      (loaded) => {
        if (alive) setSearch(loaded);
      },
      () => {
        if (alive) setFailed(true);
      },
    );
    return () => {
      alive = false;
    };
  }, []);

  const q = query.trim();
  const preferred = useMemo(
    () => new Set([...featured.map((a) => a.iata), ...airport.nearby.map((a) => a.iata)]),
    [featured, airport.nearby],
  );
  const results = useMemo(() => {
    if (!search || !q) return [];
    if (plain) return rankPlainResults(search.search(q, PLAIN_CATCH), q, preferred, search.isRunway, RESULTS);
    return search.search(q, RESULTS).filter((a) => a.iata);
  }, [search, q, plain, preferred]);

  const rows = () =>
    Array.from(panelRef.current?.querySelectorAll<HTMLElement>("[data-site-row]") ?? []);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    // Up and down walk the list, from the field into it and back.
    const list = rows();
    const at = list.indexOf(document.activeElement as HTMLElement);
    const inField = document.activeElement === inputRef.current;
    if (!inField && at < 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "ArrowDown") {
      list[inField ? 0 : Math.min(at + 1, list.length - 1)]?.focus();
    } else if (at <= 0) {
      inputRef.current?.focus();
    } else {
      list[at - 1]?.focus();
    }
  };

  const pickPlain = (iata: string, city: string) => {
    const { place, code } = plainPlaceName({ iata, name: "", city });
    setLoadingName(place ? `${place} ${code}` : code);
    onPick(iata);
  };

  const onFieldKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    event.stopPropagation();
    const code = q.toUpperCase();
    if (plain) {
      if (results[0]) pickPlain(results[0].iata, results[0].city || results[0].name);
      else if (CODE.test(code)) pickPlain(code, "");
      return;
    }
    if (results[0]) onPick(results[0].iata);
    else if (CODE.test(q)) onPick(q);
  };

  if (plain) {
    let body: ReactNode;
    if (q) {
      const state = plainSearchState({ failed, ready: search !== null, matches: results.length });
      body = state ? (
        <p className="scope-plain-site-note text-small text-muted-foreground">{state}</p>
      ) : (
        <ul aria-label="Matching airports" className="scope-plain-site-list">
          {results.map((a) => (
            <PlainSiteRow
              key={a.iata}
              iata={a.iata}
              city={a.city || a.name}
              detail={plainResultDetail(a)}
              current={a.iata === airport.iata}
              onPick={pickPlain}
            />
          ))}
        </ul>
      );
    } else {
      body = (
        <>
          {airport.nearby.length > 0 ? (
            <PlainSiteSection title="Nearby">
              {airport.nearby.map((a) => (
                <PlainSiteRow
                  key={a.iata}
                  iata={a.iata}
                  city={a.city}
                  detail={plainDistance(a.distanceNm)}
                  current={false}
                  onPick={pickPlain}
                />
              ))}
            </PlainSiteSection>
          ) : null}
          <PlainSiteSection title="Popular">
            {featured.map((a) => (
              <PlainSiteRow
                key={a.iata}
                iata={a.iata}
                city={a.city}
                detail=""
                current={a.iata === airport.iata}
                onPick={pickPlain}
              />
            ))}
          </PlainSiteSection>
        </>
      );
    }

    const said = plainSiteStatus(status, loadingName);
    return (
      <section
        ref={panelRef}
        role="dialog"
        aria-labelledby={titleId}
        data-scope-chrome=""
        className="scope-plain-site bg-card font-sans text-foreground"
        onKeyDown={onKeyDown}
      >
        <header className="scope-plain-site-head">
          <h2 id={titleId} className="text-body font-medium">
            <label htmlFor={inputId}>Change airport</label>
          </h2>
          <button type="button" className="scope-plain-close" aria-label="Close" onClick={onClose}>
            <CloseGlyph />
          </button>
        </header>
        <div className="scope-plain-site-field">
          <SearchGlyph />
          <input
            ref={inputRef}
            id={inputId}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onFieldKey}
            placeholder="Search by city, airport or code"
            enterKeyHint="go"
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            className="scope-plain-site-input text-small"
          />
        </div>
        <p
          role="status"
          className="scope-plain-site-status text-small"
          data-tone={said && !status?.startsWith("LOADING") ? "error" : undefined}
        >
          {said ?? ""}
        </p>
        <div className="scope-plain-site-body">{body}</div>
      </section>
    );
  }

  let body: ReactNode;
  if (q) {
    body = (
      <>
        <h3 className="scope-fg-dim px-3 pb-1 pt-2">
          {failed ? "SEARCH FAILED" : !search ? "SEARCHING" : results.length === 0 ? "NO MATCH" : "AIRPORTS"}
        </h3>
        <ul>
          {results.map((a) => (
            <SiteRow
              key={a.iata}
              iata={a.iata}
              city={a.city || a.name}
              detail={a.name.toUpperCase()}
              current={a.iata === airport.iata}
              onPick={onPick}
            />
          ))}
        </ul>
      </>
    );
  } else {
    body = (
      <>
        {airport.nearby.length > 0 ? (
          <>
            <h3 className="scope-fg-dim px-3 pb-1 pt-2">NEARBY</h3>
            <ul>
              {airport.nearby.map((a) => (
                <SiteRow
                  key={a.iata}
                  iata={a.iata}
                  city={a.city}
                  detail={`${Math.round(a.distanceNm)}NM`}
                  current={false}
                  onPick={onPick}
                />
              ))}
            </ul>
          </>
        ) : null}
        <h3 className="scope-fg-dim px-3 pb-1 pt-3">FEATURED</h3>
        <ul>
          {featured.map((a) => (
            <SiteRow
              key={a.iata}
              iata={a.iata}
              city={a.city}
              detail=""
              current={a.iata === airport.iata}
              onPick={onPick}
            />
          ))}
        </ul>
      </>
    );
  }

  return (
    <section
      ref={panelRef}
      role="dialog"
      aria-labelledby={titleId}
      className="scope-panel absolute inset-0 z-40 flex flex-col text-label sm:inset-auto sm:bottom-2 sm:right-2 sm:top-2 sm:w-80"
      onKeyDown={onKeyDown}
    >
      <header className="flex shrink-0 items-center gap-3 border-b py-1 pl-3 pr-1">
        <h2 id={titleId} className="scope-strong text-caption">
          AIRPORT
        </h2>
        <span className="scope-fg-dim flex-1">{airport.iata}</span>
        <button
          type="button"
          className="scope-dcb-btn flex-none text-micro"
          aria-label="Close site"
          onClick={onClose}
        >
          CLOSE
        </button>
      </header>
      <div className="shrink-0 px-3 pt-3">
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value.toUpperCase())}
          onKeyDown={onFieldKey}
          aria-label="Search airports"
          placeholder="CODE, CITY OR NAME"
          enterKeyHint="go"
          autoCapitalize="characters"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          className="scope-input scope-text h-9 w-full px-2 text-label"
        />
      </div>
      <p role="status" className="scope-fg-caution px-3 pt-2 empty:pt-0">
        {status ?? ""}
      </p>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2">{body}</div>
    </section>
  );
}

function PlainSiteSection({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="scope-plain-site-section">
      <h3 id={id} className="scope-plain-site-heading text-label font-medium text-muted-foreground">
        {title}
      </h3>
      <ul className="scope-plain-site-list">{children}</ul>
    </div>
  );
}
