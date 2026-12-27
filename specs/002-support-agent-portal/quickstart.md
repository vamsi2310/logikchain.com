# Quickstart & Validation Guide: Support Agent Portal

**Feature**: `002-support-agent-portal` | **Spec**: [spec.md](./spec.md) | **Contracts**: [support-portal-api.md](./contracts/support-portal-api.md)

## Prerequisites

- Node.js `>=22` and Rust toolchain installed.
- Firebase Emulators or `dev` environment configured (`app/.env.development` / `app/.env.emulator`).
- A backend-provisioned `support` user account in Firebase Auth / `identity-service`.

## Local Validation Commands

1. **Type-check & build the PWA (`app/`)**:
   ```powershell
   npm --prefix app run lint
   npm --prefix app run build:dev
   ```

2. **Check Rust microservices workspace (`microservices/rust-services/`)**:
   ```powershell
   cargo check --manifest-path microservices/rust-services/Cargo.toml
   ```

3. **Run Support E2E tests (`app/`)**:
   ```powershell
   npm --prefix app run test:e2e -- tests/e2e/pwa/technical/support-supplier-bulk-ingest.spec.ts tests/e2e/pwa/technical/support-supplier-proxy.spec.ts
   ```

## End-to-End Acceptance Walkthrough

1. **User Directory & Boundaries (US1)**: Sign in as `support` -> search for `buyer`, `merchant`, `vehicle`, `supplier`, and another `support` user -> verify `support` account is view-only (edit/suspend disabled, `403` on API) -> create a new `merchant` (defaults to `approved`, no raw password field in UI) -> edit and suspend/restore with a reason.
2. **Logistics Entity Search, Creation & Operational Editing (US2)**: Search all 8 entity categories -> submit a `Gig` or `Village` form missing a mandatory field (verify inline error) -> submit with all mandatory fields (verify creation and searchability) -> edit or deactivate/cancel a non-settled logistics entity with a mandatory audit reason -> verify `Orders` and `Payments` have no create/edit form.
3. **Configuration Management (US3)**: Search geo hierarchy, product categories, product units (`unitType`, `symbol`, `conversionToBase`), and subscription plans -> verify records persist directly in Firestore (`ProductCategories`, `ProductUnits`, `GeoHierarchy`, `SubscriptionPlans`) -> attempt to deactivate a category/unit/village/plan referenced by an active SKU/route/supplier and verify `409` rejection -> verify invalid latitude/longitude or non-positive conversion factor is rejected.
4. **Bulk Inventory & Config Load (US4)**: Select a supplier -> upload a mixed valid/invalid inventory batch -> verify valid rows upsert by SKU and a downloadable error report lists failed rows -> upload an invalid config batch and verify atomic rejection.
5. **Financial Actions (US5)**: Open a pending beneficiary verification and payout approval -> verify self-approval is blocked -> for payouts above ceiling, verify first Support agent moves status to `first_approved` and a second distinct Support agent completes `approved` with a mandatory reason and immutable `AuditLogEntry`.
