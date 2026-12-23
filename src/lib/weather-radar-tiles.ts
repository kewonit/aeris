// RainViewer's newest radar frame, and the tile URL that fetches it through
// our proxy (/api/weather-tiles). Shared by the live map's weather layer and
// the radar scope.

export const RAINVIEWER_API = "https://api.rainviewer.com/public/weather-maps.json";

/** RainViewer publishes a new frame every 10 minutes. */
export const RADAR_REFRESH_MS = 10 * 60_000;

/** RainViewer tiles stop at zoom 7; MapLibre over-zooms them past that. */
export const RAINVIEWER_MAX_ZOOM = 7;

export type RainViewerFrame = { time: number; path: string };
export type RainViewerResponse = {
  host: string;
  radar: { past: RainViewerFrame[] };
};

/** A frame's id: the last segment of its path, e.g. "eeb611c424e7". */
export function radarFrameId(frame: RainViewerFrame): string | null {
  const id = frame.path?.split("/").pop() ?? "";
  return /^[0-9a-f]{6,32}$/i.test(id) ? id : null;
}

/** The id of the newest past frame in a weather-maps.json answer, if any. */
export function latestRadarFrameId(data: RainViewerResponse | null | undefined): string | null {
  const frames = data?.radar?.past;
  if (!frames || frames.length === 0) return null;
  return radarFrameId(frames[frames.length - 1]);
}

/**
 * The newest frame's id, or null when RainViewer answers with an error or no
 * frames. An abort or a network failure throws, as fetch does.
 */
export async function fetchLatestRadarFrame(signal?: AbortSignal): Promise<string | null> {
  const res = await fetch(RAINVIEWER_API, { signal });
  if (!res.ok) return null;
  const data: RainViewerResponse = await res.json();
  return latestRadarFrameId(data);
}

/**
 * A frame's tile URL through our proxy. Absolute, because MapLibre resolves
 * tile URLs inside a Web Worker where relative paths can't be parsed into
 * Requests.
 */
export function radarTileUrl(
  frame: string,
  origin: string = typeof window !== "undefined" ? window.location.origin : "",
): string {
  return `${origin}/api/weather-tiles?frame=${frame}&z={z}&x={x}&y={y}`;
}
