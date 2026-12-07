import crypto from "node:crypto";
import { apiError, ensureColumns, getActor, recordOutbox } from "../lib/runtime.mjs";

export const configService = {
  id: "config-service",
  port: 4010,
  dbFile: "config.db",
  collection: "Villages",
  role: "Platform Geo-Hierarchy & Config (EPIC-10)",
  initSql: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS countries (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        iso_code TEXT NOT NULL,
        mobile_prefix TEXT NOT NULL DEFAULT '+91',
        currency_code TEXT NOT NULL DEFAULT 'INR',
        currency_symbol TEXT NOT NULL DEFAULT '₹',
        timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
        status TEXT NOT NULL DEFAULT 'active'
      );
      CREATE TABLE IF NOT EXISTS states (
        id TEXT PRIMARY KEY,
        country_id TEXT NOT NULL,
        name TEXT NOT NULL,
        code TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active'
      );
      CREATE TABLE IF NOT EXISTS districts (
        id TEXT PRIMARY KEY,
        country_id TEXT NOT NULL,
        state_id TEXT NOT NULL,
        name TEXT NOT NULL,
        code TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active'
      );
      CREATE TABLE IF NOT EXISTS villages (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        pincode TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS village_requests (
        id TEXT PRIMARY KEY,
        requested_by TEXT NOT NULL,
        requester_role TEXT NOT NULL DEFAULT 'buyer',
        name TEXT NOT NULL,
        pincode TEXT NOT NULL,
        district TEXT NOT NULL,
        state TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending_support_review',
        rejection_reason TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS subscription_plans (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        target_role TEXT NOT NULL,
        description TEXT NOT NULL,
        monthly_price REAL NOT NULL DEFAULT 0,
        features TEXT NOT NULL,
        entitlements TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active'
      );
      CREATE TABLE IF NOT EXISTS plan_tariffs (
        id TEXT PRIMARY KEY,
        plan_id TEXT NOT NULL,
        billing_cycle TEXT NOT NULL DEFAULT 'monthly',
        list_price REAL NOT NULL,
        gst_rate REAL NOT NULL DEFAULT 18,
        status TEXT NOT NULL DEFAULT 'active'
      );
      CREATE TABLE IF NOT EXISTS subscriptions (
        id TEXT PRIMARY KEY,
        subscriber_id TEXT NOT NULL,
        plan_id TEXT NOT NULL,
        tariff_id TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        grace_until TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS tax_profiles (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        hsn_prefix TEXT NOT NULL,
        gst_rate REAL NOT NULL,
        cgst_rate REAL NOT NULL,
        sgst_rate REAL NOT NULL,
        status TEXT NOT NULL DEFAULT 'active'
      );
      CREATE TABLE IF NOT EXISTS tds_configurations (
        id TEXT PRIMARY KEY,
        section TEXT NOT NULL,
        description TEXT NOT NULL,
        rate_with_pan REAL NOT NULL,
        rate_without_pan REAL NOT NULL,
        threshold_inr REAL NOT NULL DEFAULT 30000,
        status TEXT NOT NULL DEFAULT 'active'
      );
    `);

    ensureColumns(db, "villages", [
      ["district", "TEXT NOT NULL DEFAULT 'Prakasam'"],
      ["state", "TEXT NOT NULL DEFAULT 'Andhra Pradesh'"],
      ["hub_id", "TEXT NOT NULL DEFAULT 'hub_ongole_central'"],
      ["district_id", "TEXT NOT NULL DEFAULT 'district_prakasam'"],
      ["state_id", "TEXT NOT NULL DEFAULT 'state_ap'"],
      ["country_id", "TEXT NOT NULL DEFAULT 'country_in'"],
      ["active_merchants", "INTEGER NOT NULL DEFAULT 1"],
      ["status", "TEXT NOT NULL DEFAULT 'active'"],
    ]);

    db.exec(`
      INSERT OR IGNORE INTO countries (id, name, iso_code) VALUES ('country_in', 'India', 'IN');
      INSERT OR IGNORE INTO states (id, country_id, name, code) VALUES ('state_ap', 'country_in', 'Andhra Pradesh', 'AP');
      INSERT OR IGNORE INTO districts (id, country_id, state_id, name, code) VALUES ('district_prakasam', 'country_in', 'state_ap', 'Prakasam', 'PRA');

      INSERT OR IGNORE INTO villages (id, name, pincode, district, state, hub_id, active_merchants, status) VALUES
        ('vil_ongole_01', 'Maddipadu', '523211', 'Prakasam', 'Andhra Pradesh', 'hub_ongole_central', 4, 'active'),
        ('vil_ongole_02', 'Tangutur', '523274', 'Prakasam', 'Andhra Pradesh', 'hub_ongole_central', 6, 'active'),
        ('vil_ongole_03', 'Chimakurthy', '523226', 'Prakasam', 'Andhra Pradesh', 'hub_ongole_central', 5, 'active'),
        ('vil_kandukur_01', 'Kandukur', '523105', 'Prakasam', 'Andhra Pradesh', 'hub_ongole_central', 3, 'active');

      INSERT OR IGNORE INTO village_requests (id, requested_by, requester_role, name, pincode, district, state, status)
      VALUES ('vreq_peridepi', 'usr_8977848501', 'buyer', 'Peridepi', '523273', 'Prakasam', 'Andhra Pradesh', 'pending_support_review');

      INSERT OR IGNORE INTO subscription_plans (id, name, target_role, description, monthly_price, features, entitlements, status) VALUES
        ('plan_starter_supplier', 'Supplier Starter', 'supplier', 'Entry plan for a single-hub supplier launching rural routes.', 999, '["1 hub","3 routes","20 gigs/month","10 merchants"]', '["finance.dashboard","finance.statements"]', 'active'),
        ('plan_growth_supplier', 'Supplier Growth', 'supplier', 'Multi-hub plan for expanding regional supplier networks.', 2999, '["5 hubs","20 routes","200 gigs/month","Delegated Support"]', '["finance.dashboard","finance.statements","finance.exports","delegated_support"]', 'active'),
        ('plan_enterprise_supplier', 'Supplier Enterprise', 'supplier', 'Unlimited operational caps with 3-way reconciliation and GST/TDS packs.', 7999, '["Unlimited hubs & routes","3-way reconciliation","Period close & TDS packs"]', '["finance.dashboard","finance.exports","finance.reconciliation","finance.period_close","delegated_support"]', 'active'),
        ('plan_basic_merchant', 'Merchant Basic', 'merchant', 'Entry plan for a village PUDO shop buying on trade credit.', 199, '["Credit ledger & dues","Bulk-order receipts","PUDO pickups"]', '["credit.ledger","orders.bulk"]', 'active'),
        ('plan_finance_merchant', 'Merchant Finance', 'merchant', 'For merchants managing seasonal harvest credit lines.', 499, '["Ageing & repayment schedule","CSV & PDF statements","Priority credit boost"]', '["credit.ledger","orders.bulk","finance.exports"]', 'active');

      INSERT OR IGNORE INTO plan_tariffs (id, plan_id, billing_cycle, list_price, gst_rate) VALUES
        ('tar_starter_m', 'plan_starter_supplier', 'monthly', 999, 18),
        ('tar_growth_m', 'plan_growth_supplier', 'monthly', 2999, 18),
        ('tar_ent_m', 'plan_enterprise_supplier', 'monthly', 7999, 18),
        ('tar_mer_basic_m', 'plan_basic_merchant', 'monthly', 199, 18),
        ('tar_mer_fin_m', 'plan_finance_merchant', 'monthly', 499, 18);

      INSERT OR IGNORE INTO subscriptions (id, subscriber_id, plan_id, tariff_id, status) VALUES
        ('sub_sup_ongole_01', 'sup_ongole_01', 'plan_growth_supplier', 'tar_growth_m', 'active'),
        ('sub_merch_sri_lakshmi', 'merch_sri_lakshmi', 'plan_basic_merchant', 'tar_mer_basic_m', 'active');

      INSERT OR IGNORE INTO tax_profiles (id, category, hsn_prefix, gst_rate, cgst_rate, sgst_rate) VALUES
        ('tax_grains', 'Unbranded Grains & Pulses', '1006', 0, 0, 0),
        ('tax_oils_dairy', 'Edible Oils, Pulses & Ghee', '1512', 5, 2.5, 2.5),
        ('tax_agri_inputs', 'Fertilizers & Crop Nutrition', '3105', 5, 2.5, 2.5),
        ('tax_platform_saas', 'Logistics & SaaS Services', '9965', 18, 9, 9);

      INSERT OR IGNORE INTO tds_configurations (id, section, description, rate_with_pan, rate_without_pan, threshold_inr) VALUES
        ('tds_194c', '194C', 'Fleet Transporter / Contractor Payouts', 1.0, 5.0, 30000),
        ('tds_194o', '194O', 'E-Commerce Supplier Gross Settlement', 1.0, 5.0, 500000);
    `);
  },
  handle: async (req, urlPath, body, db) => {
    const actor = getActor(req, body);

    if (req.method === "GET" && /\/hierarchy$/.test(urlPath)) {
      const countries = db.prepare(`SELECT * FROM countries WHERE status = 'active'`).all();
      const states = db.prepare(`SELECT * FROM states WHERE status = 'active'`).all();
      const districts = db.prepare(`SELECT * FROM districts WHERE status = 'active'`).all();
      const villages = db.prepare(`SELECT * FROM villages WHERE status = 'active' ORDER BY name ASC`).all();
      return [
        200,
        {
          success: true,
          state: "Andhra Pradesh",
          district: "Prakasam",
          countries,
          states,
          districts,
          villages,
        },
      ];
    }

    if (req.method === "GET" && /\/catalog$/.test(urlPath)) {
      const countries = db.prepare(`SELECT * FROM countries`).all();
      const states = db.prepare(`SELECT * FROM states`).all();
      const districts = db.prepare(`SELECT * FROM districts`).all();
      const villages = db.prepare(`SELECT * FROM villages ORDER BY name ASC`).all();
      const villageRequests = db.prepare(`SELECT * FROM village_requests ORDER BY created_at DESC`).all();
      const subscriptionPlans = db.prepare(`SELECT * FROM subscription_plans`).all().map((p) => ({
        ...p,
        features: JSON.parse(p.features || "[]"),
        entitlements: JSON.parse(p.entitlements || "[]"),
      }));
      const planTariffs = db.prepare(`SELECT * FROM plan_tariffs`).all();
      const taxProfiles = db.prepare(`SELECT * FROM tax_profiles`).all();
      const tdsConfigurations = db.prepare(`SELECT * FROM tds_configurations`).all();
      return [
        200,
        {
          success: true,
          countries,
          states,
          districts,
          villages,
          villageRequests,
          subscriptionPlans,
          planTariffs,
          taxProfiles,
          tdsConfigurations,
        },
      ];
    }

    if (req.method === "PUT" && /\/config\/villages\/[^/]+$/.test(urlPath)) {
      const id = urlPath.split("/").pop();
      db.prepare(
        `INSERT INTO villages (id, name, pincode, district, state, hub_id, active_merchants, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, pincode = excluded.pincode, status = excluded.status`,
      ).run(
        id,
        body.name || "New Village",
        body.pincode || "523001",
        body.district || "Prakasam",
        body.state || "Andhra Pradesh",
        body.hubId || "hub_ongole_central",
        Number(body.activeMerchants ?? 1),
        body.status || "active",
      );
      const village = db.prepare(`SELECT * FROM villages WHERE id = ?`).get(id);
      recordOutbox(db, "config-service", "Village", id, "UPSERT", village, "Villages");
      return [200, { success: true, village }];
    }

    if (req.method === "PUT" && /\/config\/(countries|states|districts)\/[^/]+$/.test(urlPath)) {
      const parts = urlPath.split("/");
      const col = parts[parts.length - 2];
      const id = parts[parts.length - 1];
      if (col === "countries") {
        db.prepare(`INSERT OR REPLACE INTO countries (id, name, iso_code, mobile_prefix, currency_code, currency_symbol, status) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
          id,
          body.name || "India",
          body.isoCode || "IN",
          body.mobilePrefix || "+91",
          body.currencyCode || "INR",
          body.currencySymbol || "₹",
          body.status || "active",
        );
      } else if (col === "states") {
        db.prepare(`INSERT OR REPLACE INTO states (id, country_id, name, code, status) VALUES (?, ?, ?, ?, ?)`).run(
          id,
          body.countryId || "country_in",
          body.name || "Andhra Pradesh",
          body.code || "AP",
          body.status || "active",
        );
      } else {
        db.prepare(`INSERT OR REPLACE INTO districts (id, country_id, state_id, name, code, status) VALUES (?, ?, ?, ?, ?, ?)`).run(
          id,
          body.countryId || "country_in",
          body.stateId || "state_ap",
          body.name || "Prakasam",
          body.code || "PRA",
          body.status || "active",
        );
      }
      return [200, { success: true, id, collection: col }];
    }

    if (req.method === "GET" && /\/config\/village-requests$/.test(urlPath)) {
      const requests = db.prepare(`SELECT * FROM village_requests ORDER BY created_at DESC`).all();
      return [200, { success: true, requests }];
    }

    if (req.method === "POST" && /\/config\/village-requests$/.test(urlPath)) {
      const id = `vreq_${crypto.randomUUID().slice(0, 8)}`;
      db.prepare(
        `INSERT INTO village_requests (id, requested_by, requester_role, name, pincode, district, state, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending_support_review')`,
      ).run(
        id,
        actor.uid,
        actor.role,
        body.name || "New Village",
        body.pincode || "523273",
        body.district || "Prakasam",
        body.state || "Andhra Pradesh",
      );
      const request = db.prepare(`SELECT * FROM village_requests WHERE id = ?`).get(id);
      return [201, { success: true, request }];
    }

    if (req.method === "POST" && /\/config\/village-requests\/[^/]+:approve$/.test(urlPath)) {
      const seg = urlPath.split("/").pop();
      const id = seg.split(":")[0];
      const vreq = db.prepare(`SELECT * FROM village_requests WHERE id = ?`).get(id);
      if (!vreq) return apiError(404, "NOT_FOUND", `Village request ${id} not found`);
      const villageId = `vil_${vreq.name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
      db.prepare(`UPDATE village_requests SET status = 'approved' WHERE id = ?`).run(id);
      db.prepare(
        `INSERT OR REPLACE INTO villages (id, name, pincode, district, state, hub_id, active_merchants, status)
         VALUES (?, ?, ?, ?, ?, 'hub_ongole_central', 1, 'active')`,
      ).run(villageId, vreq.name, vreq.pincode, vreq.district, vreq.state);
      const village = db.prepare(`SELECT * FROM villages WHERE id = ?`).get(villageId);
      recordOutbox(db, "config-service", "Village", villageId, "INSERT", village, "Villages");
      return [200, { success: true, requestId: id, village }];
    }

    if (req.method === "POST" && /\/config\/village-requests\/[^/]+:reject$/.test(urlPath)) {
      const seg = urlPath.split("/").pop();
      const id = seg.split(":")[0];
      db.prepare(`UPDATE village_requests SET status = 'rejected', rejection_reason = ? WHERE id = ?`).run(
        body.rejectionReason || "Out of current hub coverage radius",
        id,
      );
      return [200, { success: true, requestId: id, status: "rejected" }];
    }

    if (req.method === "PUT" && /\/config\/plans\/[^/]+$/.test(urlPath)) {
      const id = urlPath.split("/").pop();
      db.prepare(
        `INSERT OR REPLACE INTO subscription_plans (id, name, target_role, description, monthly_price, features, entitlements, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        body.name || "Custom Plan",
        body.targetRole || "supplier",
        body.description || "Custom regional logistics tier",
        Number(body.monthlyPrice ?? 1499),
        JSON.stringify(body.features || []),
        JSON.stringify(body.entitlements || ["finance.dashboard"]),
        body.status || "active",
      );
      return [200, { success: true, planId: id }];
    }

    if (req.method === "PUT" && /\/config\/tax-profiles\/[^/]+$/.test(urlPath)) {
      const id = urlPath.split("/").pop();
      const gst = Number(body.gstRate ?? body.defaultGstRate ?? 5);
      db.prepare(
        `INSERT OR REPLACE INTO tax_profiles (id, category, hsn_prefix, gst_rate, cgst_rate, sgst_rate, status)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, body.category || "Rural Staples", body.hsnPrefix || "1006", gst, gst / 2, gst / 2, body.status || "active");
      return [200, { success: true, taxProfileId: id }];
    }

    if (req.method === "PUT" && /\/config\/tds\/[^/]+$/.test(urlPath)) {
      const id = urlPath.split("/").pop();
      db.prepare(
        `INSERT OR REPLACE INTO tds_configurations (id, section, description, rate_with_pan, rate_without_pan, threshold_inr, status)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        body.section || "194C",
        body.description || "Contractor Withholding",
        Number(body.rateWithPan ?? 1),
        Number(body.rateWithoutPan ?? 5),
        Number(body.thresholdInr ?? 30000),
        body.status || "active",
      );
      return [200, { success: true, configId: id }];
    }

    if (req.method === "GET" && /\/entitlements$/.test(urlPath)) {
      const subId = actor.role === "merchant" ? "merch_sri_lakshmi" : "sup_ongole_01";
      const sub = db.prepare(`SELECT * FROM subscriptions WHERE subscriber_id = ? AND status = 'active' ORDER BY updated_at DESC LIMIT 1`).get(subId);
      const plan = sub ? db.prepare(`SELECT * FROM subscription_plans WHERE id = ?`).get(sub.plan_id) : null;
      return [
        200,
        {
          success: true,
          subscription: sub,
          plan: plan ? { ...plan, features: JSON.parse(plan.features || "[]"), entitlements: JSON.parse(plan.entitlements || "[]") } : null,
        },
      ];
    }

    if (req.method === "GET" && /\/subscriptions$/.test(urlPath)) {
      const rows = db.prepare(`SELECT * FROM subscriptions ORDER BY updated_at DESC`).all();
      return [200, { success: true, subscriptions: rows }];
    }

    if (req.method === "POST" && (/\/subscriptions:self$/.test(urlPath) || /\/subscriptions$/.test(urlPath))) {
      const subscriberId = body.subscriberId || (actor.role === "merchant" ? "merch_sri_lakshmi" : "sup_ongole_01");
      const planId = body.planId || "plan_growth_supplier";
      const plan = db.prepare(`SELECT * FROM subscription_plans WHERE id = ?`).get(planId);
      if (!plan) return apiError(404, "PLAN_NOT_FOUND", `Subscription plan ${planId} not found`);
      const id = `sub_${subscriberId}`;
      db.prepare(
        `INSERT OR REPLACE INTO subscriptions (id, subscriber_id, plan_id, tariff_id, status, updated_at)
         VALUES (?, ?, ?, ?, 'active', datetime('now'))`,
      ).run(id, subscriberId, planId, body.tariffId || "tar_growth_m");
      const sub = db.prepare(`SELECT * FROM subscriptions WHERE id = ?`).get(id);
      recordOutbox(db, "config-service", "Subscription", id, "UPSERT", sub, "Subscriptions");
      return [200, { success: true, subscription: sub, plan }];
    }

    if (req.method === "PATCH" && /\/subscriptions\/[^/]+\/plan$/.test(urlPath)) {
      const parts = urlPath.split("/");
      const subId = parts[parts.length - 2];
      db.prepare(`UPDATE subscriptions SET plan_id = ?, tariff_id = COALESCE(?, tariff_id), updated_at = datetime('now') WHERE id = ?`).run(
        body.planId,
        body.tariffId || null,
        subId,
      );
      const sub = db.prepare(`SELECT * FROM subscriptions WHERE id = ?`).get(subId);
      return [200, { success: true, subscription: sub }];
    }

    if (req.method === "POST" && /\/subscriptions\/[^/]+:cancel$/.test(urlPath)) {
      const seg = urlPath.split("/").pop();
      const subId = seg.split(":")[0];
      db.prepare(`UPDATE subscriptions SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?`).run(subId);
      return [200, { success: true, subscriptionId: subId, status: "cancelled" }];
    }

    return null;
  },
};
