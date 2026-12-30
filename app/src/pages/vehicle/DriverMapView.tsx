import { useCallback, useEffect, useRef, useState } from "react";
import { APIProvider, AdvancedMarker, Map, useMap, useMapsLibrary } from "@vis.gl/react-google-maps";
import { ArrowSquareOut, Crosshair, MapPin, NavigationArrow, WifiSlash } from "@phosphor-icons/react";
import { env } from "@/config/env";
import type { VillageStop } from "@/types/driver";
import { haversineDistanceMeters, parseGeoJsonPolygon, type LatLng } from "@/utils/geofence";
import { Badge, Button, Card } from "@/ui/primitives";

interface DriverMapViewProps {
  driverLocation: LatLng | null;
  stops: VillageStop[];
  activeStop: VillageStop;
  isOnline: boolean;
  onRouteMetrics?: (metrics: { distanceText: string; durationText: string }) => void;
}

function MapRecenterController({
  activeStop,
  driverLocation,
  recenterToken,
}: {
  activeStop: VillageStop;
  driverLocation: LatLng | null;
  recenterToken: number;
}) {
  const map = useMap();
  const lastStopIdRef = useRef<string | null>(null);
  const lastTokenRef = useRef<number>(recenterToken);

  useEffect(() => {
    if (!map) return;
    if (lastStopIdRef.current !== activeStop.villageId) {
      lastStopIdRef.current = activeStop.villageId;
      map.panTo(activeStop.location);
    }
  }, [map, activeStop.villageId, activeStop.location]);

  useEffect(() => {
    if (!map || recenterToken === lastTokenRef.current) return;
    lastTokenRef.current = recenterToken;
    map.panTo(driverLocation ?? activeStop.location);
  }, [map, recenterToken, driverLocation, activeStop.location]);

  return null;
}

function DriverMarkers({
  driverLocation,
  stops,
}: {
  driverLocation: LatLng | null;
  stops: VillageStop[];
}) {
  const map = useMap();
  const markerLib = useMapsLibrary("marker");
  if (!map || !markerLib) return null;
  return (
    <>
      {driverLocation && (
        <AdvancedMarker position={driverLocation} title="Your Vehicle">
          <div className="flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-[#007CB8] shadow-md ring-4 ring-[#007CB8]/25" />
        </AdvancedMarker>
      )}
      {stops.map((s) => (
        <AdvancedMarker
          key={s.villageId}
          position={s.location}
          title={`${s.sequenceIndex + 1}. ${s.villageName} (${s.pendingOrders} pending)`}
        >
          <div className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-[#1E6F4E] text-xs font-bold text-white shadow-md tabular-nums">
            {s.sequenceIndex + 1}
          </div>
        </AdvancedMarker>
      ))}
    </>
  );
}

const ROUTE_REFRESH_MIN_METERS = 500;
const ROUTE_REFRESH_MIN_MS = 60_000;

function DirectionsAndPolygons({
  driverLocation,
  activeStop,
  onRouteMetrics,
}: {
  driverLocation: LatLng | null;
  activeStop: VillageStop;
  onRouteMetrics?: (metrics: { distanceText: string; durationText: string }) => void;
}) {
  const map = useMap();
  const routesLib = useMapsLibrary("routes");
  const onRouteMetricsRef = useRef(onRouteMetrics);
  onRouteMetricsRef.current = onRouteMetrics;

  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const lastStopIdRef = useRef<string | null>(null);
  const lastOriginRef = useRef<LatLng | null>(null);
  const lastFetchAtRef = useRef<number>(0);

  const driverLat = driverLocation?.lat;
  const driverLng = driverLocation?.lng;
  const stopLat = activeStop.location.lat;
  const stopLng = activeStop.location.lng;

  // Clean up route polylines on unmount or when target stop changes
  useEffect(() => {
    if (lastStopIdRef.current !== activeStop.villageId) {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      lastOriginRef.current = null;
      lastFetchAtRef.current = 0;
    }
    return () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, [activeStop.villageId]);

  // Render GeoJSON polygon boundary for active target village
  useEffect(() => {
    if (!map || typeof google === "undefined") return;
    const parsedPoly = parseGeoJsonPolygon(activeStop.geofencePolygon);
    const ring = parsedPoly?.coordinates?.[0];
    if (!ring || ring.length < 4) return;
    const paths = ring
      .filter((pt): pt is [number, number] => Array.isArray(pt) && typeof pt[0] === "number" && typeof pt[1] === "number")
      .map(([lng, lat]) => ({ lat, lng }));
    if (paths.length < 4) return;
    const polygon = new google.maps.Polygon({
      paths,
      strokeColor: "#1E6F4E",
      strokeOpacity: 0.85,
      strokeWeight: 2,
      fillColor: "#1E6F4E",
      fillOpacity: 0.16,
      map,
    });
    return () => {
      polygon.setMap(null);
    };
  }, [map, activeStop.villageId, activeStop.geofencePolygon]);

  // Cost-optimized Routes API call (Essentials tier, TRAFFIC_UNAWARE):
  // Fetches once per stop, then only refreshes if driver moved >= 500 m AND >= 60 s elapsed.
  useEffect(() => {
    if (!map || !routesLib || driverLat === undefined || driverLng === undefined || typeof google === "undefined") return;

    const currentOrigin: LatLng = { lat: driverLat, lng: driverLng };
    const isSameStop = lastStopIdRef.current === activeStop.villageId;
    const elapsedMs = Date.now() - lastFetchAtRef.current;
    const movedMeters = lastOriginRef.current
      ? haversineDistanceMeters(lastOriginRef.current, currentOrigin)
      : Number.POSITIVE_INFINITY;

    if (isSameStop && lastOriginRef.current && (movedMeters < ROUTE_REFRESH_MIN_METERS || elapsedMs < ROUTE_REFRESH_MIN_MS)) {
      return;
    }

    lastStopIdRef.current = activeStop.villageId;
    lastOriginRef.current = currentOrigin;
    lastFetchAtRef.current = Date.now();

    let cancelled = false;
    routesLib.Route.computeRoutes({
      origin: currentOrigin,
      destination: { lat: stopLat, lng: stopLng },
      travelMode: google.maps.TravelMode.DRIVING,
      routingPreference: "TRAFFIC_UNAWARE",
      fields: ["path", "legs", "distanceMeters", "staticDurationMillis", "localizedValues"],
    })
      .then((res) => {
        if (cancelled) return;
        const route = res.routes?.[0];
        if (!route) return;
        polylinesRef.current.forEach((p) => p.setMap(null));
        polylinesRef.current = route.createPolylines({
          polylineOptions: { strokeColor: "#1E6F4E", strokeWeight: 5, strokeOpacity: 0.9 },
        });
        polylinesRef.current.forEach((p) => p.setMap(map));
        const leg = route.legs?.[0];
        const distMeters = leg?.distanceMeters ?? route.distanceMeters;
        const durMillis = leg?.staticDurationMillis ?? leg?.durationMillis ?? route.durationMillis;
        const distText =
          leg?.localizedValues?.distance ||
          route.localizedValues?.distance ||
          (typeof distMeters === "number"
            ? distMeters >= 1000
              ? `${(distMeters / 1000).toFixed(1)} km`
              : `${Math.round(distMeters)} m`
            : "");
        const durText =
          leg?.localizedValues?.staticDuration ||
          leg?.localizedValues?.duration ||
          route.localizedValues?.staticDuration ||
          route.localizedValues?.duration ||
          (typeof durMillis === "number"
            ? (() => {
                const mins = Math.max(1, Math.round(durMillis / 60000));
                return mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins} min`;
              })()
            : "");
        if ((distText || durText) && onRouteMetricsRef.current) {
          onRouteMetricsRef.current({ distanceText: distText, durationText: durText });
        }
      })
      .catch(() => {
        // Keep existing polyline or straight-line fallback on failure; avoid rapid retries.
      });

    return () => {
      cancelled = true;
    };
  }, [map, routesLib, driverLat, driverLng, activeStop.villageId, stopLat, stopLng]);

  return null;
}

export function DriverMapView({
  driverLocation,
  stops,
  activeStop,
  isOnline,
  onRouteMetrics,
}: DriverMapViewProps) {
  const [routeMetrics, setRouteMetrics] = useState<{ distanceText: string; durationText: string } | null>(null);
  const [recenterToken, setRecenterToken] = useState(0);
  const onParentMetricsRef = useRef(onRouteMetrics);
  onParentMetricsRef.current = onRouteMetrics;

  const handleMetrics = useCallback((m: { distanceText: string; durationText: string }) => {
    setRouteMetrics((prev) =>
      prev && prev.distanceText === m.distanceText && prev.durationText === m.durationText ? prev : m,
    );
    onParentMetricsRef.current?.(m);
  }, []);

  const straightLineMeters = driverLocation
    ? Math.round(haversineDistanceMeters(driverLocation, activeStop.location))
    : null;
  const straightLineLabel =
    straightLineMeters !== null
      ? straightLineMeters >= 1000
        ? `${(straightLineMeters / 1000).toFixed(1)} km`
        : `${straightLineMeters} m`
      : "—";

  const externalMapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${activeStop.location.lat},${activeStop.location.lng}&travelmode=driving`;

  return (
    <Card className="space-y-3 p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <NavigationArrow size={18} className="text-[#1E6F4E]" />
          <span className="text-sm font-semibold text-[#1D2B24]">
            Route to {activeStop.villageName}
          </span>
          {routeMetrics ? (
            <Badge tone="accent">
              {routeMetrics.distanceText} · {routeMetrics.durationText}
            </Badge>
          ) : (
            <Badge tone="neutral">Direct: {straightLineLabel}</Badge>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isOnline && env.mapsKey && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="min-h-[44px]"
              onClick={() => setRecenterToken((t) => t + 1)}
            >
              <Crosshair size={15} />
              Recenter
            </Button>
          )}
          <a
            href={externalMapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[10px] border border-[#D4DDD8] bg-white px-3 text-xs font-semibold text-[#1D2B24] transition-colors hover:bg-[#F5F7F5]"
          >
            <ArrowSquareOut size={15} />
            Open in Google Maps
          </a>
        </div>
      </div>

      {!isOnline || !env.mapsKey ? (
        <div className="rounded-xl border border-[#D4DDD8] bg-[#F5F7F5] p-4 text-xs text-[#526058] space-y-2">
          <div className="flex items-center gap-2 font-semibold text-[#1D2B24]">
            {!isOnline ? <WifiSlash size={16} /> : <MapPin size={16} />}
            <span>
              {!isOnline
                ? "Offline: Interactive map tiles unavailable"
                : "Google Maps preview (API key not configured in this environment)"}
            </span>
          </div>
          <p>
            Target coordinates:{" "}
            <span className="font-mono font-medium">
              {activeStop.location.lat.toFixed(4)}, {activeStop.location.lng.toFixed(4)}
            </span>{" "}
            · Straight-line distance: <span className="font-semibold">{straightLineLabel}</span>
          </p>
        </div>
      ) : (
        <div className="h-[300px] sm:h-[360px] w-full overflow-hidden rounded-xl border border-[#D4DDD8]">
          <APIProvider apiKey={env.mapsKey}>
            <Map
              defaultCenter={activeStop.location}
              defaultZoom={12}
              mapId="logikchain-driver-map"
              gestureHandling="greedy"
              disableDefaultUI={false}
            >
              <MapRecenterController
                activeStop={activeStop}
                driverLocation={driverLocation}
                recenterToken={recenterToken}
              />
              <DriverMarkers driverLocation={driverLocation} stops={stops} />
              <DirectionsAndPolygons
                driverLocation={driverLocation}
                activeStop={activeStop}
                onRouteMetrics={handleMetrics}
              />
            </Map>
          </APIProvider>
        </div>
      )}
    </Card>
  );
}
