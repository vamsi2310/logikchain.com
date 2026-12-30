# API Contract: Payments, Escrow & Refunds (`010-payments-refunds`)

All endpoints route through `/v1/**` on API Gateway to `payments-service` (`:4005`). Entries marked **Target** are already mounted/called by gateway or UI but unimplemented in `payments-service`.

## Currently Implemented Endpoints

| Method | Path | Role / Guard | Key Rules & Status |
| :--- | :--- | :--- | :--- |
| `POST` | `/v1/payments/escrow/lock` *(alias: `/payments/escrow/lock`)* | **Target**: internal/authenticated + `Idempotency-Key` *(currently unguarded)* | Target: validate `orderId` & `amount > 0`; emit `Payments`/`PaymentIntents` + `AuditLogEntries`. |
| `POST` | `/v1/payments/escrow/release` *(alias: `/payments/escrow/release`)* | **Target**: internal/authenticated + `Idempotency-Key` *(currently unguarded)* | Target: return `404` if 0 rows matched; emit outbox + `AuditLogEntries`. |

## Target Endpoints (Called by UI / Gateway, Pending Backend)

| Method | Path | Role / Guard | Key Rules |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/payments` | `support` (all) or owning `buyer`/`supplier` | Paginated payment & refund list for `SupportCashPage`. |
| `POST` | `/v1/payments/intent` *(alias: `/v1/payment-intents`)* | Approved `buyer`/`merchant` / `orders-service` | Server-calculated `amountPaise`, `currency: "INR"`, `Idempotency-Key`. |
| `POST` | `/v1/payment-intents/:id:capture` | Owning `buyer` / webhook | Verifies real gateway reference (no fake client `RRN`). |
| `POST` | `/v1/payments/:id/refund` *(alias: `/v1/orders/:id/refunds`)* | `require_support_session` | Issues `RefundTransactions` + GST `CreditNotes` (CGST/SGST); `Idempotency-Key` + `AuditLogEntries`. |
| `POST` | `/v1/webhooks/gateway` *(alias: `/api/v1/payments/webhook`)* | Public (raw-body **HMAC-SHA256**) | Processes each `providerTransactionId` at most once. |

## Sync Endpoints (Internal)
- `GET /health`, `GET /sync/status`, `POST /sync/trigger`, `POST /internal/sync-inbound`, `POST /internal/reconcile`
