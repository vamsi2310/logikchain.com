# Implementation Plan: Subscriptions, Plans & Billing

**Branch**: `014-subscriptions-billing` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

## Summary

Fix immediate plan data-loss, collection/rules mismatches, and audit gaps in `config-service` (`:4010`, Firestore-direct) for `014-subscriptions-billing`: preserve existing `limits` and `active` when editing plans from `SupportPlansPage` (and merge/require them in `handle_upsert_plan`); fetch real `before` snapshots on `UPSERT_SUBSCRIPTION_PLAN` audit entries; align `Subscriptions` vs `PlatformSubscriptions` and add `SubscriptionUpgradeRequests` rules while removing direct client `allow write: if isSupport()` on `SubscriptionPlans`/`PlanTariffs`; enforce plan `limits` (`maxSkus`, `maxGigsPerMonth`, `maxRoutes`) in `005`/`006`/`007`; remove hardcoded conflicting fallback limits in `finance-service`; drop residual unused SQLite initialization in `config-service`; and add upgrade-request review, tariffs, offers, discount codes, and SaaS invoices.

## Technical Context

**Language/Version**: Rust 2021 (Axum, Tokio in `config-service`), TypeScript 5.7 (React 19, Vite 6)

**Primary Dependencies**: `firebase-bridge` (`BridgeClient`), Cloud Firestore, `001-identity-access` (`activeSubscriptionId`), `003-audit-governance`

**Storage**: **Cloud Firestore exclusively** (`SubscriptionPlans`, `Subscriptions`/`PlatformSubscriptions`, `SubscriptionUpgradeRequests`); target adds `PlanTariffs`, `SubscriptionOffers`, `OfferDiscountCodes`, `SubscriptionInvoices`

**Testing**: `cargo check`/`cargo test` in `config-service` (plan preserve limits, `409 CONFIG_REFERENCED`, upgrade target validation), `tsc -b`, `vite build`, Firestore rules tests, Playwright `360–430 px` Supplier/Support E2E

**Target Platform**: Web PWA (`app/`, `360–430 px` primary viewport) + Cloud Run (`asia-south1`: `config-service`)

**Project Type**: Full-stack web application (`app/` + `microservices/rust-services/services/config-service`)

**Performance Goals**: Public active plans load quickly for `/#plans` (`016-public-site`) and Supplier dashboard upgrade modal

**Constraints**: Web PWA only; Support mutations strictly online-only against Cloud Firestore; zero direct browser writes; zero SQLite tables; `409` guard when deactivating active plans

**Scale/Scope**: `config-service/src/main.rs`, `firestore.rules`, `SupportPages.tsx` (`SupportPlansPage`), `SupplierPages.tsx` (`SupplierDashboardPage`), `finance-service/src/main.rs` (remove conflicting hardcoded fallback)

## Constitution Check (Honest Baseline vs Planned State)

| Principle | Current Code | Planned State | Notes / Remediation |
| :--- | :---: | :---: | :--- |
| I. Contract-First & Single Source of Truth | **WARN** | PASS | `Subscriptions` vs `PlatformSubscriptions` mismatch; `SupportPlansPage` calls unimplemented `GET /v1/config/catalog`; `finance-service` hardcodes conflicting `plan_growth_supplier` limits. |
| II. Thin Clients & Official-Client Boundary | **WARN** | PASS | `firestore.rules` grants `allow write: if isSupport()` directly on `SubscriptionPlans` and `PlanTariffs`. Lock writes to backend only. |
| III. Server-Authoritative Security & App Check | **WARN** | PASS | `handle_get_entitlements` lacks role/status check and treats missing `status` as active. Tighten status check. |
| IV. Financial Integrity & Audit Immutability | **WARN** | PASS | `SupportPlansPage` wipes `limits` to `{}` on edit; `handle_upsert_plan` logs `before: {}` instead of fetching prior state. |
| V. Service Isolation & Direct Firebase Persistence | **WARN** | PASS | Domain reads/writes already go directly to Firestore via `firebase-bridge`, but `config-service` still initializes unused `/data/config.db` + `OutboxWorker`. Remove residual SQLite. |
| VI. Verification, Type Safety & Env Isolation | **WARN** | PASS | Add unit tests for plan upsert preserving limits, `409 CONFIG_REFERENCED`, and inactive upgrade rejection. |
| VII. Mobile-Centric UI for All Roles | **PASS** | PASS | Public pricing, Supplier Upgrade modal, and Support Plans console work on mobile; add mobile cards for upcoming upgrade-approval/invoice queues. |

## Project Structure

### Documentation (this feature)

```text
specs/014-subscriptions-billing/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/requirements.md
└── contracts/subscriptions-api.md
```

### Target Source Files

```text
microservices/rust-services/services/
├── config-service/src/main.rs    # Preserve limits/active on partial PUT; real before snapshot; strict entitlements status check; remove SQLite/OutboxWorker; add upgrade review, tariffs/offers/discount codes/invoices
└── finance-service/src/main.rs   # Remove conflicting hardcoded plan_growth_supplier limits (read from 014)
firestore.rules                   # Lock SubscriptionPlans/PlanTariffs writes to false; align Subscriptions/PlatformSubscriptions & add SubscriptionUpgradeRequests
app/src/pages/support/SupportPages.tsx  # Pass limits & active in SupportPlansPage edit; add upgrade-request review UI
```

## Complexity Tracking

No unjustified Constitution exceptions. Fixing the `limits` wipe bug and removing direct Support rules writes directly resolves Principles II, IV, and V.
