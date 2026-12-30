# Research: Double-Entry Ledger, Reconciliation & Tax (`015-finance-ledger-tax`)

## Decision 1: Balanced, Append-Only Double-Entry Journals
- **Decision**: Require `POST /v1/finance/journal-entries` to accept a batch of legs whose integer minor-unit `sum(debitPaise) == sum(creditPaise)` (`> 0`), verify the target `AccountingPeriod` is `open`, persist append-only (corrections posted as reversing entries — never UPDATE/DELETE during reconcile), and emit `AuditLogEntries` + Firestore outbox events.
- **Rationale**: Eliminates unbalanced single-leg writes, mutable reconcile overwrites, and floating-point drift (Constitution Principle IV).
- **Alternatives considered**: Accepting single-leg entries with read-only zero-sum indicator (rejected — hides accounting defects).

## Decision 2: Consolidate `TaxProfiles` Ownership in `finance-service`
- **Decision**: Standardize all commodity GST `TaxProfiles` reads/writes onto `/v1/tax-profiles/:id` inside `finance-service` (matching `002-platform-config` Q2 and existing gateway routing), retiring `/v1/config/tax-profiles/:id` in `microservices.ts`.
- **Rationale**: Keeps statutory GST slabs and TDS rules under one Layer 3 finance boundary.
- **Alternatives considered**: Leaving `TaxProfiles` split across `config-service` and `finance-service` (rejected).

## Decision 3: Eliminate Hardcoded Supplier Dashboard Fallbacks
- **Decision**: Compute `gmvInr`, `escrowReserveInr`, `availablePayoutInr`, and `pendingPayoutsInr` strictly from scoped real records (returning `0` when empty) and read active subscription details from `014-subscriptions-billing` (`config-service`).
- **Rationale**: Returning fake `₹42,860` / `₹18,450` / `₹24,410` numbers misleads real Suppliers about their finances.
- **Alternatives considered**: Leaving fallback numbers for demo feel (rejected — financial UI must never fabricate balances).
