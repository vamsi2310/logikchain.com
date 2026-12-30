import type { GeoJsonPolygon } from "@/types/driver";

export interface LatLng {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_M = 6_371_000;

/** Computes great-circle distance in meters between two WGS84 coordinates. */
export function haversineDistanceMeters(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Parses a GeoJSON Polygon stored either as an object or as a JSON string
 * (Firestore does not support nested arrays like `coordinates: [[[lng, lat]]]`).
 */
export function parseGeoJsonPolygon(raw: unknown): GeoJsonPolygon | undefined {
  if (!raw) return undefined;
  let candidate: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    try {
      candidate = JSON.parse(trimmed);
    } catch {
      return undefined;
    }
  }
  if (!candidate || typeof candidate !== "object") return undefined;
  const poly = candidate as GeoJsonPolygon;
  if (poly.type !== "Polygon" || !Array.isArray(poly.coordinates?.[0]) || poly.coordinates[0].length < 4) {
    return undefined;
  }
  return poly;
}

/**
 * Ray-casting point-in-polygon test against a GeoJSON Polygon outer ring (`[lng, lat]`).
 * Returns true if `point` lies inside the polygon.
 */
export function isPointInGeoJsonPolygon(point: LatLng, polygon?: GeoJsonPolygon | string | null): boolean {
  const parsed = parseGeoJsonPolygon(polygon);
  const ring = parsed?.coordinates?.[0];
  if (!ring || ring.length < 4) return false;

  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const ptI = ring[i];
    const ptJ = ring[j];
    if (!ptI || !ptJ) continue;
    const xi = ptI[0];
    const yi = ptI[1];
    const xj = ptJ[0];
    const yj = ptJ[1];
    if (xi === undefined || yi === undefined || xj === undefined || yj === undefined) continue;

    const intersect =
      yi > point.lat !== yj > point.lat &&
      point.lng < ((xj - xi) * (point.lat - yi)) / (yj - yi + Number.EPSILON) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Determines whether a driver's live position has arrived at a village stop:
 * uses point-in-polygon when `geofencePolygon` is configured, falling back to
 * a 500 m Haversine check around `center` when no polygon is defined.
 */
export function hasArrivedAtVillage(
  driverLocation: LatLng,
  center: LatLng,
  geofencePolygon?: GeoJsonPolygon | string | null,
): boolean {
  const parsed = parseGeoJsonPolygon(geofencePolygon);
  const outer = parsed?.coordinates?.[0];
  if (outer && outer.length >= 4) {
    return isPointInGeoJsonPolygon(driverLocation, parsed);
  }
  return haversineDistanceMeters(driverLocation, center) <= 500;
}
