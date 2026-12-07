import crypto from "node:crypto";
import { apiError, ensureColumns, generateOtp, getActor, recordOutbox, round2 } from "../lib/runtime.mjs";

const DAILY_CUSTODY_LIMIT = 50000;

export const cashService = {
  id: "cash-service",
  port: 4007,
  dbFile: "cash.db",
  collection: "CashSettlements",
  role: "Rural Cash & CoD Custody (EPIC-07)",
  initSql: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS cash_entries (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL,
        amount REAL NOT NULL,
        collected_by TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS cash_custody_accounts (
        actor_id TEXT PRIMARY KEY,
        active_balance REAL NOT NULL DEFAULT 0,
        total_collected REAL NOT NULL DEFAULT 0,
        total_turned_in REAL NOT NULL DEFAULT 0,
        unresolved_discrepancy_count INTEGER NOT NULL DEFAULT 0,
        is_locked INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS cash_handovers (
        handover_id TEXT PRIMARY KEY,
        gig_id TEXT,
        from_actor TEXT NOT NULL,
        to_actor TEXT NOT NULL,
        declared_amount REAL NOT NULL,
        received_amount REAL,
        verification_code TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'PENDING_OTP',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        confirmed_at TEXT
      );
      CREATE TABLE IF NOT EXISTS cash_discrepancies (
        discrepancy_id TEXT PRIMARY KEY,
        driver_id TEXT NOT NULL,
        cashier_id TEXT,
        settlement_id TEXT,
        declared_amount REAL NOT NULL,
        counted_amount REAL NOT NULL,
        shortfall_amount REAL NOT NULL,
        reason TEXT NOT NULL,
        notes TEXT,
        status TEXT NOT NULL DEFAULT 'UNDER_REVIEW',
        resolution TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        resolved_at TEXT
      );
      CREATE TABLE IF NOT EXISTS verification_code_batches (
        batch_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        purpose TEXT NOT NULL,
        codes TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS verification_fallbacks (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL,
        transfer_kind TEXT NOT NULL,
        granted_to TEXT,
        reason TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'REQUESTED',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);

    ensureColumns(db, "cash_entries", [
      ["collection_type", "TEXT NOT NULL DEFAULT 'COD'"],
      ["notes", "TEXT"],
      ["idempotency_key", "TEXT"],
    ]);

    db.exec(`
      INSERT OR IGNORE INTO cash_custody_accounts (actor_id, active_balance, total_collected, total_turned_in, unresolved_discrepancy_count, is_locked)
      VALUES
        ('drv_ramesh_01', 6450, 12450, 6000, 0, 0),
        ('drv_srinivas_02', 0, 0, 0, 0, 0),
        ('merch_sri_lakshmi', 12450, 12450, 0, 0, 0);

      INSERT OR IGNORE INTO cash_entries (id, order_id, amount, collected_by, status, collection_type, notes)
      VALUES ('cash_seed_01', 'ORD-2026-8840', 12450, 'drv_ramesh_01', 'collected', 'COD', 'Maddipadu PUDO CoD pickup batch');

      INSERT OR IGNORE INTO cash_handovers (handover_id, gig_id, from_actor, to_actor, declared_amount, verification_code, status)
      VALUES
        ('CASH-4091', 'AP27Z4821_20261207_0630', 'Sri Lakshmi Kirana (Maddipadu)', 'drv_ramesh_01', 12450, '619302', 'PENDING_OTP'),
        ('CASH-4088', 'AP27Z4821_20261207_0630', 'drv_ramesh_01', 'Ongole Central Hub Cashier', 6000, '304811', 'CONFIRMED');
    `);
  },
  handle: async (req, urlPath, body, db, query) => {
    const actor = getActor(req, body);

    const getSummary = (actorId) => {
      let acct = db.prepare(`SELECT * FROM cash_custody_accounts WHERE actor_id = ?`).get(actorId);
      if (!acct) {
        db.prepare(`INSERT INTO cash_custody_accounts (actor_id) VALUES (?)`).run(actorId);
        acct = db.prepare(`SELECT * FROM cash_custody_accounts WHERE actor_id = ?`).get(actorId);
      }
      return {
        driverId: actorId,
        actorId,
        activeBalance: Number(acct.active_balance),
        totalCollected: Number(acct.total_collected),
        totalTurnedIn: Number(acct.total_turned_in),
        dailyLimit: DAILY_CUSTODY_LIMIT,
        remainingHeadroom: Math.max(0, round2(DAILY_CUSTODY_LIMIT - Number(acct.active_balance))),
        unresolvedDiscrepancyCount: Number(acct.unresolved_discrepancy_count),
        isLocked: Boolean(acct.is_locked),
      };
    };

    if (req.method === "GET" && /\/cash\/summary\/[^/]+$/.test(urlPath)) {
      const actorId = urlPath.split("/").pop();
      return [200, { success: true, ...getSummary(actorId) }];
    }

    if (req.method === "GET" && /\/cash\/custody$/.test(urlPath)) {
      const targetActor = query.get("actorId") || (actor.role === "vehicle" ? "drv_ramesh_01" : actor.role === "merchant" ? "merch_sri_lakshmi" : null);
      const entries = db.prepare(`SELECT * FROM cash_entries ORDER BY created_at DESC LIMIT 50`).all();
      const handovers = db.prepare(`SELECT * FROM cash_handovers ORDER BY created_at DESC LIMIT 50`).all();
      const discrepancies = db.prepare(`SELECT * FROM cash_discrepancies ORDER BY created_at DESC LIMIT 50`).all();
      const accounts = db.prepare(`SELECT * FROM cash_custody_accounts ORDER BY active_balance DESC`).all();
      return [
        200,
        {
          success: true,
          summary: targetActor ? getSummary(targetActor) : getSummary("drv_ramesh_01"),
          accounts,
          entries,
          handovers,
          discrepancies,
        },
      ];
    }

    if (req.method === "POST" && (/\/cash\/collections$/.test(urlPath) || /\/cash\/collect$/.test(urlPath))) {
      const driverId = body.driverId || body.collectedBy || "drv_ramesh_01";
      const orderId = body.orderId || body.settlementId || "ord_unknown";
      const amount = round2(body.amountInr ?? body.amount ?? 0);
      const summary = getSummary(driverId);

      if (summary.activeBalance + amount > DAILY_CUSTODY_LIMIT) {
        return apiError(
          422,
          "DAILY_CUSTODY_LIMIT_EXCEEDED",
          `Collecting ₹${amount} would push custody balance to ₹${summary.activeBalance + amount}, exceeding the ₹${DAILY_CUSTODY_LIMIT} insurance ceiling.`,
        );
      }

      const id = body.settlementId || `cash_${crypto.randomUUID().slice(0, 8)}`;
      db.prepare(
        `INSERT OR REPLACE INTO cash_entries (id, order_id, amount, collected_by, status, collection_type, notes)
         VALUES (?, ?, ?, ?, 'collected', ?, ?)`,
      ).run(id, orderId, amount, driverId, body.collectionType || "COD", body.notes || "CoD collection");

      db.prepare(
        `UPDATE cash_custody_accounts
         SET active_balance = active_balance + ?,
             total_collected = total_collected + ?,
             updated_at = datetime('now')
         WHERE actor_id = ?`,
      ).run(amount, amount, driverId);

      const updated = getSummary(driverId);
      const col = db.prepare(`SELECT * FROM cash_entries WHERE id = ?`).get(id);
      recordOutbox(db, "cash-service", "CashSettlement", id, "INSERT", col, "CashSettlements");
      return [
        200,
        {
          success: true,
          cashId: id,
          orderId,
          status: "collected",
          activeBalance: updated.activeBalance,
          collection: { ...col, amount: Number(col.amount).toFixed(2) },
        },
      ];
    }

    if (req.method === "POST" && (/\/cash\/handover\/declare$/.test(urlPath) || /\/cash-settlements\/[^/]+:declare$/.test(urlPath))) {
      const handoverId = urlPath.includes("/cash-settlements/")
        ? urlPath.split("/").pop().split(":")[0]
        : body.handoverId || `CASH-${Math.floor(4100 + Math.random() * 5800)}`;
      const fromActor = body.driverId || body.fromActor || "drv_ramesh_01";
      const toActor = body.recipientId || body.toActor || "Ongole Central Hub Cashier";
      const declaredAmount = round2(body.declaredAmount ?? body.amount ?? 0);
      const otp = generateOtp();

      db.prepare(
        `INSERT OR REPLACE INTO cash_handovers (handover_id, gig_id, from_actor, to_actor, declared_amount, verification_code, status)
         VALUES (?, ?, ?, ?, ?, ?, 'PENDING_OTP')`,
      ).run(handoverId, body.gigId || "AP27Z4821_20261207_0630", fromActor, toActor, declaredAmount, otp);

      const handover = db.prepare(`SELECT * FROM cash_handovers WHERE handover_id = ?`).get(handoverId);
      recordOutbox(db, "cash-service", "CashHandover", handoverId, "UPSERT", handover, "CashSettlements");
      return [200, { success: true, handoverId, verificationCode: otp, handover }];
    }

    if (req.method === "POST" && (/\/cash\/handover\/confirm$/.test(urlPath) || /\/cash-settlements\/[^/]+:confirm$/.test(urlPath))) {
      const handoverId = urlPath.includes("/cash-settlements/")
        ? urlPath.split("/").pop().split(":")[0]
        : body.handoverId;
      const handover = db.prepare(`SELECT * FROM cash_handovers WHERE handover_id = ?`).get(handoverId);
      if (!handover) return apiError(404, "NOT_FOUND", `Handover ${handoverId} not found`);
      if (handover.status === "CONFIRMED") {
        return apiError(400, "CODE_REPLAYED", "This handover OTP has already been confirmed.");
      }

      const enteredCode = String(body.verificationCode || body.otp || body?.proof?.confirmationCode || "").trim();
      if (enteredCode !== handover.verification_code) {
        return apiError(400, "INVALID_CODE", "Handover OTP does not match.");
      }

      const receivedAmount = round2(body.receivedAmount ?? body.countedAmount ?? handover.declared_amount);
      db.prepare(
        `UPDATE cash_handovers SET status = 'CONFIRMED', received_amount = ?, confirmed_at = datetime('now') WHERE handover_id = ?`,
      ).run(receivedAmount, handoverId);

      const driverId = body.driverId || handover.from_actor;
      getSummary(driverId);
      db.prepare(
        `UPDATE cash_custody_accounts
         SET active_balance = MAX(0, active_balance - ?),
             total_turned_in = total_turned_in + ?,
             updated_at = datetime('now')
         WHERE actor_id = ?`,
      ).run(receivedAmount, receivedAmount, driverId);

      const updatedHandover = db.prepare(`SELECT * FROM cash_handovers WHERE handover_id = ?`).get(handoverId);
      const summary = getSummary(driverId);
      recordOutbox(db, "cash-service", "CashHandover", handoverId, "UPDATE", updatedHandover, "CashSettlements");
      return [
        200,
        {
          success: true,
          handover: updatedHandover,
          remainingCustodyBalance: summary.activeBalance,
        },
      ];
    }

    if (req.method === "POST" && (/\/cash\/discrepancies$/.test(urlPath) || /\/cash-discrepancies$/.test(urlPath))) {
      const driverId = body.driverId || "drv_ramesh_01";
      const declaredAmount = round2(body.declaredAmount ?? body.amount ?? 500);
      const countedAmount = round2(body.countedAmount ?? 0);
      const shortfall = round2(Math.abs(declaredAmount - countedAmount) || Number(body.amount ?? 500));
      const discrepancyId = `disc_${crypto.randomUUID().slice(0, 8)}`;

      getSummary(driverId);
      db.prepare(
        `INSERT INTO cash_discrepancies (
           discrepancy_id, driver_id, cashier_id, settlement_id, declared_amount, counted_amount, shortfall_amount, reason, notes, status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'UNDER_REVIEW')`,
      ).run(
        discrepancyId,
        driverId,
        body.cashierId || "cashier_ongole_hub",
        body.settlementId || null,
        declaredAmount,
        countedAmount,
        shortfall,
        body.reason || body.kind || "CASH_SHORTFALL",
        body.notes || "Shortage flagged during depot cash count",
      );

      db.prepare(
        `UPDATE cash_custody_accounts
         SET unresolved_discrepancy_count = unresolved_discrepancy_count + 1,
             is_locked = 1,
             updated_at = datetime('now')
         WHERE actor_id = ?`,
      ).run(driverId);

      const discrepancy = db.prepare(`SELECT * FROM cash_discrepancies WHERE discrepancy_id = ?`).get(discrepancyId);
      recordOutbox(db, "cash-service", "CashDiscrepancy", discrepancyId, "INSERT", discrepancy, "CashSettlements");
      return [201, { success: true, discrepancy }];
    }

    if (req.method === "PATCH" && /\/cash-discrepancies\/[^/]+$/.test(urlPath)) {
      const discrepancyId = urlPath.split("/").pop();
      const disc = db.prepare(`SELECT * FROM cash_discrepancies WHERE discrepancy_id = ?`).get(discrepancyId);
      if (!disc) return apiError(404, "NOT_FOUND", `Discrepancy ${discrepancyId} not found`);

      const resolution = body.resolution || "recovered";
      db.prepare(
        `UPDATE cash_discrepancies SET status = 'RESOLVED', resolution = ?, notes = COALESCE(?, notes), resolved_at = datetime('now') WHERE discrepancy_id = ?`,
      ).run(resolution, body.reason || null, discrepancyId);

      const openCount = Number(
        db
          .prepare(`SELECT COUNT(*) AS cnt FROM cash_discrepancies WHERE driver_id = ? AND status = 'UNDER_REVIEW'`)
          .get(disc.driver_id)?.cnt || 0,
      );
      db.prepare(
        `UPDATE cash_custody_accounts
         SET unresolved_discrepancy_count = ?,
             is_locked = CASE WHEN ? = 0 THEN 0 ELSE 1 END,
             active_balance = CASE WHEN ? = 0 THEN 0 ELSE active_balance END,
             updated_at = datetime('now')
         WHERE actor_id = ?`,
      ).run(openCount, openCount, openCount, disc.driver_id);

      const updated = db.prepare(`SELECT * FROM cash_discrepancies WHERE discrepancy_id = ?`).get(discrepancyId);
      recordOutbox(db, "cash-service", "CashDiscrepancy", discrepancyId, "UPDATE", updated, "CashSettlements");
      return [200, { success: true, discrepancy: updated, driverSummary: getSummary(disc.driver_id) }];
    }

    if (req.method === "POST" && /\/verification-code-batches$/.test(urlPath)) {
      const batchId = `vcb_${crypto.randomUUID().slice(0, 8)}`;
      const count = Math.min(10, Math.max(1, Number(body.count ?? 5)));
      const codes = Array.from({ length: count }, () => generateOtp());
      db.prepare(`INSERT INTO verification_code_batches (batch_id, owner_id, purpose, codes) VALUES (?, ?, ?, ?)`).run(
        batchId,
        actor.uid,
        body.purpose || "bulk_order_handover",
        JSON.stringify(codes),
      );
      return [201, { success: true, batchId, codes }];
    }

    if (req.method === "POST" && (/\/verification-fallbacks$/.test(urlPath) || /\/verification-fallbacks:request$/.test(urlPath))) {
      const id = `vfb_${crypto.randomUUID().slice(0, 8)}`;
      const status = urlPath.endsWith(":request") ? "REQUESTED" : "AUTHORIZED";
      db.prepare(`INSERT INTO verification_fallbacks (id, order_id, transfer_kind, granted_to, reason, status) VALUES (?, ?, ?, ?, ?, ?)`).run(
        id,
        body.orderId || "ord_unknown",
        body.transferKind || "order_handover",
        body.grantedTo || actor.uid,
        body.reason || "Poor village cellular signal",
        status,
      );
      return [201, { success: true, fallbackId: id, status }];
    }

    if (req.method === "POST" && /\/handover-codes:resend$/.test(urlPath)) {
      return [200, { success: true, resent: true, channel: body.channel || "sms", orderId: body.orderId }];
    }

    return null;
  },
};
