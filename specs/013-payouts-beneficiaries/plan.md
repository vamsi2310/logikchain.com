# Implementation Plan: Beneficiaries, Payouts & Dual-Approval SoD

**Branch**: `013-payouts-beneficiaries` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

## Summary

Close the dual-approval SoD bypass, add KMS-backed beneficiary secret storage, build the missing Support financial review UI, and align Driver/Supplier payout screens with `payouts-service` (`:4006`): remove caller-supplied `secondApproverUid` from `POST /v1/payouts/:id/review` (require a second distinct authenticated Support session for amounts `> ₹50,000`) and block re-reviewing `APPROVED`/`REJECTED` requests; store encrypted bank/VPA references (`kmsCipherRef`) + masked labels instead of empty account columns; harden `POST /v1/payouts/batch` (auth, verified/cooled check, custody gate, TDS, audit, idempotency); implement the HMAC-verified `/v1/webhooks/payout-settlement` handler setting `SETTLED` + `utr`; emit Firestore outbox events for `beneficiary_accounts`, `payout_requests`, and `payouts`; build Support UI screens consuming `supportApi.{getFinancialQueue,verifyBeneficiary,reviewPayout}`; and reconcile Driver (`vehicle`) access & UI payloads.

## Technical Context

**Language/Version**: Rust 2021 (Axum, Tokio in `payouts-service`), TypeScript 5.7 (React 19, Vite 6), Node.js `>=22` (`gateway`, `firebase-bridge`)

**Primary Dependencies**: `logikchain-common`, `firebase-bridge`, Cloud KMS / Secret Manager, HMAC-SHA256 webhook verifier, `003-audit-governance` (VPA check & audit), `011-cash-custody`, `015-finance-ledger-tax`

**Storage**: Currently SQLite WAL (`payouts.db`: `payouts`, `beneficiary_accounts`, `payout_requests`) + outbox (`AuditLogEntries` only!); target Firestore `BeneficiaryAccounts` (`allow read, write: if false`), `PayoutTransactions`, `PayoutStatusEvents`, `DriverEarnings`

**Testing**: `cargo check`/`cargo test` in `payouts-service` (24h cooling, self-approval block, 2-agent dual approval > ₹50k, `SETTLED` immutability, HMAC settlement webhook), `tsc -b`, `vite build`, Playwright mobile E2E

**Target Platform**: Web PWA (`app/`, `360–430 px` primary viewport) + Cloud Run (`asia-south1`: `payouts-service`)

**Project Type**: Full-stack web application (`app/` + `microservices/rust-services/services/payouts-service`)

**Performance Goals**: Financial review queue & beneficiary checks respond cleanly with strict synchronous audit flushing

**Constraints**: Web PWA only; 24 h cooling period; `PAYOUT_SINGLE_APPROVAL_CEILING_INR` default `50,000`; strict SoD (2 distinct authenticated approvers above ceiling); `SETTLED` immutability; Support proxy blocked on generic writes

**Scale/Scope**: `payouts-service/src/main.rs`, `gateway/src/index.ts`, `DriverPages.tsx`, `SupplierPages.tsx`, `SupportPages.tsx`, `app/src/api/{support,microservices,ops}.ts`

## Constitution Check (Honest Baseline vs Planned State)

| Principle | Current Code | Planned State | Notes / Remediation |
| :--- | :---: | :---: | :--- |
| I. Contract-First & Single Source of Truth | **FAIL** | PASS | Driver/Supplier UIs call mismatched fields/verbs (`PATCH /v1/payout-requests/:id`, lowercase `"bank"`, `{ hubId, amountInr }`); Support review UI absent. |
| II. Thin Clients & Official-Client Boundary | **WARN** | PASS | `DriverEarningsPage` shows hardcoded `₹4,850`/`6 gigs` tiles and falsely claims KMS encryption while backend omits account/VPA columns. |
| III. Server-Authoritative Security & App Check | **FAIL** | PASS | `secondApproverUid` payload lets 1 agent bypass 2-agent approval; `POST /v1/payouts/batch` lacks auth in Rust; `/v1/webhooks/payout-settlement` unimplemented. |
| IV. Financial Integrity & Audit Immutability | **FAIL** | PASS | Already `APPROVED`/`REJECTED` requests can be flipped repeatedly; batch payout skips verification/cooling/custody/TDS/audit; zero `Idempotency-Key` checks. |
| V. Service Isolation & Direct Firebase Persistence | **WARN** | PASS | Entity mutations never push outbox events to Firestore (only `AuditLogEntries`). Target direct Firestore + outbox sync. |
| VI. Verification, Type Safety & Env Isolation | **WARN** | PASS | Add unit tests for SoD dual-approval (rejecting payload spoof), cooling window, status transitions, and HMAC settlement. |
| VII. Mobile-Centric UI for All Roles | **PASS** | PASS | Driver earnings & Supplier finance tabs are mobile-ready; design new Support financial review queue mobile-first (`360–430 px`, `>= 44×44 px`). |

## Project Structure

### Documentation (this feature)

```text
specs/013-payouts-beneficiaries/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/requirements.md
└── contracts/payouts-api.md
```

### Target Source Files

```text
microservices/rust-services/services/payouts-service/src/main.rs  # Remove payload secondApproverUid bypass; block flipping APPROVED/REJECTED; add KMS secret ref + masked label; harden batch payout; add HMAC settlement webhook; emit entity outbox events; Idempotency-Key
app/src/pages/
├── vehicle/DriverPages.tsx                                       # Align payload ("BANK"|"UPI", accountHolderName, beneficiaryId, amountInr); replace hardcoded tiles
├── supplier/SupplierPages.tsx                                    # Align batch/review calls & camelCase keys
└── support/SupportPages.tsx                                      # Build Support Financial Review Queue UI using supportApi.{getFinancialQueue,verifyBeneficiary,reviewPayout}
```

## Complexity Tracking

No unjustified Constitution exceptions. Closing the `secondApproverUid` bypass and adding real KMS secret references directly resolves Principles III and IV.
