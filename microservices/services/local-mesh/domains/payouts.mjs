import crypto from "node:crypto";
import { apiError, callService, ensureColumns, getActor, recordOutbox, round2 } from "../lib/runtime.mjs";

export const payoutsService = {
  id: "payouts-service",
  port: 4006,
  dbFile: "payouts.db",
  collection: "PayoutTransactions",
  role: "Automated Payouts & Disbursal (EPIC-06)",
  initSql: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS payouts (
        id TEXT PRIMARY KEY,
        beneficiary_id TEXT NOT NULL,
        amount REAL NOT NULL,
        status TEXT NOT NULL,
        batch_id TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS beneficiaries (
        beneficiary_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        owner_role TEXT NOT NULL,
        type TEXT NOT NULL,
        masked_label TEXT NOT NULL,
        ifsc_code TEXT,
        kms_cipher_ref TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'ACTIVE',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS payout_requests (
        request_id TEXT PRIMARY KEY,
        driver_id TEXT NOT NULL,
        beneficiary_id TEXT NOT NULL,
        gross_amount REAL NOT NULL,
        tds_amount REAL NOT NULL DEFAULT 0,
        net_amount REAL NOT NULL,
        utr TEXT,
        status TEXT NOT NULL DEFAULT 'QUEUED',
        rejection_reason TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        settled_at TEXT
      );
    `);

    ensureColumns(db, "payouts", [
      ["utr", "TEXT"],
      ["tds_amount", "REAL NOT NULL DEFAULT 0"],
      ["net_amount", "REAL NOT NULL DEFAULT 0"],
    ]);

    db.exec(`
      INSERT OR IGNORE INTO beneficiaries (beneficiary_id, owner_id, owner_role, type, masked_label, ifsc_code, kms_cipher_ref, status)
      VALUES
        ('ben_ramesh_hdfc', 'drv_ramesh_01', 'vehicle', 'bank', 'HDFC ••••4821', 'HDFC0001204', 'kms:projects/logikchain/locations/asia-south1/keyRings/payouts/cryptoKeys/ben:v1', 'ACTIVE'),
        ('ben_srinivas_sbi', 'drv_srinivas_02', 'vehicle', 'bank', 'SBI ••••9104', 'SBIN0004192', 'kms:projects/logikchain/locations/asia-south1/keyRings/payouts/cryptoKeys/ben:v1', 'ACTIVE'),
        ('ben_sup_ongole', 'sup_ongole_01', 'supplier', 'bank', 'ICICI Nodal ••••1092', 'ICIC0000421', 'kms:projects/logikchain/locations/asia-south1/keyRings/payouts/cryptoKeys/ben:v1', 'ACTIVE');

      INSERT OR IGNORE INTO payout_requests (request_id, driver_id, beneficiary_id, gross_amount, tds_amount, net_amount, utr, status, settled_at)
      VALUES
        ('preq_seed_01', 'drv_ramesh_01', 'ben_ramesh_hdfc', 3600, 36, 3564, 'UTR261206984122', 'SETTLED', datetime('now', '-2 days'));
    `);
  },
  handle: async (req, urlPath, body, db, query) => {
    const actor = getActor(req, body);

    if (req.method === "GET" && /\/beneficiaries$/.test(urlPath)) {
      const ownerId = query.get("ownerId");
      let rows = db.prepare(`SELECT * FROM beneficiaries ORDER BY created_at DESC`).all();
      if (ownerId) rows = rows.filter((r) => r.owner_id === ownerId);
      return [200, { success: true, beneficiaries: rows }];
    }

    if (req.method === "POST" && /\/beneficiaries$/.test(urlPath)) {
      const ownerId = body.ownerId || (actor.role === "vehicle" ? "drv_ramesh_01" : actor.uid);
      const type = body.type || (body.vpa ? "upi" : "bank");
      const rawAccount = String(body.accountNumber || body.vpa || "123456789012");
      const maskedLabel =
        type === "upi"
          ? `${rawAccount.slice(0, 3)}***@${rawAccount.split("@")[1] || "upi"}`
          : `${(body.bankName || "BANK").toUpperCase()} ••••${rawAccount.slice(-4)}`;
      const benId = `ben_${crypto.randomUUID().slice(0, 8)}`;
      const kmsRef = `kms:projects/logikchain/locations/asia-south1/keyRings/payouts/cryptoKeys/ben:${crypto.randomUUID().slice(0, 6)}`;

      db.prepare(
        `INSERT INTO beneficiaries (beneficiary_id, owner_id, owner_role, type, masked_label, ifsc_code, kms_cipher_ref, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`,
      ).run(benId, ownerId, actor.role, type, maskedLabel, body.ifscCode || "HDFC0001204", kmsRef);

      const beneficiary = db.prepare(`SELECT * FROM beneficiaries WHERE beneficiary_id = ?`).get(benId);
      recordOutbox(db, "payouts-service", "Beneficiary", benId, "INSERT", beneficiary, "PayoutTransactions");
      return [201, { success: true, beneficiary }];
    }

    if (req.method === "POST" && /\/beneficiaries\/[^/]+:block$/.test(urlPath)) {
      const seg = urlPath.split("/").pop();
      const benId = seg.split(":")[0];
      db.prepare(`UPDATE beneficiaries SET status = 'BLOCKED' WHERE beneficiary_id = ?`).run(benId);
      return [200, { success: true, beneficiaryId: benId, status: "BLOCKED" }];
    }

    if (req.method === "GET" && (/\/payouts$/.test(urlPath) || /\/payout-requests$/.test(urlPath))) {
      const driverId = query.get("driverId");
      let requests = db.prepare(`SELECT * FROM payout_requests ORDER BY created_at DESC LIMIT 50`).all();
      if (driverId) requests = requests.filter((r) => r.driver_id === driverId);
      const batches = db.prepare(`SELECT * FROM payouts ORDER BY created_at DESC LIMIT 50`).all();
      return [200, { success: true, requests, batches }];
    }

    if (req.method === "POST" && (/\/payouts\/requests$/.test(urlPath) || /\/payout-requests$/.test(urlPath))) {
      const driverId = body.driverId || (actor.role === "vehicle" ? "drv_ramesh_01" : actor.uid);
      const amount = round2(body.amount ?? 0);
      if (amount <= 0) return apiError(422, "INVALID_AMOUNT", "Payout amount must be positive.");

      // Circuit breaker: Payout Custody Gate check against cash-service (:4007)
      const custody = await callService(4007, `/v1/cash/summary/${encodeURIComponent(driverId)}`);
      if (custody.ok && (custody.data.isLocked || Number(custody.data.activeBalance || 0) > 0)) {
        return apiError(
          403,
          "PAYOUT_CUSTODY_GATE_BLOCKED",
          custody.data.isLocked
            ? `Payout blocked: ${custody.data.unresolvedDiscrepancyCount} unresolved cash discrepancy requires Support resolution.`
            : `Payout blocked: ₹${custody.data.activeBalance} CoD cash still in driver custody. Turn in cash to hub cashier first.`,
          { custodySummary: custody.data },
        );
      }

      const ben = db.prepare(`SELECT * FROM beneficiaries WHERE owner_id = ? AND status = 'ACTIVE' ORDER BY created_at DESC LIMIT 1`).get(driverId);
      const benId = body.beneficiaryId || ben?.beneficiary_id || "ben_ramesh_hdfc";
      const tdsAmount = round2(amount * 0.01);
      const netAmount = round2(amount - tdsAmount);
      const reqId = `preq_${crypto.randomUUID().slice(0, 8)}`;

      db.prepare(
        `INSERT INTO payout_requests (request_id, driver_id, beneficiary_id, gross_amount, tds_amount, net_amount, status)
         VALUES (?, ?, ?, ?, ?, ?, 'QUEUED')`,
      ).run(reqId, driverId, benId, amount, tdsAmount, netAmount);

      const request = db.prepare(`SELECT * FROM payout_requests WHERE request_id = ?`).get(reqId);
      recordOutbox(db, "payouts-service", "PayoutRequest", reqId, "INSERT", request, "PayoutTransactions");
      return [201, { success: true, request }];
    }

    if (req.method === "PATCH" && /\/payout-requests\/[^/]+$/.test(urlPath)) {
      const reqId = urlPath.split("/").pop();
      const existing = db.prepare(`SELECT * FROM payout_requests WHERE request_id = ?`).get(reqId);
      if (!existing) return apiError(404, "NOT_FOUND", `Payout request ${reqId} not found`);

      if (body.decision === "reject") {
        db.prepare(`UPDATE payout_requests SET status = 'REJECTED', rejection_reason = ? WHERE request_id = ?`).run(
          body.rejectionReason || "Rejected by supplier",
          reqId,
        );
      } else {
        const utr = `UTR${Date.now()}`;
        db.prepare(`UPDATE payout_requests SET status = 'SETTLED', utr = ?, settled_at = datetime('now') WHERE request_id = ?`).run(
          utr,
          reqId,
        );
        await callService(4009, "/v1/finance/tds/deductions", {
          method: "POST",
          body: {
            deducteeId: existing.driver_id,
            deducteeType: "DRIVER",
            panNumber: "ABCDE1234F",
            section: "194C",
            grossAmount: existing.gross_amount,
            payoutId: reqId,
          },
        });
      }
      const updated = db.prepare(`SELECT * FROM payout_requests WHERE request_id = ?`).get(reqId);
      return [200, { success: true, request: updated }];
    }

    if (req.method === "POST" && /\/payouts\/batch$/.test(urlPath)) {
      const batchId = `batch_${crypto.randomUUID().slice(0, 8)}`;
      const payoutId = `pout_${crypto.randomUUID().slice(0, 8)}`;
      const beneficiary = body.beneficiaryId || body.hubId || "ben_ramesh_hdfc";
      const amount = round2(body.amountInr ?? body.amount ?? 4850);
      const tdsAmount = round2(amount * 0.01);
      const netAmount = round2(amount - tdsAmount);
      const utr = `UTR${Date.now()}`;

      db.prepare(
        `INSERT INTO payouts (id, beneficiary_id, amount, status, batch_id, utr, tds_amount, net_amount)
         VALUES (?, ?, ?, 'SETTLED', ?, ?, ?, ?)`,
      ).run(payoutId, beneficiary, amount, batchId, utr, tdsAmount, netAmount);

      await callService(4009, "/v1/finance/tds/deductions", {
        method: "POST",
        body: {
          deducteeId: body.driverId || "drv_ramesh_01",
          deducteeType: "DRIVER",
          panNumber: "ABCDE1234F",
          section: "194C",
          grossAmount: amount,
          payoutId,
        },
      });

      await callService(4009, "/v1/finance/journal-entries", {
        method: "POST",
        body: {
          referenceId: payoutId,
          description: `Driver Payout Batch ${batchId} (${utr})`,
          lines: [
            { account: "5010-DRIVER-FREIGHT-EXP", debit: amount, credit: 0 },
            { account: "1005-NODAL-BANK", debit: 0, credit: netAmount },
            { account: "2040-TDS-PAYABLE-194C", debit: 0, credit: tdsAmount },
          ],
        },
      });

      recordOutbox(db, "payouts-service", "Payout", payoutId, "INSERT", { payoutId, batchId, beneficiary, amount, netAmount, tdsAmount, utr }, "PayoutTransactions");
      return [200, { success: true, batchId, payoutId, utr, status: "SETTLED", amount, tdsAmount, netAmount }];
    }

    if (req.method === "POST" && /\/payouts\/[^/]+:verify-manual$/.test(urlPath)) {
      const seg = urlPath.split("/").pop();
      const id = seg.split(":")[0];
      db.prepare(`UPDATE payout_requests SET status = 'SETTLED', utr = COALESCE(?, utr), settled_at = datetime('now') WHERE request_id = ?`).run(
        body.utr || `UTR${Date.now()}`,
        id,
      );
      return [200, { success: true, payoutTransactionId: id, verified: true }];
    }

    return null;
  },
};
