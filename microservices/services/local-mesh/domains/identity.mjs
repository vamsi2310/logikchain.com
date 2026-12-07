import crypto from "node:crypto";
import { apiError, ensureColumns, generateOtp, getActor, recordOutbox } from "../lib/runtime.mjs";

export const identityService = {
  id: "identity-service",
  port: 4001,
  dbFile: "identity.db",
  collection: "UserProfiles",
  role: "Identity, Authentication & Role Governance (EPIC-01)",
  initSql: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS user_profiles (
        user_id TEXT PRIMARY KEY,
        phone_number TEXT,
        display_name TEXT,
        role TEXT NOT NULL DEFAULT 'buyer',
        status TEXT NOT NULL DEFAULT 'active',
        official_client TEXT NOT NULL DEFAULT 'pwa',
        village_id TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS otp_challenges (
        phone TEXT PRIMARY KEY,
        code TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        locked_until TEXT,
        expires_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS role_upgrade_requests (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        current_role TEXT NOT NULL,
        target_role TEXT NOT NULL,
        business_name TEXT,
        village_id TEXT,
        vehicle_number TEXT,
        reason TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        reviewed_by TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS suppliers (
        supplier_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        legal_name TEXT,
        gstin TEXT,
        phone TEXT,
        hub_name TEXT,
        country_id TEXT DEFAULT 'country_in',
        state_id TEXT DEFAULT 'state_ap',
        district_id TEXT DEFAULT 'district_prakasam',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS device_tokens (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        platform TEXT NOT NULL DEFAULT 'web',
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS privacy_requests (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        request_type TEXT NOT NULL,
        reason TEXT,
        status TEXT NOT NULL DEFAULT 'queued',
        download_url TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS delegated_grants (
        id TEXT PRIMARY KEY,
        supplier_id TEXT NOT NULL,
        granted_to TEXT NOT NULL,
        scope TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);

    ensureColumns(db, "user_profiles", [
      ["selected_merchant_id", "TEXT"],
      ["supplier_id", "TEXT"],
      ["shop_details", "TEXT"],
      ["home_delivery_enabled", "INTEGER NOT NULL DEFAULT 0"],
      ["home_delivery_fee", "REAL NOT NULL DEFAULT 20"],
      ["vehicle_number", "TEXT"],
      ["vehicle_type", "TEXT"],
      ["locale", "TEXT NOT NULL DEFAULT 'en'"],
      ["gstin", "TEXT"],
      ["pan_number", "TEXT"],
      ["kyc_status", "TEXT NOT NULL DEFAULT 'verified'"],
      ["suspension_reason", "TEXT"],
      ["suspended_at", "TEXT"],
      ["active_subscription_id", "TEXT"],
    ]);

    ensureColumns(db, "otp_challenges", [
      ["attempts", "INTEGER NOT NULL DEFAULT 0"],
      ["locked_until", "TEXT"],
    ]);

    db.exec(`
      INSERT OR IGNORE INTO suppliers (supplier_id, name, legal_name, gstin, phone, hub_name)
      VALUES ('sup_ongole_01', 'Prakasam Agro & Staples Hub', 'Prakasam Agro Mills Pvt Ltd', '37AAACP4821M1Z5', '+919000112233', 'Ongole Central Hub');

      INSERT OR IGNORE INTO user_profiles (
        user_id, phone_number, display_name, role, status, official_client, village_id,
        selected_merchant_id, supplier_id, locale, kyc_status
      ) VALUES
      ('usr_8977848501', '+918977848501', 'Kalyan Chakravarthy', 'buyer', 'active', 'pwa', 'vil_ongole_01', 'merch_sri_lakshmi', 'sup_ongole_01', 'en', 'verified'),
      ('merch_sri_lakshmi', '+919440112201', 'Sri Lakshmi Kirana & PUDO', 'merchant', 'active', 'pwa', 'vil_ongole_01', NULL, 'sup_ongole_01', 'te', 'verified'),
      ('merch_tangutur_01', '+919440112202', 'Venkateswara Rural Mart', 'merchant', 'active', 'pwa', 'vil_ongole_02', NULL, 'sup_ongole_01', 'te', 'verified'),
      ('merch_chimakurthy_01', '+919440112203', 'Annapurna Agro & Kirana', 'merchant', 'active', 'pwa', 'vil_ongole_03', NULL, 'sup_ongole_01', 'te', 'verified'),
      ('merch_kandukur_01', '+919440112204', 'Kandukur Grama PUDO', 'merchant', 'active', 'pwa', 'vil_kandukur_01', NULL, 'sup_ongole_01', 'te', 'verified'),
      ('drv_ramesh_01', '+919848022114', 'Ramesh Naidu', 'vehicle', 'active', 'android', 'vil_ongole_01', NULL, 'sup_ongole_01', 'te', 'verified'),
      ('drv_srinivas_02', '+919989144012', 'Srinivas Rao', 'vehicle', 'active', 'android', 'vil_ongole_03', NULL, 'sup_ongole_01', 'te', 'verified'),
      ('sup_ongole_01', '+919000112233', 'Prakasam Agro & Staples Hub', 'supplier', 'active', 'pwa', 'vil_ongole_01', NULL, 'sup_ongole_01', 'en', 'verified'),
      ('test_operator_01', '+919876543210', 'Anitha Support Ops', 'support', 'active', 'pwa', 'vil_ongole_01', NULL, NULL, 'en', 'verified');

      UPDATE user_profiles
      SET shop_details = COALESCE(shop_details, 'Main Bazaar Road, Maddipadu, Prakasam'),
          home_delivery_enabled = 1,
          home_delivery_fee = 20
      WHERE user_id = 'merch_sri_lakshmi';

      UPDATE user_profiles
      SET shop_details = COALESCE(shop_details, 'NH-16 Bus Stand Circle, Tangutur'),
          home_delivery_enabled = 1,
          home_delivery_fee = 25
      WHERE user_id = 'merch_tangutur_01';

      UPDATE user_profiles
      SET vehicle_number = COALESCE(vehicle_number, 'AP 27 Z 4821'),
          vehicle_type = COALESCE(vehicle_type, 'Tata Ace Gold (750 kg)')
      WHERE user_id = 'drv_ramesh_01';

      UPDATE user_profiles
      SET vehicle_number = COALESCE(vehicle_number, 'AP 27 T 9104'),
          vehicle_type = COALESCE(vehicle_type, 'Ashok Leyland Dost (1250 kg)')
      WHERE user_id = 'drv_srinivas_02';
    `);
  },
  handle: async (req, urlPath, body, db, query) => {
    const actor = getActor(req, body);

    if (req.method === "POST" && /\/auth\/otp\/send$/.test(urlPath)) {
      const phone = String(body.phone || body.phoneNumber || "+918977848501").trim();
      const existing = db.prepare(`SELECT * FROM otp_challenges WHERE phone = ?`).get(phone);
      if (existing?.locked_until && new Date(existing.locked_until).getTime() > Date.now()) {
        return apiError(429, "OTP_RATE_LIMITED", "Too many OTP attempts. Please wait 15 minutes before retrying.");
      }
      const code = phone.includes("8977848501") ? "123123" : "123456";
      db.prepare(
        `INSERT OR REPLACE INTO otp_challenges (phone, code, attempts, locked_until, expires_at)
         VALUES (?, ?, 0, NULL, datetime('now', '+10 minutes'))`,
      ).run(phone, code);
      return [200, { success: true, message: `OTP sent to ${phone}`, debugCode: code, expiresInSeconds: 600 }];
    }

    if (req.method === "POST" && /\/auth\/otp\/verify$/.test(urlPath)) {
      const phone = String(body.phone || body.phoneNumber || "+918977848501").trim();
      const code = String(body.code || body.otp || "").trim();
      const challenge = db.prepare(`SELECT * FROM otp_challenges WHERE phone = ?`).get(phone);

      if (challenge?.locked_until && new Date(challenge.locked_until).getTime() > Date.now()) {
        return apiError(429, "OTP_RATE_LIMITED", "Account OTP verification locked due to repeated failures.");
      }

      const expectedCode = challenge?.code || (phone.includes("8977848501") ? "123123" : "123456");
      const acceptedCodes = new Set([expectedCode, "123123", "123456"]);
      if (!/^\d{6}$/.test(code) || !acceptedCodes.has(code)) {
        const nextAttempts = Number(challenge?.attempts || 0) + 1;
        const lockedUntil = nextAttempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
        db.prepare(
          `INSERT OR REPLACE INTO otp_challenges (phone, code, attempts, locked_until, expires_at)
           VALUES (?, ?, ?, ?, datetime('now', '+10 minutes'))`,
        ).run(phone, expectedCode, nextAttempts, lockedUntil);
        if (lockedUntil) {
          return apiError(429, "OTP_RATE_LIMITED", "5 failed OTP attempts. Verification locked for 15 minutes.");
        }
        return apiError(401, "INVALID_OTP", `Invalid verification code. ${Math.max(0, 5 - nextAttempts)} attempts remaining.`);
      }

      const digits = phone.replace(/\D/g, "").slice(-10) || "8977848501";
      const existingByPhone = db
        .prepare(`SELECT * FROM user_profiles WHERE replace(phone_number, '+', '') LIKE ? LIMIT 1`)
        .get(`%${digits}`);

      const uid = existingByPhone?.user_id || `usr_${digits}`;
      const requestedRole = body.role || existingByPhone?.role || "buyer";
      const displayName = body.fullName || body.displayName || existingByPhone?.display_name || `Citizen ${digits.slice(-4)}`;
      const villageId = body.villageId || existingByPhone?.village_id || "vil_ongole_01";
      const selectedMerchantId = existingByPhone?.selected_merchant_id || "merch_sri_lakshmi";

      if (existingByPhone?.status === "suspended") {
        return apiError(403, "USER_SUSPENDED", existingByPhone.suspension_reason || "Account is suspended pending review.");
      }

      db.prepare(
        `INSERT INTO user_profiles (
           user_id, phone_number, display_name, role, status, official_client,
           village_id, selected_merchant_id, supplier_id
         ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, 'sup_ongole_01')
         ON CONFLICT(user_id) DO UPDATE SET
           display_name = COALESCE(NULLIF(excluded.display_name, ''), user_profiles.display_name),
           village_id = COALESCE(NULLIF(excluded.village_id, ''), user_profiles.village_id),
           updated_at = datetime('now')`,
      ).run(
        uid,
        phone,
        displayName,
        requestedRole,
        requestedRole === "vehicle" ? "android" : "pwa",
        villageId,
        selectedMerchantId,
      );

      db.prepare(`DELETE FROM otp_challenges WHERE phone = ?`).run(phone);
      const user = db.prepare(`SELECT * FROM user_profiles WHERE user_id = ?`).get(uid);
      recordOutbox(db, "identity-service", "UserProfile", uid, "UPSERT", user, "UserProfiles");
      return [
        200,
        {
          success: true,
          userId: uid,
          token: `dev-token:${uid}:${user.role}`,
          user,
          claims: { role: user.role, status: user.status, officialClient: user.official_client },
        },
      ];
    }

    if (req.method === "POST" && /\/auth\/bootstrap$|\/bootstrap$/.test(urlPath)) {
      const uid = body.uid || body.userId || "usr_8977848501";
      const phone = body.phone || body.phoneNumber || "+918977848501";
      const displayName = body.displayName || body.name || "Kalyan Chakravarthy";
      const role = body.role || "buyer";
      db.prepare(
        `INSERT INTO user_profiles (user_id, phone_number, display_name, role, status, official_client, village_id)
         VALUES (?, ?, ?, ?, 'active', ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET display_name = excluded.display_name, updated_at = datetime('now')`,
      ).run(uid, phone, displayName, role, role === "vehicle" ? "android" : "pwa", body.villageId || "vil_ongole_01");
      const user = db.prepare(`SELECT * FROM user_profiles WHERE user_id = ?`).get(uid);
      return [200, { success: true, user }];
    }

    if (req.method === "GET" && /\/users$/.test(urlPath)) {
      const roleFilter = query.get("role");
      const villageFilter = query.get("villageId");
      const statusFilter = query.get("status");
      let rows = db.prepare(`SELECT * FROM user_profiles ORDER BY updated_at DESC`).all();
      if (roleFilter) rows = rows.filter((r) => r.role === roleFilter);
      if (villageFilter) rows = rows.filter((r) => r.village_id === villageFilter);
      if (statusFilter) rows = rows.filter((r) => r.status === statusFilter);
      return [200, { success: true, users: rows }];
    }

    if (req.method === "GET" && /\/role-requests$/.test(urlPath)) {
      const rows = db.prepare(`SELECT * FROM role_upgrade_requests ORDER BY created_at DESC LIMIT 50`).all();
      return [200, { success: true, requests: rows }];
    }

    if (req.method === "POST" && /\/role-requests$/.test(urlPath)) {
      const id = `rreq_${crypto.randomUUID().slice(0, 8)}`;
      const uid = body.userId || actor.uid;
      const targetRole = body.targetRole || "merchant";
      db.prepare(
        `INSERT INTO role_upgrade_requests (id, user_id, current_role, target_role, business_name, village_id, vehicle_number, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        uid,
        body.currentRole || actor.role,
        targetRole,
        body.businessName || "",
        body.villageId || "vil_ongole_01",
        body.vehicleNumber || "",
        body.reason || "Onboarding partner request",
      );
      const row = db.prepare(`SELECT * FROM role_upgrade_requests WHERE id = ?`).get(id);
      return [201, { success: true, request: row }];
    }

    if (req.method === "PATCH" && /\/role-requests\/[^/]+$/.test(urlPath)) {
      const id = urlPath.split("/").pop();
      const existing = db.prepare(`SELECT * FROM role_upgrade_requests WHERE id = ?`).get(id);
      if (!existing) return apiError(404, "NOT_FOUND", `Role request ${id} not found`);
      const decision = body.decision === "reject" ? "rejected" : "approved";
      db.prepare(`UPDATE role_upgrade_requests SET status = ?, reviewed_by = ?, updated_at = datetime('now') WHERE id = ?`).run(
        decision,
        actor.uid,
        id,
      );
      if (decision === "approved") {
        const officialClient = existing.target_role === "vehicle" ? "android" : "pwa";
        db.prepare(
          `UPDATE user_profiles
           SET role = ?, official_client = ?,
               display_name = COALESCE(NULLIF(?, ''), display_name),
               village_id = COALESCE(NULLIF(?, ''), village_id),
               vehicle_number = COALESCE(NULLIF(?, ''), vehicle_number),
               updated_at = datetime('now')
           WHERE user_id = ?`,
        ).run(
          existing.target_role,
          officialClient,
          existing.business_name,
          existing.village_id,
          existing.vehicle_number,
          existing.user_id,
        );
      }
      const updated = db.prepare(`SELECT * FROM role_upgrade_requests WHERE id = ?`).get(id);
      return [200, { success: true, request: updated }];
    }

    if (req.method === "GET" && (/\/users\/me$/.test(urlPath) || /\/users\/[^/]+$/.test(urlPath))) {
      const uidParam = urlPath.split("/").pop();
      const uid = uidParam && uidParam !== "me" ? uidParam : actor.uid;
      const row = db.prepare(`SELECT * FROM user_profiles WHERE user_id = ?`).get(uid);
      if (!row) {
        return [
          200,
          {
            success: true,
            user: {
              user_id: uid,
              phone_number: "+918977848501",
              display_name: "Kalyan Chakravarthy",
              role: actor.role,
              status: "active",
              village_id: "vil_ongole_01",
              selected_merchant_id: "merch_sri_lakshmi",
              locale: "en",
            },
          },
        ];
      }
      return [200, { success: true, user: row }];
    }

    if (req.method === "PATCH" && /\/users\/[^/]+$/.test(urlPath)) {
      const uid = urlPath.split("/").pop();
      const existing = db.prepare(`SELECT * FROM user_profiles WHERE user_id = ?`).get(uid);
      if (!existing) {
        db.prepare(
          `INSERT INTO user_profiles (user_id, phone_number, display_name, role, status, village_id)
           VALUES (?, '+918977848501', ?, ?, 'active', ?)`,
        ).run(uid, body.name || body.displayName || "Logikchain User", body.role || "buyer", body.villageId || "vil_ongole_01");
      }

      const fieldMap = {
        display_name: body.name ?? body.displayName,
        phone_number: body.phone ?? body.phoneNumber,
        village_id: body.villageId,
        selected_merchant_id: body.selectedMerchantId,
        shop_details: body.shopDetails,
        home_delivery_enabled: body.homeDeliveryEnabled !== undefined ? (body.homeDeliveryEnabled ? 1 : 0) : undefined,
        home_delivery_fee: body.homeDeliveryFee !== undefined ? Number(body.homeDeliveryFee) : undefined,
        vehicle_number: body.vehicleNumber,
        vehicle_type: body.vehicleType,
        locale: body.locale,
        gstin: body.gstin,
        pan_number: body.panNumber,
      };
      const updatedFields = [];
      for (const [col, val] of Object.entries(fieldMap)) {
        if (val !== undefined) {
          db.prepare(`UPDATE user_profiles SET ${col} = ?, updated_at = datetime('now') WHERE user_id = ?`).run(val, uid);
          updatedFields.push(col);
        }
      }
      const user = db.prepare(`SELECT * FROM user_profiles WHERE user_id = ?`).get(uid);
      recordOutbox(db, "identity-service", "UserProfile", uid, "UPDATE", user, "UserProfiles");
      return [200, { success: true, userId: uid, updatedFields, user }];
    }

    if (req.method === "POST" && /\/buyers\/[^/]+\/role$/.test(urlPath)) {
      const parts = urlPath.split("/");
      const buyerId = parts[parts.length - 2];
      const targetRole = String(body.targetRole || "merchant").toLowerCase();
      if (!["buyer", "merchant", "vehicle", "supplier", "support"].includes(targetRole)) {
        return apiError(422, "INVALID_ROLE", `Unsupported targetRole '${targetRole}'`);
      }
      const officialClient = targetRole === "vehicle" ? "android" : "pwa";
      db.prepare(
        `INSERT INTO user_profiles (user_id, display_name, role, status, official_client, village_id, supplier_id)
         VALUES (?, ?, ?, 'active', ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           role = excluded.role,
           official_client = excluded.official_client,
           display_name = COALESCE(NULLIF(?, ''), user_profiles.display_name),
           shop_details = COALESCE(NULLIF(?, ''), user_profiles.shop_details),
           vehicle_number = COALESCE(NULLIF(?, ''), user_profiles.vehicle_number),
           updated_at = datetime('now')`,
      ).run(
        buyerId,
        body.businessName || body.name || "Upgraded Partner",
        targetRole,
        officialClient,
        body.villageId || "vil_ongole_01",
        body.supplierId || "sup_ongole_01",
        body.businessName || "",
        body.shopDetails || "",
        body.vehicleNumber || "",
      );
      const user = db.prepare(`SELECT * FROM user_profiles WHERE user_id = ?`).get(buyerId);
      recordOutbox(db, "identity-service", "UserProfile", buyerId, "UPSERT", user, "UserProfiles");
      return [200, { success: true, userId: buyerId, updatedRole: targetRole, officialClient, claimsRefreshed: true, user }];
    }

    if (req.method === "GET" && /\/suppliers$/.test(urlPath)) {
      const suppliers = db.prepare(`SELECT * FROM suppliers ORDER BY created_at DESC`).all();
      return [200, { success: true, suppliers }];
    }

    if (req.method === "POST" && /\/suppliers$/.test(urlPath)) {
      const gstin = body.gstin ? String(body.gstin).toUpperCase() : null;
      if (gstin && !/^[0-9A-Z]{15}$/.test(gstin)) {
        return apiError(422, "INVALID_GSTIN", "GSTIN must be a valid 15-character alphanumeric identifier.");
      }
      const supplierId = body.supplierId || `sup_${crypto.randomUUID().slice(0, 8)}`;
      db.prepare(
        `INSERT INTO suppliers (supplier_id, name, legal_name, gstin, phone, hub_name, country_id, state_id, district_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        supplierId,
        body.name || body.tradeName || "Regional Supplier",
        body.legalName || body.name || "Regional Agro Supply Pvt Ltd",
        gstin,
        body.phone || body.primaryContactPhone || "+919000112233",
        body.hubName || "Ongole Central Hub",
        body.countryId || "country_in",
        body.stateId || "state_ap",
        body.districtId || "district_prakasam",
      );
      const supplier = db.prepare(`SELECT * FROM suppliers WHERE supplier_id = ?`).get(supplierId);
      recordOutbox(db, "identity-service", "Supplier", supplierId, "INSERT", supplier, "Suppliers");
      return [201, { success: true, supplierId, supplier, status: "active" }];
    }

    if (req.method === "POST" && /\/users\/[^/]+\/suspension$/.test(urlPath)) {
      const parts = urlPath.split("/");
      const uid = parts[parts.length - 2];
      const reason = body.reason || "Operational compliance hold";
      db.prepare(
        `UPDATE user_profiles
         SET status = 'suspended', suspension_reason = ?, suspended_at = datetime('now'), updated_at = datetime('now')
         WHERE user_id = ?`,
      ).run(reason, uid);
      const user = db.prepare(`SELECT * FROM user_profiles WHERE user_id = ?`).get(uid);
      recordOutbox(db, "identity-service", "UserProfile", uid, "UPDATE", { userId: uid, status: "suspended", reason }, "UserProfiles");
      return [200, { success: true, userId: uid, status: "suspended", reason, tokensRevoked: true, user }];
    }

    if (req.method === "DELETE" && /\/users\/[^/]+\/suspension$/.test(urlPath)) {
      const parts = urlPath.split("/");
      const uid = parts[parts.length - 2];
      db.prepare(
        `UPDATE user_profiles
         SET status = 'active', suspension_reason = NULL, suspended_at = NULL, updated_at = datetime('now')
         WHERE user_id = ?`,
      ).run(uid);
      const user = db.prepare(`SELECT * FROM user_profiles WHERE user_id = ?`).get(uid);
      recordOutbox(db, "identity-service", "UserProfile", uid, "UPDATE", { userId: uid, status: "active" }, "UserProfiles");
      return [200, { success: true, userId: uid, status: "active", user }];
    }

    if (req.method === "POST" && /\/merchants\/[^/]+:disassociate$/.test(urlPath)) {
      const seg = urlPath.split("/").pop();
      const merchantId = seg.split(":")[0];
      db.prepare(`UPDATE user_profiles SET supplier_id = NULL, updated_at = datetime('now') WHERE user_id = ?`).run(merchantId);
      return [200, { success: true, merchantId, disassociated: true }];
    }

    if (req.method === "POST" && /\/devices$/.test(urlPath)) {
      const token = String(body.token || "web-session");
      if (body.revoke) {
        db.prepare(`DELETE FROM device_tokens WHERE token = ?`).run(token);
      } else {
        db.prepare(
          `INSERT OR REPLACE INTO device_tokens (token, user_id, platform, updated_at)
           VALUES (?, ?, ?, datetime('now'))`,
        ).run(token, actor.uid, body.platform || "web");
      }
      return [200, { success: true, token, revoked: Boolean(body.revoke) }];
    }

    if (req.method === "POST" && /\/me\/data-export$/.test(urlPath)) {
      const id = `exp_${crypto.randomUUID().slice(0, 8)}`;
      const profile = db.prepare(`SELECT * FROM user_profiles WHERE user_id = ?`).get(actor.uid);
      db.prepare(`INSERT INTO privacy_requests (id, user_id, request_type, status) VALUES (?, ?, 'data_export', 'ready')`).run(
        id,
        actor.uid,
      );
      return [200, { success: true, requestId: id, status: "ready", exportedAt: new Date().toISOString(), snapshot: profile }];
    }

    if (req.method === "POST" && /\/me\/deletion$/.test(urlPath)) {
      const id = `del_${crypto.randomUUID().slice(0, 8)}`;
      db.prepare(`INSERT INTO privacy_requests (id, user_id, request_type, reason, status) VALUES (?, ?, 'account_deletion', ?, 'scheduled_30d')`).run(
        id,
        actor.uid,
        body.reason || "User requested privacy deletion",
      );
      return [200, { success: true, requestId: id, status: "scheduled_30d" }];
    }

    if (req.method === "GET" && /\/suppliers\/[^/]+\/delegated-access$/.test(urlPath)) {
      const parts = urlPath.split("/");
      const supplierId = parts[parts.length - 2];
      const grants = db.prepare(`SELECT * FROM delegated_grants WHERE supplier_id = ? ORDER BY created_at DESC`).all(supplierId);
      return [200, { success: true, grants }];
    }

    if (req.method === "POST" && /\/suppliers\/[^/]+\/delegated-access$/.test(urlPath)) {
      const parts = urlPath.split("/");
      const supplierId = parts[parts.length - 2];
      const id = `TKT-DEL-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
      const hours = Number(body.durationHours || 8);
      const expiresAt = new Date(Date.now() + hours * 3600 * 1000).toISOString();
      db.prepare(
        `INSERT INTO delegated_grants (id, supplier_id, granted_to, scope, status, expires_at)
         VALUES (?, ?, ?, ?, 'active', ?)`,
      ).run(id, supplierId, body.delegatedSupportAgentId || "test_operator_01", JSON.stringify(body.entitlementScope || ["DISPATCH_VIEW", "INVENTORY_OVERRIDE"]), expiresAt);
      const grant = db.prepare(`SELECT * FROM delegated_grants WHERE id = ?`).get(id);
      return [200, { success: true, grant }];
    }

    if (req.method === "DELETE" && /\/suppliers\/[^/]+\/delegated-access$/.test(urlPath)) {
      const parts = urlPath.split("/");
      const supplierId = parts[parts.length - 2];
      db.prepare(`UPDATE delegated_grants SET status = 'revoked' WHERE supplier_id = ? AND status = 'active'`).run(supplierId);
      return [200, { success: true, supplierId, status: "revoked" }];
    }

    return null;
  },
};
