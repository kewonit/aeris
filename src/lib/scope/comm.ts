import type { AtcFeed, AtcFeedType, AtcStreamStatus } from "@/lib/atc-types";
import type { ScopeFeed } from "./types";

/*
 * The scope's radio: the airport's LiveATC feeds as a controller's
 * frequency list, or in the plain view's words. Feeds come from the
 * server without their stream address, which is rebuilt here from the
 * mount point the way the radio page does, so the same player plays them.
 */

export type FeedRole = "TWR" | "GND" | "APP" | "DEP" | "ATIS" | "CTR" | "TWR/APP";

const ROLES: Record<AtcFeedType, FeedRole> = {
  tower: "TWR",
  ground: "GND",
  approach: "APP",
  departure: "DEP",
  atis: "ATIS",
  center: "CTR",
  combined: "TWR/APP",
};

/** A feed's position, as a frequency list abbreviates it. */
export function feedRole(type: AtcFeedType): FeedRole {
  return ROLES[type];
}

/** A scope feed as the player takes it, with its stream address rebuilt from the mount point. */
export function toAtcFeed(feed: ScopeFeed): AtcFeed {
  return {
    id: feed.id,
    icao: feed.icao,
    name: feed.name,
    frequency: feed.frequency,
    type: feed.type,
    mountPoint: feed.mountPoint,
    streamUrl: `https://www.liveatc.net/play/${feed.mountPoint}.pls`,
  };
}

/** Whether a feed is playing or on its way to playing, as the radio page counts it. */
export function isOnAir(atc: { feed: AtcFeed | null; status: AtcStreamStatus }): boolean {
  return atc.feed !== null && (atc.status === "playing" || atc.status === "loading");
}

/**
 * The radio's state in a word, for its control bar button: the position
 * on air ("APP"), "OFF", or "NA" when the airport has no feed at all.
 */
export function commLabel(
  atc: { feed: AtcFeed | null; status: AtcStreamStatus },
  feeds: readonly ScopeFeed[],
): string {
  if (feeds.length === 0) return "NA";
  if (atc.feed && isOnAir(atc)) return feedRole(atc.feed.type);
  return "OFF";
}

const STATUS: Record<AtcStreamStatus, string> = {
  idle: "OFF",
  loading: "TUNING",
  playing: "ON AIR",
  blocked: "PRESS LISTEN",
  error: "NO SIGNAL",
};

/** The player's state as the panel prints it. */
export function commStatus(status: AtcStreamStatus): string {
  return STATUS[status];
}

/**
 * A row of the frequency list: "> APP 128.125 NY APPROACH (FINAL)", the
 * mark on the current feed, and a feed lent by a nearby airport led by
 * that airport's code.
 */
export function commRowText(feed: ScopeFeed, current: boolean): string {
  const parts = [
    current ? ">" : " ",
    feed.from ? feed.from.toUpperCase() : null,
    feedRole(feed.type),
    feed.frequency || null,
    feed.name.toUpperCase(),
  ];
  return parts.filter((p): p is string => p !== null).join(" ");
}

/** Where the radio page for these feeds lives: the airport's own, else the airport lending them. */
export function radioIata(airportIata: string, feeds: readonly ScopeFeed[]): string | null {
  if (feeds.length === 0) return null;
  if (feeds.some((f) => !f.from)) return airportIata;
  return feeds[0].from;
}

/*
 * The plain view's radio speaks to a visitor: each position by what it is
 * called and what it does, the feed's own name and frequency after it for
 * those who want them, and the player's state in words.
 */

const PLAIN_ROLES: Record<AtcFeedType, { name: string; does: string }> = {
  approach: { name: "Approach", does: "Lines aircraft up to land." },
  tower: { name: "Tower", does: "Clears aircraft to land and take off." },
  departure: { name: "Departure", does: "Looks after aircraft that have just left." },
  ground: { name: "Ground", does: "Moves aircraft between the gate and the runway." },
  center: { name: "Centre", does: "Handles aircraft at cruising height." },
  atis: { name: "Weather recording (ATIS)", does: "A recorded loop of the airport’s weather and runways." },
  combined: { name: "Tower and approach", does: "Lines aircraft up, then clears them to land and take off." },
};

/** A feed's position in words: "Approach", "Weather recording (ATIS)". */
export function plainFeedKind(type: AtcFeedType): string {
  return PLAIN_ROLES[type].name;
}

/** What that position does, in one line, shown under the feed picked. */
export function plainFeedDoes(type: AtcFeedType): string {
  return PLAIN_ROLES[type].does;
}

/** The feed's own name and frequency: "NY Approach (Final), 128.125". */
export function plainFeedDetail(feed: Pick<ScopeFeed, "name" | "frequency">): string {
  const name = feed.name.trim();
  const frequency = feed.frequency.trim();
  return frequency ? `${name}, ${frequency}` : name;
}

/**
 * Where a lent feed comes from, by the lending airport's city: "from
 * Newark". A city the scope's own airport shares takes the code too, so
 * La Guardia's radio says "from New York JFK"; an airport not among the
 * nearby ones is named by its code.
 */
export function plainFeedFrom(
  feed: Pick<ScopeFeed, "from">,
  airport: { city: string; nearby: readonly { iata: string; city: string }[] },
): string | null {
  if (!feed.from) return null;
  const code = feed.from.toUpperCase();
  const city = airport.nearby.find((a) => a.iata.toUpperCase() === code)?.city.trim() ?? "";
  if (!city) return `from ${code}`;
  const shared = city.toLowerCase() === airport.city.trim().toLowerCase();
  return shared ? `from ${city} ${code}` : `from ${city}`;
}

const PLAIN_STATUS: Record<AtcStreamStatus, string> = {
  idle: "Off",
  loading: "Connecting…",
  playing: "Live",
  // Browsers hold back sound a page starts by itself until it is pressed for.
  blocked: "Press Listen to start",
  error: "No signal right now",
};

/** The player's state as the plain view says it. */
export function plainCommStatus(status: AtcStreamStatus): string {
  return PLAIN_STATUS[status];
}

/** The plain view's one button: Stop while a feed plays or connects, Listen otherwise. */
export function plainListenLabel(atc: { feed: AtcFeed | null; status: AtcStreamStatus }): "Listen" | "Stop" {
  return isOnAir(atc) ? "Stop" : "Listen";
}
