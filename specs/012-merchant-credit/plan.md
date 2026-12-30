# Implementation Plan: Merchant Trade Credit

**Branch**: `012-merchant-credit` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

## Summary

Fix the critical cross-supplier data leak, approval state inconsistency, and UI↔backend mismatches in `credit-service` (`:4008`), then complete the trade-credit lifecycle used by `008-wholesale-orders`, `MerchantCreditPage`, and `SupplierFinancePage`: scope `credit_lines` strictly by `supplier_id` inside `GET /v1/credit/profiles`; update `credit_lines.credit_limit`/`available_balance` and emit Firestore outbox events when a `CreditIncreaseRequest` is approved (rejecting re-reviews and non-positive limits); align field casing (`camelCase`) and request route (`POST /v1/credit-increase-requests/:id/review` with uppercase `APPROVE | REJECT`) and `/v1/credit/score` (`userId`); add `firestore.rules` coverage for `CreditLines`; and implement 2-phase credit holds (`402`), repayments, terms acceptance, relief, and lockdown.

## Technical Context

**Language/Version**: Rust 2021 (Axum, Tokio in `credit-service`), TypeScript 5.7 (React 19, Vite 6)

**Primary Dependencies**: `logikchain-common`, `firebase-bridge`, `008-wholesale-orders` (consumer for 2-phase holds), `003-audit-governance`

**Storage**: Currently SQLite WAL (`credit.db`: `credit_lines`, `credit_increase_requests`) + outbox (`AuditLogEntries` only on review; `CreditLines` & `CreditIncreaseRequests` not pushed!); target Firestore `CreditProfiles`, `CreditTransactions`, `CreditIncreaseRequests`

**Testing**: `cargo check`/`cargo test` in `credit-service` (cross-supplier isolation, approval updates limit, re-review blocked, hold `402`), `tsc -b`, `vite build`, Playwright `360–430 px` Merchant/Supplier credit E2E

**Target Platform**: Web PWA (`app/`, `360–430 px` primary viewport) + Cloud Run (`asia-south1`: `credit-service`)

**Project Type**: Full-stack web application (`app/` + `microservices/rust-services/services/credit-service`)

**Performance Goals**: Credit hold checks complete synchronously during wholesale checkout (`008`)

**Constraints**: Web PWA only; strict `supplierId` isolation; immutable `INR` currency; idempotent holds/repayments; mandatory reason + audit on review

**Scale/Scope**: `credit-service/src/main.rs`, `firestore.rules`, `MerchantPages.tsx`, `SupplierPages.tsx`, `app/src/api/microservices.ts`

## Constitution Check (Honest Baseline vs Planned State)

| Principle | Current Code | Planned State | Notes / Remediation |
| :--- | :---: | :---: | :--- |
| I. Contract-First & Single Source of Truth | **FAIL** | PASS | UI sends `{ merchantId }` instead of `{ userId }`, calls `PATCH` instead of `POST .../review`, sends lowercase decisions, and reads snake_case keys. |
| II. Thin Clients & Official-Client Boundary | **WARN** | PASS | UI hardcodes fallback credit values (`₹75k`/`₹28.4k`/`785`) and `sup_ongole_01`. Remove hardcoded fallbacks once live endpoints complete. |
| III. Server-Authoritative Security & App Check | **FAIL** | PASS | **Tenant isolation leak**: `GET /v1/credit/profiles` returns ALL Suppliers' `credit_lines`; `POST /v1/credit/score` has zero auth check. |
| IV. Financial Integrity & Audit Immutability | **FAIL** | PASS | Approving a request never updates `credit_lines` and allows re-reviewing decided requests; zero `Idempotency-Key` checks; wholesale orders skip 2-phase holds. |
| V. Service Isolation & Direct Firebase Persistence | **WARN** | PASS | `handle_score_credit` and `review` emit zero `CreditLines`/`CreditIncreaseRequests` outbox events; `CreditLines` missing from `firestore.rules`. |
| VI. Verification, Type Safety & Env Isolation | **WARN** | PASS | Add unit tests for cross-supplier isolation, approval state mutation, and `402` hold failures. |
| VII. Mobile-Centric UI for All Roles | **PASS** | PASS | Merchant Credit tiles and Supplier underwriting queue render cleanly on mobile. |

## Project Structure

### Documentation (this feature)

```text
specs/012-merchant-credit/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/requirements.md
└── contracts/credit-api.md
```

### Target Source Files

```text
microservices/rust-services/services/credit-service/src/main.rs   # Scope credit_lines by supplier_id; update limit & sync outbox on approve; reject re-reviews & <=0 limits; auth on /score; add 2-phase holds, repayments, relief, terms, lockdown
firestore.rules                                                   # Align CreditLines/CreditProfiles/CreditIncreaseRequests read rules (write: false)
app/src/pages/{merchant/MerchantPages,supplier/SupplierPages}.tsx # Align payload/route/casing ({ userId }, POST .../review, APPROVE|REJECT, camelCase); remove hardcoded fallbacks
```

## Complexity Tracking

No unjustified Constitution exceptions. Fixing tenant isolation and atomic approval updates directly resolves Principles III and IV.
