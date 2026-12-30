# Feature Specification: Gig Lifecycle, Assignment & Geofence Tracking

**Feature Directory**: `007-gig-lifecycle`
**Created**: 2026-12-28
**Last Refreshed**: 2026-12-30
**Status**: Draft — Reverse-Engineered Baseline (Ready for Clarify)
**Layer**: Layer 2 — Supply, Logistics & Commerce
**Constitution Baseline**: v2.2.0 (Web PWA Only, Mobile-Centric, Direct Firebase Persistence)

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: Canonical **Gig** lifecycle (`Gigs`), 24-hour advance scheduling (`GigScheduleEvents`), **Driver** assignment & acknowledgement, pre-departure safety/compliance gate, concurrent active-gig guard, automatic/manual village stop progression (`GigStopProgress`), GPS location pings (`DriverLocationPings`), breakdown/problem reporting, and Support hold-lock/suspension/resume rules
- **Backend Service**: `gigs-service` (`:4003`)
- **Affected Portals**: Supplier (4-step schedule wizard, gate clearance, lifecycle actions), Driver (`vehicle` — active journey, map, GPS geofencing, problem reporting), Merchant & Buyer (upcoming gigs & live village stop context), Support (proxy actions & hold locks)
- **Dependencies**: `001-identity-access` (live role/status, Driver & Supplier association), `002-platform-config` (village coordinates & GeoJSON polygons), `003-audit-governance` (append-only `AuditLogEntries`), `004-notifications` (schedule, arrival, problem alerts), `005-catalog-pamphlets` (attached Pamphlet & idempotent stock deduction), `006-routes-schedules` (attached Route), `008-wholesale-orders` & `009-retail-orders` (order reconciliation before completion)
- **Migrates From / Legacy Context**: Gig/journey/geofence parts of `specs/_archive/002-support-agent-portal`, `003-supplier-portal`, `004-driver-portal`, `005-merchant-portal`, `006-buyer-portal`

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - 4-Step Gig Creation & 24-Hour Advance Scheduling (Priority: P1)

As an approved **Supplier**, I want to create a **Gig** as a `draft` or publish it as `scheduled` (at least **24 hours** ahead, with a wholesale order cutoff strictly before departure) by selecting a **Route**, a **Pamphlet**, timing, and an optional **Driver**/vehicle, so **Buyers** and **Merchants** along the route receive advance notice and can place orders before cutoff.

**Why this priority**: Advance scheduling gives rural **Merchants** and **Buyers** predictable ordering windows and aligns supply with fleet capacity.

**Independent Test**: Open the 4-step Gig Schedule Wizard on a `360–430 px` viewport. Select a Route, attach a Pamphlet (verifying load weight, value, SKU count, and handling badges), attempt to schedule less than 24 hours ahead (rejected `GIG_SCHEDULE_MIN_24H`) and with a cutoff after departure (rejected `INVALID_ORDER_CUTOFF`), then schedule `+25h` ahead with cutoff `-4h` and verify the Gig publishes as `scheduled` and emits a `GigScheduleEvents` notification fan-out event.

**Acceptance Scenarios**:

1. **Given** an approved **Supplier** using the 4-step wizard (Route & Title → Pamphlet & Load → Timing & Crew → Review), **When** they save without assigning a Driver, **Then** the Gig saves as `draft`.
2. **Given** a **Supplier** publishing a **Gig** as `scheduled`, **When** `scheduledStartAt` is at least **24 hours** in the future and `wholesaleOrderCutoffAt < scheduledStartAt`, **Then** the Gig transitions to `scheduled` and emits a `GigScheduleEvents` event notifying route **Buyers** and **Merchants** (`004-notifications`).
3. **Given** a **Supplier** submitting a departure time less than 24 hours away or a cutoff at/after departure, **When** submitted, **Then** scheduling is rejected with a clear validation error.
4. **Given** a **Supplier** or **Support** agent reassigning the **Driver** on a Gig, **When** the Driver changes, **Then** the prior Driver's acknowledgement is cleared so the newly assigned Driver must re-acknowledge.

---

### User Story 2 - Driver Acknowledgement, Loading & Pre-Departure Compliance Gate (Priority: P1)

As an assigned, approved **Driver**, I want to acknowledge my **Gig**, mark loading started, and start the journey (guarded so I cannot run two active journeys simultaneously); and as a **Supplier**, I want to clear a mandatory **pre-departure checklist gate** (manifest, waybill, and conditional temperature/fragile checks) that triggers idempotent **Pamphlet** stock deduction before dispatch.

**Why this priority**: Verifying crew readiness, cold-chain/fragile safety, and warehouse stock prevents cargo losses and double-booked drivers.

**Independent Test**: Assign a Driver to a scheduled Gig. Acknowledge as the Driver, move to `loading`, verify pre-departure gate blocks departure until required checkboxes (`manifestChecked`, `waybillSigned`, plus conditional `temperatureCheck`/`fragileCheck`), driver acknowledgement, and vehicle number are satisfied. Start journey, then attempt to start a second active journey with the same Driver (blocked `409 CONCURRENT_ACTIVE_GIG`).

**Acceptance Scenarios**:

1. **Given** an assigned, approved **Driver** on a non-suspended, non-held **Gig**, **When** they tap **Acknowledge**, **Then** `driverAcknowledgedAt` is recorded without skipping schedule status.
2. **Given** an acknowledged **Driver**, **When** they tap **Start Loading**, **Then** the Gig transitions to `loading`.
3. **Given** a **Supplier** clearing the Pre-Departure Gate on an acknowledged **Gig** with a Driver and vehicle number, **When** `manifestChecked`, `waybillSigned`, and any required conditional checks (`temperatureCheck` for perishable/refrigerated/hot SKUs, `fragileCheck` for fragile SKUs) are confirmed, **Then** the Gig transitions to `running` and triggers idempotent stock deduction in `005-catalog-pamphlets`.
4. **Given** a **Driver** who already has another `running` Gig with active stop progress (`currentVillageStatus != "none"`), **When** they attempt to start a second journey, **Then** the system rejects it (`409 CONCURRENT_ACTIVE_GIG`).

---

### User Story 3 - Active Journey Navigation, GPS Geofencing & Stop Progression (Priority: P1)

As a **Driver** on a `running` **Gig**, I want live map navigation with automatic village arrival detection (polygon geofence with 500 m radius fallback), periodic GPS pings every 15 seconds, a manual Route Timeline override/skip for empty stops, and automatic stop advancement when all orders at a village are handled, so I can focus on driving safely while **Merchants** and **Buyers** get timely arrival alerts.

**Why this priority**: Accurate village arrival tracking drives real-time customer pickup readiness and reduces manual button-tapping on rural roads.

**Independent Test**: Launch Active Journey on a mobile viewport. Confirm GPS pings emit every 15 seconds (and when returning to foreground), verify geofence state advances strictly `none/in_transit → arriving → reached → left` (advancing `currentVillageIndex` on `left` and triggering a `gig_arrival` notification on `reached`), test skipping an empty stop with `0` orders, and confirm map route refreshes stay throttled (`>= 500 m` AND `>= 60 s`).

**Acceptance Scenarios**:

1. **Given** a **Driver** on a `running` **Gig**, **When** GPS telemetry enters the active village's GeoJSON polygon (or within the **500 m** Haversine radius fallback when no polygon exists), **Then** the stop progresses strictly `none/in_transit → arriving → reached → left`.
2. **Given** a stop transitioning to `reached`, **When** recorded, **Then** a `gig_arrival` notification fires to that village's **Merchants** and **Buyers** (`004-notifications`).
3. **Given** a stop transitioning to `left`, **When** more stops remain, **Then** `currentVillageIndex` increments and stop status resets to `none` for the next village.
4. **Given** a **Driver** whose location changes during an active journey, **When** running in the foreground, **Then** GPS pings record every **15 seconds** (and immediately on tab focus), while external map polyline refreshes throttle to at least **500 m** moved AND **60 seconds** elapsed.
5. **Given** a stop with zero orders or requiring manual override, **When** the Driver uses the Route Timeline drawer to **Skip Empty Stop** or **Set Target**, **Then** progress updates via `GigStopProgress`.

---

### User Story 4 - Suspension, Support Hold-Lock, Problem Reporting & Resume Rules (Priority: P2)

As a **Driver**, I want to report a field problem (e.g., breakdown, traffic delay, road block, cargo damage, medical emergency) and optionally suspend the **Gig**; as a **Support** agent, I want to place a **Support Hold-Lock** when suspending a Gig so neither the Driver nor Supplier can resume it prematurely; and as a **Supplier** or authorized actor, I want clear resume rules.

**Why this priority**: Field breakdowns and compliance holds require unambiguous authority boundaries so halted vehicles cannot silently resume without clearance.

**Independent Test**: As a **Driver**, submit a breakdown report with a required description and confirm **Supplier** and **Support** receive a `gig_problem` alert. Suspend a Gig as **Driver** and verify only that same Driver (or Supplier/Support) can resume it. Suspend another Gig as **Support** (setting `supportHoldLocked = true`) and verify **Driver** and **Supplier** resume attempts are rejected (`403`) until **Support** resumes it.

**Acceptance Scenarios**:

1. **Given** a **Driver** reporting a problem (`vehicle_breakdown`, `traffic_delay`, `road_blocked`, `cargo_damage`, `medical_emergency`, or `other`) with a mandatory description, **When** submitted, **Then** **Supplier** and **Support** receive an alert (`004-notifications`) and the Gig suspends unless explicitly kept active.
2. **Given** a **Gig** suspended by **Support** (or flagged with a Support hold lock), **When** a **Driver** or **Supplier** attempts to resume it, **Then** resumption is rejected; only **Support** may resume a Support-held Gig.
3. **Given** a **Gig** suspended by its assigned **Driver** without a Support hold lock, **When** that same Driver requests resume (with vehicle number set), **Then** the Gig may return to `running`.
4. **Given** a **Supplier** or **Support** agent attempting to cancel/deactivate or delete a Gig, **When** the Gig is `running` or `completed` (or `in_transit`/`dispatched`/`started`), **Then** cancellation/deletion is blocked; otherwise deactivation requires a mandatory reason (`cancelled`) and deletion writes an audit entry.

---

### User Story 5 - Order, Cash & Stock Reconciliation Gate on Completion (Priority: P2)

As a **Supplier** or **Driver**, I want **Gig** completion blocked until all linked orders are resolved, the final stop is completed, cash is reconciled, and remaining stock is reconciled, so no trip closes with unaccounted goods or money.

**Why this priority**: Enforcing end-of-trip reconciliation prevents silent inventory leakage and uncollected cash discrepancies.

**Independent Test**: Attempt to complete a `running` Gig while an order is still `placed`, while not past the final stop, or with `cashReconciled`/`stockReconciled` false — verify each fails (`409`/`400`). Resolve all orders (`delivered`/`completed`/`submitted`/`failed_undelivered`/`cancelled`/`rto_initiated`), finish the final stop, mark cash and stock reconciled, and confirm completion transitions to `completed` with `completedAt`.

**Acceptance Scenarios**:

1. **Given** a `running` **Gig** with one or more unresolved orders (not in `delivered | completed | submitted | failed_undelivered | cancelled | rto_initiated`), **When** completion is requested, **Then** completion is rejected (`409`).
2. **Given** a `running` **Gig** whose final stop is incomplete, or where `cashReconciled` or `stockReconciled` is not confirmed, **When** completion is requested, **Then** completion is rejected (`400`/`409`).
3. **Given** all orders resolved, final stop completed, and both cash and stock reconciled, **When** completion is requested, **Then** the Gig transitions to `completed` and records `completedAt` and reconciliation metadata.

---

### Edge Cases

- **Offline Driver Behavior**: Drivers offline during an active journey see an offline banner; previously loaded gig details stay viewable from cache, while status transitions and acknowledgements require live connectivity.
- **Role-Scoped Gig Lists**: `support` views all gigs (optional Supplier filter), `supplier` views own gigs, `vehicle` views assigned gigs, and `buyer`/`merchant` view only `scheduled | loading | running` gigs (capped at 100 queried / 50 returned).
- **External Maps Fallback**: When Google Maps API is unavailable or fails, `DriverMapView` retains an **Open in Google Maps** external deep link and **Recenter** button.
- **Support Proxy Requirement**: Support mutating actions on Gigs require an active Supplier proxy context (`X-Supplier-Context`, see `001-identity-access`).
- **Completed Gig Immutability**: A `completed` Gig cannot be suspended, deleted, reassigned, or have its ID renamed.

---

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 (Draft & 24-Hour Advance Scheduling)**: System MUST support saving a **Gig** as `draft` (no Driver required) or publishing it as `scheduled` only when `scheduledStartAt` is at least **24 hours** ahead and `wholesaleOrderCutoffAt < scheduledStartAt`, emitting `GigScheduleEvents` for route Buyer/Merchant alerts.
- **FR-002 (Driver Assignment & Re-Acknowledgement)**: System MUST support assigning/reassigning a **Driver** and vehicle number on non-completed Gigs; changing the assigned Driver MUST clear prior acknowledgement so the new Driver must re-acknowledge.
- **FR-003 (Pre-Departure Gate & Stock Deduction)**: Transitioning a Gig through the pre-departure gate to `running` MUST require an assigned Driver, vehicle number, Driver acknowledgement, `manifestChecked`, `waybillSigned`, plus `temperatureCheck` (for perishable/refrigerated/hot loads) and `fragileCheck` (for fragile loads), and trigger idempotent stock deduction in `005-catalog-pamphlets`.
- **FR-004 (Single Concurrent Active Journey)**: System MUST reject `start_journey` (`409 CONCURRENT_ACTIVE_GIG`) if the assigned Driver already has another `running` Gig with active stop progress.
- **FR-005 (Strict Geofence State Machine & GPS Telemetry)**: Stop arrival events MUST transition strictly `none/in_transit → arriving → reached → left` (using GeoJSON polygon containment with **500 m** Haversine fallback), triggering village arrival notifications on `reached` and advancing `currentVillageIndex` on `left`. Active journeys MUST record GPS pings every **15 seconds** (plus foreground focus) and throttle map route refreshes (`>= 500 m` AND `>= 60 s`).
- **FR-006 (Problem Reporting, Suspension & Support Hold-Lock)**: Drivers MUST be able to report categorized field problems with mandatory descriptions (notifying Supplier & Support and optionally suspending). Suspending requires a reason; **Support** suspensions set a `supportHoldLocked` flag preventing Driver/Supplier resume until cleared by Support. Drivers may self-resume only Gigs they personally suspended without a Support hold lock.
- **FR-007 (Cancel & Delete Guards)**: Active (`running`/`in_transit`/`started`/`dispatched`) and `completed` Gigs MUST NOT be deactivated or deleted. Deactivation requires a mandatory reason (`cancelled`); deletion emits an `AuditLogEntries` record.
- **FR-008 (Completion Reconciliation Gate)**: Completing a `running` Gig MUST require all linked orders to be in a terminal/handled state, final stop completed (`left`), `cashReconciled: true`, and `stockReconciled: true`.
- **FR-009 (Mobile-Centric UI & Web PWA Scope)**: The 4-step wizard, Gig cards, active journey view, Route Timeline drawer, and map controls MUST be mobile-first (`360–430 px` baseline, `>= 44×44 px` touch targets, zero unintended horizontal overflow) for the **Web PWA only**.

### Key Entities

- **Gig** (`Gigs`): Delivery trip containing `gigId`, `title`, `supplierId`, `routeId`, `pamphletId`, `driverId`/`vehicleId`, `vehicleNumber`, `status` (canonical target: `draft | scheduled | loading | running | completed | suspended | cancelled`), `startDatetime`/`scheduledStartAt`, `wholesaleOrderCutoffAt`, `estimatedWeightKg`, `estimatedValueInr`, `checks` (gate booleans), `driverAcknowledgedAt`, `currentVillageIndex`, `currentVillageStatus` (`none | in_transit | arriving | reached | left`), `arrivingTimes`, `suspensionReason`, `suspendedBy`, `suspendedByRole`, `supportHoldLocked`, `reconciliation`, `startedAt`, `completedAt`, and timestamps.
- **DriverLocationPing** (`DriverLocationPings`): GPS telemetry point containing `id`, `gigId`, `driverUid`, `lat`, `lng`, optional `accuracyMeters`/`heading`, and `recordedAt`.
- **GigScheduleEvent** (`GigScheduleEvents`): Fan-out event emitted on scheduling with `gigId`, `routeId`, `vehicleId`, `villageIds`, `scheduledStartAt`, `wholesaleOrderCutoffAt`, and target roles.
- **GigStopProgress** (`GigStopProgress`): Manual stop override/skip log with `gigId`, `action`, `villageId`, `activeVillageIndex`, `stopStatus`, and `updatedAt`.

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of `scheduled` Gigs enforce the 24-hour minimum advance window and `wholesaleOrderCutoffAt < scheduledStartAt`.
- **SC-002**: 100% of Drivers are prevented from starting a second concurrent active journey while another Gig has active stop progress.
- **SC-003**: 0 Support-held Gigs can be resumed by a Driver or Supplier without Support intervention.
- **SC-004**: 100% of Gig completions are blocked if linked orders are unresolved, the final stop is incomplete, or cash/stock reconciliation is unconfirmed.
- **SC-005**: 100% of Gig wizard, card, active journey, and map screens render with zero unintended horizontal overflow and `>= 44×44 px` touch targets on `360–430 px` viewports.

---

## Out of Scope

- Route templates and recurring Dispatch Schedules — owned by `006-routes-schedules`.
- Pamphlet contents and SKU master data — owned by `005-catalog-pamphlets`.
- Wholesale/retail order creation, pickup OTP, and delivery disputes — owned by `008-wholesale-orders` and `009-retail-orders`.
- Native Android/iOS apps — **Web PWA only** per Constitution v2.2.0.

---

## Assumptions

- **Upstream Alignment Notes *(Non-Normative Review Context)***: Current codebase inspection identified critical defects to resolve during `/speckit-clarify`, `/speckit-plan`, and implementation:
  1. **Broken geofence contract (guaranteed 403 for Drivers)**: `rustApi.postGeofenceEvent` sends `{ eventType: "enter"|"exit" }` while backend expects `{ event: "arriving"|"reached"|"left" }`. `DriverActiveJourney.tsx` bypasses `rustApi` to send `{ event }` **but omits `x-geofence-telemetry: true`**, so Driver geofence events always fail with `403`.
  2. **Broken `complete` UI payloads**: Neither `SupplierPages.tsx` nor `DriverActiveJourney.tsx` passes `cashReconciled: true`, `stockReconciled: true`, or `finalStopCompleted`, so completion fails with `400 FAILED_PRECONDITION`.
  3. **Broken `start` gate**: `SupplierPages.tsx` `handleStartGate` omits `vehicleNumber`, failing if unset on the Gig.
  4. **Status guard bypass**: `PATCH /v1/gigs/:gig_id` (wired to the clickable `LifecycleStepper`) overwrites `status` directly, bypassing all transition, acknowledgement, hold-lock, and reconciliation guards.
  5. **Hold-lock & self-resume bugs**: `POST /v1/gigs/:gig_id/report-problem` resets `support_hold_locked = 0` (can silently clear a Support hold) and omits `suspended_by`/`suspended_by_role`, breaking Driver self-resume.
  6. **Merchant upcoming-gigs filter bug**: `GET /v1/merchant/gigs/upcoming` omits `'running'` and `'loading'` statuses.
  7. **Constitution III & auth gaps**: `POST /v1/gigs` and `:start` trust client-supplied `vehicleStatus`/`supplierStatus` instead of re-reading live profiles; multiple mutations (`POST /v1/gigs`, `PATCH /v1/gigs/:id`, `/deactivate`, `/report-problem`, `/driver`, `GET /v1/merchant/gigs/:id/pamphlet`) lack ownership/role guards.
  8. **Silent failures & timezone/status drift**: `pamphlet-service /deduct` failures are silently ignored; `handle_post_gig_location` omits `lat`/`lng` bounds validation and outbox flush; `handle_deactivate_gig` emits no audit entry; `handle_list_gigs` applies `LIMIT 100` before role filtering (starvation risk); `toIstDatetimeLocal` risks double-offset timezone errors; `domain.ts`, `driver.ts`, and backend use divergent status enums (incl. `'staged'`, `'open'`, `'created'`, `'started'`, `'in_transit'`, `'dispatched'`).
  9. **Constitution V persistence**: `gigs-service` relies on SQLite WAL + outbox rather than direct Cloud Firestore for Support/live status operations.
