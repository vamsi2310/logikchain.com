# Research: Merchant Trade Credit (`012-merchant-credit`)

## Decision 1: Scope Credit Lines Strictly per `(supplierId, merchantUid)`
- **Decision**: Add `supplier_id` ownership to `credit_lines` (or transition to `CreditProfiles` keyed by `{supplierId}_{merchantUid}`) and filter `GET /v1/credit/profiles` strictly by `supplier_id` from `ensure_supplier_scope`.
- **Rationale**: Eliminates the verified cross-supplier leak where Supplier A sees every Merchant's credit line platform-wide.
- **Alternatives considered**: Global single credit line per Merchant (rejected — violates multi-supplier isolation from `001-identity-access`).

## Decision 2: Atomic Limit Update & Immutable Decision State on Review
- **Decision**: Reject reviews on requests no longer in `pending` (`409`), require `approvedLimitInr > 0` on `APPROVE`, atomically update `credit_lines.credit_limit` and adjust `available_balance` by the delta, and emit both `CreditIncreaseRequests` and `CreditLines` outbox events alongside `AuditLogEntries`.
- **Rationale**: Prevents approving requests that have no real effect on purchasing headroom and prevents flipping historical decisions.
- **Alternatives considered**: Updating only the request row (rejected — broken UX and inconsistent ledger).

## Decision 3: Align UI Directly to Canonical Backend Contract
- **Decision**: Update `MerchantCreditPage` to send `{ userId }` on `/v1/credit/score` and `SupplierFinancePage` to call `POST /v1/credit-increase-requests/:id/review` with uppercase `APPROVE | REJECT`, `reason`, and `approvedLimitInr`, reading camelCase response fields.
- **Rationale**: Fixes 3 guaranteed runtime mismatches between React UI and `credit-service`.
- **Alternatives considered**: Adding duplicate aliases in Rust (rejected — violates Principle I).
