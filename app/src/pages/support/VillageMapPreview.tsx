import { Component, useEffect, useMemo, useState, type ErrorInfo, type ReactNode } from "react";
import { APIProvider, AdvancedMarker, Map, useMap, useMapsLibrary } from "@vis.gl/react-google-maps";
import { ArrowSquareOut, MapPin, Polygon as PolygonIcon } from "@phosphor-icons/react";
import { env } from "@/config/env";
import { Badge } from "@/ui/primitives";
import { parseGeoJsonPolygon } from "@/utils/geofence";
import type { GeoJsonPolygon } from "@/types/driver";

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
    // Keep the village config modal usable even if Google Maps throws.
  }
  render() {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}

function VillageOverlay({
  lat,
  lng,
  name,
  polygon,
}: {
  lat?: number;
  lng?: number;
  name?: string;
  polygon?: GeoJsonPolygon;
}) {
  const map = useMap();
  const markerLib = useMapsLibrary("marker");

  const paths = useMemo(() => {
    const ring = polygon?.coordinates?.[0];
    if (!ring || ring.length < 4) return [];
    return ring
      .filter((pt): pt is [number, number] => Array.isArray(pt) && Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
      .map(([ptLng, ptLat]) => ({ lat: ptLat, lng: ptLng }));
  }, [polygon]);

  useEffect(() => {
    if (!map || typeof google === "undefined") return;

    let overlay: google.maps.Polygon | null = null;
    if (paths.length >= 4) {
      overlay = new google.maps.Polygon({
        paths,
        strokeColor: "#1E6F4E",
        strokeOpacity: 0.9,
        strokeWeight: 2,
        fillColor: "#1E6F4E",
        fillOpacity: 0.18,
        map,
      });
    }

    const bounds = new google.maps.LatLngBounds();
    let hasPoint = false;
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      bounds.extend({ lat: lat!, lng: lng! });
      hasPoint = true;
    }
    for (const pt of paths) {
      bounds.extend(pt);
      hasPoint = true;
    }

    if (hasPoint) {
      if (paths.length >= 4) {
        map.fitBounds(bounds, 28);
      } else if (Number.isFinite(lat) && Number.isFinite(lng)) {
        map.panTo({ lat: lat!, lng: lng! });
        map.setZoom(13);
      }
    }

    return () => {
      overlay?.setMap(null);
    };
  }, [map, lat, lng, paths]);

  if (!map || !markerLib || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return (
    <AdvancedMarker position={{ lat: lat!, lng: lng! }} title={name || "Village location"}>
      <div className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-[#1E6F4E] text-white shadow-md ring-4 ring-[#1E6F4E]/20">
        <MapPin size={13} weight="fill" />
      </div>
    </AdvancedMarker>
  );
}

function SvgPolygonFallback({
  lat,
  lng,
  polygon,
  note,
}: {
  lat?: number;
  lng?: number;
  polygon?: GeoJsonPolygon;
  note: string;
}) {
  const ring = polygon?.coordinates?.[0] || [];
  const validPts = ring.filter(
    (pt): pt is [number, number] => Array.isArray(pt) && Number.isFinite(pt[0]) && Number.isFinite(pt[1]),
  );

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of validPts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const hasCenter = Number.isFinite(lat) && Number.isFinite(lng);
  if (hasCenter) {
    if (lng! < minX) minX = lng!;
    if (lng! > maxX) maxX = lng!;
    if (lat! < minY) minY = lat!;
    if (lat! > maxY) maxY = lat!;
  }

  const width = 320;
  const height = 160;
  const pad = 20;
  const spanX = Math.max(maxX - minX, 0.001);
  const spanY = Math.max(maxY - minY, 0.001);
  const scale = Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanY);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const project = (pLng: number, pLat: number): [number, number] => [
    width / 2 + (pLng - cx) * scale,
    height / 2 - (pLat - cy) * scale,
  ];

  const svgPoints = validPts.map(([x, y]) => project(x, y).join(",")).join(" ");
  const centerPt = hasCenter ? project(lng!, lat!) : null;

  return (
    <div className="space-y-2 rounded-lg border border-[#E2E6E1] bg-[#F7F8F6] p-2.5">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-[150px] w-full rounded bg-white border border-[#E2E6E1]">
        {svgPoints && (
          <polygon
            points={svgPoints}
            fill="rgba(30, 111, 78, 0.18)"
            stroke="#1E6F4E"
            strokeWidth={2}
            strokeLinejoin="round"
          />
        )}
        {centerPt && (
          <g transform={`translate(${centerPt[0]}, ${centerPt[1]})`}>
            <circle r={7} fill="rgba(30, 111, 78, 0.2)" />
            <circle r={4} fill="#1E6F4E" stroke="#fff" strokeWidth={1.5} />
          </g>
        )}
      </svg>
      <p className="text-[11px] text-[#526058]">{note}</p>
    </div>
  );
}

export function VillageMapPreview({
  name,
  latitude,
  longitude,
  geofencePolygon,
  heightClass = "h-[220px]",
}: {
  name?: string;
  latitude?: number | string | null;
  longitude?: number | string | null;
  geofencePolygon?: GeoJsonPolygon | string | null;
  heightClass?: string;
}) {
  const [mapsAuthFailed, setMapsAuthFailed] = useState(false);

  const lat = latitude !== undefined && latitude !== null && String(latitude).trim() !== "" ? Number(latitude) : NaN;
  const lng = longitude !== undefined && longitude !== null && String(longitude).trim() !== "" ? Number(longitude) : NaN;
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;

  const polygon = useMemo(() => parseGeoJsonPolygon(geofencePolygon), [geofencePolygon]);
  const vertexCount = polygon?.coordinates?.[0]?.length ?? 0;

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

  if (!hasCoords && !polygon) {
    return (
      <div className="rounded-lg border border-dashed border-[#CBD2C9] bg-[#F7F8F6] px-3 py-4 text-center text-xs text-[#526058]">
        Enter coordinates or auto-fill from seed to preview village location &amp; polygon on map.
      </div>
    );
  }

  const firstPolyPt = polygon?.coordinates?.[0]?.[0];
  const center = hasCoords
    ? { lat, lng }
    : firstPolyPt && Number.isFinite(firstPolyPt[0]) && Number.isFinite(firstPolyPt[1])
      ? { lat: firstPolyPt[1] as number, lng: firstPolyPt[0] as number }
      : { lat: 15.5057, lng: 80.0499 };

  const apiKey = env.mapsKey;
  const externalMapUrl = hasCoords ? `https://www.google.com/maps?q=${lat},${lng}` : null;

  const fallback = (
    <SvgPolygonFallback
      lat={hasCoords ? lat : undefined}
      lng={hasCoords ? lng : undefined}
      polygon={polygon}
      note={
        !apiKey
          ? "Showing schematic polygon & pin preview (Google Maps key not configured in this environment)."
          : "Interactive Google Map unavailable — showing schematic polygon & pin preview."
      }
    />
  );

  return (
    <div className="space-y-2 rounded-xl border border-[#E2E6E1] bg-white p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[#141A16]">
          <MapPin size={14} className="text-[#1E6F4E]" />
          <span>Location &amp; Geofence Preview</span>
          {hasCoords && (
            <span className="font-mono text-[11px] font-normal text-[#526058]">
              ({lat.toFixed(5)}, {lng.toFixed(5)})
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {polygon ? (
            <Badge tone="accent">
              <PolygonIcon size={12} className="inline mr-1" />
              Polygon ({Math.max(0, vertexCount - 1)} pts)
            </Badge>
          ) : (
            <Badge tone="neutral">No polygon</Badge>
          )}
          {externalMapUrl && (
            <a
              href={externalMapUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold text-[#007CB8] hover:underline"
            >
              Open Map
              <ArrowSquareOut size={12} />
            </a>
          )}
        </div>
      </div>

      {!apiKey || mapsAuthFailed ? (
        fallback
      ) : (
        <MapErrorBoundary fallback={fallback}>
          <div className={`${heightClass} w-full overflow-hidden rounded-lg border border-[#E2E6E1]`}>
            <APIProvider apiKey={apiKey}>
              <Map
                defaultCenter={center}
                defaultZoom={polygon ? 12 : 13}
                mapId="logikchain-village-preview"
                gestureHandling="cooperative"
                disableDefaultUI={false}
                className="h-full w-full"
              >
                <VillageOverlay
                  lat={hasCoords ? lat : undefined}
                  lng={hasCoords ? lng : undefined}
                  name={name}
                  polygon={polygon}
                />
              </Map>
            </APIProvider>
          </div>
        </MapErrorBoundary>
      )}
    </div>
  );
}
