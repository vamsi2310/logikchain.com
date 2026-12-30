import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const GEO_SEED_PATH = path.join(__dirname, 'logikchain-geo-plans-updated.json');
const PINCODE_INDEX_PATH = path.join(REPO_ROOT, 'app', 'public', 'india-pincodes-index.json');
const LGD_AP_PATH = path.join(__dirname, 'LGD_Villages_Andhra_Pradesh.geojsonl');
const LGD_TS_PATH = path.join(__dirname, 'LGD_Villages_Telangana.geojsonl');
const PUBLIC_DIR = path.join(REPO_ROOT, 'app', 'public');

const STATE_CONFIGS = [
  {
    key: 'AP',
    name: 'Andhra Pradesh',
    code: 'AP',
    stateLgd: 28,
    lgdPath: LGD_AP_PATH,
    outPath: path.join(PUBLIC_DIR, 'seed-villages-ap.json'),
    bounds: { minLat: 12.4, maxLat: 19.95, minLng: 76.6, maxLng: 84.95 },
  },
  {
    key: 'TS',
    name: 'Telangana',
    code: 'TS',
    stateLgd: 36,
    lgdPath: LGD_TS_PATH,
    outPath: path.join(PUBLIC_DIR, 'seed-villages-ts.json'),
    bounds: { minLat: 15.75, maxLat: 20.0, minLng: 77.15, maxLng: 81.45 },
  },
];

function normName(raw) {
  return String(raw || '')
    .replace(/\s+(B\.O|S\.O|H\.O|BO|SO|HO)$/i, '')
    .replace(/\([^)]*\)/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normDistrict(raw) {
  return String(raw || '')
    .replace(/\s+division$/i, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function isValidApTsPincode(pin) {
  return /^5\d{5}$/.test(String(pin || '').trim());
}

function isInBounds(lat, lng, bounds) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= bounds.minLat &&
    lat <= bounds.maxLat &&
    lng >= bounds.minLng &&
    lng <= bounds.maxLng
  );
}

function bboxOfRing(ring) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX, maxY];
}

function ringCentroid(ring) {
  // Shoelace polygon centroid with fallback to average of vertices.
  let area2 = 0;
  let cx = 0;
  let cy = 0;
  const n = ring.length;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[i + 1];
    const cross = x0 * y1 - x1 * y0;
    area2 += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  if (Math.abs(area2) > 1e-12) {
    return {
      lng: roundCoord(cx / (3 * area2), 5),
      lat: roundCoord(cy / (3 * area2), 5),
    };
  }
  let sumX = 0;
  let sumY = 0;
  const count = Math.max(1, n - 1);
  for (let i = 0; i < count; i++) {
    sumX += ring[i][0];
    sumY += ring[i][1];
  }
  return {
    lng: roundCoord(sumX / count, 5),
    lat: roundCoord(sumY / count, 5),
  };
}

function pointInRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function roundCoord(value, decimals = 4) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function perpDistance(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (dx === 0 && dy === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function douglasPeucker(pts, tol) {
  if (pts.length <= 2) return pts;
  let maxDist = -1;
  let splitIdx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = perpDistance(pts[i], pts[0], pts[pts.length - 1]);
    if (d > maxDist) {
      maxDist = d;
      splitIdx = i;
    }
  }
  if (maxDist > tol) {
    const left = douglasPeucker(pts.slice(0, splitIdx + 1), tol);
    const right = douglasPeucker(pts.slice(splitIdx), tol);
    return left.slice(0, -1).concat(right);
  }
  return [pts[0], pts[pts.length - 1]];
}

function simplifyRing(ring, tol = 0.0005, maxPts = 28, decimals = 4) {
  if (!Array.isArray(ring) || ring.length < 4) return null;
  const open = ring.slice(0, -1);
  let curTol = tol;
  let simplified = douglasPeucker(open.concat([open[0]]), curTol);
  while (simplified.length > maxPts && curTol < 0.02) {
    curTol *= 1.5;
    simplified = douglasPeucker(open.concat([open[0]]), curTol);
  }
  // Remove consecutive duplicate rounded points.
  const rounded = [];
  for (const pt of simplified) {
    const rx = roundCoord(pt[0], decimals);
    const ry = roundCoord(pt[1], decimals);
    const prev = rounded[rounded.length - 1];
    if (!prev || prev[0] !== rx || prev[1] !== ry) {
      rounded.push([rx, ry]);
    }
  }
  // Ensure closed ring.
  if (rounded.length >= 2) {
    const first = rounded[0];
    const last = rounded[rounded.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      rounded.push([first[0], first[1]]);
    }
  }
  // Count distinct vertices.
  const distinct = new Set(rounded.slice(0, -1).map(([x, y]) => `${x},${y}`));
  if (rounded.length < 4 || distinct.size < 3) {
    const [minX, minY, maxX, maxY] = bboxOfRing(ring);
    const x1 = roundCoord(minX, decimals);
    const y1 = roundCoord(minY, decimals);
    const x2 = roundCoord(maxX, decimals);
    const y2 = roundCoord(maxY, decimals);
    if (x1 === x2 || y1 === y2) return null;
    return [
      [x1, y1],
      [x2, y1],
      [x2, y2],
      [x1, y2],
      [x1, y1],
    ];
  }
  return rounded;
}

function cleanDisplayName(raw) {
  return String(raw || '')
    .replace(/\s+(B\.O|S\.O|H\.O|BO|SO|HO)$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let val = bytes;
  let i = -1;
  do {
    val /= 1024;
    i++;
  } while (val >= 1024 && i < units.length - 1);
  return `${val.toFixed(2)} ${units[i]}`;
}

async function loadLgdState(lgdPath) {
  const polys = [];
  const byNameDist = new Map();
  const byName = new Map();

  const rl = readline.createInterface({
    input: fs.createReadStream(lgdPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  for await (const rawLine of rl) {
    const line = rawLine.trim();
    if (!line) continue;
    const feature = JSON.parse(line);
    const g = feature.geometry;
    let outerRing = null;
    if (g?.type === 'Polygon' && Array.isArray(g.coordinates?.[0])) {
      outerRing = g.coordinates[0];
    } else if (g?.type === 'MultiPolygon' && Array.isArray(g.coordinates?.[0]?.[0])) {
      // Pick the largest ring by vertex count for MultiPolygon.
      let best = null;
      for (const polyCoords of g.coordinates) {
        const ring = polyCoords?.[0];
        if (Array.isArray(ring) && (!best || ring.length > best.length)) {
          best = ring;
        }
      }
      outerRing = best;
    }
    if (!outerRing || outerRing.length < 4) continue;

    const props = feature.properties || {};
    const bbox = bboxOfRing(outerRing);
    const centroid = ringCentroid(outerRing);
    const lgdCode = Number(props.vil_lgd) > 0 ? Number(props.vil_lgd) : undefined;
    const displayName = cleanDisplayName(props.vilname11 || props.vilnam_soi || props.gp_name || '');
    const mandal = String(props.sdtname || '').trim();
    const district = String(props.dtname || '').trim();
    const entry = {
      id: polys.length,
      bbox,
      ring: outerRing,
      centroid,
      lgdCode,
      name: displayName,
      mandal,
      district,
      simplified: null,
      used: false,
    };
    polys.push(entry);

    const distKey = normDistrict(district);
    const nameCandidates = [props.vilname11, props.vilnam_soi, props.gp_name]
      .map(normName)
      .filter(Boolean);
    for (const n of new Set(nameCandidates)) {
      const ndKey = `${n}|${distKey}`;
      if (!byNameDist.has(ndKey)) byNameDist.set(ndKey, entry);
      if (!byName.has(n)) byName.set(n, entry);
    }
  }

  return { polys, byNameDist, byName };
}

function getSimplified(poly) {
  if (!poly) return undefined;
  if (poly.simplified === null) {
    poly.simplified = simplifyRing(poly.ring, 0.0005, 28, 4) || undefined;
  }
  return poly.simplified;
}

function matchPolygon({ name, district, lat, lng }, lgd) {
  const n = normName(name);
  const d = normDistrict(district);

  // 1. Exact name + district
  if (n && d) {
    const exact = lgd.byNameDist.get(`${n}|${d}`);
    if (exact) return { poly: exact, matchType: 'lgd_name_dist' };
  }

  // 2. Point-in-polygon (when we have valid in-state coordinates)
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    for (const poly of lgd.polys) {
      const [minX, minY, maxX, maxY] = poly.bbox;
      if (lng < minX || lng > maxX || lat < minY || lat > maxY) continue;
      if (pointInRing(lng, lat, poly.ring)) {
        return { poly, matchType: 'lgd_pip' };
      }
    }
  }

  // 3. Name-only fallback
  if (n) {
    const byN = lgd.byName.get(n);
    if (byN) return { poly: byN, matchType: 'lgd_name' };
  }

  return { poly: null, matchType: null };
}

function buildSpatialGrid(polys, cellSize = 0.25) {
  const grid = new Map();
  for (const poly of polys) {
    const [minX, minY, maxX, maxY] = poly.bbox;
    const gx0 = Math.floor(minX / cellSize);
    const gx1 = Math.floor(maxX / cellSize);
    const gy0 = Math.floor(minY / cellSize);
    const gy1 = Math.floor(maxY / cellSize);
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gy = gy0; gy <= gy1; gy++) {
        const key = `${gx},${gy}`;
        let bucket = grid.get(key);
        if (!bucket) {
          bucket = [];
          grid.set(key, bucket);
        }
        bucket.push(poly);
      }
    }
  }
  return { grid, cellSize };
}

function findContainingPoly(lat, lng, spatial) {
  const gx = Math.floor(lng / spatial.cellSize);
  const gy = Math.floor(lat / spatial.cellSize);
  const bucket = spatial.grid.get(`${gx},${gy}`);
  if (!bucket) return null;
  for (const poly of bucket) {
    const [minX, minY, maxX, maxY] = poly.bbox;
    if (lng < minX || lng > maxX || lat < minY || lat > maxY) continue;
    if (pointInRing(lng, lat, poly.ring)) return poly;
  }
  return null;
}

async function main() {
  const startedAt = Date.now();
  console.log('Loading geo seed and postal directory...');
  const geoSeed = JSON.parse(fs.readFileSync(GEO_SEED_PATH, 'utf8'));
  const postalIndex = JSON.parse(fs.readFileSync(PINCODE_INDEX_PATH, 'utf8'));

  const seedVillages = Array.isArray(geoSeed.villages) ? geoSeed.villages : [];

  for (const cfg of STATE_CONFIGS) {
    console.log(`\nProcessing ${cfg.name}...`);
    const lgd = await loadLgdState(cfg.lgdPath);
    const spatial = buildSpatialGrid(lgd.polys, 0.25);
    console.log(`  Loaded ${lgd.polys.length.toLocaleString()} LGD polygons.`);

    const stateSeedVillages = seedVillages.filter(
      (v) => String(v.state || '').trim().toLowerCase() === cfg.name.toLowerCase(),
    );

    const seedByNamePin = new Map();
    const seedByPin = new Map();
    for (const v of stateSeedVillages) {
      const n = normName(v.name);
      const pin = String(v.pincode || '').trim();
      if (pin && !isValidApTsPincode(pin)) continue;
      const lat = Number(v.location?.latitude);
      const lng = Number(v.location?.longitude);
      const validLoc = isInBounds(lat, lng, cfg.bounds);
      const entry = {
        name: cleanDisplayName(v.name),
        pincode: isValidApTsPincode(pin) ? pin : '',
        district: String(v.district || '').trim(),
        mandal: String(v.mandal || '').trim(),
        lat: validLoc ? roundCoord(lat, 5) : undefined,
        lng: validLoc ? roundCoord(lng, 5) : undefined,
        validLoc,
      };
      if (n && entry.pincode) {
        const key = `${n}|${entry.pincode}`;
        const existing = seedByNamePin.get(key);
        if (!existing || (!existing.validLoc && entry.validLoc)) {
          seedByNamePin.set(key, entry);
        }
      }
      if (entry.pincode && entry.validLoc && !seedByPin.has(entry.pincode)) {
        seedByPin.set(entry.pincode, entry);
      }
    }

    const records = [];
    const seenKey = new Set();
    const stats = {
      postalAdded: 0,
      seedAdded: 0,
      lgdOnlyAdded: 0,
      withLatLng: 0,
      withPolygon: 0,
      pipMatched: 0,
      nameDistMatched: 0,
      nameMatched: 0,
      droppedBadCoords: 0,
    };

    const addRecord = (rec) => {
      const key = `${normName(rec.n)}|${rec.p || ''}|${normDistrict(rec.d)}`;
      if (seenKey.has(key)) return;
      seenKey.add(key);
      if (Number.isFinite(rec.lat) && Number.isFinite(rec.lng)) stats.withLatLng++;
      if (rec.poly) stats.withPolygon++;
      records.push(rec);
    };

    const matchFast = (name, district, lat, lng) => {
      const n = normName(name);
      const d = normDistrict(district);
      if (n && d) {
        const exact = lgd.byNameDist.get(`${n}|${d}`);
        if (exact) return { poly: exact, matchType: 'lgd_name_dist' };
      }
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        const pip = findContainingPoly(lat, lng, spatial);
        if (pip) return { poly: pip, matchType: 'lgd_pip' };
      }
      if (n) {
        const byN = lgd.byName.get(n);
        if (byN) return { poly: byN, matchType: 'lgd_name' };
      }
      return { poly: null, matchType: null };
    };

    const trackMatch = (matchType) => {
      if (matchType === 'lgd_name_dist') stats.nameDistMatched++;
      else if (matchType === 'lgd_pip') stats.pipMatched++;
      else if (matchType === 'lgd_name') stats.nameMatched++;
    };

    // 1. All postal directory entries for this state (highest priority for Directory Lookup).
    const statePostal = postalIndex.filter(
      (r) => String(r.circle || '').trim().toLowerCase() === cfg.name.toLowerCase(),
    );
    for (const r of statePostal) {
      const name = cleanDisplayName(r.officeName);
      const pincode = String(r.pincode || '').trim();
      const district = String(r.division || '').trim();
      const seedMatch = seedByNamePin.get(`${normName(name)}|${pincode}`) || null;
      const pinFallback = !seedMatch?.validLoc ? seedByPin.get(pincode) || null : null;

      let lat = seedMatch?.validLoc ? seedMatch.lat : pinFallback?.lat;
      let lng = seedMatch?.validLoc ? seedMatch.lng : pinFallback?.lng;
      let locSrc = seedMatch?.validLoc ? 'seed' : pinFallback ? 'seed_pin' : null;

      const { poly, matchType } = matchFast(name, district, lat, lng);
      if (poly) {
        poly.used = true;
        trackMatch(matchType);
        const farFromPoly =
          Number.isFinite(lat) &&
          Number.isFinite(lng) &&
          (Math.abs(lat - poly.centroid.lat) > 0.15 || Math.abs(lng - poly.centroid.lng) > 0.15);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || (matchType === 'lgd_name_dist' && farFromPoly)) {
          lat = poly.centroid.lat;
          lng = poly.centroid.lng;
          locSrc = 'lgd_centroid';
        }
      }

      const rec = { n: name };
      if (pincode) rec.p = pincode;
      const mandal = poly?.mandal || seedMatch?.mandal || '';
      if (mandal) rec.m = mandal;
      rec.d = district || poly?.district || seedMatch?.district || '';
      if (poly?.lgdCode) rec.lgd = poly.lgdCode;
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        rec.lat = lat;
        rec.lng = lng;
      }
      const simplified = getSimplified(poly);
      if (simplified) rec.poly = simplified;
      if (locSrc || matchType) rec.src = [locSrc, matchType].filter(Boolean).join('+');
      addRecord(rec);
      stats.postalAdded++;
    }

    // 2. All valid seed villages for this state (covers ~10k AP / ~6k TS post offices + villages).
    for (const v of stateSeedVillages) {
      const name = cleanDisplayName(v.name);
      const rawPin = String(v.pincode || '').trim();
      if (rawPin && !isValidApTsPincode(rawPin)) {
        stats.droppedBadCoords++;
        continue;
      }
      const pincode = isValidApTsPincode(rawPin) ? rawPin : '';
      const district = String(v.district || '').trim();
      const rawLat = Number(v.location?.latitude);
      const rawLng = Number(v.location?.longitude);
      const validLoc = isInBounds(rawLat, rawLng, cfg.bounds);
      if (Number.isFinite(rawLat) && Number.isFinite(rawLng) && !validLoc) {
        stats.droppedBadCoords++;
      }

      const dedupKey = `${normName(name)}|${pincode}|${normDistrict(district)}`;
      if (seenKey.has(dedupKey)) continue;

      let lat = validLoc ? roundCoord(rawLat, 5) : undefined;
      let lng = validLoc ? roundCoord(rawLng, 5) : undefined;
      let locSrc = validLoc ? 'seed' : null;

      const { poly, matchType } = matchFast(name, district, lat, lng);
      if (poly) {
        poly.used = true;
        trackMatch(matchType);
        const farFromPoly =
          Number.isFinite(lat) &&
          Number.isFinite(lng) &&
          (Math.abs(lat - poly.centroid.lat) > 0.15 || Math.abs(lng - poly.centroid.lng) > 0.15);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || (matchType === 'lgd_name_dist' && farFromPoly)) {
          lat = poly.centroid.lat;
          lng = poly.centroid.lng;
          locSrc = 'lgd_centroid';
        }
      }

      const rec = { n: name };
      if (pincode) rec.p = pincode;
      const mandal = poly?.mandal || String(v.mandal || '').trim();
      if (mandal) rec.m = mandal;
      rec.d = district || poly?.district || '';
      if (poly?.lgdCode) rec.lgd = poly.lgdCode;
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        rec.lat = lat;
        rec.lng = lng;
      }
      const simplified = getSimplified(poly);
      if (simplified) rec.poly = simplified;
      if (locSrc || matchType) rec.src = [locSrc, matchType].filter(Boolean).join('+');
      addRecord(rec);
      stats.seedAdded++;
    }

    const payload = {
      state: cfg.name,
      stateCode: cfg.code,
      stateLgd: cfg.stateLgd,
      generatedAt: new Date().toISOString(),
      count: records.length,
      villages: records,
    };

    fs.writeFileSync(cfg.outPath, JSON.stringify(payload), 'utf8');
    const size = fs.statSync(cfg.outPath).size;
    console.log(`  Wrote ${cfg.outPath} (${formatBytes(size)})`);
    console.log('  Stats:', stats);
  }

  console.log(`\nDone in ${((Date.now() - startedAt) / 1000).toFixed(2)}s.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
