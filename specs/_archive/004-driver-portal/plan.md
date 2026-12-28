# Implementation Plan: Driver Portal (Web PWA)

**Branch**: `004-driver-portal` | **Date**: 2026-12-23 (updated from 2026-12-21) | **Spec**: [spec.md](./spec.md)

> [!IMPORTANT]
> **2026-12-23 Plan Delta (Live Mid-Transit Order Updates)**:
> - When a **Merchant** reduces/cancels an existing wholesale order (`005`) or a **Buyer** cancels/declines a retail order (`006`) while the **Gig** is `running`, `orders-service` / `social-connect-service` (`008`) MUST immediately push an in-app/push alert to the assigned **Driver** showing what changed, and `DriverVillageOrders.tsx` / `DriverActiveJourney.tsx` MUST immediately reflect the updated stop order list and collection amount due.
> - **Mobile-Centric UI (Constitution v2.1.0 Principle VII)**: Primary target `360–430 px` (`>= 44×44 px` touch targets, zero horizontal overflow).
>
> **2026-12-26 Plan Delta (`loading` Lifecycle, Driver Suspend/Resume & `loading` Cancel Alerts)**:
> - Canonical **Gig** lifecycle includes `loading` between `scheduled` and `running`: `scheduled` → `loading` → `running` → `completed` (with `suspended` possible mid-route).
> - Assigned **Drivers** see `scheduled` **Gigs**, can advance status (`scheduled` → `loading` → `running` → `completed`), can mark a **Gig** `suspended` with a **required reason** (notifying **Supplier** & **Support**, stopping GPS pings, and halting live navigation), and can resume a `suspended` **Gig** **only if the Driver initiated that suspension** (`Supplier`/`Support` suspensions require `Supplier`/`Support` to resume).
> - **Buyer** cancellations during `loading` restore **Pamphlet** stock immediately **and** immediately alert the **Driver** and **Supplier** to remove the items from the load (`006` FR-009).

**Note**: Generated via `/speckit-plan` following Phase 0 research and Phase 1 data/contract design.

## Summary

Build the **Driver Portal** inside the existing Logikchain Web PWA (`app/`) and extend `gigs-service` / `orders-service` (`microservices/rust-services/`) so approved `vehicle` drivers can:
1. Receive real-time Web Push (FCM) and Firestore `onSnapshot` notifications on gig assignment, updates, and suspension (excluding merchant delivery disputes, which are routed to Support & Supplier only).
2. Acknowledge assigned gigs (including `scheduled` gigs published `>= 24h` in advance when `vehicleId` is assigned), open full route/stop details, and start their journey (`in_transit`).
3. Navigate village-by-village using a dynamic Next-Village UI paired with an embedded interactive Google Maps view (`@vis.gl/react-google-maps` + Directions/Routes polyline, live GPS position with continuous periodic `in_transit` location updates, GeoJSON polygon boundary rendering & point-in-polygon arrival detection, flexible out-of-order stop override, and optional external Google Maps turn-by-turn handoff).
4. View orders grouped by village and merchant, select delivered orders per merchant with COD/collection confirmation (`collected_full` / `partial` / `deferred` + note) and submit (`MerchantDeliverySubmission`), mark undelivered orders as `failed_undelivered` using clickable reason buttons or a dropdown (including custom **Other** reason text), and enforce that all orders are dispositioned before completing a gig (open merchant disputes do not block completion and are hidden from drivers).

## Technical Context

**Language/Version**: TypeScript 5.7.3 + React 19.0.0 (`app/`); Rust 2021 (`microservices/rust-services/`)  
**Primary Dependencies**: Vite 6.2, Tailwind CSS v4, React Router 7, Firebase SDK 11.10 (Auth, Firestore `persistentLocalCache`, FCM Messaging), `@vis.gl/react-google-maps` (to be added to `app/package.json`), Axum + Tokio (`gigs-service`, `orders-service`), Node.js `>=22` (`gateway`, `firebase-bridge`)  
**Storage**: Cloud Firestore + Cloud Storage via `firebase-bridge` (sole system of record); client-side Firestore `persistentLocalCache` for read-only offline continuity (`NetworkOnly` for `/v1/**`, `/api/**`, Firestore, and Auth in `vite-plugin-pwa`)  
**Testing**: `tsc -b` (`npm run lint`), `npm run build:dev`, Playwright E2E (`app/tests/e2e/pwa/`), `cargo check --workspace` & `cargo test` (`gigs-service`, `orders-service`)  
**Target Platform**: Web PWA (mobile & desktop browsers with Geolocation & Web Push support)  
**Project Type**: Full-stack Web PWA + Rust microservices behind API Gateway  
**Performance Goals**: Assignment notifications delivered in <10s; dynamic next-village UI & Google Maps route update in <2s on stop transition  
**Constraints**: No service-worker mutation outbox in PWA; all mutations require active connectivity and carry `idempotencyKey`; no direct `import.meta.env` reads in page components (`app/src/config/env.ts` only)  
**Scale/Scope**: Driver portal routes under `app/src/pages/vehicle/`, merchant submission/dispute UI under `app/src/pages/merchant/`, and `/v1` gig/order/submission handlers in `gigs-service` & `orders-service`

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Notes |
|-----------|--------|-------|
| I. Contract-First & Single Source of Truth | PASS | `/v1` REST & data-model contracts live directly in `specs/004-driver-portal/` per Constitution `v2.2.0` (`contracts/driver-portal-api.md`, `data-model.md`). |
| II. Thin Clients & Official-Client Security Boundary | PASS | Per Constitution `v2.2.0`, the Web PWA (`app/`) is the sole official client for all roles including `vehicle` mutations, protected by Web App Check and server-side ownership checks. `/v1/**`, Auth, and Firestore remain `NetworkOnly` with zero service-worker mutation outbox. |
| III. Server-Authoritative Security, Identity & App Check | PASS | Backend re-reads `UserProfiles/{uid}` on every mutating handler, verifies `status == "approved"` and `gig.vehicleId == caller.uid`, and enforces App Check. |
| IV. Financial Integrity, Segregation of Duties & Audit Immutability | PASS | All mutating endpoints require `idempotencyKey`; merchant dispute escalation writes an immutable `AuditLogEntry` atomically. |
| V. Service Isolation, Direct Firebase Persistence & Simplicity | PASS | `gigs-service` owns gig/stop transitions; `orders-service` owns order delivery submissions/disputes; `firebase-bridge` persists to Firestore. |
| VI. Verification, Type Safety & Environment Isolation | PASS | Verified via `tsc -b`, `vite build`, Playwright E2E, and `cargo check`/`cargo test`. |

## Project Structure

### Documentation (this feature)

```text
specs/004-driver-portal/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/
│   └── driver-portal-api.md
└── tasks.md             # Phase 2 output (/speckit-tasks command)
```

### Source Code (repository root)

```text
app/src/
├── config/
│   └── env.ts                         # Google Maps API key & Web Push VAPID config
├── api/
│   └── microservices.ts               # Typed /v1 client methods for gig actions, stop-progress, delivery submissions
├── firebase/
│   └── messaging.ts                   # FCM Web Push token registration & foreground message listener
├── pages/
│   ├── vehicle/
│   │   ├── DriverPages.tsx            # Assigned gigs list, notifications, acknowledge, gig detail entry
│   │   ├── DriverActiveJourney.tsx    # Dynamic Next-Village UI, point-in-polygon arrival prompt, route timeline drawer
│   │   ├── DriverMapView.tsx          # Embedded @vis.gl/react-google-maps + Directions polyline + GeoJSON polygon overlay + external handoff
│   │   └── DriverVillageOrders.tsx    # Village & merchant-grouped order list, COD confirmation, Failed/Undelivered reason picker (buttons/dropdown + Other)
│   └── merchant/
│       └── MerchantDeliveries.tsx     # Merchant view for optional acknowledgement & raising disputes

microservices/services/
└── firebase-bridge/                   # FCM Web Push dispatch on Notifications sync + Firestore persistence

microservices/rust-services/services/
├── gigs-service/src/main.rs           # Gig acknowledge, start_journey, complete (requires all orders dispositioned), stop-progress, geofence-event, location pings & target override
├── orders-service/src/main.rs         # Merchant delivery submission (+ collection confirm), failed_undelivered disposition, optional acknowledge, dispute (+ Support/Supplier notifications, masked from driver)
└── identity-service/src/main.rs       # POST /v1/devices/token & PATCH /v1/notifications/:notification_id/read
```

**Structure Decision**: Extends the existing `app/` Web PWA (`pages/vehicle/` and `pages/merchant/`) and Rust domain microservices (`gigs-service`, `orders-service`) without introducing new services or duplicate APIs.

## Complexity Tracking

No Constitution Check violations; no exemptions required.
