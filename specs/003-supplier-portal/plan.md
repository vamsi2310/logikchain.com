# Implementation Plan: Supplier Portal

**Branch**: `003-supplier-portal` | **Date**: 2026-12-23 (updated from 2026-12-16) | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/003-supplier-portal/spec.md`

> [!IMPORTANT]
> **2026-12-23 Plan Delta (Direct-Inventory Wholesale Orders & Visibility Rules)**:
> - **Gig Status Visibility**: Only `scheduled` and `running` Gigs are visible to **Buyers** and **Merchants** (`draft`/`completed`/`suspended` hidden from browsing; `suspended` shows **"Paused / Delayed"** on existing order tracking only).
> - **Demand-Driven Wholesale Orders (`FR-018`)**: **Merchants** place wholesale orders **directly against Supplier Inventory**. If one or more `scheduled` Gigs exist for that Route (and `now <= wholesaleOrderCutoffAt`), `orders-service` **auto-attaches** the order to the **earliest upcoming `scheduled` Gig's Pamphlet** (updating load weight/value and manifest). Otherwise, the order is saved as `pending_dispatch` (reserving inventory, **7-day** hold with Supplier reminder before auto-cancel/release/refund) and appears in the **Pending Wholesale Demand** queue grouped by Route/village so the Supplier can create a `scheduled` Gig from real demand (pre-populating its Pamphlet + optional extra retail stock for Buyers).
> - **Mobile-Centric UI (Constitution v2.1.0 Principle VII)**: All Supplier screens target `360–430 px` baseline (`>= 44×44 px` touch targets, zero horizontal overflow) and progressively enhance for desktop.

## Summary

Deliver the **Supplier Portal** for the Web App PWA (`app/src/pages/supplier/SupplierPages.tsx`) backed by a single shared `/v1` REST contract (`microservices/services/gateway` + Rust domain microservices) designed for both the Web App PWA and future native mobile clients. Capabilities cover: organization-scoped dashboard with active-only subscription plan display + Upgrade plan browser/request flow; single and partial-commit bulk inventory management using Support-configured `Category` and `Unit` (`weightKg`) dropdowns plus SKU handling flags (`isPerishable`, `needsRefrigeration`, `isFragile`, `needsServedHot`); delivery routes and template-driven recurring dispatch schedules; deterministic delivery gig lifecycle (`draft` → `scheduled` → `created` → `started` → `completed` | `suspended`) with 24-hour advance scheduling, per-gig `wholesaleOrderCutoffAt` (`< scheduledStartAt`), route-wide visibility (assigned driver if assigned, merchants, buyers) and village notifications (`FR-017`), independent `vehicleNumber` (not linked to driver accounts), server-computed `estimatedWeightKg`/`estimatedValueInr`, pamphlet manifest validation/deduction, a pre-departure start gate requiring an `approved` driver's explicit `driverAcknowledgedAt` plus core and SKU-flag-driven checks, automatic geofence village stop progression (`none` → `arriving` → `reached` → `left` via `currentVillageIndex`), driver breakdown reporting (notifying Supplier and Support), suspension/resume recovery, and end-of-trip order/cash/stock reconciliation; `pending`-gated partner onboarding (`vehicle`/`merchant`); and supplier-scoped merchant credit, beneficiary/payout requests, and read-only financial ledger exports.

## Technical Context

**Language/Version**: TypeScript 5.7 (React 19, Vite 6) in `app/`; Rust 2021 (`axum` 0.7, `tokio` 1.38) in `microservices/rust-services/`; Node.js `>=22` in `microservices/services/gateway` and `firebase-bridge`.
**Primary Dependencies**: `react`, `react-router-dom`, `firebase` JS SDK, `@tailwindcss/vite`, `vite-plugin-pwa`, `@phosphor-icons/react` (`app/`); `axum`, `rusqlite` (WAL), `r2d2_sqlite`, `serde`, `tower-http` (Rust); `firebase-admin` (`firebase-bridge`).
**Storage**: Embedded SQLite (WAL mode) per Rust microservice + synchronized Cloud Firestore state via `firebase-bridge` (`AuditLogEntries` append-only).
**Testing**: Comprehensive test coverage across all user stories (`US1`–`US6`) per `FR-012` / `SC-006`: `tsc -b` + Playwright E2E (`app/tests/e2e/pwa/technical/supplier-portal.spec.ts`) + Rust `cargo test` (`microservices/rust-services/`) + Bruno `/v1` API contract tests (`microservices/tests/bruno/`) + Firestore/Storage security rules tests.
**Target Platform**: Web App PWA (desktop-first console, responsive on smaller viewports) on Firebase Hosting (`app/dist`), routing `/v1/**` to Cloud Run (`asia-south1`) / local Docker Compose (`:8080`), with shared `/v1` contracts for native mobile.
**Project Type**: Full-stack web application (`app/` frontend + `microservices/` gateway & Rust domain services).
**Performance Goals**: Dashboard and catalog/entity views < 3 seconds; bulk inventory ingestion of 100+ SKUs validated and upserted in a single request cycle.
**Constraints**: Strict `supplierId` isolation (`403` on cross-supplier access); thin client (no direct writes to protected Firestore collections); App Check + Firebase ID token re-verification on every mutation; `X-Idempotency-Key` on all mutating calls; synchronous Firestore outbox flush on Rust writes.
**Scale/Scope**: 8 Supplier portal views (`SupplierDashboardPage`, `SupplierInventoryPage`, `SupplierRoutesPage`, `SupplierSchedulePage`, `SupplierGigsPage`, `SupplierPamphletsPage`, `SupplierPartnersPage`, `SupplierFinancePage`) across 7 Rust domain services.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Contract-First & Single Source of Truth**: PASS — All Supplier operations route through one shared `/v1` REST contract ([supplier-portal-api.md](./contracts/supplier-portal-api.md)) usable by both Web PWA and mobile clients; governing `constitution/Logikchain_*.md` docs will be updated alongside implementation.
- **II. Thin Clients & Official-Client Security Boundary**: PASS — `app/` renders Supplier workspaces and calls `/v1`; `/v1/**`, Auth, and Firestore remain `NetworkOnly` in `vite-plugin-pwa`; no direct Firestore writes to protected collections (`Orders`, `MerchantOrders`, `Gigs`, cash/credit/payouts, `AuditLogEntry`).
- **III. Server-Authoritative Security, Identity & App Check**: PASS — Every mutating handler re-reads `/UserProfiles/{callerUid}`, enforces `role === "supplier"`, `status === "approved"`, and `supplierId` ownership; newly onboarded `vehicle`/`merchant` partners start in `pending` until Support approves.
- **IV. Financial Integrity, Segregation of Duties & Audit Immutability**: PASS — Suppliers cannot self-approve payouts, disburse to unverified/cooling beneficiaries, or modify settled payments/ledger entries; all mutations require `X-Idempotency-Key` and emit append-only `AuditLogEntry` records.
- **V. Service Isolation, Synchronous State Consistency & Simplicity**: PASS — Each Rust service owns its SQLite WAL DB, flushes synchronously via `firebase-bridge` before returning `200`/`201`, and reuses `SupplierPages.tsx` + `crates/logikchain-common`.
- **VI. Verification, Type Safety & Environment Isolation**: PASS — Verified via `npm --prefix app run lint`, `npm --prefix app run build:dev`, `cargo test` (unit/integration across all modified Rust crates/services), Playwright E2E (`US1`–`US6`), Bruno `/v1` API tests, and security rules tests without cross-environment data/secrets.

*Post-Phase 1 Re-Check*: PASS — `research.md`, `data-model.md`, `contracts/supplier-portal-api.md`, and `quickstart.md` introduce zero constitutional violations.

## Project Structure

### Documentation (this feature)

```text
specs/003-supplier-portal/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── checklists/
│   └── requirements.md  # Spec quality checklist
├── contracts/           # Phase 1 output (/speckit-plan command)
│   └── supplier-portal-api.md
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
app/
├── src/
│   ├── api/             # /v1 REST client & Supplier API wrappers
│   ├── config/          # Build-time Firebase/env config
│   ├── data/            # Firestore read helpers & TTL cache
│   ├── pages/supplier/  # SupplierPages.tsx (Dashboard, Inventory, Routes, Schedule, Gigs, Pamphlets, Partners, Finance)
│   └── shared/          # Shared UI forms, tables, and validation helpers
└── tests/e2e/pwa/       # Playwright E2E specs

microservices/
├── services/
│   ├── gateway/         # Node.js /v1/** Cloud Run API Gateway
│   └── firebase-bridge/ # Node.js firebase-admin Firestore/Storage sync
├── rust-services/
│   ├── crates/logikchain-common/
│   └── services/
│       ├── identity-service/ # Supplier partners (vehicle/merchant)
│       ├── pamphlet-service/ # Inventory, bulk upsert, pamphlets
│       ├── gigs-service/     # Routes, recurring schedules, gigs
│       ├── orders-service/   # Order/custody status & dispatch deduction
│       ├── config-service/   # Subscription plans & upgrade requests
│       ├── credit-service/   # Merchant credit limits & review
│       ├── payouts-service/  # Beneficiaries & payout requests
│       └── finance-service/  # Dashboard financial summary & read-only ledger
└── tests/bruno/         # Bruno /v1 API test collections
```

**Structure Decision**: Extend the existing full-stack workspace (`app/` + `microservices/`) with no new top-level projects or runtimes.

## Complexity Tracking

No Constitution Check violations; no exemptions required.
