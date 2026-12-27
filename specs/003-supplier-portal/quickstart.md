# Quickstart Validation Guide: Supplier Portal

**Feature**: `003-supplier-portal` | **Date**: 2026-12-16

## Prerequisites
1. Local microservices running on Docker Desktop (`docker compose -f microservices/docker-compose.yml up -d`), with `gateway` healthy at `http://localhost:8080/health/services`.
2. Local Web App PWA running (`npm --prefix app run start:dev`) against `logikchain-com` Firebase Auth/Firestore.
3. An approved `supplier` test account (`role: "supplier"`, `status: "approved"`, `supplierId: "<test_sup>"`) and a second supplier account (`<other_sup>`) for isolation checks.

## End-to-End Validation Scenarios

### 1. Dashboard & Active-Only Subscription + Upgrade Flow
- Sign in as the approved supplier and open the Supplier Dashboard.
- **Verify**: Only the active subscription plan is rendered on the dashboard alongside live operational counts and an **Upgrade** button.
- Click **Upgrade**, browse alternative plans/rates, and submit an upgrade request; verify `201` response and `AuditLogEntries` record.

### 2. Single & Bulk Inventory Management
- Select a Support-configured `Category` and `Unit` (with `weightKg`) from the dropdowns, set SKU handling flags (`isPerishable`, `needsRefrigeration`, `isFragile`, `needsServedHot`), create a single SKU, edit its stock/price, and archive a test SKU.
- Upload a mixed valid/invalid CSV/JSON batch (100+ rows); verify valid rows upsert by `skuCode` without duplicates and failed rows download as a row-level error report.

### 3. Routes, Schedules, Gigs & Pamphlets
- Create an active delivery route from platform-configured villages, save a recurring dispatch schedule template, and trigger on-demand gig generation.
- Configure a draft gig with an active route and pamphlet manifest (driver/`vehicleId` optional at draft); verify `estimatedWeightKg` (from pamphlet SKU quantities × configured `Unit.weightKg`) and `estimatedValueInr` are computed. Attempt to allocate `allocatedQty > stockQty` and verify submission is blocked.
- Assign an `approved` driver/vehicle to the gig and start it (`POST /v1/gigs/:gigId:start`): confirm core checks (`manifestChecked`, `waybillSigned`) plus dynamic checks triggered by pamphlet SKU handling flags (`temperatureCheck` for perishable/refrigerated/hot items, `fragileCheck` for fragile items) are enforced before status transitions to `dispatched` and stock deducts.

### 4. Partner Network & Approval Gating
- Onboard a new `vehicle` or `merchant` partner; verify it appears as `pending` and cannot be assigned to an active dispatch gig until Support approves it.
- Attempt to query or mutate `<other_sup>` resources and verify `403 FORBIDDEN`.

### 5. Supplier Finance & Ledger Immutability
- Review a merchant credit request, add a beneficiary payment method (verify cooling/verification gate), submit a payout request (verify self-approval is blocked), and export the read-only financial ledger.

## Automated Verification Commands
```powershell
npm --prefix app run lint
npm --prefix app run build:dev
npm --prefix app run test:e2e
```
