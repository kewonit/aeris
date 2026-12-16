"use client";

// Scope lettering is typed in capitals, as real consoles are; no class does it.

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import type { Airport } from "@/lib/airports";
import { scopePath } from "@/lib/scope/seo";
import type { ScopeAirport } from "@/lib/scope/types";

type SearchAirports = (query: string, limit?: number) => Airport[];

const RESULTS = 8;
/** Typed as a code and entered: let the server say whether it is a site. */
const CODE = /^[A-Z0-9]{3,4}$/;

/*
 * The airport list is large, so it loads the first time the panel opens,
 * once per visit.
 */
let searchLoaded: SearchAirports | null = null;
let searchLoading: Promise<SearchAirports> | null = null;

function loadSearch(): Promise<SearchAirports> {
  searchLoading ??= import("@/lib/airports").then(
    (module) => {
      searchLoaded = module.searchAirports;
      return module.searchAirports;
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
};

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
          if (
            event.defaultPrevented ||
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
          ) {
            return;
          }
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

/**
 * AIRPORT: change the airport the scope is centred on. Search every airport
 * by code, city or name, or pick a nearby or featured one. A side panel on
 * a wide screen, the whole glass on a phone.
 */
export function SitePanel({ airport, featured, status, onPick, onClose }: SitePanelProps) {
  const panelRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<SearchAirports | null>(() => searchLoaded);
  const [failed, setFailed] = useState(false);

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
      (fn) => {
        if (alive) setSearch(() => fn);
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
  const results = useMemo(
    () => (search && q ? search(q, RESULTS).filter((a) => a.iata) : []),
    [search, q],
  );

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

  const onFieldKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    event.stopPropagation();
    if (results[0]) onPick(results[0].iata);
    else if (CODE.test(q)) onPick(q);
  };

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
