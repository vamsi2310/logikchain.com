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
 * Ray-casting point-in-polygon test against a GeoJSON Polygon outer ring (`[lng, lat]`).
 * Returns true if `point` lies inside the polygon.
 */
export function isPointInGeoJsonPolygon(point: LatLng, polygon?: GeoJsonPolygon): boolean {
  const ring = polygon?.type === "Polygon" ? polygon.coordinates?.[0] : undefined;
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
  geofencePolygon?: GeoJsonPolygon,
): boolean {
  const outer = geofencePolygon?.type === "Polygon" ? geofencePolygon.coordinates?.[0] : undefined;
  if (outer && outer.length >= 4) {
    return isPointInGeoJsonPolygon(driverLocation, geofencePolygon);
  }
  return haversineDistanceMeters(driverLocation, center) <= 500;
}
