# API Contract: Cash Custody, Handovers & Discrepancies (`011-cash-custody`)

All endpoints route through `/v1/**` on API Gateway to `cash-service` (`:4007`).

## Currently Implemented Endpoints

| Method | Path | Role / Guard | Key Rules & Status |
| :--- | :--- | :--- | :--- |
| `POST` | `/v1/cash/collect` *(aliases: `/v1/cash/collections`, `/cash/collect`)* | **Target**: approved `vehicle`/`merchant` + `Idempotency-Key` *(currently unguarded)* | Target: validate `amount > 0`, ₹50k limit, emit `CashEntries` outbox + `AuditLogEntries`. |
| `GET` | `/v1/cash/custody` | `support \| vehicle \| supplier \| merchant` | `support` sees up to 200; others filtered to `collectedBy == uid`. Target: unify shape w/ UI. |
| `GET` | `/v1/cash/summary/:driver_id` | **Target**: `support \| supplier` or matching `vehicle` *(currently allows empty UID / `buyer`)* | Returns `{ driverId, entryCount, totalCollected, settledAmount, inCustodyAmount }`. Target: add `dailyLimit`, `remainingHeadroom`, `isLocked`. |
| `POST` | `/v1/merchant/retail-orders/:order_id/collect-cash` | **Target**: owning approved `merchant` + `Idempotency-Key` *(currently unguarded)* | Validates `collectedAmount > 0`; writes `MerchantSettlementLedger` + `Orders` update. Target: verify order total & sync `orders-service`. |

## Target Endpoints (UI-Present, Pending Backend)

| Method | Path | Role / Guard | Key Rules |
| :--- | :--- | :--- | :--- |
| `POST` | `/v1/cash-settlements/:id:declare` | `vehicle` / `merchant` | Declares cash turn-in handover; generates hashed 6-digit OTP. |
| `POST` | `/v1/cash-settlements/:id:confirm` | Recipient (`merchant` / `supplier`) | Constant-time OTP verification; transitions `collected → settled`. |
| `POST` | `/v1/cash-discrepancies` | `supplier` / `merchant` | Flags shortfall; locks collector custody. |
| `PATCH` | `/v1/cash-discrepancies/:id` | `require_support_session` | Resolves discrepancy with mandatory reason; unlocks custody; writes audit. |
| `POST` | `/v1/handover-codes:resend`, `/v1/verification-code-batches`, `/v1/verification-fallbacks` | Role-scoped / `support` | Offline verification fallback lifecycle. |

## Sync Endpoints (Internal)
- `GET /health`, `GET /sync/status`, `POST /sync/trigger`, `POST /internal/sync-inbound`, `POST /internal/reconcile`
