# Implementation Plan: Support Agent Portal

**Branch**: `002-support-agent-portal` | **Date**: 2026-12-21 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/002-support-agent-portal/spec.md`

## Summary

Deliver the Support Agent Portal **for the Web App PWA** within the existing single-kernel Vite + React PWA (`app/src/pages/support/`) backed by the `/v1` Cloud Run API Gateway (`microservices/services/gateway`) and Rust domain microservices (`identity-service`, `pamphlet-service`, `gigs-service`, `config-service`, `payouts-service`, `payments-service`, `orders-service`). All Support operations are strictly **online-only** and read/write **directly to Cloud Firestore** via `firebase-bridge` without interim local SQLite tables (per Constitution Principle V v2.0.0 and `FR-011`). Key capabilities include full-role user search with a dedicated **Pending** filter/queue and explicit **Approve** / **Reject** actions (mandatory reason on reject, audited, notifying self-signed-up Suppliers; viewing/editing `companyName`, `phone`, `gstNumber`, `email`, `vehicleCount`, `regionServed`, `productCategories[]`, and `selectedPlanId`), operational role creation (defaulting to `approved` via Firebase OTP/invite link, optional `pending` toggle), editing/suspension (view-only for peer `support` accounts; account suspension blocks future assignments/starts while letting already-departed `running` gigs finish reconciliation), unified search across 8 logistics entity types with dedicated creation, editing, and non-settled deactivation/cancellation forms (with mandatory audit reason and strict `supplierId` validation parity) for 6 logistics/master entities (`inventory`, `gigs`, `pamphlets`, `routes`, `villages`, `shops`), full audited gig lifecycle interventions (`draft` → `scheduled` → `running` → `completed`, plus `suspended`; 24-hour advance `scheduled` gig publishing with `wholesaleOrderCutoffAt < scheduledStartAt` and route-wide buyer/merchant notifications per `FR-012`, driver/independent `vehicleNumber` reassignment, Support-locked `suspended` holds, and resume), live-propagating geo/category/unit/plan configuration management (including village `geofencePolygon` GeoJSON boundary validation and `409` referenced-config deactivation guard), CSV/JSON partial-commit bulk inventory ingestion with downloadable error reports (and CSV/JSON atomic bulk config ingestion for supplier routes/schedules and platform master data), and two-step maker-checker financial verification/approvals (`pending` -> `first_approved` -> `approved`) with immutable audit logging.

> **Open/Deferred Note (2026-12-21)**: During Supplier approval, whether `selectedPlanId` is auto-activated or confirmed/overridden by Support remains open for confirmation before implementing subscription activation on approval.

## Technical Context

**Language/Version**: TypeScript 5.7 (React 19, Vite 6) in `app/`; Rust 2021 (`axum` 0.7, `tokio` 1.38) in `microservices/rust-services/`; Node.js `>=22` in `microservices/services/gateway` and `firebase-bridge`.
**Primary Dependencies**: `react`, `react-router-dom`, `firebase` JS SDK, `@tailwindcss/vite`, `vite-plugin-pwa`, `@phosphor-icons/react` (`app/`); `axum`, `rusqlite` (WAL), `r2d2_sqlite`, `serde`, `tower-http` (Rust); `firebase-admin` (`firebase-bridge`).
**Storage**: Direct Cloud Firestore persistence via `firebase-bridge` for all Support & platform configuration collections (`ProductCategories`, `ProductUnits`, `GeoHierarchy`, `SubscriptionPlans`, `UserProfiles`, `AuditLogEntries`), with no interim local SQLite tables for Support actions.
**Testing**: `tsc -b` + Playwright E2E (`app/tests/e2e/pwa/`) + `cargo test` (`microservices/rust-services/`) + Bruno `/v1` API tests (`microservices/tests/bruno/`).
**Target Platform**: Web App PWA (desktop-first console, usable at 360px+) on Firebase Hosting (`app/dist`), routing `/v1/**` to Cloud Run (`asia-south1`).
**Project Type**: Full-stack web application (`app/` frontend + `microservices/` gateway & Rust domain services).
**Performance Goals**: User and entity search responses < 3 seconds; bulk inventory ingestion of 100+ items validated and committed in a single request cycle.
**Constraints**: Thin client (no direct writes to protected Firestore collections); App Check + Firebase ID token re-verification on every mutation; `idempotencyKey` on all mutating calls; synchronous Firestore outbox flush on Rust writes.
**Scale/Scope**: 5 Support portal workspaces (`SupportUsersPage`, `SupportConfigPage`, `SupportOpsPage`, `SupportCashPage`, `SupportAuditPage`), 6 entity creation forms, 8 searchable entity categories, 2 bulk-ingest modes.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Contract-First & Single Source of Truth**: PASS — All Support operations route through `/v1` REST contracts ([support-portal-api.md](./contracts/support-portal-api.md)); no client-specific API forks.
- **II. Thin Clients & Official-Client Security Boundary**: PASS — `app/` renders Support forms/tables and calls `/v1`; `/v1/**`, Auth, and Firestore remain `NetworkOnly` in `vite-plugin-pwa`; no direct Firestore writes to protected collections.
- **III. Server-Authoritative Security, Identity & App Check**: PASS — Support accounts are backend-provisioned; every mutating endpoint re-reads `/UserProfiles/{callerId}` (`role === "support"`, `status === "approved"`), enforces App Check, and blocks peer `support` edits/suspensions (`403`).
- **IV. Financial Integrity, Segregation of Duties & Audit Immutability**: PASS — Orders/Payments are read-only for creation; beneficiary verification and payout approvals enforce maker-checker separation, ceiling checks, cooling periods, read-only settled records, and atomic `AuditLogEntry` writes.
- **V. Service Isolation, Direct Firebase Persistence & Simplicity**: PASS — Support and configuration handlers read/write directly against Cloud Firestore via `firebase-bridge` with no interim SQLite tables (`FR-011`); shared utilities reuse `SupportPages.tsx` and `crates/logikchain-common`.
- **VI. Verification, Type Safety & Environment Isolation**: PASS — Verified via `npm --prefix app run lint`, `cargo check`/`cargo test`, and Playwright E2E tests against `dev`/emulators; no cross-environment secrets or data.

*Post-Phase 1 Re-Check*: PASS — `data-model.md`, `contracts/support-portal-api.md`, and `quickstart.md` introduce zero constitutional violations.

## Project Structure

### Documentation (this feature)

```text
specs/002-support-agent-portal/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
│   └── support-portal-api.md
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
app/
├── src/
│   ├── api/             # /v1 REST client & Support API wrappers
│   ├── config/          # Build-time Firebase/env config
│   ├── data/            # Firestore read helpers & TTL cache
│   ├── pages/support/   # SupportPages.tsx (Users, Config, Ops, Cash, Audit)
│   └── shared/          # Shared UI forms, tables, and validation helpers
└── tests/e2e/pwa/       # Playwright E2E specs (support-supplier-*.spec.ts)

microservices/
├── services/
│   ├── gateway/         # Node.js /v1/** Cloud Run API Gateway
│   └── firebase-bridge/ # Node.js firebase-admin Firestore/Storage sync
├── rust-services/
│   ├── crates/logikchain-common/
│   └── services/
│       ├── identity-service/   # User search, create, edit, suspend/restore
│       ├── pamphlet-service/   # Inventory, pamphlets, bulk inventory upsert
│       ├── gigs-service/       # Gigs & routes search/creation
│       ├── config-service/     # Geo hierarchy, villages, plans, bulk config
│       ├── payouts-service/    # Beneficiary verification & payout approvals
│       ├── payments-service/   # Payment search/review
│       ├── orders-service/     # Order search/view
│       └── governance-service/ # AuditLogEntry & AML checks
└── tests/bruno/         # Bruno /v1 API test collections
```

**Structure Decision**: Extend the existing full-stack workspace (`app/` + `microservices/`) with no new top-level projects or runtimes.

## Complexity Tracking

No Constitution Check violations; no exemptions required.
