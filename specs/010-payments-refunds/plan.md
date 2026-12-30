# Implementation Plan: Payments, Escrow & Refunds

**Branch**: `010-payments-refunds` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

## Summary

Upgrade `payments-service` (`:4005`) from its minimal escrow lock/release stub to match the canonical payment contract consumed by `BuyerCartPage`, `BuyerOrderDetailPage`, `SupportCashPage`, and `gateway`: enforce caller auth, positive finite amounts, immutable `currency: "INR"`, `Idempotency-Key` deduplication, at-most-once provider transaction IDs, and immutable `AuditLogEntries`; fix the missing outbox event on `escrow/release` and `200 OK` on 0 matched rows; implement 2-phase `PaymentIntents` (`create`/`capture`), `RefundTransactions`, GST `CreditNotes` (CGST/SGST), `GET /v1/payments`, and raw-body HMAC webhooks (`/v1/webhooks/gateway`, `/api/v1/payments/webhook`); and align Firestore collection names with `firestore.rules`.

## Technical Context

**Language/Version**: Rust 2021 (Axum, Tokio in `payments-service`), TypeScript 5.7 (React 19, Vite 6), Node.js `>=22` (`gateway`, `firebase-bridge`)

**Primary Dependencies**: `logikchain-common`, `firebase-bridge`, HMAC-SHA256 verifier (raw body), Secret Manager / Cloud KMS for webhook secrets

**Storage**: Currently SQLite WAL (`payments.db`: `payments`) + outbox to `Payments` (missing on release!); target Cloud Firestore collections `PaymentIntents`, `PaymentTransactions`, `PaymentStatusEvents`, `RefundTransactions`, `CreditNotes`

**Testing**: `cargo check`/`cargo test` in `payments-service` (HMAC tampering, idempotency replay, release 404, positive amount), `tsc -b`, `vite build`, Playwright `360–430 px` Buyer/Support E2E

**Target Platform**: Web PWA (`app/`, `360–430 px` primary viewport) + Cloud Run (`asia-south1`: `payments-service`)

**Project Type**: Full-stack web application (`app/` + `microservices/rust-services/services/payments-service`)

**Performance Goals**: Idempotent checkout & webhook callbacks execute safely under retry storms

**Constraints**: Web PWA only; immutable `INR` currency (integer paise recommended); HMAC verification over raw body; zero `AuditLogEntries` omissions; no client-minted `RRN` references

**Scale/Scope**: `payments-service/src/main.rs`, `gateway/src/index.ts`, `firestore.rules`, `BuyerPages.tsx`, `SupportPages.tsx`, `app/src/api/microservices.ts`

## Constitution Check (Honest Baseline vs Planned State)

| Principle | Current Code | Planned State | Notes / Remediation |
| :--- | :---: | :---: | :--- |
| I. Contract-First & Single Source of Truth | **FAIL** | PASS | UI/gateway mount 8 routes missing in `payments-service`; `Payments` vs `PaymentIntents`/`PaymentTransactions` mismatch; gateway health advertises `PaymentIntents`. |
| II. Thin Clients & Official-Client Boundary | **FAIL** | PASS | `escrow/lock` accepts client-supplied `amount`; `BuyerCartPage` mints fake `RRN${Date.now()}`. Replace with server-calculated order totals & verified gateway references. |
| III. Server-Authoritative Security & App Check | **FAIL** | PASS | Zero auth/role checks on `escrow/lock` and `escrow/release`; public webhook routes lack HMAC handlers. Add auth + raw-body HMAC verification. |
| IV. Financial Integrity & Audit Immutability | **FAIL** | PASS | Zero `Idempotency-Key` checks, zero `AuditLogEntries`, `f64` floats without currency, `0.0` default amount, silent `200 OK` on 0-row release. |
| V. Service Isolation & Direct Firebase Persistence | **WARN** | PASS | `escrow/release` omits outbox event; `Payments` absent from `firestore.rules`; SQLite WAL multi-instance deploy (`--max-instances=10`). |
| VI. Verification, Type Safety & Env Isolation | **WARN** | PASS | Add unit tests for HMAC, idempotency, positive amounts, integer minor units, and outbox release sync. |
| VII. Mobile-Centric UI for All Roles | **PASS** | PASS | Buyer UPI modal and Order Detail render cleanly on mobile; verify `SupportCashPage` stacked cards at `360–430 px`. |

## Project Structure

### Documentation (this feature)

```text
specs/010-payments-refunds/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/requirements.md
└── contracts/payments-api.md
```

### Target Source Files

```text
microservices/rust-services/services/payments-service/src/main.rs   # Auth, idempotency, paise/INR, AuditLogEntries, release outbox + 404, PaymentIntents/Refunds/CreditNotes/GET /v1/payments, raw-body HMAC webhooks
firestore.rules                                                     # Align PaymentIntents/PaymentTransactions/RefundTransactions/CreditNotes read rules (write: false)
app/src/pages/buyer/BuyerPages.tsx                                  # Remove fake client-side RRN; use real intent/capture flow
app/src/pages/support/SupportPages.tsx                              # Wire SupportCashPage to live /v1/payments & /refund endpoints
```

## Complexity Tracking

No unjustified Constitution exceptions. Adding HMAC verification, idempotency, audit logging, and real payment-intent endpoints directly resolves Principles I–IV.
