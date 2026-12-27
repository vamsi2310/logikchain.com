import { useEffect, useState } from "react";
import { APIProvider, Map, Marker, useMap, useMapsLibrary } from "@vis.gl/react-google-maps";
import { ArrowSquareOut, MapPin, NavigationArrow, WifiSlash } from "@phosphor-icons/react";
import { env } from "@/config/env";
import type { VillageStop } from "@/types/driver";
import { haversineDistanceMeters, type LatLng } from "@/utils/geofence";
import { Badge, Button, Card } from "@/ui/primitives";

interface DriverMapViewProps {
  driverLocation: LatLng | null;
  stops: VillageStop[];
  activeStop: VillageStop;
  isOnline: boolean;
  onRouteMetrics?: (metrics: { distanceText: string; durationText: string }) => void;
}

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

  // Render GeoJSON polygon boundary for active target village
  useEffect(() => {
    if (!map || typeof google === "undefined") return;
    const ring = activeStop.geofencePolygon?.coordinates?.[0];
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

  // Render Directions polyline from driver's live GPS to active target village
  useEffect(() => {
    if (!map || !routesLib || !driverLocation || typeof google === "undefined") return;
    const service = new routesLib.DirectionsService();
    const renderer = new routesLib.DirectionsRenderer({
      map,
      suppressMarkers: true,
      polylineOptions: { strokeColor: "#1E6F4E", strokeWeight: 5 },
    });
    let cancelled = false;
    service
      .route({
        origin: driverLocation,
        destination: activeStop.location,
        travelMode: google.maps.TravelMode.DRIVING,
      })
      .then((res) => {
        if (cancelled) return;
        renderer.setDirections(res);
        const leg = res.routes[0]?.legs[0];
        if (leg && onRouteMetrics) {
          onRouteMetrics({
            distanceText: leg.distance?.text || "",
            durationText: leg.duration?.text || "",
          });
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      renderer.setMap(null);
    };
  }, [map, routesLib, driverLocation?.lat, driverLocation?.lng, activeStop.villageId, activeStop.location.lat, activeStop.location.lng, onRouteMetrics]);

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

  const handleMetrics = (m: { distanceText: string; durationText: string }) => {
    setRouteMetrics(m);
    onRouteMetrics?.(m);
  };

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
        <a href={externalMapsUrl} target="_blank" rel="noopener noreferrer">
          <Button type="button" variant="secondary" size="sm">
            <ArrowSquareOut size={15} />
            Open in Google Maps
          </Button>
        </a>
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
              center={driverLocation ?? activeStop.location}
              defaultZoom={12}
              gestureHandling="greedy"
              disableDefaultUI={false}
            >
              {driverLocation && <Marker position={driverLocation} title="Your Vehicle" />}
              {stops.map((s) => (
                <Marker
                  key={s.villageId}
                  position={s.location}
                  title={`${s.sequenceIndex + 1}. ${s.villageName} (${s.pendingOrders} pending)`}
                />
              ))}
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
