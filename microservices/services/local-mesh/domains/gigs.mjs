import crypto from "node:crypto";
import { apiError, ensureColumns, getActor, recordOutbox } from "../lib/runtime.mjs";

export const gigsService = {
  id: "gigs-service",
  port: 4003,
  dbFile: "gigs.db",
  collection: "Gigs",
  role: "Gig Logistics & Fleet Dispatch (EPIC-03)",
  initSql: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS gigs (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        vehicle_number TEXT,
        pickup_location TEXT NOT NULL,
        dropoff_location TEXT NOT NULL,
        status TEXT NOT NULL,
        price REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS routes (
        id TEXT PRIMARY KEY,
        supplier_id TEXT NOT NULL,
        name TEXT NOT NULL,
        origin TEXT NOT NULL,
        destination TEXT NOT NULL,
        length_km REAL NOT NULL DEFAULT 30,
        duration_min INTEGER NOT NULL DEFAULT 60,
        villages TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS driver_pay_rates (
        supplier_id TEXT PRIMARY KEY,
        base_trip_amount REAL NOT NULL DEFAULT 350,
        per_km REAL NOT NULL DEFAULT 14,
        per_delivery REAL NOT NULL DEFAULT 25,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);

    ensureColumns(db, "gigs", [
      ["route_id", "TEXT"],
      ["supplier_id", "TEXT NOT NULL DEFAULT 'sup_ongole_01'"],
      ["driver_id", "TEXT NOT NULL DEFAULT 'drv_ramesh_01'"],
      ["driver_name", "TEXT NOT NULL DEFAULT 'Ramesh Naidu'"],
      ["driver_phone", "TEXT NOT NULL DEFAULT '+91 98480 22114'"],
      ["pamphlet_id", "TEXT NOT NULL DEFAULT 'pam_ongole_01'"],
      ["stops", "TEXT NOT NULL DEFAULT '[]'"],
      ["village_ids", "TEXT NOT NULL DEFAULT '[]'"],
      ["current_stop_index", "INTEGER NOT NULL DEFAULT 0"],
      ["current_stop_status", "TEXT NOT NULL DEFAULT 'arriving'"],
      ["load_percent", "INTEGER NOT NULL DEFAULT 75"],
      ["orders_count", "INTEGER NOT NULL DEFAULT 0"],
      ["cod_collected_inr", "REAL NOT NULL DEFAULT 0"],
      ["manifest_checked", "INTEGER NOT NULL DEFAULT 0"],
      ["temperature_check", "INTEGER NOT NULL DEFAULT 0"],
      ["waybill_signed", "INTEGER NOT NULL DEFAULT 0"],
      ["acknowledged_at", "TEXT"],
      ["ready_merchants", "TEXT NOT NULL DEFAULT '[]'"],
      ["suspension_reason", "TEXT"],
    ]);

    db.exec(`
      INSERT OR IGNORE INTO routes (id, supplier_id, name, origin, destination, length_km, duration_min, villages) VALUES
        ('rte_nh16_loop', 'sup_ongole_01', 'NH-16 Maddipadu -> Tangutur Loop', 'Ongole Central Hub', 'Tangutur Market', 34, 75, '[{"villageId":"vil_ongole_01","name":"Maddipadu","pincode":"523211"},{"villageId":"vil_ongole_02","name":"Tangutur","pincode":"523274"}]'),
        ('rte_west_granite', 'sup_ongole_01', 'West Chimakurthy -> Kandukur Belt', 'Ongole Central Hub', 'Kandukur Town', 48, 105, '[{"villageId":"vil_ongole_03","name":"Chimakurthy","pincode":"523226"},{"villageId":"vil_kandukur_01","name":"Kandukur","pincode":"523105"}]');

      INSERT OR IGNORE INTO driver_pay_rates (supplier_id, base_trip_amount, per_km, per_delivery)
      VALUES ('sup_ongole_01', 350, 14, 25);

      INSERT OR IGNORE INTO gigs (
        id, title, vehicle_number, pickup_location, dropoff_location, status, price,
        route_id, supplier_id, driver_id, driver_name, driver_phone, pamphlet_id,
        stops, village_ids, current_stop_index, current_stop_status, load_percent,
        orders_count, cod_collected_inr, manifest_checked, temperature_check, waybill_signed, acknowledged_at
      ) VALUES
      (
        'AP27Z4821_20261207_0630',
        'NH-16 Maddipadu -> Tangutur Loop',
        'AP 27 Z 4821',
        'Ongole Central Hub',
        'Tangutur Market',
        'in_transit',
        18450,
        'rte_nh16_loop',
        'sup_ongole_01',
        'drv_ramesh_01',
        'Ramesh Naidu',
        '+91 98480 22114',
        'pam_ongole_01',
        '["Ongole Central Hub","Maddipadu PUDO","Tangutur Market"]',
        '["vil_ongole_01","vil_ongole_02"]',
        1,
        'arriving',
        84,
        19,
        18450,
        1,
        1,
        1,
        datetime('now', '-2 hours')
      ),
      (
        'AP27T9104_20261207_0900',
        'West Chimakurthy -> Kandukur Belt',
        'AP 27 T 9104',
        'Ongole Central Hub',
        'Kandukur Town',
        'scheduled',
        12400,
        'rte_west_granite',
        'sup_ongole_01',
        'drv_srinivas_02',
        'Srinivas Rao',
        '+91 99891 44012',
        'pam_chimakurthy_02',
        '["Ongole Central Hub","Chimakurthy PUDO","Kandukur Grama PUDO"]',
        '["vil_ongole_03","vil_kandukur_01"]',
        0,
        'arriving',
        68,
        12,
        0,
        0,
        0,
        0,
        NULL
      );
    `);
  },
  handle: async (req, urlPath, body, db, query) => {
    const actor = getActor(req, body);

    const hydrateGig = (g) => ({
      ...g,
      stops: JSON.parse(g.stops || "[]"),
      village_ids: JSON.parse(g.village_ids || "[]"),
      ready_merchants: JSON.parse(g.ready_merchants || "[]"),
      manifest_checked: Boolean(g.manifest_checked),
      temperature_check: Boolean(g.temperature_check),
      waybill_signed: Boolean(g.waybill_signed),
    });

    if (req.method === "GET" && /\/routes$/.test(urlPath)) {
      const routes = db.prepare(`SELECT * FROM routes ORDER BY created_at DESC`).all().map((r) => ({
        ...r,
        villages: JSON.parse(r.villages || "[]"),
      }));
      return [200, { success: true, routes }];
    }

    if (req.method === "PUT" && /\/routes\/[^/]+$/.test(urlPath)) {
      const routeId = urlPath.split("/").pop();
      const villages = Array.isArray(body.villages) ? body.villages : [];
      db.prepare(
        `INSERT OR REPLACE INTO routes (id, supplier_id, name, origin, destination, length_km, duration_min, villages, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
      ).run(
        routeId,
        body.supplierId || actor.supplierContext || "sup_ongole_01",
        body.name || "Custom Prakasam Route",
        body.origin || "Ongole Central Hub",
        body.destination || "Maddipadu PUDO",
        Number(body.lengthKm ?? 32),
        Number(body.durationMin ?? 70),
        JSON.stringify(villages),
      );
      const route = db.prepare(`SELECT * FROM routes WHERE id = ?`).get(routeId);
      return [200, { success: true, route: { ...route, villages: JSON.parse(route.villages || "[]") } }];
    }

    if (req.method === "POST" && /\/routes:compute-metrics$/.test(urlPath)) {
      const stopsCount = Array.isArray(body.stops) ? body.stops.length : 2;
      const distanceKm = Math.max(12, stopsCount * 14.5);
      const durationMinutes = Math.round(distanceKm * 2.1);
      return [200, { success: true, distanceKm, durationMinutes, estimatedFuelInr: Math.round(distanceKm * 9.5) }];
    }

    if (req.method === "GET" && /\/gigs$/.test(urlPath)) {
      const villageId = query.get("villageId");
      const status = query.get("status");
      let rows = db.prepare(`SELECT * FROM gigs ORDER BY created_at DESC LIMIT 50`).all().map(hydrateGig);
      if (villageId) rows = rows.filter((g) => g.village_ids.includes(villageId));
      if (status) rows = rows.filter((g) => g.status === status);
      return [200, { success: true, gigs: rows }];
    }

    if (req.method === "GET" && /\/gigs\/[^/]+$/.test(urlPath)) {
      const id = urlPath.split("/").pop();
      const g = db.prepare(`SELECT * FROM gigs WHERE id = ?`).get(id);
      if (!g) return apiError(404, "NOT_FOUND", `Gig ${id} not found`);
      return [200, { success: true, gig: hydrateGig(g) }];
    }

    if (req.method === "POST" && /\/gigs$/.test(urlPath)) {
      const route = body.routeId ? db.prepare(`SELECT * FROM routes WHERE id = ?`).get(body.routeId) : null;
      const routeVillages = route ? JSON.parse(route.villages || "[]") : [];
      const vehicleNumber = String(body.vehicleNumber || "AP 27 Z 4821").toUpperCase();
      const id =
        body.gigId ||
        `${vehicleNumber.replace(/\s+/g, "")}_${new Date().toISOString().slice(0, 10).replace(/-/g, "")}_${String(Date.now()).slice(-4)}`;
      const title = body.routeName || body.title || route?.name || "Ongole Village Loop";
      const stops = body.stops || (routeVillages.length ? [route.origin, ...routeVillages.map((v) => `${v.name} PUDO`)] : ["Ongole Central Hub", "Maddipadu PUDO"]);
      const villageIds = body.villageIds || (routeVillages.length ? routeVillages.map((v) => v.villageId) : ["vil_ongole_01"]);
      const driverName = body.driverName || "Ramesh Naidu";
      const driverId = body.driverId || "drv_ramesh_01";
      const pamphletId = body.pamphletId || "pam_ongole_01";

      db.prepare(
        `INSERT OR REPLACE INTO gigs (
           id, title, vehicle_number, pickup_location, dropoff_location, status, price,
           route_id, supplier_id, driver_id, driver_name, pamphlet_id, stops, village_ids,
           current_stop_index, current_stop_status, load_percent
         ) VALUES (?, ?, ?, ?, ?, 'scheduled', ?, ?, ?, ?, ?, ?, ?, ?, 0, 'arriving', ?)`,
      ).run(
        id,
        title,
        vehicleNumber,
        body.pickupLocation || route?.origin || "Ongole Central Hub",
        body.dropoffLocation || route?.destination || "Maddipadu PUDO",
        Number(body.price ?? 450),
        route?.id || body.routeId || "rte_nh16_loop",
        actor.supplierContext || body.supplierId || "sup_ongole_01",
        driverId,
        driverName,
        pamphletId,
        JSON.stringify(stops),
        JSON.stringify(villageIds),
        Number(body.loadPercent ?? 60),
      );
      const gig = hydrateGig(db.prepare(`SELECT * FROM gigs WHERE id = ?`).get(id));
      recordOutbox(db, "gigs-service", "Gig", id, "INSERT", gig, "Gigs");
      return [201, { success: true, gigId: id, gig }];
    }

    if (req.method === "POST" && /\/gigs\/[^/]+:acknowledge$/.test(urlPath)) {
      const seg = urlPath.split("/").pop();
      const id = seg.split(":")[0];
      const existing = db.prepare(`SELECT * FROM gigs WHERE id = ?`).get(id);
      if (!existing) return apiError(404, "NOT_FOUND", `Gig ${id} not found`);

      if (body.merchantId) {
        const list = new Set(JSON.parse(existing.ready_merchants || "[]"));
        list.add(String(body.merchantId));
        db.prepare(`UPDATE gigs SET ready_merchants = ? WHERE id = ?`).run(JSON.stringify([...list]), id);
      } else {
        db.prepare(`UPDATE gigs SET acknowledged_at = datetime('now') WHERE id = ?`).run(id);
      }
      const gig = hydrateGig(db.prepare(`SELECT * FROM gigs WHERE id = ?`).get(id));
      recordOutbox(db, "gigs-service", "Gig", id, "UPDATE", gig, "Gigs");
      return [200, { success: true, gig }];
    }

    if (req.method === "POST" && /\/gigs\/[^/]+:start$/.test(urlPath)) {
      const seg = urlPath.split("/").pop();
      const id = seg.split(":")[0];
      const existing = db.prepare(`SELECT * FROM gigs WHERE id = ?`).get(id);
      if (!existing) return apiError(404, "NOT_FOUND", `Gig ${id} not found`);

      const manifestChecked = body.manifestChecked === true || Boolean(existing.manifest_checked);
      const temperatureCheck = body.temperatureCheck !== undefined ? Boolean(body.temperatureCheck) : true;
      const waybillSigned = body.waybillSigned !== undefined ? Boolean(body.waybillSigned) : true;

      if (!manifestChecked || !temperatureCheck || !waybillSigned) {
        return apiError(
          422,
          "VEHICLE_DEPARTURE_GATE_FAILED",
          "Cannot dispatch vehicle: manifest inspection, temperature check, and waybill sign-off are mandatory.",
        );
      }

      db.prepare(
        `UPDATE gigs
         SET status = 'in_transit', manifest_checked = 1, temperature_check = 1, waybill_signed = 1,
             current_stop_index = CASE WHEN current_stop_index = 0 THEN 1 ELSE current_stop_index END
         WHERE id = ?`,
      ).run(id);
      const gig = hydrateGig(db.prepare(`SELECT * FROM gigs WHERE id = ?`).get(id));
      recordOutbox(db, "gigs-service", "Gig", id, "UPDATE", gig, "Gigs");
      return [200, { success: true, departureCleared: true, gig }];
    }

    if (req.method === "PATCH" && /\/gigs\/[^/]+\/(location|stop-progress)$/.test(urlPath)) {
      const parts = urlPath.split("/");
      const id = parts[parts.length - 2];
      const existing = db.prepare(`SELECT * FROM gigs WHERE id = ?`).get(id);
      if (!existing) return apiError(404, "NOT_FOUND", `Gig ${id} not found`);
      const stops = JSON.parse(existing.stops || "[]");
      let nextIdx = Number(existing.current_stop_index || 0);
      if (body.advanceStop && nextIdx < stops.length - 1) {
        nextIdx += 1;
      } else if (body.stopIndex !== undefined) {
        nextIdx = Math.max(0, Math.min(stops.length - 1, Number(body.stopIndex)));
      }
      const nextStatus = body.stopStatus || "arriving";
      db.prepare(`UPDATE gigs SET current_stop_index = ?, current_stop_status = ? WHERE id = ?`).run(nextIdx, nextStatus, id);
      const gig = hydrateGig(db.prepare(`SELECT * FROM gigs WHERE id = ?`).get(id));
      return [200, { success: true, gig }];
    }

    if (req.method === "POST" && /\/gigs\/[^/]+:complete$/.test(urlPath)) {
      const seg = urlPath.split("/").pop();
      const id = seg.split(":")[0];
      db.prepare(`UPDATE gigs SET status = 'completed', current_stop_status = 'left' WHERE id = ?`).run(id);
      const gig = hydrateGig(db.prepare(`SELECT * FROM gigs WHERE id = ?`).get(id));
      recordOutbox(db, "gigs-service", "Gig", id, "UPDATE", gig, "Gigs");
      return [200, { success: true, gig }];
    }

    if (req.method === "POST" && /\/gigs\/[^/]+:suspend$/.test(urlPath)) {
      const seg = urlPath.split("/").pop();
      const id = seg.split(":")[0];
      db.prepare(`UPDATE gigs SET status = 'suspended', suspension_reason = ? WHERE id = ?`).run(
        body.reason || "Operational halt by dispatcher",
        id,
      );
      const gig = hydrateGig(db.prepare(`SELECT * FROM gigs WHERE id = ?`).get(id));
      recordOutbox(db, "gigs-service", "Gig", id, "UPDATE", gig, "Gigs");
      return [200, { success: true, gig }];
    }

    if (req.method === "PATCH" && /\/gigs\/[^/]+\/driver$/.test(urlPath)) {
      const parts = urlPath.split("/");
      const id = parts[parts.length - 2];
      db.prepare(`UPDATE gigs SET driver_id = ?, driver_name = ?, vehicle_number = COALESCE(?, vehicle_number) WHERE id = ?`).run(
        body.driverId || "drv_srinivas_02",
        body.driverName || "Srinivas Rao",
        body.vehicleNumber || null,
        id,
      );
      const gig = hydrateGig(db.prepare(`SELECT * FROM gigs WHERE id = ?`).get(id));
      return [200, { success: true, gig }];
    }

    if (req.method === "GET" && /\/suppliers\/[^/]+\/driver-pay$/.test(urlPath)) {
      const parts = urlPath.split("/");
      const supplierId = parts[parts.length - 2];
      const rates = db.prepare(`SELECT * FROM driver_pay_rates WHERE supplier_id = ?`).get(supplierId) || {
        supplier_id: supplierId,
        base_trip_amount: 350,
        per_km: 14,
        per_delivery: 25,
      };
      return [200, { success: true, rates }];
    }

    if (req.method === "PUT" && /\/suppliers\/[^/]+\/driver-pay$/.test(urlPath)) {
      const parts = urlPath.split("/");
      const supplierId = parts[parts.length - 2];
      db.prepare(
        `INSERT OR REPLACE INTO driver_pay_rates (supplier_id, base_trip_amount, per_km, per_delivery, updated_at)
         VALUES (?, ?, ?, ?, datetime('now'))`,
      ).run(supplierId, Number(body.baseTripAmount ?? 350), Number(body.perKm ?? 14), Number(body.perDelivery ?? 25));
      const rates = db.prepare(`SELECT * FROM driver_pay_rates WHERE supplier_id = ?`).get(supplierId);
      return [200, { success: true, rates }];
    }

    return null;
  },
};
