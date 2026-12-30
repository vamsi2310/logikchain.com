# Feature Specification: Routes, Dispatch Schedules & Shop Calendars

**Feature Directory**: `006-routes-schedules`
**Created**: 2026-12-28
**Last Refreshed**: 2026-12-30
**Status**: Draft — Reverse-Engineered Baseline (Ready for Clarify)
**Layer**: Layer 2 — Supply, Logistics & Commerce
**Constitution Baseline**: v2.2.0 (Web PWA Only, Mobile-Centric, Direct Firebase Persistence)

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: Delivery **Routes** (`Routes`), recurring **Dispatch Schedules** (`DispatchSchedules`) and schedule-to-gig generation, **Merchant Shop Calendars** (`ShopCalendars`), **Driver** shift schedules (`shiftSchedule`), **Supplier** working-days settings (`workingDays`), and **Merchant** shop location records (`Shops`, currently hosted in `identity-service`)
- **Backend Services**: `gigs-service` (`:4003`) for Routes & Dispatch Schedules; `identity-service` (`:4001`) for Shop Calendars & Shops
- **Affected Portals**: Supplier (Routes, Dispatch Schedules, Working Days), Driver (Shift Schedule), Merchant (Shop Calendar & Shops), Buyer/Support (read-only route/shop context)
- **Dependencies**: `001-identity-access` (roles, Supplier/Merchant/Driver identity), `002-platform-config` (active village master data & coordinates), `003-audit-governance` (append-only `AuditLogEntries`)
- **Migrates From / Legacy Context**: Route/schedule/calendar parts of `specs/_archive/003-supplier-portal` & `specs/_archive/005-merchant-portal`, `_archive/work-management/EPIC-03-ROUTES-SCHEDULES.md`

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Supplier Delivery Route Management & Map Preview (Priority: P1)

As an approved **Supplier**, I want to create, search, filter, edit, deactivate, and safely delete ordered multi-village delivery **Routes**—with an interactive map preview showing stop order and estimated distance/duration—so my **Gigs** follow accurate rural corridors.

**Why this priority**: **Routes** define the ordered village stops that drive **Gig** scheduling, **Driver** navigation, geofence arrival detection, and **Buyer** village discovery.

**Independent Test**: On a `360–430 px` viewport, create a **Route** selecting 3 ordered villages from `002-platform-config` (confirm duplicate villages are prevented and stops can be reordered up/down). Verify the map preview renders numbered markers and polyline (or Haversine fallback when offline/no API key). Filter routes by distance bucket and stop count, toggle active/inactive, attempt to delete a route referenced by an active **Gig** (blocked `409`), and delete an unreferenced route.

**Acceptance Scenarios**:

1. **Given** an approved **Supplier** creating a **Route**, **When** they supply a route name and at least one ordered village stop (without duplicate villages), **Then** the route is saved as `active` and can be attached to **Gigs** and **Dispatch Schedules**.
2. **Given** a **Supplier** inspecting a route preview, **When** stops have coordinates and map services are available (up to 12 stops), **Then** numbered stop markers and a road polyline display with estimated distance and travel time; **When** offline, unconfigured, or above 12 stops, **Then** a straight-line distance/duration fallback renders cleanly without breaking the screen.
3. **Given** a **Supplier** searching or filtering routes, **When** filtering by keyword or distance (`short <= 30 km`, `medium 31–80 km`, `long > 80 km`, `multi_stop >= 3`), **Then** matching route cards display accurately.
4. **Given** an attempt to delete a **Route** referenced by any non-completed, non-cancelled, non-inactive **Gig**, **When** requested, **Then** deletion is blocked (`409`); **When** unreferenced, **Then** the route is removed and an audit entry is emitted.
5. **Given** a **Supplier** or **Support** agent deactivating a route with a mandatory reason, **When** submitted, **Then** its status transitions to `inactive` (hiding it from **Buyer**/**Merchant**/**Driver** route selectors).

---

### User Story 2 - Recurring Dispatch Schedules & Gig Generation (Priority: P1)

As an approved **Supplier**, I want to define reusable recurring **Dispatch Schedule** templates (route, default vehicle/driver, weekdays, departure time) and trigger idempotent **Gig** generation for a target date, so routine rural corridors do not have to be recreated manually every day.

**Why this priority**: Recurring rural routes operate on predictable weekday patterns; templates reduce manual dispatch overhead and duplicate-gig mistakes.

**Independent Test**: Create a **Dispatch Schedule** with name, route, optional default driver, days of week (default `MON,WED,FRI`), and departure time (default `06:30`). Trigger **Generate Gig** twice for the same date and confirm only one deterministic gig (`gig_<scheduleId>_<YYYYMMDD>`) is created.

**Acceptance Scenarios**:

1. **Given** an approved **Supplier** creating a **Dispatch Schedule**, **When** they supply a template name, route, active weekdays, departure time, and optional default driver/vehicle, **Then** the schedule persists as active (`isActive: true`).
2. **Given** an active **Dispatch Schedule**, **When** the Supplier generates a **Gig** for a target date (defaulting to today), **Then** a **Gig** is created deterministically with default wholesale order cutoff set **4 hours before** departure time.
3. **Given** a **Gig** already generated from that schedule for that target date, **When** generation is triggered again for the same date, **Then** no duplicate **Gig** is created.

---

### User Story 3 - Merchant Shop Calendars & Operating Hours (Priority: P2)

As an approved **Merchant**, I want to manage my shop's weekly open/closed schedule and date-specific holiday/custom-hour overrides (validating that opening time precedes closing time), so **Suppliers** and **Buyers** know when my shop can receive deliveries and hand over orders.

**Why this priority**: Delivering perishable goods to a closed rural shop wastes fleet trips and causes failed handovers.

**Independent Test**: Open the Merchant Calendar screen, toggle Sunday closed, adjust Monday–Saturday hours, attempt to save `openTime >= closeTime` (rejected), add a date override with a holiday reason, and confirm the calendar persists cleanly.

**Acceptance Scenarios**:

1. **Given** an authenticated **Merchant** updating their **Shop Calendar**, **When** every open weekday and open date override has `openTime < closeTime`, **Then** the schedule saves cleanly (`Mon–Sat 08:00–20:00`, `Sun closed` defaults when unconfigured).
2. **Given** an open weekday or date override where `openTime >= closeTime`, **When** submitted, **Then** saving is rejected with a clear validation error.
3. **Given** a **Merchant** adding a date-specific override (closed holiday or custom hours with optional reason), **When** saved, **Then** that date overrides the default weekday rule.

---

### User Story 4 - Driver Shift & Supplier Working-Days Preferences (Priority: P2)

As a **Driver**, I want to declare my current shift status (`on_shift`, `break`, `off_shift`), shift window preset (`morning`, `afternoon`, `full_day`, `custom`), working weekdays, and notes; and as a **Supplier**, I want to configure my operating weekdays, hours, dispatch cutoff time, and temporary-closure note, so dispatchers have clear availability visibility.

**Why this priority**: Knowing when **Drivers** and **Suppliers** are operating reduces failed assignments and late dispatches.

**Independent Test**: Online as a **Driver**, switch shift status to `break`, choose `afternoon (14:00–22:00)`, toggle active weekdays (`>= 44×44 px` toggles), and save. Confirm offline attempts are blocked. As a **Supplier**, update operating days, open/close times, dispatch cutoff, and temporary closure flag.

**Acceptance Scenarios**:

1. **Given** an online **Driver**, **When** they update shift status (`on_shift | break | off_shift`), shift preset (`morning 06–14`, `afternoon 14–22`, `full_day 07–19`, or `custom`), active weekdays, and optional notes, **Then** their availability updates immediately.
2. **Given** an online **Supplier**, **When** they update operating weekdays (`Mon–Sat 07:00–20:00` default), dispatch cutoff (`06:00` default), or temporary closure toggle/note, **Then** their working-days schedule updates immediately.
3. **Given** an offline user attempting to save shift or working-days updates, **When** submitted, **Then** the save is blocked with an online-required notice.

---

### User Story 5 - Merchant Shop Directory Management (Priority: P2)

As a **Merchant** (or **Support** acting with a reason), I want to create, list, filter (mine, by owner, by village, active-only), edit, set primary, and deactivate **Shop** records so multi-shop Merchants can tie deliveries and retail pickups to the exact physical shop location.

**Why this priority**: Supports 1:N Merchant shops (`001-identity-access`) while cleanly associating each shop with a serviceable village (`002-platform-config`).

**Independent Test**: Create two shops for a Merchant in a valid village, mark the second as `isPrimary: true` (confirm the first clears `isPrimary`), edit shop details, filter by `?villageId=` and `?activeOnly=true`, and deactivate one shop with a mandatory reason.

**Acceptance Scenarios**:

1. **Given** a **Merchant** or **Support** agent creating a **Shop** with `ownerUid`, `villageId`, and `shopName`, **When** `isPrimary` is true, **Then** any prior primary shop for that owner is cleared so at most one primary shop exists.
2. **Given** a shop owner or **Support** updating or deactivating a shop (Support requires a reason; deactivation always requires a reason), **When** confirmed, **Then** deactivation sets `isActive: false`, `isPrimary: false`, and `status: "inactive"`, emitting an audit entry for Support actions.

---

### Edge Cases

- **Duplicate Village Stops**: Route stop selector prevents adding the same village twice (by ID or case-insensitive name).
- **Map Routing Limit & Fallback**: Map preview bypasses external road routing when a route has more than `12` stops (falling back to Haversine straight-line distance at ~35 km/h average rural speed and Ongole hub center fallback `15.5057, 80.0499`).
- **Role-Scoped Route Visibility**: `support` sees all routes (optionally filtered by Supplier), `supplier` sees own routes, and `buyer`/`merchant`/`vehicle` see only non-`inactive` routes.
- **Active Gig Deletion Block**: Attempting to delete a route referenced by any gig outside `cancelled | completed | inactive` returns `409`.
- **Missing Location Data**: Stops lacking coordinates still save and display in stop order without crashing the map preview.
- **Support Entity Search**: Authorized **Support** agents can search `routes` and `shops` through unified entity search views.

---

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 (Route Lifecycle & Stop Ordering)**: System MUST allow authorized **Suppliers** and **Support** to create, list (role-scoped, up to 200), update, soft-deactivate (with mandatory reason), and delete **Routes** containing an ordered list of unique village stops. Deletion MUST be blocked (`409`) while referenced by active/scheduled **Gigs**.
- **FR-002 (Route Map Preview & Resilient Fallback)**: Route screens MUST render an interactive map preview with numbered stop markers and road routing for up to `12` stops, falling back gracefully to Haversine straight-line distance/duration when over `12` stops, offline, or when map services fail.
- **FR-003 (Recurring Dispatch Schedules & Deterministic Generation)**: Approved **Suppliers** MUST be able to create and list **Dispatch Schedules** (name, route, optional default driver/vehicle, weekday list, departure time) and trigger deterministic **Gig** generation (`gig_<scheduleId>_<YYYYMMDD>`) with default order cutoff `4 hours` prior to departure and no duplicate gigs per date.
- **FR-004 (Merchant Shop Calendars)**: **Merchants** MUST be able to read and update weekday open/closed hours and date-specific holiday/custom-hour overrides, rejecting any open day or override where `openTime >= closeTime`.
- **FR-005 (Driver Shifts & Supplier Working Days)**: Online **Drivers** MUST be able to update shift status (`on_shift | break | off_shift`), presets, active days, and notes; online **Suppliers** MUST be able to update operating weekdays, open/close times, dispatch cutoff, and temporary closure notes. Offline edits MUST be blocked.
- **FR-006 (Shop Records & Single-Primary Invariant)**: **Merchants** and **Support** MUST be able to create, filter (`mine`, `ownerUid`, `villageId`, `activeOnly`), update, and soft-deactivate **Shops** (with mandatory reason), ensuring setting a shop as primary clears `isPrimary` on sibling shops and Support actions emit `AuditLogEntries`.
- **FR-007 (Mobile-Centric UI & Web PWA Scope)**: Route cards, stop pickers, schedule templates, weekday toggles, and calendar editors MUST be mobile-first (`360–430 px` baseline, `>= 44×44 px` touch targets, zero unintended horizontal overflow) for the **Web PWA only**.

### Key Entities

- **Route** (`Routes`): Ordered rural corridor containing `routeId`, `supplierId`, `name`, `hubName`, ordered `stops`/`villageIds`, optional distance/duration metadata, `status` (`active | inactive`), and timestamps.
- **DispatchSchedule** (`DispatchSchedules`): Reusable schedule template containing `scheduleId`, `supplierId`, `name`, `routeId`, optional `defaultVehicleId`, `daysOfWeek`, `departureTime`, `isActive`, and `createdAt`.
- **ShopCalendar** (`ShopCalendars`): Merchant availability record containing `merchantId`, `weekdayHours` (`mon`–`sun` with `isOpen`, `openTime`, `closeTime`), `dateOverrides` (`YYYY-MM-DD` map with optional reason), and `updatedAt`.
- **ShiftSchedule / WorkingDays** *(currently nested on `UserProfiles/{uid}`)*: Driver shift availability (`shiftStatus`, `shiftWindow`, `startTime`, `endTime`, `activeDays`, `notes`) and Supplier operating hours (`operatingDays`, `openTime`, `closeTime`, `dispatchCutoffTime`, `temporarilyClosed`, `holidayNote`).
- **Shop** (`Shops` — co-referenced with `001-identity-access`): Physical Merchant shop record containing `shopId`, `ownerUid`, optional `supplierId`, `villageId`, `shopName`, `address`, `landmark`, `pincode`, `gstin`, `openingHours`, `isPrimary`, `isActive`, `status`, and deactivation metadata.

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Approved **Suppliers** can create a 3-stop **Route** and preview its ordered stops in under 2 minutes on a `360–430 px` mobile viewport.
- **SC-002**: 0 duplicate **Gigs** are created when **Generate Gig** is triggered multiple times for the same schedule and target date.
- **SC-003**: 100% of attempts to delete a **Route** attached to an active or scheduled **Gig** are blocked before removal.
- **SC-004**: 100% of **Shop Calendar** updates with invalid open/close times (`openTime >= closeTime`) are rejected before persistence.
- **SC-005**: 100% of Route, Schedule, Calendar, and Shift screens render with zero unintended horizontal overflow and `>= 44×44 px` touch targets on `360–430 px` viewports.

---

## Out of Scope

- Geographic master data (`Countries`, `States`, `Districts`, `Hubs`, `Villages`, geofence polygons) — owned by `002-platform-config`.
- **Gig** assignment, pre-departure gates, geofence arrival events, and journey completion — owned by `007-gig-lifecycle`.
- Native Android/iOS apps — **Web PWA only** per Constitution v2.2.0.

---

## Assumptions

- **Shops Ownership Boundary**: `/v1/shops` is currently hosted in `identity-service` and referenced by both `001-identity-access` (two-profile separation) and `006-routes-schedules` (village/delivery locations); confirm single authoritative owner during `/speckit-clarify`.
- **Upstream Alignment Notes *(Non-Normative Review Context)***: Current codebase inspection identified these gaps to resolve during `/speckit-clarify`, `/speckit-plan`, and implementation:
  1. **Direct client Firestore writes (Constitution II violation)**: `ScheduleManager.tsx` writes `shiftSchedule` and `workingDays` directly to `UserProfiles/{uid}`, and `SupplierRoutesPage` calls `deleteDoc(Routes/{id})` as a fallback.
  2. **Outbox sync gaps**: `POST /v1/routes` emits only `AuditLogEntries` (no `Routes` outbox event); `PATCH /v1/routes/:route_id` emits no outbox event at all; `PUT /v1/merchant/calendar` enqueues to SQLite outbox without flushing while `GET /v1/merchant/calendar` reads Firestore directly (saves are not immediately visible).
  3. **Missing auth & scope guards**: `PUT /v1/routes/:route_id` and `POST /v1/routes/:route_id/deactivate` lack auth checks; `PUT /v1/merchant/calendar` lacks role checks, defaults missing UID to `"merchant_demo"`, and ignores `idempotencyKey`.
  4. **Silent route overwrite & shape drift**: UI generates deterministic route IDs from the first 20 slugified characters and calls `PUT` upsert (silently overwriting colliding prefixes); `stops_json` drops `lat`/`lng`/`lengthKm`/`origin`/`destination` on `PUT` and stores inconsistent shapes (`stops` vs `villageIds`).
  5. **Schedule generation mismatch**: `generateScheduleGigs` creates gigs with status `'staged'` (not recognized across UI/types/buyer filters), skips the 24-hour advance rule, and returns `201 Created` on duplicate replays.
  6. **Incomplete schedule CRUD & UX**: No `PATCH`/`DELETE` endpoints exist for `DispatchSchedules`; `SupplierSchedulePage` uses plain text inputs for `routeId` and `defaultVehicleId` instead of pickers; `Route` TypeScript types in `domain.ts` drift from API payloads.
  7. **Constitution V persistence**: `Routes` and `DispatchSchedules` persist in `gigs-service` SQLite WAL + outbox rather than direct Cloud Firestore for Support/config actions.
