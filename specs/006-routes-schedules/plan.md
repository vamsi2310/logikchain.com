# Implementation Plan: Routes, Dispatch Schedules & Shop Calendars

**Branch**: `006-routes-schedules` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

## Summary

Stabilize `Routes`, `DispatchSchedules` (`gigs-service :4003`), `ShopCalendars`, and `Shops` (`identity-service :4001`) against the reverse-engineered `006-routes-schedules` baseline: eliminate direct client Firestore writes (`ScheduleManager.tsx` writing `UserProfiles/{uid}`, `SupplierRoutesPage` calling `deleteDoc`); fix missing `Routes` outbox events on `POST`/`PATCH` and missing outbox flush on `PUT /v1/merchant/calendar`; add auth/scope guards on `PUT /v1/routes/:id`, `/deactivate`, and `/v1/merchant/calendar`; fix route ID slug collisions and `stops_json` data loss; align schedule-generated gigs with `007-gig-lifecycle` canonical statuses; and add `PATCH`/`DELETE` schedule management plus dropdown pickers in `SupplierSchedulePage`.

## Technical Context

**Language/Version**: Rust 2021 (Axum, Tokio in `gigs-service` & `identity-service`), TypeScript 5.7 (React 19, Vite 6), `@vis.gl/react-google-maps`

**Primary Dependencies**: `logikchain-common`, `firebase-bridge`, Google Routes API (`TRAFFIC_UNAWARE`, Essentials tier, `<= 12` stops) with Haversine fallback, `002-platform-config` villages

**Storage**: Currently SQLite WAL (`gigs.db`: `routes`, `dispatch_schedules`) + outbox to Firestore; `ShopCalendars` via `identity-service` outbox (GET direct Firestore); `Shops` direct Firestore via `firebase-bridge`; `shiftSchedule`/`workingDays` currently written directly to `UserProfiles/{uid}`

**Testing**: `cargo check`/`cargo test` in `gigs-service` & `identity-service`, `tsc -b`, `vite build`, Playwright `360–430 px` Route/Schedule/Calendar/Shift E2E

**Target Platform**: Web PWA (`app/`, `360–430 px` primary viewport) + Cloud Run (`asia-south1`: `gigs-service`, `identity-service`)

**Project Type**: Full-stack web application (`app/` + `microservices/`)

**Performance Goals**: Map preview session-caches road routes and falls back immediately without blocking form saves when offline or `> 12` stops

**Constraints**: Web PWA only; unique village stops per route; `409` delete guard on active gigs; `openTime < closeTime` on calendars; offline blocks shift/working-days saves; zero direct client Firestore writes

**Scale/Scope**: `gigs-service/src/main.rs`, `identity-service/src/main.rs`, `SupplierPages.tsx`, `RouteMapPreview.tsx`, `MerchantCalendar.tsx`, `ScheduleManager.tsx`, `app/src/types/domain.ts`

## Constitution Check (Honest Baseline vs Planned State)

| Principle | Current Code | Planned State | Notes / Remediation |
| :--- | :---: | :---: | :--- |
| I. Contract-First & Single Source of Truth | **WARN** | PASS | `stops_json` drops `lat`/`lng`/`lengthKm`; generated gigs use `'staged'` (unrecognized in `007`/UI); `domain.ts` `RouteDoc` drifts. Remediated by `data-model.md` & `contracts/routes-schedules-api.md`. |
| II. Thin Clients & Official-Client Boundary | **FAIL** | PASS | `ScheduleManager.tsx` writes directly to `UserProfiles/{uid}` via `updateDoc()`, and `SupplierRoutesPage` calls `deleteDoc(Routes/{id})`. Route all mutations through `/v1`. |
| III. Server-Authoritative Security & App Check | **FAIL** | PASS | `PUT /v1/routes/:route_id`, `POST /v1/routes/:route_id/deactivate`, and `PUT /v1/merchant/calendar` lack auth/role/scope checks (`merchant_demo` fallback). Enforce session guards. |
| IV. Financial Integrity & Audit Immutability | **WARN** | PASS | `PUT /v1/merchant/calendar` ignores `idempotencyKey`; `DELETE /v1/routes/:id` emits `AuditLogEntries` with `operation: "CREATE"` instead of `"INSERT"`. Normalize audit & idempotency. |
| V. Service Isolation & Direct Firebase Persistence | **WARN** | PASS | `POST /v1/routes` & `PATCH /v1/routes/:id` miss `Routes` outbox writes; `PUT /v1/merchant/calendar` never flushes outbox (GET reads Firestore directly → stale reads). Fix flush & target direct Firestore for Support config. |
| VI. Verification, Type Safety & Env Isolation | **WARN** | PASS | Add unit tests for route-delete `409`, duplicate-gig schedule replay, and `openTime < closeTime` validation. |
| VII. Mobile-Centric UI for All Roles | **PASS** | PASS | Weekday toggles in `ScheduleManager.tsx` already use `44×44+ px` targets; replace plain text inputs in `SupplierSchedulePage` with mobile-friendly pickers. |

## Project Structure

### Documentation (this feature)

```text
specs/006-routes-schedules/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/requirements.md
└── contracts/routes-schedules-api.md
```

### Target Source Files

```text
microservices/rust-services/services/
├── gigs-service/src/main.rs           # Auth guards on PUT/deactivate routes; fix POST/PATCH outbox; preserve lat/lng/lengthKm in stops_json; add PATCH/DELETE schedules; emit canonical 'scheduled'/'draft' status (with 007)
└── identity-service/src/main.rs       # Auth/role/idempotency + outbox flush on PUT /v1/merchant/calendar; add /v1/shifts & /v1/working-days backend endpoints (removing direct UserProfiles updateDoc)
app/src/
├── pages/supplier/{SupplierPages,RouteMapPreview}.tsx   # Remove direct deleteDoc fallback; random/UUID route IDs instead of 20-char slug; pickers in SupplierSchedulePage
├── shared/ScheduleManager.tsx                           # Route saves through backend API instead of direct updateDoc
├── pages/merchant/MerchantCalendar.tsx                  # Aligned camelCase payload + idempotencyKey
└── types/domain.ts                                      # Align RouteDoc to lengthKm, stops, villages[{id,name,lat,lng}]
```

## Complexity Tracking

No unjustified Constitution exceptions. Moving `ScheduleManager` and `deleteDoc` behind `/v1` directly resolves Principle II.
