import type { AtcFeed, AtcFeedType, AtcStreamStatus } from "@/lib/atc-types";
import type { ScopeFeed } from "./types";

/*
 * The scope's radio: the airport's LiveATC feeds as a controller's
 * frequency list. Feeds come from the server without their stream
 * address, which is rebuilt here from the mount point the way the radio
 * page does, so the same player plays them.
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
