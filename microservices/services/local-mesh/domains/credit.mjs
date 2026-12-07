import crypto from "node:crypto";
import { apiError, ensureColumns, getActor, recordOutbox, round2 } from "../lib/runtime.mjs";

export const creditService = {
  id: "credit-service",
  port: 4008,
  dbFile: "credit.db",
  collection: "CreditProfiles",
  role: "Merchant Working Capital Credit (EPIC-08)",
  initSql: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS credit_lines (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        score INTEGER NOT NULL,
        credit_limit REAL NOT NULL,
        available_balance REAL NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS credit_holds (
        hold_id TEXT PRIMARY KEY,
        merchant_id TEXT NOT NULL,
        supplier_id TEXT NOT NULL,
        order_id TEXT NOT NULL,
        amount REAL NOT NULL,
        status TEXT NOT NULL DEFAULT 'PENDING',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        committed_at TEXT
      );
      CREATE TABLE IF NOT EXISTS credit_repayments (
        id TEXT PRIMARY KEY,
        merchant_id TEXT NOT NULL,
        supplier_id TEXT NOT NULL,
        amount REAL NOT NULL,
        channel TEXT NOT NULL,
        reference_id TEXT,
        notes TEXT,
        status TEXT NOT NULL DEFAULT 'CONFIRMED',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS credit_increase_requests (
        id TEXT PRIMARY KEY,
        merchant_id TEXT NOT NULL,
        supplier_id TEXT NOT NULL,
        current_limit REAL NOT NULL,
        requested_limit REAL NOT NULL,
        reason TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        approved_amount REAL,
        reviewed_by TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS credit_agreements (
        id TEXT PRIMARY KEY,
        merchant_id TEXT NOT NULL,
        supplier_id TEXT NOT NULL,
        terms_version TEXT NOT NULL,
        cycle_days INTEGER NOT NULL DEFAULT 14,
        interest_rate_pct REAL NOT NULL DEFAULT 1.5,
        accepted_by TEXT NOT NULL,
        accepted_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS credit_relief_plans (
        id TEXT PRIMARY KEY,
        merchant_id TEXT NOT NULL,
        supplier_id TEXT NOT NULL,
        relief_type TEXT NOT NULL,
        extended_days INTEGER NOT NULL DEFAULT 14,
        waived_penalties REAL NOT NULL DEFAULT 0,
        notes TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);

    ensureColumns(db, "credit_lines", [
      ["supplier_id", "TEXT NOT NULL DEFAULT 'sup_ongole_01'"],
      ["shop_name", "TEXT"],
      ["utilized_credit", "REAL NOT NULL DEFAULT 0"],
      ["pending_holds", "REAL NOT NULL DEFAULT 0"],
      ["overdue_amount", "REAL NOT NULL DEFAULT 0"],
      ["risk_tier", "TEXT NOT NULL DEFAULT 'LOW'"],
      ["terms_cycle_days", "INTEGER NOT NULL DEFAULT 14"],
      ["next_due_date", "TEXT DEFAULT '2026-12-14'"],
      ["updated_at", "TEXT"],
    ]);

    db.exec(`
      INSERT OR IGNORE INTO credit_lines (
        id, user_id, supplier_id, shop_name, score, credit_limit, utilized_credit, pending_holds,
        available_balance, overdue_amount, risk_tier, terms_cycle_days, next_due_date, status
      ) VALUES
        ('crd_merch_sri_lakshmi', 'merch_sri_lakshmi', 'sup_ongole_01', 'Sri Lakshmi Kirana & PUDO (Maddipadu)', 785, 75000, 28400, 0, 46600, 0, 'LOW', 14, '2026-12-14', 'ACTIVE'),
        ('crd_merch_tangutur_01', 'merch_tangutur_01', 'sup_ongole_01', 'Venkateswara Rural Mart (Tangutur)', 740, 60000, 14200, 0, 45800, 0, 'LOW', 14, '2026-12-18', 'ACTIVE'),
        ('crd_merch_chimakurthy_01', 'merch_chimakurthy_01', 'sup_ongole_01', 'Annapurna Agro & Kirana (Chimakurthy)', 690, 40000, 11500, 0, 28500, 2500, 'MEDIUM', 14, '2026-12-09', 'ACTIVE'),
        ('crd_merch_kandukur_01', 'merch_kandukur_01', 'sup_ongole_01', 'Kandukur Grama PUDO (Kandukur)', 720, 50000, 8000, 0, 42000, 0, 'LOW', 14, '2026-12-20', 'ACTIVE');

      INSERT OR IGNORE INTO credit_agreements (id, merchant_id, supplier_id, terms_version, cycle_days, interest_rate_pct, accepted_by)
      VALUES ('agr_merch_sri_lakshmi', 'merch_sri_lakshmi', 'sup_ongole_01', 'v2.1', 14, 1.5, 'merch_sri_lakshmi');

      INSERT OR IGNORE INTO credit_repayments (id, merchant_id, supplier_id, amount, channel, reference_id, notes)
      VALUES ('rep_seed_01', 'merch_sri_lakshmi', 'sup_ongole_01', 12000, 'UPI', 'UPI_REF_99012834', 'Weekly cycle settlement');

      INSERT OR IGNORE INTO credit_increase_requests (id, merchant_id, supplier_id, current_limit, requested_limit, reason, status)
      VALUES ('creq_tangutur_01', 'merch_tangutur_01', 'sup_ongole_01', 60000, 90000, 'Rabi harvest season bulk seed & pulse demand surge', 'pending');
    `);
  },
  handle: async (req, urlPath, body, db) => {
    const actor = getActor(req, body);

    const getOrCreateProfile = (merchantId, supplierId = "sup_ongole_01") => {
      const id = `crd_${merchantId}`;
      let row = db.prepare(`SELECT * FROM credit_lines WHERE user_id = ?`).get(merchantId);
      if (!row) {
        db.prepare(
          `INSERT INTO credit_lines (id, user_id, supplier_id, shop_name, score, credit_limit, utilized_credit, pending_holds, available_balance, status)
           VALUES (?, ?, ?, ?, 730, 50000, 0, 0, 50000, 'ACTIVE')`,
        ).run(id, merchantId, supplierId, merchantId);
        row = db.prepare(`SELECT * FROM credit_lines WHERE user_id = ?`).get(merchantId);
      }
      return row;
    };

    const recalcAvailable = (merchantId) => {
      const p = db.prepare(`SELECT * FROM credit_lines WHERE user_id = ?`).get(merchantId);
      if (!p) return null;
      const avail = Math.max(0, round2(Number(p.credit_limit) - Number(p.utilized_credit) - Number(p.pending_holds)));
      db.prepare(`UPDATE credit_lines SET available_balance = ?, updated_at = datetime('now') WHERE user_id = ?`).run(avail, merchantId);
      return db.prepare(`SELECT * FROM credit_lines WHERE user_id = ?`).get(merchantId);
    };

    if (req.method === "GET" && /\/credit\/profiles$/.test(urlPath)) {
      const profiles = db.prepare(`SELECT * FROM credit_lines ORDER BY credit_limit DESC`).all();
      const increaseRequests = db.prepare(`SELECT * FROM credit_increase_requests ORDER BY created_at DESC`).all();
      return [200, { success: true, profiles, increaseRequests }];
    }

    if (req.method === "POST" && /\/credit\/score$/.test(urlPath)) {
      const userId = body.merchantId || body.userId || "merch_sri_lakshmi";
      const existing = getOrCreateProfile(userId);
      const nextScore = Math.min(850, Math.max(620, Number(existing.score || 760) + 5));
      db.prepare(`UPDATE credit_lines SET score = ?, updated_at = datetime('now') WHERE user_id = ?`).run(nextScore, userId);
      const updated = recalcAvailable(userId);
      recordOutbox(db, "credit-service", "CreditProfile", updated.id, "UPSERT", updated, "CreditProfiles");
      return [200, { success: true, userId, score: updated.score, creditLimit: updated.credit_limit, availableBalance: updated.available_balance, status: updated.status, profile: updated }];
    }

    if (req.method === "POST" && /\/credit\/limits$/.test(urlPath) || (req.method === "PUT" && /\/credit-profiles\/[^/]+\/limit$/.test(urlPath))) {
      const merchantId = urlPath.includes("/credit-profiles/") ? urlPath.split("/")[urlPath.split("/").length - 2] : (body.merchantId || "merch_sri_lakshmi");
      const supplierId = body.supplierId || "sup_ongole_01";
      const limit = round2(body.creditLimit ?? 50000);
      const id = `crd_${merchantId}`;
      db.prepare(
        `INSERT INTO credit_lines (id, user_id, supplier_id, shop_name, score, credit_limit, utilized_credit, pending_holds, available_balance, risk_tier, status)
         VALUES (?, ?, ?, ?, 760, ?, 0, 0, ?, ?, 'ACTIVE')
         ON CONFLICT(id) DO UPDATE SET credit_limit = excluded.credit_limit, risk_tier = excluded.risk_tier, updated_at = datetime('now')`,
      ).run(id, merchantId, supplierId, body.shopName || merchantId, limit, limit, body.riskTier || "LOW");
      const profile = recalcAvailable(merchantId);
      recordOutbox(db, "credit-service", "CreditProfile", id, "UPSERT", profile, "CreditProfiles");
      return [200, { success: true, profile }];
    }

    if (req.method === "POST" && /\/credit\/holds$/.test(urlPath)) {
      const merchantId = body.merchantId || "merch_sri_lakshmi";
      const supplierId = body.supplierId || "sup_ongole_01";
      const orderId = body.orderId || `ord_${Date.now()}`;
      const amount = round2(body.amount ?? 0);
      const profile = getOrCreateProfile(merchantId, supplierId);

      if (String(profile.status).toUpperCase() === "LOCKED" || String(profile.status).toUpperCase() === "DEFAULT_LOCKED") {
        return apiError(403, "CREDIT_LOCKED", "Merchant trade credit line is locked due to overdue default recovery.");
      }

      if (amount > Number(profile.available_balance)) {
        return apiError(
          402,
          "INSUFFICIENT_CREDIT_LIMIT",
          `Requested credit hold ₹${amount} exceeds available headroom ₹${profile.available_balance}.`,
        );
      }

      const holdId = `hold_${crypto.randomUUID().slice(0, 8)}`;
      db.prepare(
        `INSERT INTO credit_holds (hold_id, merchant_id, supplier_id, order_id, amount, status) VALUES (?, ?, ?, ?, ?, 'PENDING')`,
      ).run(holdId, merchantId, supplierId, orderId, amount);
      db.prepare(`UPDATE credit_lines SET pending_holds = pending_holds + ? WHERE user_id = ?`).run(amount, merchantId);
      const updatedProfile = recalcAvailable(merchantId);
      const hold = db.prepare(`SELECT * FROM credit_holds WHERE hold_id = ?`).get(holdId);
      recordOutbox(db, "credit-service", "CreditHold", holdId, "INSERT", hold, "CreditProfiles");
      return [201, { success: true, holdId, status: "PENDING", holdAmount: amount, hold, profile: updatedProfile }];
    }

    if (req.method === "POST" && /\/credit\/holds\/[^/]+\/commit$/.test(urlPath)) {
      const parts = urlPath.split("/");
      const holdId = parts[parts.length - 2];
      const hold = db.prepare(`SELECT * FROM credit_holds WHERE hold_id = ?`).get(holdId);
      if (!hold) return apiError(404, "NOT_FOUND", `Hold ${holdId} not found`);
      if (hold.status === "COMMITTED") return [200, { success: true, status: "COMMITTED", hold }];
      db.prepare(`UPDATE credit_holds SET status = 'COMMITTED', committed_at = datetime('now') WHERE hold_id = ?`).run(holdId);
      db.prepare(
        `UPDATE credit_lines
         SET pending_holds = MAX(0, pending_holds - ?),
             utilized_credit = utilized_credit + ?
         WHERE user_id = ?`,
      ).run(hold.amount, hold.amount, hold.merchant_id);
      const profile = recalcAvailable(hold.merchant_id);
      const updatedHold = db.prepare(`SELECT * FROM credit_holds WHERE hold_id = ?`).get(holdId);
      return [200, { success: true, status: "COMMITTED", hold: updatedHold, profile }];
    }

    if (req.method === "POST" && /\/credit\/holds\/[^/]+\/release$/.test(urlPath)) {
      const parts = urlPath.split("/");
      const holdId = parts[parts.length - 2];
      const hold = db.prepare(`SELECT * FROM credit_holds WHERE hold_id = ?`).get(holdId);
      if (!hold) return apiError(404, "NOT_FOUND", `Hold ${holdId} not found`);
      if (hold.status === "PENDING") {
        db.prepare(`UPDATE credit_holds SET status = 'RELEASED' WHERE hold_id = ?`).run(holdId);
        db.prepare(`UPDATE credit_lines SET pending_holds = MAX(0, pending_holds - ?) WHERE user_id = ?`).run(hold.amount, hold.merchant_id);
      }
      const profile = recalcAvailable(hold.merchant_id);
      return [200, { success: true, status: "RELEASED", profile }];
    }

    if (req.method === "POST" && (/\/credit\/repayments\/confirm$/.test(urlPath) || /\/credit-repayments$/.test(urlPath))) {
      const merchantId = body.merchantId || "merch_sri_lakshmi";
      const supplierId = body.supplierId || "sup_ongole_01";
      const amount = round2(body.amount ?? 0);
      if (amount <= 0) return apiError(422, "INVALID_AMOUNT", "Repayment amount must be positive.");

      const existing = getOrCreateProfile(merchantId, supplierId);
      const applied = Math.min(amount, Number(existing.utilized_credit) + Number(existing.overdue_amount));
      const repId = `rep_${crypto.randomUUID().slice(0, 8)}`;
      db.prepare(
        `INSERT INTO credit_repayments (id, merchant_id, supplier_id, amount, channel, reference_id, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        repId,
        merchantId,
        supplierId,
        amount,
        body.repaymentChannel || body.channel || "UPI",
        body.referenceId || `REF-${Date.now()}`,
        body.notes || "Merchant credit repayment",
      );

      db.prepare(
        `UPDATE credit_lines
         SET utilized_credit = MAX(0, utilized_credit - ?),
             overdue_amount = MAX(0, overdue_amount - ?)
         WHERE user_id = ?`,
      ).run(applied, Math.min(amount, Number(existing.overdue_amount || 0)), merchantId);

      const profile = recalcAvailable(merchantId);
      const repayment = db.prepare(`SELECT * FROM credit_repayments WHERE id = ?`).get(repId);
      recordOutbox(db, "credit-service", "CreditRepayment", repId, "INSERT", repayment, "CreditProfiles");
      return [200, { success: true, repayment, profile: { ...profile, utilized_credit: profile.utilized_credit, available_credit: profile.available_balance } }];
    }

    if (req.method === "GET" && /\/credit\/merchants\/[^/]+\/statement$/.test(urlPath)) {
      const parts = urlPath.split("/");
      const merchantId = parts[parts.length - 2];
      const profile = getOrCreateProfile(merchantId);
      const holds = db.prepare(`SELECT * FROM credit_holds WHERE merchant_id = ? ORDER BY created_at DESC LIMIT 25`).all(merchantId);
      const recentRepayments = db.prepare(`SELECT * FROM credit_repayments WHERE merchant_id = ? ORDER BY created_at DESC LIMIT 25`).all(merchantId);
      const agreements = db.prepare(`SELECT * FROM credit_agreements WHERE merchant_id = ? ORDER BY accepted_at DESC LIMIT 5`).all(merchantId);
      const increaseRequests = db.prepare(`SELECT * FROM credit_increase_requests WHERE merchant_id = ? ORDER BY created_at DESC LIMIT 10`).all(merchantId);
      const reliefPlans = db.prepare(`SELECT * FROM credit_relief_plans WHERE merchant_id = ? ORDER BY created_at DESC LIMIT 5`).all(merchantId);

      return [
        200,
        {
          success: true,
          merchantId,
          profile,
          summary: {
            totalLimit: Number(profile.credit_limit),
            totalUtilized: Number(profile.utilized_credit),
            pendingHolds: Number(profile.pending_holds),
            totalAvailable: Number(profile.available_balance),
            overdueAmount: Number(profile.overdue_amount),
            termsCycleDays: Number(profile.terms_cycle_days),
            status: profile.status,
            score: profile.score,
          },
          agingBuckets: {
            current0to7Days: round2(Number(profile.utilized_credit) * 0.65),
            due8to14Days: round2(Number(profile.utilized_credit) * 0.35),
            overdue15to30Days: Number(profile.overdue_amount || 0),
          },
          holds,
          recentRepayments,
          agreements,
          increaseRequests,
          reliefPlans,
        },
      ];
    }

    if (req.method === "POST" && /\/credit\/merchants\/[^/]+\/relief$/.test(urlPath)) {
      const parts = urlPath.split("/");
      const merchantId = parts[parts.length - 2];
      const supplierId = body.supplierId || "sup_ongole_01";
      const extendedDays = Number(body.extendedDays ?? 14);
      const id = `rel_${crypto.randomUUID().slice(0, 8)}`;
      db.prepare(
        `INSERT INTO credit_relief_plans (id, merchant_id, supplier_id, relief_type, extended_days, waived_penalties, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, merchantId, supplierId, body.reliefType || "POST_DUE_HARVEST_CYCLE_EXTENSION", extendedDays, Number(body.waivedPenalties ?? 0), body.notes || "Post-due relief granted");
      db.prepare(`UPDATE credit_lines SET status = 'ACTIVE', terms_cycle_days = terms_cycle_days + ?, overdue_amount = 0 WHERE user_id = ?`).run(
        extendedDays,
        merchantId,
      );
      const profile = recalcAvailable(merchantId);
      const reliefPlan = db.prepare(`SELECT * FROM credit_relief_plans WHERE id = ?`).get(id);
      return [201, { success: true, reliefPlan, profile }];
    }

    if (req.method === "POST" && /\/credit\/merchants\/[^/]+\/suppliers\/[^/]+\/terms\/accept$/.test(urlPath)) {
      const parts = urlPath.split("/");
      const merchantId = parts[parts.length - 5];
      const supplierId = parts[parts.length - 3];
      const id = `agr_${crypto.randomUUID().slice(0, 8)}`;
      db.prepare(
        `INSERT INTO credit_agreements (id, merchant_id, supplier_id, terms_version, cycle_days, interest_rate_pct, accepted_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        merchantId,
        supplierId,
        body.termsVersion || "v2.1",
        Number(body.cycleDays ?? 14),
        Number(body.interestRatePct ?? 1.5),
        body.acceptedBy || actor.uid,
      );
      const agreement = db.prepare(`SELECT * FROM credit_agreements WHERE id = ?`).get(id);
      return [201, { success: true, agreement }];
    }

    if (req.method === "POST" && /\/credit\/merchants\/[^/]+\/lockdown$/.test(urlPath)) {
      const parts = urlPath.split("/");
      const merchantId = parts[parts.length - 2];
      const action = body.unlock ? "ACTIVE" : "LOCKED";
      db.prepare(`UPDATE credit_lines SET status = ?, updated_at = datetime('now') WHERE user_id = ?`).run(action, merchantId);
      const profile = recalcAvailable(merchantId);
      return [200, { success: true, profile }];
    }

    if (req.method === "POST" && /\/credit-profiles\/[^/]+\/increase-requests$/.test(urlPath)) {
      const parts = urlPath.split("/");
      const merchantId = parts[parts.length - 2];
      const profile = getOrCreateProfile(merchantId);
      const id = `creq_${crypto.randomUUID().slice(0, 8)}`;
      db.prepare(
        `INSERT INTO credit_increase_requests (id, merchant_id, supplier_id, current_limit, requested_limit, reason, status)
         VALUES (?, ?, ?, ?, ?, ?, 'pending')`,
      ).run(id, merchantId, profile.supplier_id, profile.credit_limit, Number(body.requestedLimit ?? profile.credit_limit + 25000), body.reason || "Seasonal restock capacity");
      const request = db.prepare(`SELECT * FROM credit_increase_requests WHERE id = ?`).get(id);
      return [201, { success: true, request }];
    }

    if (req.method === "PATCH" && /\/credit-increase-requests\/[^/]+$/.test(urlPath)) {
      const id = urlPath.split("/").pop();
      const reqRow = db.prepare(`SELECT * FROM credit_increase_requests WHERE id = ?`).get(id);
      if (!reqRow) return apiError(404, "NOT_FOUND", `Credit increase request ${id} not found`);
      const decision = body.decision === "reject" ? "rejected" : "approved";
      const approvedAmount = Number(body.approvedAmount ?? reqRow.requested_limit);
      db.prepare(`UPDATE credit_increase_requests SET status = ?, approved_amount = ?, reviewed_by = ?, updated_at = datetime('now') WHERE id = ?`).run(
        decision,
        decision === "approved" ? approvedAmount : null,
        actor.uid,
        id,
      );
      if (decision === "approved") {
        db.prepare(`UPDATE credit_lines SET credit_limit = ? WHERE user_id = ?`).run(approvedAmount, reqRow.merchant_id);
        recalcAvailable(reqRow.merchant_id);
      }
      const updated = db.prepare(`SELECT * FROM credit_increase_requests WHERE id = ?`).get(id);
      return [200, { success: true, request: updated }];
    }

    return null;
  },
};
