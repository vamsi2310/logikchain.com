# API Contract: Beneficiaries, Payouts & Dual-Approval SoD (`013-payouts-beneficiaries`)

All endpoints route through `/v1/**` on API Gateway to `payouts-service` (`:4006`). Gateway blocks `support` mutations on `/payouts`, `/payout-requests`, `/beneficiaries`, `/banking` except explicit `POST` verify/review actions below.

| Method | Path | Role / Guard | Key Rules & Status |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/beneficiaries` | `require_supplier_session` *(target: also owning `vehicle`)* | Scoped by `supplierId`. |
| `POST` | `/v1/beneficiaries` | `require_supplier_session` *(target: also owning `vehicle`)* | Requires `type: "BANK" \| "UPI"`, `accountHolderName`; sets `PENDING` + 24h cooling + `ADD_BENEFICIARY` audit. |
| `POST` | `/v1/beneficiaries/:id/verify` | `require_support_session` *(gateway-allowed)* | `actionType: "BENEFICIARY_VERIFY" \| "BENEFICIARY_BLOCK"` + mandatory `reason` + audit. |
| `GET` | `/v1/payout-requests` | `support \| supplier \| vehicle` | Role-scoped listing. |
| `POST` | `/v1/payout-requests` | `require_supplier_session` *(target: also owning `vehicle`)* | Requires `VERIFIED` (`403`) & expired 24h cooling (`403`); emits `SUBMIT_PAYOUT_REQUEST` audit. |
| `POST` | `/v1/payouts/:id/review` | `require_support_session` *(gateway-allowed)* | Blocks self-approval (`403`), `SETTLED` (`403`), target: `APPROVED`/`REJECTED` (`409`). Above `₹50,000` requires 2 **distinct authenticated** reviewers (remove payload `secondApproverUid` bypass). |
| `POST` | `/v1/payouts/batch` *(alias: `/payouts/batch`)* | **Target**: `require_supplier_session` + guardrails *(currently unguarded in Rust)* | Requires `beneficiaryId`, `amount > 0`. Target: check verified/cooled, custody gate (`011`), TDS (`015`), audit, idempotency. |
| `GET` | `/v1/support/financial-queue` | `require_support_session` | Lists `PENDING` beneficiaries + `PENDING_APPROVAL` requests; emits `READ_FINANCIAL_QUEUE` audit. |
| `POST` | `/v1/webhooks/payout-settlement` | **Target** (public, raw-body **HMAC-SHA256**) | Gateway-mounted, unimplemented in Rust. Marks payout `SETTLED` + `utr` at most once. |

## Sync Endpoints (Internal)
- `GET /health`, `GET /sync/status`, `POST /sync/trigger`, `POST /internal/sync-inbound`, `POST /internal/reconcile`
