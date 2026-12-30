# Feature Specification: Double-Entry Ledger, Reconciliation & Tax

**Feature Directory**: `015-finance-ledger-tax`
**Created**: 2026-12-28
**Last Refreshed**: 2026-12-30
**Status**: Draft — Reverse-Engineered Baseline (Ready for Clarify)
**Layer**: Layer 3 — Money & Commercial
**Constitution Baseline**: v2.2.0 (Web PWA Only, Mobile-Centric, Direct Firebase Persistence)

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: Double-entry journal entries (`JournalEntries`), Supplier financial dashboard summary, aggregate financial reporting, and declared target compliance entities (`TaxProfiles`, `TdsConfigurations`, `TdsDeductions`, `TdsChallans`, `TdsCertificates`, `ReconciliationRuns`, `ReconciliationExceptions`, `AccountingPeriods`)
- **Backend Service**: `finance-service` (`:4009`)
- **Affected Portals**: Supplier (dashboard KPI tiles, Finance ledger & TDS 194C tab), Support (Cash 3-way reconciliation & period close card, read-only GST TaxProfiles list in Plans)
- **Dependencies**: `001-identity-access` (Supplier/Support scope), `002-platform-config` (category default GST rates), `003-audit-governance` (append-only `AuditLogEntries`), `010-payments-refunds`, `011-cash-custody`, `013-payouts-beneficiaries`
- **Migrates From / Legacy Context**: Ledger/reconciliation/tax parts of `specs/_archive/002-support-agent-portal` & `specs/_archive/003-supplier-portal`, `_archive/work-management/EPIC-09-FINANCE-LEDGER-TAX.md`

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Double-Entry Journal Recording, Ledger Read & Zero-Sum Check (Priority: P1 — Implemented Core)

As an approved **Supplier** or finance operator, I want to record debit/credit journal entries, view the read-only ledger, and see a live zero-sum balance check (`|totalDebit - totalCredit| < 0.01`), so accounting integrity across credits, debits, and references is visible.

**Why this priority**: Balanced double-entry journals anchor every financial audit and statutory close.

**Independent Test**: Record matching debit and credit journal entries sharing a `referenceId`. Query journal entries and verify `totalDebit`, `totalCredit`, and `zeroSumBalanced: true`.

**Acceptance Scenarios**:

1. **Given** a journal entry submitted with `account`, `debit`, `credit`, `referenceId`, and `description`, **When** saved, **Then** it records with `createdAt`.
2. **Given** an approved **Supplier** querying journal entries or the read-only ledger, **When** loaded, **Then** up to the latest `200` entries return with `totalDebit`, `totalCredit`, and `zeroSumBalanced` (`|debit - credit| < 0.01`) *(tenant scoping gap noted below)*.

---

### User Story 2 - Supplier Financial Dashboard & Aggregate Financial Report (Priority: P1 — Implemented Core)

As an approved **Supplier**, I want a quick dashboard overview of GMV, escrow reserve, available payout, and active subscription tier; and as a finance operator, I want an aggregate financial report summarizing entry count, total debit, and total credit.

**Why this priority**: Gives Suppliers immediate visibility into business performance and working capital.

**Independent Test**: Load Supplier Dashboard (`/dashboard`) and confirm GMV/escrow/subscription tiles render; query `GET /v1/reports/financial` and verify aggregate totals return.

**Acceptance Scenarios**:

1. **Given** an approved **Supplier** loading their dashboard, **When** queried, **Then** credits matching their `supplierId` prefix aggregate into GMV/escrow/payout KPIs alongside active subscription details *(currently falls back to hardcoded demo metrics when ledger data is absent)*.
2. **Given** an authorized finance operator calling the financial report, **When** loaded, **Then** aggregate entry count, total debit, and total credit return.

---

### User Story 3 - TDS 194C/194O, 3-Way Reconciliation, Period Close & GST Tax Profiles (Priority: P2 — UI-Present, Backend Pending)

As a **Supplier** or **Support** finance operator, I want statutory **TDS (194C/194O)** tracking with challans/BSR deposits and certificates, **3-way bank/gateway/ledger reconciliation** runs with exception handling, **accounting period close/reopen** locks, and central **GST `TaxProfiles`** (moved here per `002-platform-config` Q2), so statutory compliance is verifiable end-to-end.

**Why this priority**: Required for Indian statutory accounting compliance and already exposed in Supplier Finance, Support Cash, and Support Plans UIs.

**Independent Test**: Inspect Supplier Finance → Double-Entry Ledger & TDS 194C tab (`/finance`), Support Cash → 3-Way Bank Reconciliation & Period Close card (`/cash`), and Support Plans → Commodity GST Profiles (`/plans`) *(all corresponding backend endpoints are unimplemented — see Upstream Alignment Notes)*.

**Acceptance Scenarios**:

1. **Given** a **Supplier** opening the Ledger & TDS tab, **When** loaded, **Then** zero-sum check, TDS tiles, challan submission form, and latest journal entries display *(TDS persistence pending backend)*.
2. **Given** a **Support** agent opening Support Cash, **When** viewing reconciliation & period controls, **Then** reconciliation run triggers and period close/reopen actions display *(pending backend)*.

---

### Edge Cases

- **Zero-Sum Check Scope**: Current zero-sum balance check evaluates only the latest `200` rows with a `0.01` INR tolerance.
- **No Buyer / Merchant / Driver Ledger UI**: Journal, reconciliation, TDS, and tax profile screens are currently Supplier- and Support-only.
- **Currency & Precision**: Journal amounts currently use floating-point numbers with no immutable `currency` field.

---

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 (Journal Recording & Read-Only Ledger)**: System MUST persist `JournalEntries` (`account`, `debit`, `credit`, `referenceId`, `description`, `createdAt`) and compute `totalDebit`, `totalCredit`, and `zeroSumBalanced` (`|totalDebit - totalCredit| < 0.01`).
- **FR-002 (Balanced Double-Entry & Append-Only Enforcement — Target)**: Writes to `JournalEntries` MUST enforce balanced debit/credit pairs, positive amounts, immutable append-only storage (no overwrite/delete on reconcile), open accounting period checks, strict `supplierId` scoping on reads, and immutable `AuditLogEntries` (`003-audit-governance`).
- **FR-003 (Supplier Dashboard & Aggregate Reporting)**: System MUST expose a Supplier-scoped dashboard summary (eliminating hardcoded fallback figures in production) and an aggregate financial report (`entryCount`, `totalDebit`, `totalCredit`).
- **FR-004 (Tax Profiles Ownership)**: Per `002-platform-config` Q2, `015-finance-ledger-tax` (`finance-service`) is the sole authoritative owner for commodity GST `TaxProfiles` (migrating off `config-service`).
- **FR-005 (TDS, 3-Way Reconciliation & Period Close — Target)**: System defines canonical contract boundaries for TDS `194C`/`194O` configurations/deductions/challans/certificates, 3-way reconciliation runs/exceptions, and accounting period close/reopen locks.
- **FR-006 (Mobile-Centric UI & Web PWA Scope)**: Supplier ledger/dashboard and Support reconciliation/tax screens MUST be mobile-first (`360–430 px` baseline, `>= 44×44 px` touch targets, zero unintended horizontal overflow) for the **Web PWA only**.

### Key Entities

- **JournalEntry** (`JournalEntries` — backend SQLite currently): `id`, `account`, `debit`, `credit`, `referenceId`, `description`, and `createdAt`.
- **TaxProfile** (`TaxProfiles` — target owner here): Commodity GST tax profile linked to categories and HSN codes.
- **TdsConfiguration / TdsDeduction / TdsChallan / TdsCertificate** *(declared in rules/UI, pending backend)*: Statutory TDS register and filing artifacts.
- **ReconciliationRun / ReconciliationException / AccountingPeriod** *(declared in rules/UI, pending backend)*: 3-way bank/gateway/ledger reconciliation runs, exception tickets, and period lock states.

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 0 unbalanced journal entry batches can be posted once balanced-write enforcement is enabled.
- **SC-002**: 0 **Suppliers** can read another Supplier's ledger or journal entries once tenant scoping is enforced.
- **SC-003**: 0 `JournalEntries` records are overwritten or deleted during sync or reconciliation.
- **SC-004**: 100% of Supplier finance/dashboard and Support reconciliation/tax screens render with zero unintended horizontal overflow and `>= 44×44 px` touch targets on `360–430 px` viewports.

---

## Out of Scope

- Payment intent capture & refunds — owned by `010-payments-refunds`.
- CoD cash custody — owned by `011-cash-custody`.
- Beneficiary verification & payouts — owned by `013-payouts-beneficiaries`.
- Product category default GST rates — owned by `002-platform-config`.
- Subscription plans & billing invoices — owned by `014-subscriptions-billing`.
- Native Android/iOS apps — **Web PWA only** per Constitution v2.2.0.

---

## Assumptions

- **Upstream Alignment Notes *(Non-Normative Review Context)***: Current codebase inspection identified major gaps and defects to resolve during `/speckit-clarify`, `/speckit-plan`, and implementation:
  1. **Tenant isolation leaks**: `GET /v1/finance/ledger` and `GET /v1/finance/journal-entries` return **all rows across all Suppliers** with no `WHERE supplier_id` filter.
  2. **Integrity, auth & immutability gaps**: `POST /v1/finance/journal-entries` lacks role/auth checks, allows unbalanced single-leg entries, skips accounting-period and positive-amount checks, emits zero outbox events or `AuditLogEntries`, and ignores `Idempotency-Key`. `GET /v1/reports/financial` lacks role checks inside Rust. `reconcile`/inbound sync can overwrite/delete `journal_entries` rows (no DB append-only constraint).
  3. **Hardcoded mock data & semantic bugs**: `handle_supplier_dashboard` returns hardcoded `gmvInr: 42860.0`, `escrowReserveInr: 18450.0`, `availablePayoutInr: 24410.0`, and conflicting `plan_growth_supplier` limits (`014` mismatch); `pendingPayoutsInr` computes `(total_debit - total_credit).max(0.0)`.
  4. **Unimplemented TDS, recon, period & tax endpoints**: TDS register/challans/certificates, 3-way reconciliation runs/exceptions, accounting period close/reopen, credit notes, and `TaxProfiles` / `TdsConfigurations` CRUD are all unimplemented. `TaxProfiles` routes diverge between `microservices.ts` (`/v1/config/tax-profiles/:id`) and `ops.ts` (`/v1/tax-profiles/:id`).
  5. **Hardcoded UI periods & rules gap**: `SupplierFinancePage` hardcodes `taxPeriod: "2026-Q4"`, `SupportCashPage` hardcodes `periodId: "2026-12"`. `JournalEntries` is absent from `firestore.rules` (denied by catch-all). `finance-service` persists to SQLite WAL + outbox rather than direct Cloud Firestore.
