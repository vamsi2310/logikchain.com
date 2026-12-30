# Implementation Plan: Double-Entry Ledger, Reconciliation & Tax

**Branch**: `015-finance-ledger-tax` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

## Summary

Harden `finance-service` (`:4009`) against tenant-isolation leaks, unbalanced journal writes, and mock fallbacks, and implement statutory compliance ownership (`TaxProfiles` moved from `002-platform-config` Q2): enforce `supplier_id` scoping on `GET /v1/finance/ledger` and `GET /v1/finance/journal-entries`; require auth, balanced debit/credit pairs, positive integer minor units (`INR`), open accounting periods, `Idempotency-Key`, append-only immutability (no overwrite/delete on reconcile), outbox emission, and `AuditLogEntries` on `POST /v1/finance/journal-entries`; restrict `GET /v1/reports/financial`; remove hardcoded dashboard metrics (`42860.0`/`18450.0`/`24410.0`) and conflicting `plan_growth_supplier` limits; unify `TaxProfiles` onto `/v1/tax-profiles/:id`; and implement TDS (`194C`/`194O`), 3-way reconciliation, and accounting period close/reopen.

## Technical Context

**Language/Version**: Rust 2021 (Axum, Tokio in `finance-service`), TypeScript 5.7 (React 19, Vite 6)

**Primary Dependencies**: `logikchain-common`, `firebase-bridge`, `003-audit-governance` (`AuditLogEntries`), `014-subscriptions-billing` (active plan limits)

**Storage**: Currently SQLite WAL (`finance.db`: `journal_entries`; outbox NOT emitted on write!); target append-only Cloud Firestore `JournalEntries`, `TaxProfiles`, `TdsConfigurations`, `TdsDeductions`, `TdsChallans`, `TdsCertificates`, `ReconciliationRuns`, `ReconciliationExceptions`, `AccountingPeriods`

**Testing**: `cargo check`/`cargo test` in `finance-service` (balanced double-entry write, supplier scoping, immutable append-only, closed-period rejection), `tsc -b`, `vite build`, Playwright mobile E2E

**Target Platform**: Web PWA (`app/`, `360–430 px` primary viewport) + Cloud Run (`asia-south1`: `finance-service`)

**Project Type**: Full-stack web application (`app/` + `microservices/rust-services/services/finance-service`)

**Performance Goals**: Zero-sum check aggregates across full period scope (not truncated to latest 200 rows)

**Constraints**: Web PWA only; balanced double-entry only; append-only `JournalEntries` (reversal entries for corrections, never UPDATE/DELETE); strict `supplierId` isolation; `TaxProfiles` owned exclusively here

**Scale/Scope**: `finance-service/src/main.rs`, `firestore.rules`, `SupplierPages.tsx`, `SupportPages.tsx`, `app/src/api/{microservices,ops}.ts`

## Constitution Check (Honest Baseline vs Planned State)

| Principle | Current Code | Planned State | Notes / Remediation |
| :--- | :---: | :---: | :--- |
| I. Contract-First & Single Source of Truth | **FAIL** | PASS | `TaxProfiles` route diverges (`microservices.ts` `/v1/config/tax-profiles/:id` vs `ops.ts` `/v1/tax-profiles/:id`); hardcoded conflicting `plan_growth_supplier` limits; 11 UI routes unimplemented. |
| II. Thin Clients & Official-Client Boundary | **WARN** | PASS | `SupplierFinancePage` hardcodes `taxPeriod: "2026-Q4"`, `SupportCashPage` hardcodes `periodId: "2026-12"`, and dashboard returns hardcoded mock figures. |
| III. Server-Authoritative Security & App Check | **FAIL** | PASS | **Tenant isolation leaks**: `GET /v1/finance/ledger` and `/journal-entries` return all Suppliers' rows; `POST /v1/finance/journal-entries` and `GET /v1/reports/financial` lack role/auth guards in Rust. |
| IV. Financial Integrity & Audit Immutability | **FAIL** | PASS | Allows unbalanced single-leg entries, zero `AuditLogEntries`, zero `Idempotency-Key`, `f64` floats, no period lock, and reconcile can overwrite/delete `journal_entries`! Semantic bug on `pendingPayoutsInr`. |
| V. Service Isolation & Direct Firebase Persistence | **WARN** | PASS | `handle_create_journal` emits zero outbox events; `JournalEntries` absent from `firestore.rules`; SQLite WAL multi-instance deploy (`--max-instances=10`). |
| VI. Verification, Type Safety & Env Isolation | **WARN** | PASS | Add unit tests for balanced pairs, supplier scoping, immutability, and closed-period rejection. |
| VII. Mobile-Centric UI for All Roles | **PASS** | PASS | Supplier Finance & Support Cash reconciliation cards target mobile widths; verify ledger table scrolls cleanly inside card wrapper at `360–430 px`. |

## Project Structure

### Documentation (this feature)

```text
specs/015-finance-ledger-tax/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/requirements.md
└── contracts/finance-api.md
```

### Target Source Files

```text
microservices/rust-services/services/finance-service/src/main.rs  # Scope ledger/journals by supplier_id; balanced batch writes; append-only (no overwrite/delete); auth on write/report; remove mock dashboard fallbacks; implement /v1/tax-profiles, TDS, 3-way recon, period close/reopen
firestore.rules                                                   # Add JournalEntries (allow write: if false) + lock TaxProfiles/Tds*/Reconciliation*/AccountingPeriods writes to false
app/src/api/{microservices,ops}.ts                                # Unify TaxProfiles calls on /v1/tax-profiles/:id
app/src/pages/{supplier/SupplierPages,support/SupportPages}.tsx   # Remove hardcoded taxPeriod/periodId
```

## Complexity Tracking

No unjustified Constitution exceptions. Enforcing tenant isolation, balanced append-only journals, and audit entries directly resolves Principles III and IV.
