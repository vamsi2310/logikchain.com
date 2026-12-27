import { Component, useCallback, useEffect, useMemo, useRef, useState, type ErrorInfo, type ReactNode } from "react";
import { APIProvider, AdvancedMarker, Map, useMap, useMapsLibrary } from "@vis.gl/react-google-maps";
import { MapPin, WarningCircle } from "@phosphor-icons/react";
import { env } from "@/config/env";
import { haversineDistanceMeters } from "@/utils/geofence";
import { Badge } from "@/ui/primitives";

declare global {
  interface Window {
    gm_authFailure?: () => void;
  }
}

class MapErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(_err: Error, _info: ErrorInfo) {
    // Contained map error — keeps the rest of the route form usable.
  }
  render() {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}

function computeHaversineMetrics(
  stops: Array<RouteMapStop & { lat: number; lng: number }>,
): { metrics: Record<string, StopOriginMetric>; totalKm: number } {
  const first = stops[0];
  if (!first) return { metrics: {}, totalKm: 0 };
  const metrics: Record<string, StopOriginMetric> = {
    [first.id]: { distanceText: "0 km (Origin)", durationText: "0 min", distanceKm: 0 },
  };
  let cumMeters = 0;
  for (let i = 1; i < stops.length; i++) {
    const prev = stops[i - 1];
    const curr = stops[i];
    if (!prev || !curr) continue;
    cumMeters += haversineDistanceMeters(
      { lat: prev.lat, lng: prev.lng },
      { lat: curr.lat, lng: curr.lng },
    );
    const km = cumMeters / 1000;
    const estMin = Math.max(1, Math.round((km / 35) * 60)); // ~35 km/h rural avg estimate
    metrics[curr.id] = {
      distanceText: `~${km.toFixed(1)} km`,
      durationText: estMin >= 60 ? `~${Math.floor(estMin / 60)}h ${estMin % 60}m` : `~${estMin} min`,
      distanceKm: km,
    };
  }
  return { metrics, totalKm: Math.round((cumMeters / 1000) * 10) / 10 };
}

function NumberedMarkers({
  stops,
}: {
  stops: Array<RouteMapStop & { lat: number; lng: number }>;
}) {
  const map = useMap();
  const markerLib = useMapsLibrary("marker");
  if (!map || !markerLib) return null;
  return (
    <>
      {stops.map((s, idx) => (
        <AdvancedMarker
          key={`${s.id}-${idx}`}
          position={{ lat: s.lat, lng: s.lng }}
          title={`${idx + 1}. ${s.name}${idx === 0 ? " (Origin)" : ""}`}
        >
          <div className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-[#0A7B71] text-xs font-bold text-white shadow-md tabular-nums">
            {idx + 1}
          </div>
        </AdvancedMarker>
      ))}
    </>
  );
}

export interface RouteMapStop {
  id: string;
  name: string;
  lat?: number;
  lng?: number;
}

export interface StopOriginMetric {
  distanceText: string;
  durationText: string;
  distanceKm: number;
}

function DirectionsPolyline({
  stops,
  stopsKey,
  onMetrics,
}: {
  stops: Array<RouteMapStop & { lat: number; lng: number }>;
  stopsKey: string;
  onMetrics: (metrics: Record<string, StopOriginMetric>, totalKm: number) => void;
}) {
  const map = useMap();
  const routesLib = useMapsLibrary("routes");
  const stopsRef = useRef(stops);
  stopsRef.current = stops;
  const onMetricsRef = useRef(onMetrics);
  onMetricsRef.current = onMetrics;

  useEffect(() => {
    const currentStops = stopsRef.current;
    if (!map || currentStops.length === 0 || typeof google === "undefined") return;
    const first = currentStops[0];
    const last = currentStops[currentStops.length - 1];
    if (!first || !last) return;
    if (currentStops.length === 1) {
      map.panTo({ lat: first.lat, lng: first.lng });
      map.setZoom(12);
      onMetricsRef.current(
        {
          [first.id]: { distanceText: "0 km (Origin)", durationText: "0 min", distanceKm: 0 },
        },
        0,
      );
      return;
    }

    // Fit map bounds around all pins
    const bounds = new google.maps.LatLngBounds();
    currentStops.forEach((s) => bounds.extend({ lat: s.lat, lng: s.lng }));
    map.fitBounds(bounds, 48);

    if (!routesLib) return;

    const service = new routesLib.DirectionsService();
    const renderer = new routesLib.DirectionsRenderer({
      map,
      suppressMarkers: true,
      polylineOptions: { strokeColor: "#0A7B71", strokeWeight: 4, strokeOpacity: 0.9 },
    });

    const origin = { lat: first.lat, lng: first.lng };
    const destination = { lat: last.lat, lng: last.lng };
    const waypoints = currentStops.slice(1, -1).map((s) => ({
      location: { lat: s.lat, lng: s.lng },
      stopover: true,
    }));

    let cancelled = false;
    service
      .route({
        origin,
        destination,
        waypoints,
        travelMode: google.maps.TravelMode.DRIVING,
      })
      .then((res) => {
        if (cancelled) return;
        renderer.setDirections(res);
        const legs = res.routes[0]?.legs || [];
        const metricsMap: Record<string, StopOriginMetric> = {
          [first.id]: { distanceText: "0 km (Origin)", durationText: "0 min", distanceKm: 0 },
        };
        let cumMeters = 0;
        let cumSeconds = 0;
        legs.forEach((leg, i) => {
          const stop = currentStops[i + 1];
          if (!stop) return;
          cumMeters += leg.distance?.value ?? 0;
          cumSeconds += leg.duration?.value ?? 0;
          const km = cumMeters / 1000;
          const mins = Math.max(1, Math.round(cumSeconds / 60));
          metricsMap[stop.id] = {
            distanceText: km >= 1 ? `${km.toFixed(1)} km` : `${cumMeters} m`,
            durationText: mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins} min`,
            distanceKm: km,
          };
        });
        onMetricsRef.current(metricsMap, Math.round((cumMeters / 1000) * 10) / 10);
      })
      .catch(() => {
        if (cancelled) return;
        const { metrics, totalKm } = computeHaversineMetrics(currentStops);
        onMetricsRef.current(metrics, totalKm);
      });

    return () => {
      cancelled = true;
      renderer.setMap(null);
    };
  }, [map, routesLib, stopsKey]);

  return null;
}

export function RouteMapPreview({
  stops,
  onMetricsChange,
}: {
  stops: RouteMapStop[];
  onMetricsChange?: (metrics: Record<string, StopOriginMetric>, totalKm: number) => void;
}) {
  const [totalKm, setTotalKm] = useState<number>(0);
  const [mapsAuthFailed, setMapsAuthFailed] = useState(false);

  const locatedStops = useMemo(
    () =>
      stops.filter(
        (s): s is RouteMapStop & { lat: number; lng: number } =>
          typeof s.lat === "number" &&
          Number.isFinite(s.lat) &&
          typeof s.lng === "number" &&
          Number.isFinite(s.lng),
      ),
    [stops],
  );

  const stopsKey = useMemo(
    () => locatedStops.map((s) => `${s.id}:${s.lat},${s.lng}`).join("|"),
    [locatedStops],
  );

  const missingCount = stops.length - locatedStops.length;
  const apiKey = env.mapsKey;

  const onMetricsChangeRef = useRef(onMetricsChange);
  onMetricsChangeRef.current = onMetricsChange;
  const locatedStopsRef = useRef(locatedStops);
  locatedStopsRef.current = locatedStops;

  const handleMetrics = useCallback((map: Record<string, StopOriginMetric>, km: number) => {
    setTotalKm((prev) => (prev === km ? prev : km));
    onMetricsChangeRef.current?.(map, km);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const prev = window.gm_authFailure;
    window.gm_authFailure = () => {
      setMapsAuthFailed(true);
      if (typeof prev === "function") prev();
    };
    return () => {
      window.gm_authFailure = prev;
    };
  }, []);

  // When Maps key is missing or rejected, still compute straight-line distance estimates.
  useEffect(() => {
    if (!apiKey || mapsAuthFailed) {
      const current = locatedStopsRef.current;
      if (current.length > 0) {
        const { metrics, totalKm: estKm } = computeHaversineMetrics(current);
        handleMetrics(metrics, estKm);
      }
    }
  }, [apiKey, mapsAuthFailed, stopsKey, handleMetrics]);

  if (stops.length === 0) return null;

  const defaultCenter = locatedStops[0]
    ? { lat: locatedStops[0].lat, lng: locatedStops[0].lng }
    : { lat: 15.5057, lng: 80.0499 }; // Ongole hub fallback

  const authFallback = (
    <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#92400E]">
      Map preview unavailable for{" "}
      <span className="font-mono font-semibold">{typeof window !== "undefined" ? window.location.origin : "this origin"}</span>.
      Authorize <span className="font-mono">{typeof window !== "undefined" ? `${window.location.origin}/*` : "this URL"}</span> in Google Cloud Console &rarr; Credentials &rarr; Maps API Key. Showing straight-line distance estimates.
    </div>
  );

  return (
    <div className="space-y-2 rounded-xl border border-[#E2E6E1] bg-white p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 font-bold text-[#141A16]">
          <MapPin size={14} className="text-[#0A7B71]" />
          <span>Route Map Preview</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {totalKm > 0 && <Badge tone="accent">Total: {totalKm.toFixed(1)} km</Badge>}
          {missingCount > 0 && (
            <Badge tone="warning">
              <WarningCircle size={12} className="inline mr-1" />
              {missingCount} stop(s) missing coordinates
            </Badge>
          )}
        </div>
      </div>

      {!apiKey ? (
        <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#92400E]">
          Google Maps API key is not configured in this environment. Configure coordinates in Support → Villages and set the Maps key to view pins, driving distance, and ETA.
        </div>
      ) : mapsAuthFailed ? (
        authFallback
      ) : locatedStops.length === 0 ? (
        <div className="rounded-lg border border-[#E2E6E1] bg-[#F7F8F6] p-3 text-xs text-[#526058]">
          None of the selected villages have latitude/longitude configured yet.
        </div>
      ) : (
        <MapErrorBoundary fallback={authFallback}>
          <div className="h-[240px] w-full overflow-hidden rounded-lg border border-[#E2E6E1]">
            <APIProvider apiKey={apiKey}>
              <Map
                defaultCenter={defaultCenter}
                defaultZoom={11}
                mapId="logikchain-route-preview"
                gestureHandling="cooperative"
                disableDefaultUI={false}
                className="h-full w-full"
              >
                <NumberedMarkers stops={locatedStops} />
                <DirectionsPolyline stops={locatedStops} stopsKey={stopsKey} onMetrics={handleMetrics} />
              </Map>
            </APIProvider>
          </div>
        </MapErrorBoundary>
      )}
    </div>
  );
}
