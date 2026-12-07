import crypto from "node:crypto";
import { apiError, ensureColumns, recordOutbox } from "../lib/runtime.mjs";

export const pamphletService = {
  id: "pamphlet-service",
  port: 4004,
  dbFile: "pamphlet.db",
  collection: "Pamphlets",
  role: "Pamphlet & Inventory Syndication (EPIC-04)",
  initSql: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS pamphlets (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT 'en-IN',
        village_id TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS products (
        sku_id TEXT PRIMARY KEY,
        supplier_id TEXT NOT NULL DEFAULT 'sup_ongole_01',
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        unit TEXT NOT NULL,
        hsn_code TEXT NOT NULL DEFAULT '1006',
        gst_rate REAL NOT NULL DEFAULT 0,
        mrp_inr REAL NOT NULL,
        price_inr REAL NOT NULL,
        wholesale_inr REAL NOT NULL,
        warehouse_stock INTEGER NOT NULL DEFAULT 100,
        available_qty INTEGER NOT NULL DEFAULT 40,
        reserved_qty INTEGER NOT NULL DEFAULT 0,
        gig_id TEXT NOT NULL,
        village_ids TEXT NOT NULL DEFAULT '["vil_ongole_01","vil_ongole_02"]'
      );
    `);

    ensureColumns(db, "pamphlets", [
      ["gig_id", "TEXT"],
      ["supplier_id", "TEXT NOT NULL DEFAULT 'sup_ongole_01'"],
    ]);

    db.exec(`
      INSERT OR IGNORE INTO pamphlets (id, title, content, village_id, gig_id, supplier_id, status) VALUES
        ('pam_ongole_01', 'NH-16 Staples & Cooking Oil Run', 'Live truck manifest for Maddipadu & Tangutur PUDO', 'vil_ongole_01', 'AP27Z4821_20261207_0630', 'sup_ongole_01', 'active'),
        ('pam_chimakurthy_02', 'West Belt Agri Inputs & Grains', 'Fertilizers, hybrid seeds & staples for Chimakurthy & Kandukur', 'vil_ongole_03', 'AP27T9104_20261207_0900', 'sup_ongole_01', 'active');

      INSERT OR IGNORE INTO products (
        sku_id, supplier_id, name, category, unit, hsn_code, gst_rate, mrp_inr, price_inr, wholesale_inr,
        warehouse_stock, available_qty, reserved_qty, gig_id, village_ids
      ) VALUES
        ('sku_sona_25kg', 'sup_ongole_01', 'Sona Masoori Steam Rice (25 kg)', 'Grains & Pulses', '25 kg bag', '1006', 0, 1490, 1340, 1240, 180, 42, 4, 'AP27Z4821_20261207_0630', '["vil_ongole_01","vil_ongole_02","vil_ongole_03","vil_kandukur_01"]'),
        ('sku_toor_5kg', 'sup_ongole_01', 'Unpolished Toor Dal (5 kg)', 'Grains & Pulses', '5 kg pack', '0713', 0, 810, 720, 665, 140, 28, 3, 'AP27Z4821_20261207_0630', '["vil_ongole_01","vil_ongole_02"]'),
        ('sku_sunflower_15l', 'sup_ongole_01', 'Refined Sunflower Oil Tin (15 L)', 'Cooking Oil', '15 L tin', '1512', 5, 2210, 1980, 1860, 90, 16, 2, 'AP27Z4821_20261207_0630', '["vil_ongole_01","vil_ongole_02","vil_kandukur_01"]'),
        ('sku_ghee_1l', 'sup_ongole_01', 'Farm Cultured Cow Ghee (1 L)', 'Dairy & Staples', '1 L jar', '0405', 5, 710, 640, 585, 110, 35, 1, 'AP27Z4821_20261207_0630', '["vil_ongole_01","vil_ongole_02","vil_ongole_03"]'),
        ('sku_urea_dap_50kg', 'sup_ongole_01', 'NPK Balanced Crop Nutrition (50 kg)', 'Agri Inputs', '50 kg sack', '3105', 5, 1450, 1350, 1260, 120, 20, 2, 'AP27T9104_20261207_0900', '["vil_ongole_01","vil_ongole_03","vil_kandukur_01"]'),
        ('sku_cotton_seed_1kg', 'sup_ongole_01', 'BT Cotton Hybrid Seed Pack (1 kg)', 'Agri Inputs', '1 kg box', '1207', 0, 860, 780, 715, 200, 48, 0, 'AP27T9104_20261207_0900', '["vil_ongole_03","vil_kandukur_01"]');
    `);
  },
  handle: async (req, urlPath, body, db, query) => {
    const hydrateSku = (s) => ({
      ...s,
      skuId: s.sku_id,
      supplierId: s.supplier_id,
      hsnCode: s.hsn_code,
      gstRate: s.gst_rate,
      mrpInr: s.mrp_inr,
      priceInr: s.price_inr,
      wholesaleInr: s.wholesale_inr,
      warehouseStock: s.warehouse_stock,
      availableQty: s.available_qty,
      reservedQty: s.reserved_qty,
      gigId: s.gig_id,
      villageIds: JSON.parse(s.village_ids || "[]"),
    });

    if (req.method === "GET" && (/\/pamphlets$/.test(urlPath) || /\/pamphlets\/feed$/.test(urlPath) || /\/feed$/.test(urlPath))) {
      const villageId = query.get("villageId");
      const gigId = query.get("gigId");
      const pamphlets = db.prepare(`SELECT * FROM pamphlets ORDER BY created_at DESC LIMIT 50`).all();
      let skus = db.prepare(`SELECT * FROM products ORDER BY name ASC`).all().map(hydrateSku);
      if (villageId) skus = skus.filter((s) => s.villageIds.includes(villageId));
      if (gigId) skus = skus.filter((s) => s.gigId === gigId);
      return [200, { success: true, pamphlets, items: skus, skus }];
    }

    if (req.method === "POST" && /\/pamphlets$/.test(urlPath)) {
      const id = body.id || `pam_${crypto.randomUUID().slice(0, 8)}`;
      db.prepare(
        `INSERT OR REPLACE INTO pamphlets (id, title, content, language, village_id, gig_id, supplier_id, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active')`,
      ).run(
        id,
        body.title || "Village Truck Pamphlet",
        body.content || "Live inventory broadcast",
        body.language || "en-IN",
        body.villageId || "vil_ongole_01",
        body.gigId || "AP27Z4821_20261207_0630",
        body.supplierId || "sup_ongole_01",
      );
      if (Array.isArray(body.skuAllocations)) {
        for (const alloc of body.skuAllocations) {
          db.prepare(`UPDATE products SET gig_id = ?, available_qty = ? WHERE sku_id = ?`).run(
            body.gigId || "AP27Z4821_20261207_0630",
            Number(alloc.qty ?? 20),
            alloc.skuId,
          );
        }
      }
      const pamphlet = db.prepare(`SELECT * FROM pamphlets WHERE id = ?`).get(id);
      recordOutbox(db, "pamphlet-service", "Pamphlet", id, "UPSERT", pamphlet, "Pamphlets");
      return [201, { success: true, pamphlet }];
    }

    if (req.method === "GET" && /\/products$/.test(urlPath)) {
      const skus = db.prepare(`SELECT * FROM products ORDER BY name ASC`).all().map(hydrateSku);
      return [200, { success: true, products: skus }];
    }

    if (req.method === "POST" && /\/products$/.test(urlPath)) {
      const skuId = body.skuId || `sku_${crypto.randomUUID().slice(0, 6)}`;
      const priceInr = Number(body.priceInr ?? 500);
      db.prepare(
        `INSERT OR REPLACE INTO products (
           sku_id, supplier_id, name, category, unit, hsn_code, gst_rate,
           mrp_inr, price_inr, wholesale_inr, warehouse_stock, available_qty, gig_id, village_ids
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        skuId,
        body.supplierId || "sup_ongole_01",
        body.name || "Rural Staple Pack",
        body.category || "Grains & Pulses",
        body.unit || "10 kg pack",
        body.hsnCode || "1006",
        Number(body.gstRate ?? 0),
        Number(body.mrpInr ?? Math.round(priceInr * 1.12)),
        priceInr,
        Number(body.wholesaleInr ?? Math.round(priceInr * 0.92)),
        Number(body.warehouseStock ?? 100),
        Number(body.availableQty ?? 25),
        body.gigId || "AP27Z4821_20261207_0630",
        JSON.stringify(body.villageIds || ["vil_ongole_01", "vil_ongole_02", "vil_ongole_03", "vil_kandukur_01"]),
      );
      const sku = hydrateSku(db.prepare(`SELECT * FROM products WHERE sku_id = ?`).get(skuId));
      recordOutbox(db, "pamphlet-service", "Product", skuId, "UPSERT", sku, "Pamphlets");
      return [201, { success: true, product: sku }];
    }

    if (req.method === "POST" && /\/products\/[^/]+\/stock$/.test(urlPath)) {
      const parts = urlPath.split("/");
      const skuId = parts[parts.length - 2];
      const existing = db.prepare(`SELECT * FROM products WHERE sku_id = ?`).get(skuId);
      if (!existing) return apiError(404, "NOT_FOUND", `SKU ${skuId} not found`);
      const mode = body.mode || "delta";
      const val = Number(body.value ?? 0);
      const nextAvail = mode === "set" ? Math.max(0, val) : Math.max(0, Number(existing.available_qty) + val);
      const nextWarehouse = mode === "set" ? Math.max(nextAvail, Number(existing.warehouse_stock)) : Math.max(0, Number(existing.warehouse_stock) + val);
      db.prepare(`UPDATE products SET available_qty = ?, warehouse_stock = ? WHERE sku_id = ?`).run(nextAvail, nextWarehouse, skuId);
      const sku = hydrateSku(db.prepare(`SELECT * FROM products WHERE sku_id = ?`).get(skuId));
      recordOutbox(db, "pamphlet-service", "Product", skuId, "UPDATE", sku, "Pamphlets");
      return [200, { success: true, product: sku }];
    }

    if (req.method === "POST" && /\/pamphlets\/reserve$/.test(urlPath)) {
      const items = Array.isArray(body.items) ? body.items : [];
      for (const item of items) {
        const skuId = item.skuId || item.productId;
        const qty = Number(item.qty ?? item.quantity ?? 1);
        const sku = db.prepare(`SELECT * FROM products WHERE sku_id = ?`).get(skuId);
        if (sku && Number(sku.available_qty) < qty) {
          return apiError(409, "INSUFFICIENT_STOCK", `Only ${sku.available_qty} units left on truck for ${sku.name}.`);
        }
      }
      for (const item of items) {
        const skuId = item.skuId || item.productId;
        const qty = Number(item.qty ?? item.quantity ?? 1);
        db.prepare(
          `UPDATE products
           SET available_qty = MAX(0, available_qty - ?),
               reserved_qty = reserved_qty + ?
           WHERE sku_id = ?`,
        ).run(qty, qty, skuId);
      }
      return [200, { success: true, reserved: true }];
    }

    if (req.method === "POST" && /\/pamphlets\/release$/.test(urlPath)) {
      const items = Array.isArray(body.items) ? body.items : [];
      for (const item of items) {
        const skuId = item.skuId || item.productId;
        const qty = Number(item.qty ?? item.quantity ?? 1);
        db.prepare(
          `UPDATE products
           SET available_qty = available_qty + ?,
               reserved_qty = MAX(0, reserved_qty - ?)
           WHERE sku_id = ?`,
        ).run(qty, qty, skuId);
      }
      return [200, { success: true, released: true }];
    }

    return null;
  },
};
