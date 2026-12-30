# Research: Payments, Escrow & Refunds (`010-payments-refunds`)

## Decision 1: Integer Minor Units (Paise) + Immutable `currency: "INR"`
- **Decision**: Move monetary calculations and storage from IEEE-754 `f64` floats to integer minor units (`amountPaise`) with immutable `currency: "INR"`, rejecting missing/zero/negative amounts.
- **Rationale**: Eliminates floating-point rounding drift in CGST/SGST splits and refund reconciliations (Constitution Principle IV).
- **Alternatives considered**: Keeping `f64` `REAL` columns (rejected — rounding bugs in tax splits).

## Decision 2: Raw-Body HMAC Webhook Authentication & At-Most-Once Provider IDs
- **Decision**: Preserve raw request bytes before JSON parsing in `/v1/webhooks/gateway` and `/api/v1/payments/webhook`, verify HMAC-SHA256 in constant time using a Secret Manager key, and enforce a `UNIQUE` constraint on `providerTransactionId`.
- **Rationale**: Satisfies Constitution v2.2.0 Principles III and IV and prevents spoofed or replayed callbacks.
- **Alternatives considered**: Trusting parsed JSON or user JWTs on webhooks (rejected).

## Decision 3: Align Collection Names to Rules & Fix Release Outbox Drift
- **Decision**: Consolidate onto `PaymentIntents`, `PaymentTransactions`, `PaymentStatusEvents`, `RefundTransactions`, and `CreditNotes` (matching `firestore.rules` and gateway health) and emit outbox + `AuditLogEntries` on every escrow lock, release, capture, and refund.
- **Rationale**: Eliminates the split between `payments-service` (`Payments`) and `firestore.rules`/`firebase-bridge`.
- **Alternatives considered**: Adding a legacy `Payments` rule (rejected — splits source of truth).
