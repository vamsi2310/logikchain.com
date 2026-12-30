# API Contract: Double-Entry Ledger, Reconciliation & Tax (`015-finance-ledger-tax`)

All endpoints route through `/v1/**` on API Gateway to `finance-service` (`:4009`).

## Currently Implemented Endpoints

| Method | Path | Role / Guard | Key Rules & Status |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/finance/journal-entries` | `require_supplier_session` | Latest 200 rows + `zeroSumBalanced`. **Target fix**: scope by `supplierId`. |
| `POST` | `/v1/finance/journal-entries` *(alias: `/finance/journal-entries`)* | **Target**: internal / `require_support_session` *(currently unguarded)* | Target: balanced batch (`debit == credit`), open period, `Idempotency-Key`, append-only outbox + `AuditLogEntries`. |
| `GET` | `/v1/finance/ledger` | `require_supplier_session` + `ensure_supplier_scope` | **Target fix**: add `WHERE` clause for `supplierId` (currently leaks all Suppliers!). |
| `GET` | `/v1/suppliers/:supplier_id/dashboard` | `require_supplier_session` + `ensure_supplier_scope` | Target: remove hardcoded fallback metrics & fetch subscription from `014`. |
| `GET` | `/v1/reports/financial` | **Target**: `require_support_session` *(currently unguarded in Rust)* | Aggregate `COUNT`, `SUM(debit)`, `SUM(credit)`. |

## Target Endpoints (UI-Present / Q2 Relocated, Pending Backend)

| Method | Path | Role / Guard | Key Rules |
| :--- | :--- | :--- | :--- |
| `PUT` | `/v1/tax-profiles/:id` *(retire `/v1/config/tax-profiles/:id`)* | `require_support_session` | Authoritative GST `TaxProfiles` CRUD (`002` Q2). |
| `PUT` | `/v1/tds-configurations/:id` | `require_support_session` | TDS `194C`/`194O` configuration. |
| `GET` / `POST` | `/v1/tds/register`, `/v1/tds/challans`, `/v1/tds/certificates` | `supplier` / `support` | Statutory TDS tracking & challan/certificate records. |
| `GET` / `POST` / `PATCH` | `/v1/reconciliation-runs`, `/v1/reconciliation-exceptions/:id` | `require_support_session` | 3-way reconciliation runs & exception resolution. |
| `POST` | `/v1/accounting-periods/:id:close`, `/:id:reopen` | `require_support_session` | Period lock/reopen with mandatory audit reason. |

## Sync Endpoints (Internal)
- `GET /health`, `GET /sync/status`, `POST /sync/trigger`, `POST /internal/sync-inbound`, `POST /internal/reconcile`
