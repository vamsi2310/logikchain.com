# Implementation Plan: Cash Custody, Handovers & Discrepancies

**Branch**: `011-cash-custody` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

## Summary

Upgrade `cash-service` (`:4007`) and align Driver/Merchant/Supplier/Support cash UIs to the reverse-engineered `011-cash-custody` baseline: fix critical response-shape mismatches on `getCashCustody` and `getDriverCashSummary`; unify handover API routes (`/v1/cash/handover/*` vs `/v1/cash-settlements/:id:*`); add role/ownership/positive-amount/idempotency checks and `AuditLogEntries` on all mutations; emit missing `CashEntries` outbox events; verify order existence/total/Merchant ownership and synchronously notify `orders-service` on `collect-cash` (fixing `009` pickup handover); implement the **₹50,000** daily custody limit, **6-digit OTP** handovers (`collected → settled`), shortfall discrepancies, and Support resolve/unlock; remove hardcoded `"Supplier Depot Cashier"` and `₹500` shortfall placeholders; and add `firestore.rules` coverage.

## Technical Context

**Language/Version**: Rust 2021 (Axum, Tokio in `cash-service`), TypeScript 5.7 (React 19, Vite 6)

**Primary Dependencies**: `logikchain-common`, `firebase-bridge`, `orders-service` (order validation & payment-status update), `003-audit-governance`

**Storage**: Currently SQLite WAL (`cash.db`: `cash_entries`, unused `otp_hash`) + outbox (`MerchantSettlementLedger`, `Orders` on retail cash collect only); target Firestore `CashLedgerEntries`, `CustodyTransfers`, `CashSettlements`, `CashDiscrepancies`, `VerificationCodeBatches`, `VerificationFallbackAuthorizations`

**Testing**: `cargo check`/`cargo test` in `cash-service` (auth, ₹50k limit, OTP match, idempotency, discrepancy lock), `tsc -b`, `vite build`, Playwright `360–430 px` Driver/Merchant/Supplier/Support E2E

**Target Platform**: Web PWA (`app/`, `360–430 px` primary viewport) + Cloud Run (`asia-south1`: `cash-service`)

**Project Type**: Full-stack web application (`app/` + `microservices/rust-services/services/cash-service`)

**Performance Goals**: Custody summary and retail cash collection respond immediately for counter handover workflows

**Constraints**: Web PWA only; ₹50,000 daily transit limit; 6-digit OTP handover; Support discrepancy unlock online-only with audit reason

**Scale/Scope**: `cash-service/src/main.rs`, `firestore.rules`, `DriverPages.tsx`, `MerchantPages.tsx`, `MerchantRetailOrders.tsx`, `SupplierPages.tsx`, `SupportPages.tsx`, `app/src/api/{microservices,ops}.ts`

## Constitution Check (Honest Baseline vs Planned State)

| Principle | Current Code | Planned State | Notes / Remediation |
| :--- | :---: | :---: | :--- |
| I. Contract-First & Single Source of Truth | **FAIL** | PASS | Response-shape mismatch on custody/summary; `microservices.ts` (`/v1/cash/handover/*`) conflicts with `ops.ts` (`/v1/cash-settlements/:id:*`); missing handover/discrepancy endpoints. |
| II. Thin Clients & Official-Client Boundary | **WARN** | PASS | `handle_collect_retail_cash` trusts client `collectedAmount`; UI hardcodes `recipientId: "Supplier Depot Cashier"` and `₹500` shortfall. |
| III. Server-Authoritative Security & App Check | **FAIL** | PASS | `handle_collect_cash` and `handle_collect_retail_cash` lack role/ownership checks; `handle_cash_summary` permits empty UID or `buyer` to read any Driver's summary. |
| IV. Financial Integrity & Audit Immutability | **FAIL** | PASS | Zero `AuditLogEntries`, zero `Idempotency-Key` checks, `f64` floats, ₹50k limit unenforced, `otp_hash` unused. |
| V. Service Isolation & Direct Firebase Persistence | **FAIL** | PASS | `handle_collect_cash` emits no outbox event; `CashEntries` & `MerchantSettlementLedger` absent from `firestore.rules`; `collect-cash` doesn't sync to `orders-service` SQLite. |
| VI. Verification, Type Safety & Env Isolation | **WARN** | PASS | Add unit tests for custody scoping, summary privacy, ₹50k cap, OTP handover, and retail cash order verification. |
| VII. Mobile-Centric UI for All Roles | **PASS** | PASS | Driver/Merchant/Supplier/Support cash layouts target mobile widths; verify `MerchantRetailOrders` `size="sm"` targets (tracked in `009`). |

## Project Structure

### Documentation (this feature)

```text
specs/011-cash-custody/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/requirements.md
└── contracts/cash-api.md
```

### Target Source Files

```text
microservices/rust-services/services/cash-service/src/main.rs   # Fix auth/summary scoping, outbox, audit, idempotency, positive amount; unify response shapes; verify order on collect-cash + sync orders-service; implement ₹50k limit, OTP handover & discrepancies
firestore.rules                                                 # Add CashEntries/MerchantSettlementLedger (or align to CashLedgerEntries/CashSettlements/CashDiscrepancies) read rules (write: false)
app/src/api/{microservices,ops}.ts                              # Unify handover routes onto one canonical /v1 contract
app/src/pages/{vehicle/DriverPages,merchant/MerchantPages,supplier/SupplierPages,support/SupportPages}.tsx  # Remove hardcoded recipient/₹500 values
```

## Complexity Tracking

No unjustified Constitution exceptions. Fixing summary authorization, `collect-cash` order sync, and audit/idempotency directly resolves Principles I–V.
