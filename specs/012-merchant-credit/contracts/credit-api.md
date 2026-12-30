# API Contract: Merchant Trade Credit (`012-merchant-credit`)

All endpoints route through `/v1/**` on API Gateway to `credit-service` (`:4008`).

## Currently Implemented Endpoints

| Method | Path | Role / Guard | Key Rules & Status |
| :--- | :--- | :--- | :--- |
| `POST` | `/v1/credit/score` *(alias: `/credit/score`)* | **Target**: `require_supplier_session` / `support` *(currently unguarded)* | Requires `userId` (NOT `merchantId`). Prototype sets `score=780`, initial `limit=50000`. Target: emit `CreditLines` outbox. |
| `GET` | `/v1/credit/profiles` | `require_supplier_session` + `ensure_supplier_scope` | **Target fix**: filter `credit_lines` by `supplierId` (currently returns all Suppliers' credit lines!). |
| `GET` | `/v1/credit-increase-requests` | `require_supplier_session` + `ensure_supplier_scope` | Lists `credit_increase_requests` scoped to `supplierId`. |
| `POST` | `/v1/credit-increase-requests/:id/review` | `require_supplier_session` + `ensure_supplier_scope` | Uppercase `decision: "APPROVE" \| "REJECT"`, mandatory `reason`, optional `approvedLimitInr`. Flushes `AuditLogEntries`. Target: reject re-review, validate `> 0`, update `credit_lines`, sync outbox. |

## Target Endpoints (UI-Present, Pending Backend)

| Method | Path | Role / Guard | Key Rules |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/credit/merchants/:id/statement` | Owning `merchant` / `supplier` / `support` | Credit ledger & aging summary. |
| `PUT` | `/v1/credit-profiles/:id/limit` | `require_supplier_session` | Manual limit update with reason & audit. |
| `POST` | `/v1/credit/holds` | Internal (`orders-service`) | 2-phase hold/capture/release (`402` on insufficient headroom). |
| `POST` | `/v1/credit-repayments` & `/:id:confirm` | `merchant` / `supplier` | Structured trade credit repayments (`Idempotency-Key`). |
| `POST` | `/v1/credit-profiles/:id/increase-requests` | Approved `merchant` | Create new limit-increase request. |
| `POST` | `/v1/credit/merchants/:id/{relief,lockdown}` | `require_supplier_session` | +14d harvest relief & lock/unlock circuit breaker. |
| `POST` | `/v1/credit/merchants/:id/suppliers/:supId/terms/accept` | Approved `merchant` | Record digital credit terms acceptance. |

## Sync Endpoints (Internal)
- `GET /health`, `GET /sync/status`, `POST /sync/trigger`, `POST /internal/sync-inbound`, `POST /internal/reconcile`
