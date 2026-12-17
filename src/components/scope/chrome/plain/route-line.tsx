import type { ActivityKind } from "@/lib/scope/activity";
import { panelRoute, routeWords, type RouteEnd } from "@/lib/scope/panel";
import type { RouteAirport } from "@/lib/route-lookup";

/*
 * The route as a line between two cities, with the aircraft's mark on
 * it. Public data says nothing of how far along a flight is, so the mark
 * sits by this airport's end, or in the middle; see panelRoute.
 */

/** The aircraft's mark: a plane seen from above, nose up, filled with the current colour. */
export function PlaneMark({ className = "", rotate = 0 }: { className?: string; rotate?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className ? `scope-plain-plane ${className}` : "scope-plain-plane"}
      style={rotate ? { rotate: `${rotate}deg` } : undefined}
      aria-hidden="true"
      focusable="false"
    >
      <path d="M12 2C12.8 2 13.3 2.9 13.3 4V9.2L22 14.2V16L13.3 13.4V18.6L16 20.6V22L12 21L8 22V20.6L10.7 18.6V13.4L2 16V14.2L10.7 9.2V4C10.7 2.9 11.2 2 12 2Z" />
    </svg>
  );
}

export type RouteLineProps = {
  origin: RouteAirport | null;
  destination: RouteAirport | null;
  /** The lookup is still out: the line's space is held. */
  loading: boolean;
  /** The scope's airport, whose end of the line is marked. */
  hereIata: string;
  /** The scope airport's city, should the lookup leave its end unnamed. */
  hereCity?: string;
  /** What the aircraft is doing, for a flight that leaves and returns here. */
  activity: ActivityKind | null;
};

const MARK_AT = { start: "16%", middle: "50%", end: "84%" } as const;

function City({ end, side }: { end: RouteEnd | null; side: "from" | "to" }) {
  return (
    <span className="scope-plain-route-city text-small" data-side={side} data-unknown={end ? undefined : ""}>
      {end ? end.city : "Not known"}
    </span>
  );
}

function Code({ end, side }: { end: RouteEnd | null; side: "from" | "to" }) {
  return (
    <span className="scope-plain-route-code scope-text" data-side={side}>
      {end?.code ?? ""}
    </span>
  );
}

export function RouteLine({ origin, destination, loading, hereIata, hereCity = "", activity }: RouteLineProps) {
  const route = panelRoute(origin, destination, hereIata, activity, hereCity);

  if (!route) {
    if (!loading) return null;
    return (
      <div className="scope-plain-route" aria-busy="true">
        <p className="sr-only">Looking up the route.</p>
        <div className="scope-plain-route-draw" data-placeholder="" aria-hidden="true">
          {(["from", "to"] as const).map((side) => (
            <span key={side} className="scope-plain-route-city text-small" data-side={side}>
              <span className="scope-plain-route-skeleton" />
            </span>
          ))}
          <span className="scope-plain-route-line" />
          {(["from", "to"] as const).map((side) => (
            <span key={side} className="scope-plain-route-code scope-text" data-side={side}>
              <span className="scope-plain-route-skeleton" data-short="" />
            </span>
          ))}
        </div>
      </div>
    );
  }

  const { from, to, markAt } = route;
  return (
    <div className="scope-plain-route">
      <p className="sr-only">{routeWords(route)}</p>
      <div className="scope-plain-route-draw" aria-hidden="true">
        <City end={from} side="from" />
        <City end={to} side="to" />
        <span className="scope-plain-route-line" data-open={from && to ? undefined : from ? "to" : "from"}>
          {from && <span className="scope-plain-route-end" data-side="from" data-here={from.here ? "" : undefined} />}
          {to && <span className="scope-plain-route-end" data-side="to" data-here={to.here ? "" : undefined} />}
          <span className="scope-plain-route-mark" style={{ left: MARK_AT[markAt] }}>
            <PlaneMark rotate={90} />
          </span>
        </span>
        <Code end={from} side="from" />
        <Code end={to} side="to" />
      </div>
    </div>
  );
}
