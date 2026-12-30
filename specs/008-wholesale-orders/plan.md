# Implementation Plan: Wholesale Orders & Delivery Disputes

**Branch**: `008-wholesale-orders` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

## Summary

Repair and harden `MerchantOrders` across `orders-service` (`:4002`), `MerchantWholesalePage`, and `SupplierWholesaleOrdersPanel`: rewire `MerchantWholesalePage` off dead `/v1/merchant-orders*` paths onto canonical `/v1/merchant/wholesale-orders` (removing hardcoded `merch_sri_lakshmi`, `sup_ongole_01`, and credit fallbacks); add role & `supplierId` scoping on `GET /v1/merchant/wholesale-orders` and ownership checks on `PATCH`; verify `unitPrice` from `005-catalog-pamphlets` and `wholesaleOrderCutoffAt` from `007-gig-lifecycle` server-side; implement idempotent `Idempotency-Key` replay (instead of `500 DB_ERROR`); integrate `012-merchant-credit` 2-phase holds and `010-payments-refunds` payment intents; emit `AuditLogEntries` and complete `MerchantOrders` payload/reconcile sync; and fix `size="sm"` touch targets in `MerchantWholesalePage`.

## Technical Context

**Language/Version**: Rust 2021 (Axum, Tokio in `orders-service`), TypeScript 5.7 (React 19, Vite 6)

**Primary Dependencies**: `logikchain-common`, `firebase-bridge`, `pamphlet-service` (server-side pricing), `gigs-service` (authoritative cutoff), `credit-service` (2-phase holds), `payments-service` (intents)

**Storage**: Currently SQLite WAL (`orders.db`: `merchant_wholesale_orders`) + outbox to Firestore `MerchantOrders` (inbound sync/reconcile missing!)

**Testing**: `cargo check`/`cargo test` in `orders-service`, `tsc -b`, `vite build`, Playwright `360–430 px` Merchant & Supplier wholesale E2E

**Target Platform**: Web PWA (`app/`, `360–430 px` primary viewport) + Cloud Run (`asia-south1`: `orders-service`)

**Project Type**: Full-stack web application (`app/` + `microservices/rust-services/services/orders-service`)

**Performance Goals**: Wholesale order create/edit and combined Gig stock-summary queries respond cleanly on rural mobile connections

**Constraints**: Web PWA only; cutoff enforced server-side (`now <= wholesaleOrderCutoffAt`); `delivered` blocks edits; dispute details strictly masked from `vehicle` role

**Scale/Scope**: `orders-service/src/main.rs`, `MerchantPages.tsx`, `SupplierPages.tsx`, `app/src/types/{merchant,domain}.ts`, `app/src/api/microservices.ts`

## Constitution Check (Honest Baseline vs Planned State)

| Principle | Current Code | Planned State | Notes / Remediation |
| :--- | :---: | :---: | :--- |
| I. Contract-First & Single Source of Truth | **FAIL** | PASS | `MerchantWholesalePage` calls dead `/v1/merchant-orders*`; `SupplierWholesaleOrdersPanel` filters `'pending_dispatch'` (never produced); TS types omit `'pending_payment'`. |
| II. Thin Clients & Official-Client Boundary | **FAIL** | PASS | `orders-service` trusts client `unitPrice` and `wholesaleOrderCutoffAt`; UI carries hardcoded supplier/merchant/credit fallbacks. Move pricing/cutoff lookups server-side. |
| III. Server-Authoritative Security & App Check | **FAIL** | PASS | No role/`approved` check on wholesale endpoints; `PATCH` lacks ownership check and overwrites Firestore `merchantId` with `caller_uid`; `"merchant_demo"` fallback. |
| IV. Financial Integrity & Audit Immutability | **FAIL** | PASS | Duplicate `idempotencyKey` returns `500 DB_ERROR` (no replay); zero `AuditLogEntries`; `paymentMethod: "credit"` skips `credit-service` hold; `"online"` skips `PaymentIntent`. |
| V. Service Isolation & Direct Firebase Persistence | **WARN** | PASS | Inbound sync & reconcile ignore `"MerchantOrders"`; outbox `CREATE` drops `pamphletId`, `villageId`, `wholesaleOrderCutoffAt`, `returnedQtyByProduct`. |
| VI. Verification, Type Safety & Env Isolation | **WARN** | PASS | Add unit tests for cutoff rejection, delivered-edit block, cumulative `returnedQtyByProduct`, idempotency replay, and supplier scoping. |
| VII. Mobile-Centric UI for All Roles | **WARN** | PASS | `MerchantWholesalePage` steppers/buttons use `size="sm"` without `min-h-[44px]`. |

## Project Structure

### Documentation (this feature)

```text
specs/008-wholesale-orders/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/requirements.md
└── contracts/wholesale-orders-api.md
```

### Target Source Files

```text
microservices/rust-services/services/orders-service/src/main.rs   # Auth/role/ownership guards; server-side price & cutoff lookup; idempotent replay; credit/payment calls; full MerchantOrders outbox + reconcile/inbound sync; AuditLogEntries; cumulative returnedQtyByProduct
app/src/
├── pages/merchant/MerchantPages.tsx                              # Rewire MerchantWholesalePage to /v1/merchant/wholesale-orders; remove hardcoded IDs/credit; >=44px steppers
├── pages/supplier/SupplierPages.tsx                              # Align status filters & server-scoped supplier listing
└── types/{merchant,domain}.ts                                    # Unify MerchantWholesaleOrder & paymentStatus ("pending_payment")
```

## Complexity Tracking

No unjustified Constitution exceptions. Fixing client-trusted pricing/cutoff, missing auth/ownership guards, and `MerchantOrders` sync directly resolves Principles I–V.
