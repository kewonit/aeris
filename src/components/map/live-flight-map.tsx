"use client";

import { useRef, useSyncExternalStore, type ReactNode } from "react";
import type { PickingInfo } from "@deck.gl/core";
import { loadMapStyle } from "@/components/flight-tracker-utils";
import { MapAttribution } from "@/components/ui/map-attribution";
import { useFlights } from "@/hooks/use-flights";
import {
  flightLayerSettings,
  SettingsProvider,
  useSettings,
  type Settings,
} from "@/hooks/use-settings";
import { useTrailSystem } from "@/hooks/use-trail-system";
import type { City } from "@/lib/cities";
import { DEFAULT_STYLE } from "@/lib/map-styles";
import type { FlightState } from "@/lib/opensky";
import { CameraController } from "./camera-controller";
import type { FpvDrawnPosition, MoveCamera } from "./flight-layer-constants";
import { FlightLayers } from "./flight-layers";
import { Map as MapView } from "./map";
import { CLOSED_MAP_PANEL_CAMERA_STATE } from "./panel-camera";

const subscribeNoop = () => () => {};
const noop = () => {};

function LiveFlightMapInner({
  city,
  onFlightClick,
  attributionClassName,
  children,
}: LiveFlightMapProps) {
  const { settings } = useSettings();
  const style = useSyncExternalStore(subscribeNoop, loadMapStyle, () => DEFAULT_STYLE);
  const { flights, shownSource } = useFlights(city);
  const { trails } = useTrailSystem({ flights, selectedIcao24: null, historyEnabled: false });
  const drawnRef = useRef<FpvDrawnPosition | null>(null);
  const followDrawnRef = useRef<FpvDrawnPosition | null>(null);
  const cameraRef = useRef<MoveCamera | null>(null);

  return (
    <>
      <MapView
        mapStyle={style.style}
        terrainProfile={style.terrainProfile}
        isDark={style.dark}
        globeMode={settings.globeMode}
      >
        <CameraController
          city={city}
          followDrawnRef={followDrawnRef}
          onFollowEnd={noop}
          fpvDrawnRef={drawnRef}
          fpvCameraRef={cameraRef}
          panelCamera={CLOSED_MAP_PANEL_CAMERA_STATE}
        />
        <FlightLayers
          flights={flights}
          trails={trails}
          onClick={(info: PickingInfo<FlightState> | null) => {
            if (info?.object) onFlightClick?.(info.object);
          }}
          selectedIcao24={null}
          {...flightLayerSettings(settings)}
          fpvDrawnRef={drawnRef}
          isDark={style.dark}
          onImagery={style.imagery === true}
          backdrop
        />
      </MapView>
      <div className={attributionClassName}>
        <MapAttribution styleId={style.id} flightSource={shownSource} startCollapsed />
      </div>
      {children}
    </>
  );
}

type LiveFlightMapProps = {
  /** Where the camera sits; changing it flies there. */
  city: City;
  onFlightClick?: (flight: FlightState) => void;
  /** Positions the map's attribution, which every page showing it must keep. */
  attributionClassName?: string;
  /**
   * Controls drawn over the map that read or change its settings, such as
   * the map toggles: inside the map's settings, so they act on it.
   */
  children?: ReactNode;
};

/**
 * The Aeris 3D map with live traffic around one place, and none of the
 * tracker's controls: the same map, camera, flight layers and trails as the
 * home page, in the visitor's chosen map style. It is a backdrop to a page
 * with its own job, like /atc, so moving traffic redraws at a backdrop's
 * gentler rate (BACKDROP_FRAME_RATE). Pages pass `overrides` to fix
 * settings such as orbiting, and any controls of their own as children.
 */
export function LiveFlightMap({
  overrides,
  pageDefaults,
  ...props
}: LiveFlightMapProps & {
  overrides?: Partial<Settings>;
  /** Settings the page starts with; see SettingsProvider. */
  pageDefaults?: Partial<Settings>;
}) {
  return (
    <SettingsProvider overrides={overrides} pageDefaults={pageDefaults}>
      <LiveFlightMapInner {...props} />
    </SettingsProvider>
  );
}
