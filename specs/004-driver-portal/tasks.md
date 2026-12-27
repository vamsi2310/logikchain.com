---

description: "Actionable, dependency-ordered task list for Driver Portal (004-driver-portal)"
---

# Tasks: Driver Portal (Web PWA)

**Input**: Design documents from `/specs/004-driver-portal/`  
**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`, `contracts/driver-portal-api.md`, `quickstart.md`

**Tests**: Not explicitly requested as TDD in `spec.md`; verification and E2E validation tasks are included in the Polish phase using `quickstart.md`.

**Organization**: Tasks are grouped by user story (`US1`–`US4`) in priority order so each story can be implemented and tested independently.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: User story mapping (`[US1]`, `[US2]`, `[US3]`, `[US4]`)
- All file paths are relative to repository root

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Install Google Maps Web dependency and wire environment configuration

- [X] T001 Add `@vis.gl/react-google-maps` dependency in `app/package.json` and install packages
- [X] T002 [P] Add Google Maps API key and Web Push VAPID key accessors in `app/src/config/env.ts`
- [X] T003 [P] Add TypeScript types for `Gig`, `VillageStop`, `Order`, `MerchantDeliverySubmission`, and `DriverNotification` per `data-model.md` (`Gig.status`, `VillageStop.location`, `VillageStop.geofencePolygon`, `Order.deliveryStatus`, `MerchantDeliverySubmission.status`, `DriverNotification.category`) in `app/src/types/driver.ts`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core auth/role guards, API client methods, and notification infrastructure required by all user stories

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

- [X] T004 [P] Add typed `/v1` driver API methods (`listGigs`, `postGigAction`, `patchStopProgress`, `postGeofenceEvent`, `listGigOrders`, `createDeliverySubmission`, `acknowledgeDeliverySubmission`, `disputeDeliverySubmission`, `registerDeviceToken`, `markNotificationRead`) in `app/src/api/microservices.ts`
- [X] T005 [P] Implement FCM Web Push token registration (`POST /v1/devices/token`), foreground message listener in `app/src/firebase/messaging.ts`, and FCM Web Push multicast dispatch on `Notifications` sync in `microservices/services/firebase-bridge/src/index.ts`
- [X] T006 [P] Verify `vehicle` role & `status == "approved"` profile re-read guard and `Gig.vehicleId` ownership check in `microservices/rust-services/services/gigs-service/src/main.rs`
- [ ] T007 [P] Update `constitution/Logikchain_API_Specifications.md` with the Driver Portal endpoints defined in `contracts/driver-portal-api.md` (including `/location`, `/orders/disposition`, updated `/delivery-submissions`, and Support/Supplier-only `/dispute` notifications)

**Checkpoint**: Foundation ready — user story implementation can now begin

---

## Phase 3: User Story 1 - Receive, Acknowledge & Open Assigned Gig (Priority: P1) 🎯 MVP

**Goal**: Drivers receive real-time push and in-app notifications when a gig is assigned/updated/suspended, acknowledge the assignment, and open the gig overview.

**Independent Test**: Assign a gig to an approved `vehicle` user; verify notification arrival within 10s, tap **Acknowledge**, and open the gig detail view showing origin hub, village stops, and order counts.

### Implementation for User Story 1

- [X] T008 [P] [US1] Implement `POST /v1/gigs/:gig_id` (`acknowledge` action transitioning `Gig.status` from `assigned` to `acknowledged` and setting `Gig.acknowledgedAt`, plus `Gig.suspensionReason` handling per `data-model.md`) in `microservices/rust-services/services/gigs-service/src/main.rs`
- [X] T009 [P] [US1] Implement `PATCH /v1/notifications/:notification_id/read` enforcing `DriverNotification.recipientUid == caller.uid` and updating `DriverNotification.read` per `data-model.md` in `microservices/rust-services/services/identity-service/src/main.rs`
- [X] T010 [US1] Add real-time `Notifications` `onSnapshot` subscription, unread badge, and notification drawer/list with `DriverNotification.category` (`gig_assigned`, `gig_updated`, `gig_suspended`, `gig_reassigned`) deep links in `app/src/pages/vehicle/DriverPages.tsx`
- [X] T011 [US1] Replace the read-only Android handoff banner with the interactive Assigned Gigs dashboard (status badges, **Acknowledge** action with `idempotencyKey`, and **Open Gig** navigation to gig detail) in `app/src/pages/vehicle/DriverPages.tsx`
- [X] T012 [US1] Build the Gig Detail overview panel displaying `Gig.routeName`, `Gig.hubId`, `Gig.scheduledDepartureAt`, ordered `Gig.stops` (`VillageStop.sequenceIndex`, `VillageStop.totalOrders`), and suspension reason banner (`Gig.suspensionReason`) in `app/src/pages/vehicle/DriverPages.tsx`

**Checkpoint**: User Story 1 is independently testable (notifications → acknowledge → open gig)

---

## Phase 4: User Story 2 - Start Journey & Dynamic Next-Village Navigation with In-App Google Maps (Priority: P1)

**Goal**: Drivers start the journey on an acknowledged gig and use a dynamic Next-Village UI with embedded Google Maps routing, hybrid GPS arrival detection, and external Google Maps turn-by-turn handoff.

**Independent Test**: Open an acknowledged gig, tap **Start Journey**, verify the embedded Google Maps view displays the route to Stop 1, simulate arrival or tap **Next Village**, and verify the dynamic UI and map update to Stop 2 within 2s without reload.

### Implementation for User Story 2

- [X] T013 [P] [US2] Implement `start_journey` and `complete` actions on `POST /v1/gigs/:gig_id` (enforcing `Gig.status` transitions, single concurrent `in_transit` gig per `Gig.vehicleId`, and `Gig.startedAt`/`Gig.completedAt` per `data-model.md`) in `microservices/rust-services/services/gigs-service/src/main.rs`
- [X] T014 [P] [US2] Implement `PATCH /v1/gigs/:gig_id/stop-progress` and `POST /v1/gigs/:gig_id/geofence-event` updating `Gig.activeVillageIndex`, `VillageStop.status` (`pending`, `arrived`, `completed`, `skipped`), `VillageStop.arrivedAt`, and `VillageStop.completedAt` per `data-model.md` in `microservices/rust-services/services/gigs-service/src/main.rs` *(continuous periodic GPS tracking tracked separately in T037 & T039)*
- [X] T015 [P] [US2] Create `DriverMapView` component using `@vis.gl/react-google-maps`, live `navigator.geolocation` marker, village pins from `VillageStop.location`, GeoJSON polygon boundary overlay from `VillageStop.geofencePolygon`, Directions polyline/ETA to active target village, and "Open in Google Maps" deep link in `app/src/pages/vehicle/DriverMapView.tsx`
- [X] T016 [US2] Create point-in-polygon arrival hook (`watchPosition` check against `VillageStop.geofencePolygon` with Haversine fallback to `VillageStop.location` per `data-model.md`) with GPS permission-denied fallback and milestone `postGeofenceEvent` trigger in `app/src/utils/geofence.ts`
- [X] T017 [US2] Build `DriverActiveJourney` dynamic Next-Village UI (current stop card, stop progress `X of N`, ETA/distance, pending order count, arrival prompt banner, **Next Village** button, and final-stop completion prompt) in `app/src/pages/vehicle/DriverActiveJourney.tsx`
- [X] T018 [US2] Wire **Start Journey** button (enabled only when `Gig.status == "acknowledged"`) and active journey route into `app/src/pages/vehicle/DriverPages.tsx` and `app/src/App.tsx`

**Checkpoint**: User Story 2 is independently testable (start journey → dynamic Next-Village UI + embedded Google Maps → advance stops)

---

## Phase 5: User Story 3 - View Village Orders, Merchant Delivery Submission & Dispute Escalation (Priority: P2)

**Goal**: Drivers view orders grouped by village and merchant, select delivered orders per merchant with COD/collection confirmation and submit, mark undelivered orders as **Failed/Undelivered** with clickable reason buttons/dropdown (+ custom **Other**), surface submissions to merchants for optional acknowledgement, and support merchant disputes routed to Support & Supplier only (hidden from drivers).

**Independent Test**: Select a village stop, view merchant-grouped orders, select and submit delivered orders for a merchant, verify pending order counts decrement and auto-advance on 0, and verify merchant acknowledgement and dispute escalation notifications.

### Implementation for User Story 3

- [X] T019 [P] [US3] Implement `GET /v1/gigs/:gig_id/orders` (returning `Order.collectionAmount`, `Order.currency`, `Order.deliveryStatus`, `Order.merchantId`, `Order.villageId` per `data-model.md`) in `microservices/rust-services/services/orders-service/src/main.rs`
- [X] T020 [P] [US3] Implement `POST /v1/gigs/:gig_id/delivery-submissions` validating non-empty `MerchantDeliverySubmission.orderIds` belonging to `(gigId, villageId, merchantId)`, enforcing `MerchantDeliverySubmission.idempotencyKey`, setting `MerchantDeliverySubmission.status = "submitted"`, decrementing `VillageStop.pendingOrders`, and advancing `Gig.activeVillageIndex` when `pendingOrders == 0` per `data-model.md` in `microservices/rust-services/services/orders-service/src/main.rs`
- [X] T021 [P] [US3] Implement `POST /v1/delivery-submissions/:submission_id/acknowledge` (optional merchant acknowledgement setting `MerchantDeliverySubmission.acknowledgedAt`) and `POST /v1/delivery-submissions/:submission_id/dispute` (requiring `MerchantDeliverySubmission.disputeReason` and writing immutable `AuditLogEntry` per `data-model.md`) in `microservices/rust-services/services/orders-service/src/main.rs` *(Support/Supplier-only notifications and driver masking tracked in T042)*
- [X] T022 [US3] Build `DriverVillageOrders` component grouping orders by `villageId` and `merchantId`, displaying line items, `Order.collectionAmount` (`Order.currency`), `Order.deliveryStatus`, multi-select checkboxes, and **Submit Merchant Delivery** action in `app/src/pages/vehicle/DriverVillageOrders.tsx`
- [X] T023 [US3] Integrate `DriverVillageOrders` into `DriverActiveJourney` and `DriverPages` (auto-decrementing `VillageStop.pendingOrders` and triggering hybrid auto-advance when all village orders are submitted) in `app/src/pages/vehicle/DriverActiveJourney.tsx`
- [X] T024 [US3] Build `MerchantDeliveries` view in the Merchant portal allowing merchants to view driver delivery submissions, optionally **Acknowledge**, or **Raise Dispute** with reason in `app/src/pages/merchant/MerchantDeliveries.tsx`

**Checkpoint**: User Story 3 is independently testable (view orders → merchant batch submit → merchant optional acknowledge / dispute escalation)

---

## Phase 6: User Story 4 - Multi-Village Route Overview, Out-of-Order Override & Connectivity Resilience (Priority: P3)

**Goal**: Drivers can inspect the full multi-village timeline, override the active target village to any pending stop, and continue viewing previously loaded gig/village/order data with clear offline feedback when connectivity drops.

**Independent Test**: Open route timeline drawer, select an upcoming village out of order to verify dynamic UI & map update, toggle browser offline mode, verify cached gig/orders remain readable with offline banner, and verify mutation attempts show online-required feedback.

### Implementation for User Story 4

- [X] T025 [US4] Build the Route Timeline drawer inside `DriverActiveJourney` displaying all `Gig.stops` with status badges (`pending`, `arrived`, `completed`, `skipped`), per-stop order counts, and click-to-select override (`action: "select_target"` updating `Gig.activeVillageIndex`) in `app/src/pages/vehicle/DriverActiveJourney.tsx`
- [X] T026 [US4] Handle zero-order villages (`VillageStop.totalOrders == 0`) with a clean skip/pass-through action (`action: "skip"`) in `app/src/pages/vehicle/DriverActiveJourney.tsx`
- [X] T027 [P] [US4] Add offline detection (`navigator.onLine` + network error banner), read-only fallback from Firestore `persistentLocalCache`, graceful map degradation (cached pins / straight-line distance when map tiles/directions are unavailable), and online-required guards on mutation buttons in `app/src/pages/vehicle/DriverActiveJourney.tsx` and `app/src/pages/vehicle/DriverMapView.tsx`

**Checkpoint**: User Story 4 is independently testable (timeline override, zero-order skip, offline read continuity)

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Verification, type-safety checks, E2E coverage, and quickstart validation

- [ ] T028 [P] Run Rust workspace compilation and unit tests (`cargo check --workspace`, `cargo test -p gigs-service -p orders-service`)
- [X] T029 [P] Run frontend type-check and production build (`npm run lint` and `npm run build:dev` in `app/`)
- [X] T030 Add Playwright E2E test suite covering notification/acknowledge, start journey, dynamic next-village Google Maps UI, merchant delivery submission/dispute, and offline read mode in `app/tests/e2e/pwa/technical/driver-portal.spec.ts`
- [ ] T031 Run `specs/004-driver-portal/quickstart.md` validation scenarios end-to-end

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Phase 1 (`T001`–`T003`) — **BLOCKS** all user stories.
- **User Story 1 (Phase 3, P1)**: Depends on Phase 2.
- **User Story 2 (Phase 4, P1)**: Depends on Phase 2 and `DriverPages.tsx` entry points from US1 (`T011`–`T012`).
- **User Story 3 (Phase 5, P2)**: Depends on Phase 2 and integrates with US2 (`T017`).
- **User Story 4 (Phase 6, P3)**: Depends on US2 (`DriverActiveJourney.tsx`, `DriverMapView.tsx`).
- **Polish (Phase 7)**: Depends on completion of desired user stories.

### Parallel Opportunities

- **Phase 1**: `T002` and `T003` can run in parallel with `T001`.
- **Phase 2**: `T004`, `T005`, `T006`, and `T007` are independent files and can run in parallel.
- **Phase 3 (US1)**: `T008` (gigs-service) and `T009` (identity-service) can run in parallel before UI tasks `T010`–`T012`.
- **Phase 4 (US2)**: `T013`, `T014` (backend), `T015` (`DriverMapView.tsx`), and `T016` (`geofence.ts`) can all run in parallel.
- **Phase 5 (US3)**: `T019`, `T020`, `T021` (orders-service) and `T024` (`MerchantDeliveries.tsx`) can run in parallel with `T022`.
- **Phase 7**: `T028` and `T029` can run in parallel.

---

## Implementation Strategy

### MVP First (User Stories 1 & 2)

1. Complete Phase 1 (Setup) + Phase 2 (Foundational).
2. Complete Phase 3 (**US1**: Notifications, Acknowledge, Open Gig) → validate independently.
3. Complete Phase 4 (**US2**: Start Journey + Dynamic Next-Village UI + In-App Google Maps) → validate independently.
4. Deploy/demo MVP before proceeding to **US3** (Merchant Delivery Submissions & Disputes) and **US4** (Timeline Override & Offline Continuity).

---

## Phase: `scheduled` Gig Visibility (`004` US1)

- [X] T032 [P] [US1] Include `DeliveryGig.status == "scheduled"` (with `DeliveryGig.scheduledDepartureAt` and `DeliveryGig.wholesaleOrderCutoffAt` per `data-model.md`) in `GET /v1/gigs` when `DeliveryGig.vehicleId == caller.uid` in `microservices/rust-services/services/gigs-service/src/main.rs`
- [X] T033 [US1] Render `scheduled` gigs assigned to the driver in `app/src/pages/vehicle/DriverPages.tsx` and support `scheduled → acknowledged` transition (depends on T032)

---

## Phase 8: Clarification Delta Alignment (`Session 2026-12-21`)

**Purpose**: Implement the 5 clarification decisions added on `2026-12-21` (Failed/Undelivered reason picker + **Other**, COD/collection confirmation, gig completion gate, driver dispute privacy, and continuous periodic GPS tracking)

### Types & API Client

- [X] T034 [P] Update TypeScript types in `app/src/types/driver.ts` for `Order.deliveryStatus` (`failed_undelivered`), `Order.undeliveredReasonCode`, `Order.undeliveredReasonText`, `MerchantDeliverySubmission.collectionAmountDue`, `MerchantDeliverySubmission.collectionStatus`, `MerchantDeliverySubmission.collectedAmount`, `MerchantDeliverySubmission.collectionNote`, `DriverLocationPing`, and remove `delivery_disputed` from `DriverNotification.category` per `data-model.md`
- [X] T035 [P] Update typed `/v1` client methods in `app/src/api/microservices.ts`: add `postGigLocation` (`POST /v1/gigs/:gig_id/location`), `submitOrderDisposition` (`POST /v1/gigs/:gig_id/orders/disposition`), and extend `createDeliverySubmission` with `collectionStatus`, `collectedAmount`, and `collectionNote` per `contracts/driver-portal-api.md`

### User Story 1 Delta (Dispute Notification Exclusion)

- [X] T036 [US1] Ensure the Driver Portal notification listener and drawer in `app/src/pages/vehicle/DriverPages.tsx` exclude any `delivery_disputed` alerts per `DriverNotification.category` in `data-model.md` (depends on T034)

### User Story 2 Delta (Continuous GPS Tracking & Completion Gate)

- [X] T037 [P] [US2] Implement `POST /v1/gigs/:gig_id/location` in `microservices/rust-services/services/gigs-service/src/main.rs` recording `DriverLocationPing` (`DriverLocationPing.lat`, `DriverLocationPing.lng`, `DriverLocationPing.accuracyMeters`, `DriverLocationPing.heading`, `DriverLocationPing.recordedAt` per `data-model.md`) and returning `409` if `Gig.status != "in_transit"`
- [X] T038 [P] [US2] Update `POST /v1/gigs/:gig_id` (`action: "complete"`) in `microservices/rust-services/services/gigs-service/src/main.rs` to return `409` if any order on the gig still has `Order.deliveryStatus == "pending"` while allowing completion when merchant disputes are open per `data-model.md`
- [X] T039 [US2] Add continuous periodic GPS location tracking (including best-effort background updates where the browser permits) in `app/src/utils/geofence.ts` and `app/src/pages/vehicle/DriverActiveJourney.tsx` calling `postGigLocation` while `Gig.status == "in_transit"` and stopping automatically when `Gig.status` is `completed` or `suspended` (depends on T035, T037)

### User Story 3 Delta (COD Confirmation, Failed/Undelivered & Dispute Privacy)

- [X] T040 [P] [US3] Extend `POST /v1/gigs/:gig_id/delivery-submissions` in `microservices/rust-services/services/orders-service/src/main.rs` to compute authoritative `MerchantDeliverySubmission.collectionAmountDue`, persist `MerchantDeliverySubmission.collectionStatus`, `MerchantDeliverySubmission.collectedAmount`, and `MerchantDeliverySubmission.collectionNote` per `data-model.md`, and advance `Gig.activeVillageIndex` when `VillageStop.pendingOrders == 0`
- [X] T041 [P] [US3] Implement `POST /v1/gigs/:gig_id/orders/disposition` in `microservices/rust-services/services/orders-service/src/main.rs` setting `Order.deliveryStatus = "failed_undelivered"`, `Order.undeliveredReasonCode`, and required `Order.undeliveredReasonText` (when `reasonCode == "other"`) per `data-model.md`, decrementing `VillageStop.pendingOrders`, and advancing `Gig.activeVillageIndex` when `pendingOrders == 0`
- [X] T042 [P] [US3] Update `POST /v1/delivery-submissions/:submission_id/dispute` and driver order reads (`GET /v1/gigs/:gig_id/orders`) in `microservices/rust-services/services/orders-service/src/main.rs` to notify **Support** and **Supplier only** (no driver notification) and mask `disputed` status/fields from Driver Portal reads (returning `submitted`) per `data-model.md`
- [X] T043 [US3] Update `app/src/pages/vehicle/DriverVillageOrders.tsx` to add COD/collection confirmation UI (`collectionAmountDue`, `collected_full`/`partial`/`deferred`, optional `collectionNote`) on merchant delivery submission, plus **Failed/Undelivered** action with clickable reason buttons or a dropdown and an **Other** option revealing a custom reason text input (depends on T034, T035, T040, T041)

### Delta Verification

- [X] T044 Extend Playwright E2E suite in `app/tests/e2e/pwa/technical/driver-portal.spec.ts` to cover Failed/Undelivered reason picker + **Other**, COD collection confirmation, gig completion `409` gate when pending orders remain, dispute hidden from Driver Portal, and continuous GPS tracking stop on completion (depends on T036, T039, T042, T043)

### Phase 8 Parallel Opportunities

- `T034` and `T035` can run in parallel.
- Backend tasks `T037`, `T038`, `T040`, `T041`, and `T042` touch distinct handlers/concerns (parallelize across `gigs-service` and `orders-service` carefully).
- Once `T034`–`T035` finish, `T036`, `T039`, and `T043` can proceed in parallel across separate files.

---

## Phase 9: 2026-12-23 Sync Delta (Live Mid-Transit Order Updates & Alerts)

- [ ] T045 [P] [US3] Emit in-app/push alert to the assigned **Driver** when a **Merchant** reduces/cancels a wholesale order (`005`) or a **Buyer** cancels/declines a retail order (`006`) while `Gig.status` is `loading` or `running` in `microservices/rust-services/services/orders-service/src/main.rs`
- [ ] T046 [US3] Ensure `app/src/pages/vehicle/DriverVillageOrders.tsx` and `app/src/pages/vehicle/DriverActiveJourney.tsx` immediately refresh stop/load order list and collection amount due on `loading`/`running` order change alerts (depends on T045)

---

## Phase 10: 2026-12-26 Clarification Delta (`loading` Status & Driver Suspend/Resume Authority)

- [X] T047 [P] [US1] Support `data-model.md` `Gig.status` `"loading"` (`scheduled` → `loading` → `running` → `completed`) and Driver-initiated `"suspended"` (requiring non-empty `Gig.suspensionReason`, notifying **Supplier** & **Support**, recording `Gig.suspendedBy` and `Gig.suspendedByRole`) plus self-resume guard (**Driver** can resume only if `Gig.suspendedBy == caller.uid` and `Gig.suspendedByRole == "vehicle"`; **Supplier**/**Support** suspensions return `403` to Driver) in `microservices/rust-services/services/gigs-service/src/main.rs`
- [X] T048 [US1] Add **Start Loading** (`scheduled` → `loading`), **Suspend Gig** (with required `Gig.suspensionReason` sheet), and conditional **Resume Gig** (enabled only when suspended by current Driver) actions in `app/src/pages/vehicle/DriverPages.tsx` and `app/src/pages/vehicle/DriverActiveJourney.tsx`, halting navigation and GPS tracking on `suspended` (depends on T047)
- [ ] T049 [US1] Extend Playwright E2E and `gigs-service` unit/Bruno tests in `app/tests/e2e/pwa/technical/driver-portal.spec.ts` and `microservices/tests/bruno/` to assert `scheduled` → `loading` → `running` transitions, `suspend` requiring reason (`400` if empty), Driver self-resume allowed, and `403` when Driver attempts to resume a Supplier/Support suspension (depends on T047, T048)
