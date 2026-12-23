"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { AirlineLogo } from "@/components/ui/airline-logo";
import { ArrowUpRight, X } from "lucide-react";
import { useAircraftPhotos, type NormalizedPhoto } from "@/hooks/use-aircraft-photos";
import { lookupAirline } from "@/lib/airlines";
import type { FlightState } from "@/lib/opensky-types";
import type { RouteAirport } from "@/lib/route-lookup";
import type { Activity, QueuePlace } from "@/lib/scope/activity";
import { activitySentence } from "@/lib/scope/describe";
import { emergencyLines, panelCallsign, panelName, typeLine } from "@/lib/scope/panel";
import { radioName } from "@/lib/scope/telephony";
import type { ScopeTarget } from "@/lib/scope/types";
import { HeightBar } from "./height-bar";
import { RouteLine } from "./route-line";

/*
 * The aircraft a visitor picked, in the order they would ask: what is it,
 * where is it going, what is it doing. A side panel on a wide screen and
 * a sheet on a phone, over the scope, which stays in use behind it. It
 * slides in once; picking another aircraft swaps what it says in place.
 */

export type FlightPanelProps = {
  target: ScopeTarget;
  /** The raw feed record, for the photo lookup; null if it has gone. */
  flight: FlightState | null;
  activity: Activity | null;
  queue: QueuePlace | null;
  /** The emergency has held long enough to show (see emergency-hold.ts). */
  emergencyShown: boolean;
  airport: { iata: string; city: string; elevationFt: number | null };
  route: { origin: RouteAirport | null; destination: RouteAirport | null; loading: boolean };
  /** "Airbus A320", when known. */
  typeName: string | null;
  /** The link to fly along with this aircraft on the main Aeris map. */
  followHref: string;
  onClose: () => void;
};

/**
 * The photo of this very aircraft, credited to its photographer with a
 * link to the photo's page, as the photo sites' terms ask. Its frame is
 * held while the lookup runs, and goes when there is no photo to show.
 */
function Photo({ photo, loading, alt }: { photo: NormalizedPhoto | null; loading: boolean; alt: string }) {
  const candidates = useMemo(
    () => [
      ...new Set(
        [photo?.url, photo?.thumbnail]
          .map((url) => url?.trim())
          .filter((url): url is string => Boolean(url)),
      ),
    ],
    [photo?.thumbnail, photo?.url],
  );
  const candidateKey = candidates.join("|");
  const [state, setState] = useState({ key: candidateKey, index: 0, loaded: false });
  const current = state.key === candidateKey ? state : { key: candidateKey, index: 0, loaded: false };
  const source = candidates[current.index] ?? null;

  if (!source && !(loading && candidates.length === 0)) return null;

  const photographer = photo?.photographer?.trim() || null;
  return (
    <figure className="scope-plain-photo">
      <div className="scope-plain-photo-frame">
        {source && (
          // eslint-disable-next-line @next/next/no-img-element -- Photo hosts are not known at build time.
          <img
            key={source}
            src={source}
            alt={alt}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            draggable={false}
            data-loaded={current.loaded ? "" : undefined}
            onLoad={() => setState({ ...current, loaded: true })}
            onError={() => setState({ ...current, index: current.index + 1, loaded: false })}
          />
        )}
      </div>
      {source && photographer && (
        <figcaption className="scope-plain-photo-credit text-caption text-subtle">
          {photo?.link ? (
            <a href={photo.link} target="_blank" rel="noopener noreferrer">
              Photo: {photographer}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          ) : (
            <>Photo: {photographer}</>
          )}
        </figcaption>
      )}
    </figure>
  );
}

export function FlightPanel({
  target,
  flight,
  activity,
  queue,
  emergencyShown,
  airport,
  route,
  typeName,
  followHref,
  onClose,
}: FlightPanelProps) {
  const nameId = useId();
  const bodyRef = useRef<HTMLDivElement>(null);
  const registration = target.registration ?? flight?.registration ?? null;
  const { photos, loading: photoLoading } = useAircraftPhotos(target.id, registration);

  // Another aircraft picked while open: its details start from the top.
  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
  }, [target.id]);

  const name = panelName(target);
  const callsign = panelCallsign(target);
  const airline = lookupAirline(target.callsign);
  const kind = activity?.kind ?? "passing";
  const type = typeLine(typeName, target);
  const sentence = activitySentence(target, activity, queue, airport.iata);
  const emergency = emergencyLines(target, emergencyShown);
  const radio = radioName(target);

  return (
    <section className="scope-plain-panel" data-activity={kind} data-scope-chrome="" aria-labelledby={nameId}>
      <button type="button" className="scope-plain-panel-close" aria-label="Close" onClick={onClose}>
        <X className="size-4" aria-hidden="true" />
      </button>

      <div ref={bodyRef} className="scope-plain-panel-body">
        <header className="scope-plain-panel-head">
          {airline && (
            <span className="scope-plain-panel-logo">
              <AirlineLogo callsign={target.callsign} airlineName={airline} size={28} className="rounded-sm bg-transparent" />
            </span>
          )}
          <div className="min-w-0">
            <h2 className="scope-plain-panel-name text-value font-medium text-foreground">
              <span id={nameId}>{name}</span>
              {callsign && (
                <>
                  {" "}
                  <span className="scope-plain-panel-callsign hidden text-label text-subtle sm:inline">{callsign}</span>
                </>
              )}
            </h2>
            {type && <p className="text-small text-muted-foreground">{type}</p>}
          </div>
        </header>

        <RouteLine
          origin={route.origin}
          destination={route.destination}
          loading={route.loading}
          hereIata={airport.iata}
          hereCity={airport.city}
          activity={activity?.kind ?? null}
        />

        <p className="scope-plain-panel-sentence text-body text-foreground">
          <span className="scope-plain-panel-dot" aria-hidden="true" />
          <span>{sentence}</span>
        </p>

        {emergency && (
          <p className="scope-plain-panel-emergency text-small">
            <span className="scope-plain-panel-ring" aria-hidden="true" />
            <span>
              <span className="text-foreground">{emergency.what}</span>{" "}
              <span className="text-muted-foreground">{emergency.reassurance}</span>
            </span>
          </p>
        )}

        <Photo photo={photos[0] ?? null} loading={photoLoading} alt={`${name} aircraft`} />

        <HeightBar
          altitudeFt={target.altitudeFt}
          verticalRateFpm={target.verticalRateFpm}
          trend={target.trend}
          groundSpeedKt={target.groundSpeedKt}
          groundFt={airport.elevationFt}
          stale={target.status === "coast"}
        />

        {radio && (
          <p className="text-small text-muted-foreground">
            On the radio: <span className="text-foreground">{radio}</span>
          </p>
        )}

        <div className="scope-plain-panel-foot">
          <a className="scope-plain-panel-follow text-small" href={followHref} target="_blank" rel="noopener">
            Fly along in Aeris
            <span className="sr-only"> (opens in a new tab)</span>
            <ArrowUpRight className="size-4 text-subtle" aria-hidden="true" />
          </a>
        </div>
      </div>
    </section>
  );
}
