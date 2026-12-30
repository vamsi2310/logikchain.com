# Implementation Plan: Gig Lifecycle, Assignment & Geofence Tracking

**Branch**: `007-gig-lifecycle` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

## Summary

Stabilize `gigs-service` (`:4003`), Supplier Gig wizard/composer, and Driver Active Journey/map to the reverse-engineered `007-gig-lifecycle` baseline: fix the guaranteed-403 geofence contract (`x-geofence-telemetry: true` + unified `{ event: "arriving" | "reached" | "left" }`); pass `cashReconciled`, `stockReconciled`, and `finalStopCompleted` from completion UIs and `vehicleNumber` from the pre-departure gate; block `PATCH /v1/gigs/:id` from bypassing action/hold/reconciliation guards; prevent `report-problem` from clearing `support_hold_locked` and preserve `suspended_by`/`suspended_by_role`; add `'running'` and `'loading'` to `GET /v1/merchant/gigs/upcoming`; unify canonical gig statuses across backend, `domain.ts`, and `driver.ts`; replace client-trusted `vehicleStatus`/`supplierStatus` with live profile verification; and add auth/scope guards plus bounds checks on GPS pings.

## Technical Context

**Language/Version**: Rust 2021 (Axum, Tokio in `gigs-service`), TypeScript 5.7 (React 19, Vite 6), `@vis.gl/react-google-maps`

**Primary Dependencies**: `logikchain-common`, `firebase-bridge`, `pamphlet-service` (`/deduct`), `orders-service` (`GET /v1/gigs/:id/orders`), `app/src/utils/geofence.ts` (ray-casting + 500 m Haversine fallback)

**Storage**: Currently SQLite WAL (`gigs.db`: `gigs`, `driver_location_pings`) + outbox (`Gigs`, `DriverLocationPings`, `GigScheduleEvents`, `GigStopProgress`, `Notifications`, `AuditLogEntries`); target direct Cloud Firestore for Support/live status operations

**Testing**: `cargo check`/`cargo test` in `gigs-service`, `tsc -b`, `vite build`, unit tests for `geofence.ts`, Playwright `360–430 px` Supplier & Driver journey E2E

**Target Platform**: Web PWA (`app/`, `360–430 px` primary viewport) + Cloud Run (`asia-south1`: `gigs-service`)

**Project Type**: Full-stack web application (`app/` + `microservices/rust-services/services/gigs-service`)

**Performance Goals**: Driver GPS pings every `15 s`; Google Routes API polyline throttled (`>= 500 m` AND `>= 60 s`)

**Constraints**: Web PWA only; `>= 24 h` schedule lead time; `cutoff < scheduledStartAt`; single concurrent active journey per Driver; Support hold-lock strictly Support-resumable; offline read-only for Drivers

**Scale/Scope**: `gigs-service/src/main.rs`, `GigDepartureComposer.tsx`, `GigScheduleWizard.tsx`, `SupplierPages.tsx`, `DriverActiveJourney.tsx`, `DriverMapView.tsx`, `DriverPages.tsx`, `app/src/types/{domain,driver}.ts`, `app/src/api/microservices.ts`

## Constitution Check (Honest Baseline vs Planned State)

| Principle | Current Code | Planned State | Notes / Remediation |
| :--- | :---: | :---: | :--- |
| I. Contract-First & Single Source of Truth | **FAIL** | PASS | Geofence payload mismatch (`eventType` vs `event`); status enums diverge across `domain.ts`, `driver.ts`, and backend (`staged`, `open`, `created`, `started`, `in_transit`, `dispatched`); `upcoming` omits `running`/`loading`. |
| II. Thin Clients & Official-Client Boundary | **WARN** | PASS | `PATCH /v1/gigs/:id` (clickable `LifecycleStepper`) bypasses transition guards; `toIstDatetimeLocal` risks double-offset timezone bugs. Enforce server action transitions only. |
| III. Server-Authoritative Security & App Check | **FAIL** | PASS | `POST /v1/gigs` and `:start` trust client-supplied `vehicleStatus`/`supplierStatus`; multiple endpoints lack ownership/role guards; `report-problem` resets `support_hold_locked = 0`. Enforce live profile re-read and ownership guards. |
| IV. Financial Integrity & Audit Immutability | **WARN** | PASS | `handle_deactivate_gig` writes no audit entry and drops `reason`; `pamphlet-service /deduct` failures are silently ignored; `AuditLogEntries` uses `operation: "CREATE"` on delete. Fix error handling & audit writes. |
| V. Service Isolation & Direct Firebase Persistence | **WARN** | PASS | `gigs-service` relies on SQLite WAL + outbox and deploys `--max-instances=10` (see `018`). Target direct Firestore for Support ops and `max-instances=1` while SQLite exists. |
| VI. Verification, Type Safety & Env Isolation | **WARN** | PASS | Add unit tests for 24h guard, concurrent gig guard, hold-lock resume, geofence state transitions, and completion reconciliation. |
| VII. Mobile-Centric UI for All Roles | **PASS** | PASS | Wizard, Active Journey, Route Timeline drawer, and map controls are mobile-first; replace dummy `15.2167, 79.9` fallback with clean missing-coords notice. |

## Project Structure

### Documentation (this feature)

```text
specs/007-gig-lifecycle/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/requirements.md
└── contracts/gigs-api.md
```

### Target Source Files

```text
microservices/rust-services/services/gigs-service/src/main.rs   # Fix PATCH bypass, report-problem hold-lock/suspended_by, upcoming filter, SQL filter before LIMIT, lat/lng bounds, audit, live status re-read, pamphlet deduct error handling
app/src/
├── api/microservices.ts                                         # Align postGeofenceEvent ({ event } + x-geofence-telemetry: true)
├── types/{domain,driver}.ts                                     # Unify canonical Gig status enum
├── pages/supplier/{GigDepartureComposer,GigScheduleWizard,SupplierPages}.tsx  # Disable raw PATCH status jump; pass vehicleNumber & reconciliation flags; fix IST timezone helper & redundant schedule call
└── pages/vehicle/{DriverActiveJourney,DriverMapView,DriverPages}.tsx          # Use unified geofence API with header; pass reconciliation flags on complete; drop dummy coords
```

## Complexity Tracking

No unjustified Constitution exceptions. Fixing geofence headers, `PATCH` bypasses, hold-lock resets, and live profile checks directly resolves Principles I–IV.
