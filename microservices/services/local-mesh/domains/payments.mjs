import crypto from "node:crypto";
import { apiError, callService, ensureColumns, recordOutbox, round2 } from "../lib/runtime.mjs";

export const paymentsService = {
  id: "payments-service",
  port: 4005,
  dbFile: "payments.db",
  collection: "PaymentIntents",
  role: "Payments, Escrow Locking & UPI Integrations (EPIC-05)",
  initSql: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS payments (
        id TEXT PRIMARY KEY,
        order_id TEXT NOT NULL,
        amount REAL NOT NULL,
        status TEXT NOT NULL,
        escrow_status TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS payment_refunds (
        refund_id TEXT PRIMARY KEY,
        payment_id TEXT NOT NULL,
        order_id TEXT NOT NULL,
        amount REAL NOT NULL,
        reason TEXT,
        credit_note_number TEXT NOT NULL,
        taxable_amount REAL NOT NULL,
        cgst_amount REAL NOT NULL,
        sgst_amount REAL NOT NULL,
        status TEXT NOT NULL DEFAULT 'PROCESSED',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);

    ensureColumns(db, "payments", [
      ["currency", "TEXT NOT NULL DEFAULT 'INR'"],
      ["buyer_id", "TEXT"],
      ["buyer_vpa", "TEXT"],
      ["upi_link", "TEXT"],
      ["qr_string", "TEXT"],
      ["rrn", "TEXT"],
      ["gst_rate", "REAL NOT NULL DEFAULT 5"],
      ["updated_at", "TEXT"],
    ]);

    db.exec(`
      INSERT OR IGNORE INTO payments (
        id, order_id, amount, status, escrow_status, currency, buyer_id, buyer_vpa, upi_link, rrn, gst_rate
      ) VALUES (
        'pay_8841_seed', 'ORD-2026-8841', 2060, 'CAPTURED', 'locked', 'INR',
        'usr_8977848501', 'kalyan@okaxis',
        'upi://pay?pa=logikchain.escrow@icici&pn=Logikchain%20Rural%20Escrow&am=2060.00&cu=INR&tr=pay_8841_seed',
        'RRN634892011245', 5
      );
    `);
  },
  handle: async (req, urlPath, body, db, query) => {
    if (req.method === "GET" && /\/payments$/.test(urlPath)) {
      const orderId = query.get("orderId");
      let payments = db.prepare(`SELECT * FROM payments ORDER BY created_at DESC LIMIT 50`).all();
      if (orderId) payments = payments.filter((p) => p.order_id === orderId);
      const refunds = db.prepare(`SELECT * FROM payment_refunds ORDER BY created_at DESC LIMIT 50`).all();
      return [200, { success: true, payments, refunds }];
    }

    if (req.method === "POST" && (/\/payments\/intent$/.test(urlPath) || /\/payment-intents$/.test(urlPath))) {
      const id = body.intentId || `pay_${crypto.randomUUID().slice(0, 10)}`;
      const orderId = body.orderId || `ord_${Date.now()}`;
      const amount = round2(body.amount ?? body.amountInr ?? 0);
      const buyerVpa = body.buyerVpa || "buyer@upi";
      const upiLink = `upi://pay?pa=logikchain.escrow@icici&pn=Logikchain%20Escrow&am=${amount.toFixed(2)}&cu=INR&tr=${id}&tn=${encodeURIComponent(orderId)}`;
      const qrString = `LC_UPI_QR|${id}|${orderId}|${amount.toFixed(2)}|INR`;

      db.prepare(
        `INSERT OR REPLACE INTO payments (
           id, order_id, amount, status, escrow_status, currency, buyer_id, buyer_vpa, upi_link, qr_string, gst_rate, updated_at
         ) VALUES (?, ?, ?, 'CREATED', 'pending', 'INR', ?, ?, ?, ?, ?, datetime('now'))`,
      ).run(id, orderId, amount, body.buyerId || "usr_8977848501", buyerVpa, upiLink, qrString, Number(body.gstRate ?? 5));

      const rec = db.prepare(`SELECT * FROM payments WHERE id = ?`).get(id);
      recordOutbox(db, "payments-service", "PaymentIntent", id, "INSERT", rec, "PaymentIntents");
      return [
        201,
        {
          success: true,
          intentId: id,
          paymentIntent: { ...rec, intent_id: rec.id },
          upiLink,
          qrString,
        },
      ];
    }

    if (
      req.method === "POST" &&
      (/\/payment-intents\/[^/]+:capture$/.test(urlPath) || /\/payments\/webhook$/.test(urlPath) || /\/webhooks\/gateway$/.test(urlPath))
    ) {
      const entity = body?.payload?.payment?.entity;
      const intentId =
        body.intent_id ||
        body.paymentIntentId ||
        entity?.notes?.intentId ||
        entity?.id ||
        (urlPath.includes(":capture") ? urlPath.split("/").pop().split(":")[0] : null);

      if (!intentId) return apiError(400, "INVALID_WEBHOOK_PAYLOAD", "Missing payment intent ID");

      const existing = db.prepare(`SELECT * FROM payments WHERE id = ?`).get(intentId);
      const rrn = body.rrn || `RRN${Date.now()}`;
      if (existing) {
        db.prepare(
          `UPDATE payments SET status = 'CAPTURED', escrow_status = 'locked', rrn = ?, updated_at = datetime('now') WHERE id = ?`,
        ).run(rrn, intentId);
      } else {
        db.prepare(
          `INSERT INTO payments (id, order_id, amount, status, escrow_status, rrn) VALUES (?, ?, ?, 'CAPTURED', 'locked', ?)`,
        ).run(intentId, body.orderId || "ord_webhook", Number(body.amount ?? 0), rrn);
      }
      const updated = db.prepare(`SELECT * FROM payments WHERE id = ?`).get(intentId);
      recordOutbox(db, "payments-service", "Payment", intentId, "UPDATE", updated, "PaymentIntents");

      // Post escrow lock double-entry journal in finance-service
      await callService(4009, "/v1/finance/journal-entries", {
        method: "POST",
        body: {
          referenceId: updated.order_id,
          description: `UPI Escrow captured (${intentId})`,
          lines: [
            { account: "1005-NODAL-BANK", debit: updated.amount, credit: 0 },
            { account: "2010-ESCROW-LIABILITY", debit: 0, credit: updated.amount },
          ],
        },
      });

      return [200, { success: true, received: true, applied: true, intentId, status: "CAPTURED", escrowStatus: "locked", rrn }];
    }

    if (req.method === "POST" && /\/escrow\/lock$/.test(urlPath)) {
      const id = body.paymentId || `pay_${crypto.randomUUID().slice(0, 8)}`;
      const orderId = body.orderId || "ord_unknown";
      const amount = round2(body.amountInr ?? body.amount ?? 0);
      const upiLink = `upi://pay?pa=logikchain.escrow@icici&pn=Logikchain%20Escrow&am=${amount.toFixed(2)}&cu=INR&tr=${id}`;
      db.prepare(
        `INSERT OR REPLACE INTO payments (id, order_id, amount, status, escrow_status, upi_link, qr_string, rrn)
         VALUES (?, ?, ?, 'CAPTURED', 'locked', ?, ?, ?)`,
      ).run(id, orderId, amount, upiLink, `LC_UPI_QR|${id}|${orderId}|${amount.toFixed(2)}`, `RRN${Date.now()}`);
      recordOutbox(db, "payments-service", "Payment", id, "INSERT", { id, orderId, amount, escrowStatus: "locked" }, "PaymentIntents");
      return [200, { success: true, paymentId: id, orderId, escrowStatus: "locked", amount, upiLink }];
    }

    if (req.method === "POST" && /\/escrow\/release$/.test(urlPath)) {
      const orderId = body.orderId || "ord_unknown";
      db.prepare(`UPDATE payments SET escrow_status = 'released', status = 'settled', updated_at = datetime('now') WHERE order_id = ?`).run(
        orderId,
      );
      const payment = db.prepare(`SELECT * FROM payments WHERE order_id = ?`).get(orderId);
      recordOutbox(db, "payments-service", "Payment", orderId, "UPDATE", { orderId, escrowStatus: "released" }, "PaymentIntents");
      if (payment) {
        await callService(4009, "/v1/finance/journal-entries", {
          method: "POST",
          body: {
            referenceId: orderId,
            description: `Escrow released upon OTP delivery (${orderId})`,
            lines: [
              { account: "2010-ESCROW-LIABILITY", debit: payment.amount, credit: 0 },
              { account: "2020-SUPPLIER-PAYABLE", debit: 0, credit: payment.amount },
            ],
          },
        });
      }
      return [200, { success: true, orderId, escrowStatus: "released" }];
    }

    if (req.method === "POST" && (/\/payments\/[^/]+\/refund$/.test(urlPath) || /\/orders\/[^/]+\/refunds$/.test(urlPath))) {
      const parts = urlPath.split("/");
      const targetId = parts[parts.length - 2];
      const payment =
        db.prepare(`SELECT * FROM payments WHERE id = ? OR order_id = ? ORDER BY created_at DESC LIMIT 1`).get(targetId, targetId);

      const refundAmount = round2(body.amount ?? payment?.amount ?? 0);
      if (refundAmount <= 0) return apiError(422, "INVALID_AMOUNT", "Refund amount must be positive");
      const paymentId = payment?.id || targetId;
      const orderId = payment?.order_id || body.orderId || targetId;
      const refundId = `ref_${crypto.randomUUID().slice(0, 8)}`;
      const creditNoteNumber = `CN-${new Date().getFullYear()}-${String(Math.floor(100000 + Math.random() * 900000))}`;
      const gstRate = Number(payment?.gst_rate ?? 5);
      const taxableAmount = round2(refundAmount / (1 + gstRate / 100));
      const gstTotal = round2(refundAmount - taxableAmount);
      const cgstAmount = round2(gstTotal / 2);
      const sgstAmount = round2(gstTotal - cgstAmount);

      db.prepare(
        `INSERT INTO payment_refunds (
           refund_id, payment_id, order_id, amount, reason, credit_note_number,
           taxable_amount, cgst_amount, sgst_amount, status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PROCESSED')`,
      ).run(refundId, paymentId, orderId, refundAmount, body.reason || body.reasonNote || "Order refund", creditNoteNumber, taxableAmount, cgstAmount, sgstAmount);

      if (payment) {
        db.prepare(`UPDATE payments SET status = 'REFUNDED', escrow_status = 'refunded', updated_at = datetime('now') WHERE id = ?`).run(
          payment.id,
        );
      }

      const refund = db.prepare(`SELECT * FROM payment_refunds WHERE refund_id = ?`).get(refundId);
      recordOutbox(db, "payments-service", "Refund", refundId, "INSERT", refund, "PaymentIntents");

      await callService(4009, "/v1/finance/journal-entries", {
        method: "POST",
        body: {
          referenceId: orderId,
          description: `Refund & GST Credit Note ${creditNoteNumber}`,
          lines: [
            { account: "2010-ESCROW-LIABILITY", debit: refundAmount, credit: 0 },
            { account: "1005-NODAL-BANK", debit: 0, credit: refundAmount },
          ],
        },
      });

      return [201, { success: true, refund }];
    }

    if (req.method === "GET" && /\/payments\/[^/]+\/credit-note$/.test(urlPath)) {
      const parts = urlPath.split("/");
      const paymentId = parts[parts.length - 2];
      const refund = db
        .prepare(`SELECT * FROM payment_refunds WHERE payment_id = ? OR order_id = ? ORDER BY created_at DESC LIMIT 1`)
        .get(paymentId, paymentId);
      if (!refund) return apiError(404, "NOT_FOUND", `No credit note found for ${paymentId}`);
      return [
        200,
        {
          success: true,
          creditNote: {
            creditNoteNumber: refund.credit_note_number,
            paymentId: refund.payment_id,
            orderId: refund.order_id,
            totalRefundAmount: Number(refund.amount),
            taxableAmount: Number(refund.taxable_amount),
            cgst: Number(refund.cgst_amount),
            sgst: Number(refund.sgst_amount),
            issuedAt: refund.created_at,
          },
        },
      ];
    }

    if (req.method === "GET" && /\/payments\/[^/]+\/refunds$/.test(urlPath)) {
      const parts = urlPath.split("/");
      const paymentId = parts[parts.length - 2];
      const refunds = db
        .prepare(`SELECT * FROM payment_refunds WHERE payment_id = ? OR order_id = ? ORDER BY created_at DESC`)
        .all(paymentId, paymentId);
      return [200, { success: true, refunds }];
    }

    return null;
  },
};
