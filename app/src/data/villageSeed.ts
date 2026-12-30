export interface CompactSeedVillage {
  /** Display village / post office name */
  n: string;
  /** 6-digit pincode */
  p?: string;
  /** Mandal / sub-district name */
  m?: string;
  /** District name */
  d: string;
  /** LGD village code */
  lgd?: number;
  /** Latitude */
  lat?: number;
  /** Longitude */
  lng?: number;
  /** Simplified closed outer polygon ring: [[lng, lat], ...] */
  poly?: Array<[number, number]>;
  /** Match source metadata (e.g. "seed+lgd_pip", "lgd_centroid+lgd_name_dist") */
  src?: string;
}

export interface SeedVillageDataset {
  state: string;
  stateCode: "AP" | "TS";
  stateLgd: number;
  generatedAt: string;
  count: number;
  villages: CompactSeedVillage[];
}

export interface GeoJsonPolygon {
  type: "Polygon";
  coordinates: Array<Array<[number, number]>>;
}

export type SeedMatchKind =
  | "name_pincode"
  | "name_district"
  | "name"
  | "pincode_fallback"
  | "none";

export interface SeedVillageLookupResult {
  matchKind: SeedMatchKind;
  state?: string;
  name?: string;
  pincode?: string;
  mandal?: string;
  district?: string;
  lgdCode?: string;
  latitude?: number;
  longitude?: number;
  geofencePolygon?: GeoJsonPolygon;
  source?: string;
}

const datasetCache = new Map<"AP" | "TS", SeedVillageDataset>();
const inflightLoads = new Map<"AP" | "TS", Promise<SeedVillageDataset | null>>();

export function normalizeVillageName(raw: unknown): string {
  return String(raw || "")
    .replace(/\s+(B\.O|S\.O|H\.O|BO|SO|HO)$/i, "")
    .replace(/\([^)]*\)/g, " ")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function normalizeDistrictName(raw: unknown): string {
  return String(raw || "")
    .replace(/\s+division$/i, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function cleanOfficeName(raw: unknown): string {
  return String(raw || "")
    .replace(/\s+(B\.O|S\.O|H\.O|BO|SO|HO)$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function resolveVillageStateKey(state?: string, pincode?: string): "AP" | "TS" | null {
  const s = String(state || "").trim().toLowerCase();
  if (s === "andhra pradesh" || s === "ap") return "AP";
  if (s === "telangana" || s === "ts" || s === "tg") return "TS";
  // AP and Telangana pincodes both start with "5"; callers without state can search both.
  const pin = String(pincode || "").trim();
  if (/^50[0-9]{4}$/.test(pin) || /^50\d{4}$/.test(pin)) return "TS";
  if (/^5[1-3]\d{4}$/.test(pin)) return "AP";
  return null;
}

export function buildGeoJsonPolygon(ring?: Array<[number, number]>): GeoJsonPolygon | undefined {
  if (!Array.isArray(ring) || ring.length < 4) return undefined;
  const closed = ring.map(([lng, lat]) => [Number(lng), Number(lat)] as [number, number]);
  const first = closed[0];
  const last = closed[closed.length - 1];
  if (!first || !last) return undefined;
  if (first[0] !== last[0] || first[1] !== last[1]) {
    closed.push([first[0], first[1]]);
  }
  return {
    type: "Polygon",
    coordinates: [closed],
  };
}

export function resolveVillageActive(village: Record<string, any>): boolean {
  if (String(village.status || "").trim().toLowerCase() === "inactive") return false;
  if (village.active === false || village.isActive === false) return false;
  return true;
}

export async function loadSeedVillageDataset(key: "AP" | "TS"): Promise<SeedVillageDataset | null> {
  const cached = datasetCache.get(key);
  if (cached) return cached;

  const existing = inflightLoads.get(key);
  if (existing) return existing;

  const url = key === "AP" ? "/seed-villages-ap.json" : "/seed-villages-ts.json";
  const promise = fetch(url)
    .then(async (res) => {
      if (!res.ok) return null;
      const data = (await res.json()) as SeedVillageDataset;
      if (!data || !Array.isArray(data.villages)) return null;
      datasetCache.set(key, data);
      return data;
    })
    .catch(() => null)
    .finally(() => {
      inflightLoads.delete(key);
    });

  inflightLoads.set(key, promise);
  return promise;
}

function toResult(
  rec: CompactSeedVillage,
  stateName: string,
  matchKind: SeedMatchKind,
  preferPolygonOnly = false,
): SeedVillageLookupResult {
  const polygon = buildGeoJsonPolygon(rec.poly);
  return {
    matchKind,
    state: stateName,
    name: preferPolygonOnly ? undefined : rec.n,
    pincode: rec.p,
    mandal: rec.m,
    district: rec.d,
    lgdCode: rec.lgd ? String(rec.lgd) : undefined,
    latitude: Number.isFinite(rec.lat) ? rec.lat : undefined,
    longitude: Number.isFinite(rec.lng) ? rec.lng : undefined,
    geofencePolygon: polygon,
    source: rec.src,
  };
}

/**
 * Looks up pincode, coordinates, mandal, LGD code, and simplified GeoJSON polygon
 * from the static AP/TS seed datasets (`/seed-villages-ap.json`, `/seed-villages-ts.json`).
 */
export async function lookupSeedVillage(query: {
  name?: string;
  pincode?: string;
  district?: string;
  state?: string;
}): Promise<SeedVillageLookupResult> {
  const pin = String(query.pincode || "").trim();
  const nName = normalizeVillageName(query.name);
  const nDist = normalizeDistrictName(query.district);
  const preferredKey = resolveVillageStateKey(query.state, pin);

  const keysToSearch: Array<"AP" | "TS"> = preferredKey
    ? [preferredKey, preferredKey === "AP" ? "TS" : "AP"]
    : /^5\d{5}$/.test(pin)
      ? ["AP", "TS"]
      : [];

  if (keysToSearch.length === 0) {
    return { matchKind: "none" };
  }

  let bestNameOnly: SeedVillageLookupResult | null = null;
  let bestPinFallback: SeedVillageLookupResult | null = null;

  for (const key of keysToSearch) {
    const dataset = await loadSeedVillageDataset(key);
    if (!dataset) continue;

    // 1. Exact name + pincode (best match)
    if (nName && pin) {
      const match = dataset.villages.find(
        (v) => v.p === pin && normalizeVillageName(v.n) === nName,
      );
      if (match) {
        return toResult(match, dataset.state, "name_pincode");
      }
    }

    // 2. Exact name + district
    if (nName && nDist) {
      const match = dataset.villages.find(
        (v) => normalizeVillageName(v.n) === nName && normalizeDistrictName(v.d) === nDist,
      );
      if (match) {
        return toResult(match, dataset.state, "name_district");
      }
    }

    // 3. Name only (prefer one with polygon & coords)
    if (nName && !bestNameOnly) {
      const matches = dataset.villages.filter((v) => normalizeVillageName(v.n) === nName);
      const best =
        matches.find((v) => v.poly && Number.isFinite(v.lat) && Number.isFinite(v.lng)) ||
        matches.find((v) => Number.isFinite(v.lat) && Number.isFinite(v.lng)) ||
        matches[0];
      if (best) {
        bestNameOnly = toResult(best, dataset.state, "name");
      }
    }

    // 4. Pincode fallback (pick first entry sharing this pincode with polygon/coords)
    if (pin && !bestPinFallback) {
      const matches = dataset.villages.filter((v) => v.p === pin);
      const best =
        matches.find((v) => v.poly && Number.isFinite(v.lat) && Number.isFinite(v.lng)) ||
        matches.find((v) => Number.isFinite(v.lat) && Number.isFinite(v.lng)) ||
        matches[0];
      if (best) {
        bestPinFallback = toResult(best, dataset.state, "pincode_fallback", Boolean(nName));
      }
    }

    // Stop checking the secondary state if we already have a strong match in the preferred state.
    if (preferredKey === key && (bestNameOnly || bestPinFallback)) {
      break;
    }
  }

  return bestNameOnly || bestPinFallback || { matchKind: "none" };
}

export interface SeedDirectoryEntry {
  key: string;
  name: string;
  pincode: string;
  mandal: string;
  district: string;
  state: string;
  lgdCode?: string;
  hasLocation: boolean;
  hasPolygon: boolean;
  latitude?: number;
  longitude?: number;
  geofencePolygon?: GeoJsonPolygon;
  source?: string;
}

/**
 * Searches the AP/TS seed village datasets for Directory Lookup.
 */
export async function searchSeedVillages(options: {
  state?: string;
  district?: string;
  query?: string;
  limit?: number;
}): Promise<SeedDirectoryEntry[]> {
  const limit = options.limit ?? 50;
  const q = String(options.query || "").trim().toLowerCase();
  const stateFilter = String(options.state || "").trim().toLowerCase();
  const districtFilter = String(options.district || "").trim().toLowerCase();

  const keys: Array<"AP" | "TS"> =
    stateFilter === "andhra pradesh"
      ? ["AP"]
      : stateFilter === "telangana"
        ? ["TS"]
        : ["AP", "TS"];

  const out: SeedDirectoryEntry[] = [];
  for (const key of keys) {
    const dataset = await loadSeedVillageDataset(key);
    if (!dataset) continue;
    for (const v of dataset.villages) {
      if (districtFilter && v.d.toLowerCase() !== districtFilter) continue;
      if (
        q &&
        !v.n.toLowerCase().includes(q) &&
        !(v.p || "").toLowerCase().includes(q) &&
        !(v.m || "").toLowerCase().includes(q) &&
        !v.d.toLowerCase().includes(q) &&
        !(v.lgd ? String(v.lgd) : "").includes(q)
      ) {
        continue;
      }
      out.push({
        key: `${key}_${v.p || "nop"}_${v.lgd || normalizeVillageName(v.n)}_${normalizeDistrictName(v.d)}`,
        name: v.n,
        pincode: v.p || "",
        mandal: v.m || "",
        district: v.d,
        state: dataset.state,
        lgdCode: v.lgd ? String(v.lgd) : undefined,
        hasLocation: Number.isFinite(v.lat) && Number.isFinite(v.lng),
        hasPolygon: Boolean(v.poly && v.poly.length >= 4),
        latitude: v.lat,
        longitude: v.lng,
        geofencePolygon: buildGeoJsonPolygon(v.poly),
        source: v.src,
      });
      if (out.length >= limit) return out;
    }
  }
  return out;
}

export function describeSeedMatch(matchKind: SeedMatchKind, hasLocation: boolean, hasPolygon: boolean): string {
  const parts: string[] = [];
  if (matchKind === "name_pincode") parts.push("exact village + pincode match");
  else if (matchKind === "name_district") parts.push("village + district match");
  else if (matchKind === "name") parts.push("village name match");
  else if (matchKind === "pincode_fallback") parts.push("pincode area fallback");
  else return "No seed match found for this entry. Enter latitude/longitude manually.";

  if (hasLocation && hasPolygon) parts.push("location & polygon auto-filled");
  else if (hasLocation) parts.push("location auto-filled (no polygon in seed)");
  else if (hasPolygon) parts.push("polygon auto-filled");
  return parts.join(" — ");
}
