# Quickstart Validation: Merchant Trade Credit (`012-merchant-credit`)

## Prerequisites
- `app/` dev server, `api-gateway`, `credit-service` (`:4008`), `firebase-bridge` (`:4050`), approved Merchant and two distinct Supplier accounts (A and B).

## Validation Scenarios
1. **Scoring & Profile Read**: Submit `POST /v1/credit/score` with `{ userId }` → confirm `CreditLines` record persists (`status: "active"`). Query `/v1/credit/profiles` as Supplier A and verify Supplier B's records are excluded (once scoped).
2. **Increase Request Review & Audit**: Review a pending request with `APPROVE` + mandatory `reason` + `approvedLimitInr` → confirm `status: "approved"`, `APPROVE_MERCHANT_CREDIT` audit flushed to Firestore, and (once fixed) `credit_lines.credit_limit` updates immediately.
3. **Validation Rejections**: Submit review with empty `reason` or invalid decision value → confirm rejected. Attempt to re-review an already decided request → confirm `409` (target fix).
4. **2-Phase Hold Integration *(Target)***: Place wholesale order exceeding `availableBalance` → confirm `402`.
5. **Automated Checks**: `npm --prefix app run build`, `cargo check && cargo test` in `credit-service`.
