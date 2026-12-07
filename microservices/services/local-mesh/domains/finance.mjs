import crypto from "node:crypto";
import { apiError, ensureColumns, getActor, recordOutbox, round2 } from "../lib/runtime.mjs";

export const financeService = {
  id: "finance-service",
  port: 4009,
  dbFile: "finance.db",
  collection: "FinanceSummaries",
  role: "Financial Ledger & Reconciliation (EPIC-09)",
  initSql: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS journal_entries (
        id TEXT PRIMARY KEY,
        account TEXT NOT NULL,
        debit REAL NOT NULL,
        credit REAL NOT NULL,
        reference_id TEXT NOT NULL,
        description TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS tds_deductions (
        deduction_id TEXT PRIMARY KEY,
        deductee_id TEXT NOT NULL,
        deductee_type TEXT NOT NULL,
        pan_number TEXT,
        section TEXT NOT NULL,
        gross_amount REAL NOT NULL,
        tds_rate REAL NOT NULL,
        tds_amount REAL NOT NULL,
        payout_id TEXT,
        challan_id TEXT,
        status TEXT NOT NULL DEFAULT 'PENDING',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS tds_challans (
        challan_id TEXT PRIMARY KEY,
        tax_period TEXT NOT NULL,
        bsr_code TEXT NOT NULL,
        challan_number TEXT NOT NULL,
        deposit_date TEXT NOT NULL,
        amount REAL NOT NULL,
        linked_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS tds_certificates (
        certificate_id TEXT PRIMARY KEY,
        driver_id TEXT NOT NULL,
        financial_year TEXT NOT NULL,
        quarter TEXT NOT NULL,
        total_gross REAL NOT NULL,
        total_tds REAL NOT NULL,
        issued_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS reconciliation_runs (
        run_id TEXT PRIMARY KEY,
        period_id TEXT NOT NULL,
        orders_total REAL NOT NULL,
        gateway_total REAL NOT NULL,
        bank_total REAL NOT NULL,
        variance_inr REAL NOT NULL,
        matched_count INTEGER NOT NULL,
        exception_count INTEGER NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS reconciliation_exceptions (
        exception_id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        order_id TEXT NOT NULL,
        variance_inr REAL NOT NULL,
        reason TEXT NOT NULL,
        resolution TEXT,
        status TEXT NOT NULL DEFAULT 'OPEN',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS accounting_periods (
        period_id TEXT PRIMARY KEY,
        status TEXT NOT NULL DEFAULT 'OPEN',
        closed_by TEXT,
        closed_at TEXT,
        reopen_reason TEXT
      );
    `);

    ensureColumns(db, "journal_entries", [["entry_group_id", "TEXT"]]);

    db.exec(`
      INSERT OR IGNORE INTO journal_entries (id, entry_group_id, account, debit, credit, reference_id, description) VALUES
        ('je_seed_01a', 'grp_seed_01', '1005-NODAL-BANK', 2060, 0, 'ORD-2026-8841', 'UPI Escrow received from Kalyan Chakravarthy'),
        ('je_seed_01b', 'grp_seed_01', '2010-ESCROW-LIABILITY', 0, 2060, 'ORD-2026-8841', 'UPI Escrow locked pending PUDO OTP'),
        ('je_seed_02a', 'grp_seed_02', '5010-DRIVER-FREIGHT-EXP', 3600, 0, 'preq_seed_01', 'Driver trip settlement (Ramesh Naidu)'),
        ('je_seed_02b', 'grp_seed_02', '1005-NODAL-BANK', 0, 3564, 'preq_seed_01', 'IMPS UTR261206984122'),
        ('je_seed_02c', 'grp_seed_02', '2040-TDS-PAYABLE-194C', 0, 36, 'preq_seed_01', 'Section 194C 1% TDS withheld');

      INSERT OR IGNORE INTO tds_deductions (deduction_id, deductee_id, deductee_type, pan_number, section, gross_amount, tds_rate, tds_amount, payout_id, status)
      VALUES ('tds_seed_01', 'drv_ramesh_01', 'DRIVER', 'ABCDE1234F', '194C', 3600, 1.0, 36, 'preq_seed_01', 'PENDING');

      INSERT OR IGNORE INTO accounting_periods (period_id, status) VALUES
        ('2026-11', 'CLOSED'),
        ('2026-12', 'OPEN');
    `);
  },
  handle: async (req, urlPath, body, db, query) => {
    const actor = getActor(req, body);

    if (req.method === "GET" && /\/finance\/journal-entries$/.test(urlPath)) {
      const entries = db.prepare(`SELECT * FROM journal_entries ORDER BY created_at DESC LIMIT 100`).all();
      const totals = db.prepare(`SELECT COALESCE(SUM(debit),0) AS totalDebit, COALESCE(SUM(credit),0) AS totalCredit FROM journal_entries`).get();
      return [
        200,
        {
          success: true,
          entries,
          zeroSumBalanced: Math.abs(Number(totals.totalDebit) - Number(totals.totalCredit)) < 0.01,
          totalDebit: round2(totals.totalDebit),
          totalCredit: round2(totals.totalCredit),
        },
      ];
    }

    if (req.method === "POST" && /\/finance\/journal-entries$/.test(urlPath)) {
      const refId = body.referenceId || `ref_${Date.now()}`;
      const desc = body.description || "Journal voucher";

      if (Array.isArray(body.lines) && body.lines.length > 0) {
        const totalDebit = round2(body.lines.reduce((s, l) => s + Number(l.debit ?? 0), 0));
        const totalCredit = round2(body.lines.reduce((s, l) => s + Number(l.credit ?? 0), 0));
        if (Math.abs(totalDebit - totalCredit) > 0.01) {
          return apiError(
            422,
            "UNBALANCED_JOURNAL_ENTRY",
            `Double-entry invariant violated: total debits (₹${totalDebit}) != total credits (₹${totalCredit}).`,
          );
        }
        const groupId = `grp_${crypto.randomUUID().slice(0, 8)}`;
        const createdIds = [];
        for (const line of body.lines) {
          const id = `je_${crypto.randomUUID().slice(0, 8)}`;
          db.prepare(
            `INSERT INTO journal_entries (id, entry_group_id, account, debit, credit, reference_id, description)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          ).run(id, groupId, line.account || "1010-ESCROW", round2(line.debit ?? 0), round2(line.credit ?? 0), refId, desc);
          createdIds.push(id);
        }
        recordOutbox(db, "finance-service", "JournalBatch", groupId, "INSERT", { groupId, refId, totalDebit, totalCredit }, "FinanceSummaries");
        return [201, { success: true, groupId, journalIds: createdIds, totalDebit, totalCredit, balanced: true }];
      }

      const id = `je_${crypto.randomUUID().slice(0, 8)}`;
      const account = body.account || "1010-ESCROW";
      const debit = round2(body.debit ?? 0);
      const credit = round2(body.credit ?? 0);
      db.prepare(
        `INSERT INTO journal_entries (id, entry_group_id, account, debit, credit, reference_id, description)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, id, account, debit, credit, refId, desc);
      recordOutbox(db, "finance-service", "JournalEntry", id, "INSERT", { id, account, debit, credit, refId }, "FinanceSummaries");
      return [201, { success: true, journalId: id, account, debit, credit }];
    }

    if (req.method === "POST" && /\/finance\/tds\/deductions$/.test(urlPath)) {
      const gross = round2(body.grossAmount ?? 0);
      const hasPan = Boolean(body.panNumber && /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(String(body.panNumber).toUpperCase()));
      const tdsRate = hasPan ? 1.0 : 5.0;
      const tdsAmount = round2((gross * tdsRate) / 100);
      const id = `tds_${crypto.randomUUID().slice(0, 8)}`;

      db.prepare(
        `INSERT INTO tds_deductions (deduction_id, deductee_id, deductee_type, pan_number, section, gross_amount, tds_rate, tds_amount, payout_id, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')`,
      ).run(id, body.deducteeId || "drv_ramesh_01", body.deducteeType || "DRIVER", body.panNumber || null, body.section || "194C", gross, tdsRate, tdsAmount, body.payoutId || null);

      const deduction = db.prepare(`SELECT * FROM tds_deductions WHERE deduction_id = ?`).get(id);
      return [201, { success: true, tdsRate, tdsAmount, deduction }];
    }

    if (req.method === "GET" && (/\/finance\/tds\/register$/.test(urlPath) || /\/tds\/register$/.test(urlPath))) {
      const statusFilter = query.get("status");
      let rows = db.prepare(`SELECT * FROM tds_deductions ORDER BY created_at DESC LIMIT 100`).all();
      const all = rows;
      if (statusFilter) rows = rows.filter((r) => r.status === statusFilter);
      const challans = db.prepare(`SELECT * FROM tds_challans ORDER BY created_at DESC LIMIT 50`).all();
      const certificates = db.prepare(`SELECT * FROM tds_certificates ORDER BY issued_at DESC LIMIT 50`).all();
      return [
        200,
        {
          success: true,
          count: rows.length,
          deductions: rows,
          challans,
          certificates,
          summary: {
            pendingCount: all.filter((r) => r.status === "PENDING").length,
            depositedCount: all.filter((r) => r.status === "DEPOSITED").length,
            pendingAmount: round2(all.filter((r) => r.status === "PENDING").reduce((s, r) => s + Number(r.tds_amount), 0)),
            depositedAmount: round2(all.filter((r) => r.status === "DEPOSITED").reduce((s, r) => s + Number(r.tds_amount), 0)),
          },
        },
      ];
    }

    if (req.method === "POST" && (/\/finance\/tds\/challans$/.test(urlPath) || /\/tds\/challans$/.test(urlPath))) {
      const bsr = String(body.bsrCode || "").trim();
      if (!/^\d{7}$/.test(bsr)) {
        return apiError(422, "INVALID_BSR_CODE", "Bank BSR code must be exactly 7 numeric digits.");
      }
      const challanId = `chl_${crypto.randomUUID().slice(0, 8)}`;
      const pending = db.prepare(`SELECT deduction_id, tds_amount FROM tds_deductions WHERE status = 'PENDING'`).all();
      const amount = round2(body.amount ?? pending.reduce((s, r) => s + Number(r.tds_amount), 0));

      db.prepare(
        `INSERT INTO tds_challans (challan_id, tax_period, bsr_code, challan_number, deposit_date, amount, linked_count)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(challanId, body.taxPeriod || "2026-Q4", bsr, body.challanNumber || "99401", body.depositDate || new Date().toISOString(), amount, pending.length);

      db.prepare(`UPDATE tds_deductions SET status = 'DEPOSITED', challan_id = ? WHERE status = 'PENDING'`).run(challanId);
      const challan = db.prepare(`SELECT * FROM tds_challans WHERE challan_id = ?`).get(challanId);
      return [201, { success: true, challan, linkedDeductionsCount: pending.length }];
    }

    if (req.method === "POST" && /\/tds\/certificates$/.test(urlPath)) {
      const certId = `F16A-${Date.now().toString().slice(-6)}`;
      const driverId = body.driverId || "drv_ramesh_01";
      const stats = db
        .prepare(`SELECT COALESCE(SUM(gross_amount),0) AS gross, COALESCE(SUM(tds_amount),0) AS tds FROM tds_deductions WHERE deductee_id = ?`)
        .get(driverId);
      db.prepare(
        `INSERT INTO tds_certificates (certificate_id, driver_id, financial_year, quarter, total_gross, total_tds) VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(certId, driverId, body.financialYear || "2026-27", body.quarter || "Q3", round2(stats.gross), round2(stats.tds));
      const certificate = db.prepare(`SELECT * FROM tds_certificates WHERE certificate_id = ?`).get(certId);
      return [201, { success: true, certificate }];
    }

    if (req.method === "GET" && /\/reconciliation-runs$/.test(urlPath)) {
      const runs = db.prepare(`SELECT * FROM reconciliation_runs ORDER BY created_at DESC LIMIT 20`).all();
      const exceptions = db.prepare(`SELECT * FROM reconciliation_exceptions ORDER BY created_at DESC LIMIT 50`).all();
      const periods = db.prepare(`SELECT * FROM accounting_periods ORDER BY period_id DESC`).all();
      return [200, { success: true, runs, exceptions, periods }];
    }

    if (req.method === "POST" && /\/reconciliation-runs$/.test(urlPath)) {
      const periodId = body.periodId || "2026-12";
      const runId = `rec_${crypto.randomUUID().slice(0, 8)}`;
      const ordersTotal = 42860;
      const gatewayTotal = 42860;
      const bankTotal = 42860;
      const variance = round2(ordersTotal - bankTotal);

      db.prepare(
        `INSERT INTO reconciliation_runs (run_id, period_id, orders_total, gateway_total, bank_total, variance_inr, matched_count, exception_count, status)
         VALUES (?, ?, ?, ?, ?, ?, 18, 0, 'MATCHED')`,
      ).run(runId, periodId, ordersTotal, gatewayTotal, bankTotal, variance);

      const run = db.prepare(`SELECT * FROM reconciliation_runs WHERE run_id = ?`).get(runId);
      recordOutbox(db, "finance-service", "ReconciliationRun", runId, "INSERT", run, "FinanceSummaries");
      return [201, { success: true, run }];
    }

    if (req.method === "PATCH" && /\/reconciliation-exceptions\/[^/]+$/.test(urlPath)) {
      const id = urlPath.split("/").pop();
      db.prepare(`UPDATE reconciliation_exceptions SET status = 'RESOLVED', resolution = ? WHERE exception_id = ?`).run(
        body.resolution || "matched",
        id,
      );
      return [200, { success: true, exceptionId: id, status: "RESOLVED" }];
    }

    if (req.method === "POST" && /\/accounting-periods\/[^/]+:(close|reopen)$/.test(urlPath)) {
      const seg = urlPath.split("/").pop();
      const [periodId, action] = seg.split(":");
      const status = action === "close" ? "CLOSED" : "OPEN";
      db.prepare(
        `INSERT INTO accounting_periods (period_id, status, closed_by, closed_at, reopen_reason)
         VALUES (?, ?, ?, datetime('now'), ?)
         ON CONFLICT(period_id) DO UPDATE SET status = excluded.status, closed_by = excluded.closed_by, reopen_reason = excluded.reopen_reason`,
      ).run(periodId, status, actor.uid, body.reason || null);
      const period = db.prepare(`SELECT * FROM accounting_periods WHERE period_id = ?`).get(periodId);
      return [200, { success: true, period }];
    }

    if (req.method === "GET" && (/\/reports\/financial$/.test(urlPath) || /\/reports\/finance$/.test(urlPath))) {
      const jeTotals = db.prepare(`SELECT COALESCE(SUM(debit),0) AS debit, COALESCE(SUM(credit),0) AS credit FROM journal_entries`).get();
      const tdsTotals = db.prepare(`SELECT COALESCE(SUM(tds_amount),0) AS tds FROM tds_deductions`).get();
      return [
        200,
        {
          success: true,
          summary: {
            gmvInr: 42860,
            escrowReserveInr: 18450,
            merchantPudoCommissionRatePct: 2.5,
            merchantPudoCommissionInr: 1071.5,
            driverAllocationsInr: 4850,
            gstLiabilityInr: 1840,
            tdsWithheldInr: round2(tdsTotals.tds),
            ledgerTotalDebit: round2(jeTotals.debit),
            ledgerTotalCredit: round2(jeTotals.credit),
          },
        },
      ];
    }

    return null;
  },
};
