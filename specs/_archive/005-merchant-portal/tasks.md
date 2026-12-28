# Tasks: Merchant Portal & 24-Hour Advance Gig Scheduling

**Input**: Design documents from `/specs/005-merchant-portal/`  
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/merchant-portal-api.md](./contracts/merchant-portal-api.md)

**Organization**: Tasks are grouped by user story (`US1`–`US4`) to enable independent implementation and testing of each increment, preceded by shared contract setup and foundational 24-hour advance gig scheduling (`002`/`003`/`004`).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (`US1`, `US2`, `US3`, `US4`)
- Exact file paths are included in every task description.

---

## Phase 1: Setup (Shared Contracts & Types)

**Purpose**: Update governing contracts and shared frontend/backend types before service and UI implementation.

- [ ] T001 Update `Gig`, `MerchantOrder`, `Order`, `MerchantSettlementLedger`, and `ShopCalendar` schemas in `constitution/Logikchain_Data_Structures.md` per `data-model.md` (`Gig.status`, `Gig.scheduledStartAt`, `Gig.wholesaleOrderCutoffAt`, `Gig.scheduledAt`, `MerchantOrder.paymentMethod`, `MerchantOrder.paymentStatus`, `MerchantOrder.returnedQtyByProduct`, `Order.fulfillmentType`, `Order.pickupStatus`, `ShopCalendar.weekdayHours`, `ShopCalendar.dateOverrides`)
- [ ] T002 [P] Document `/v1` Merchant Portal and gig-scheduling endpoints in `constitution/Logikchain_API_Specifications.md` per `contracts/merchant-portal-api.md`
- [X] T003 [P] Add shared TypeScript interfaces for scheduled gigs, wholesale orders, retail shop-pickup orders, and shop calendar in `app/src/types/merchant.ts`

---

## Phase 2: Foundational (24-Hour Advance Gig Scheduling — `002`, `003`, `004`)

**Purpose**: Implement the `scheduled` gig state, 24-hour advance scheduling gate, `wholesaleOrderCutoffAt` validation, and route-wide village visibility/notifications that all Merchant Portal user stories depend on.

**⚠️ CRITICAL**: No User Story (`US1`–`US4`) work can begin until this phase is complete.

- [X] T004 Implement `POST /v1/gigs/:gigId/schedule` in `microservices/rust-services/services/gigs-service/src/main.rs` enforcing `data-model.md` `Gig.status` (`draft` → `scheduled`), `Gig.scheduledStartAt` (`>= now + 24h`), `Gig.wholesaleOrderCutoffAt` (`< scheduledStartAt`), and `Gig.scheduledAt`
- [X] T005 Update `microservices/rust-services/services/gigs-service/src/main.rs` and `microservices/services/firebase-bridge/src/index.js` so `scheduled` gigs are queryable via `Gig.villageIds` for merchants/buyers and `Gig.vehicleId` (if assigned) for drivers, and emit notifications to all approved buyers and merchants in `Gig.villageIds`
- [X] T006 [P] Update Supplier gig scheduling form (`003`) in `app/src/pages/supplier/SupplierGigs.tsx` to enforce 24h minimum lead time and `wholesaleOrderCutoffAt` input before scheduled start time
- [X] T007 [P] Update Support gig scheduling form (`002`) in `app/src/pages/support/SupportGigs.tsx` to enforce 24h minimum lead time and `wholesaleOrderCutoffAt` input before scheduled start time
- [X] T008 [P] Update Driver assigned gigs query/list (`004`) in `app/src/pages/vehicle/DriverPages.tsx` to display `scheduled` gigs when `Gig.vehicleId` is assigned
- [X] T009 Add typed `/v1/merchant/*` and `/v1/gigs/:gigId/schedule` API client methods in `app/src/api/microservices.ts`

**Checkpoint**: Foundation ready — 24-hour advance `scheduled` gigs, route visibility, and village notifications are active; Merchant Portal user stories can now proceed.

---

## Phase 3: User Story 1 - View Upcoming Gigs, Open Pamphlet & Place/Edit Wholesale Orders (Priority: P1) 🎯 MVP

**Goal**: Approved merchants see upcoming `scheduled` gigs for their village (departure, shop arrival ETA, order-before cutoff), open gig pamphlets, place wholesale orders (`credit`, `cod`, or optional `online`), and edit wholesale orders any time before delivery with supplier notifications.

**Independent Test**: Sign in as an approved merchant, view upcoming `scheduled` gigs with departure/ETA/cutoff, open a pamphlet, place a wholesale order before cutoff, verify supplier notification, edit the wholesale order before delivery, and confirm post-delivery edits and post-cutoff new orders are blocked.

- [X] T010 [P] [US1] Implement `GET /v1/merchant/gigs/upcoming` and `GET /v1/merchant/gigs/:gigId/pamphlet` in `microservices/rust-services/services/gigs-service/src/main.rs` returning `Gig.scheduledStartAt`, `Gig.arrivingTimes`, `Gig.wholesaleOrderCutoffAt`, and `Gig.status` scoped to caller's `villageId`
- [X] T011 [P] [US1] Implement `POST /v1/merchant/wholesale-orders` in `microservices/rust-services/services/orders-service/src/main.rs` validating `now <= Gig.wholesaleOrderCutoffAt`, supporting `data-model.md` `MerchantOrder.paymentMethod` (`credit` | `cod` | `online`) and `MerchantOrder.paymentStatus`, server-calculating totals, and emitting supplier notification
- [X] T012 [US1] Implement `PATCH /v1/merchant/wholesale-orders/:merchantOrderId` in `microservices/rust-services/services/orders-service/src/main.rs` allowing edits while `MerchantOrder.status != "delivered"`, recording `MerchantOrder.returnedQtyByProduct` when edited after gig start, and emitting supplier notification (depends on T011)
- [X] T013 [US1] Build Upcoming Scheduled Gigs list, Gig Pamphlet viewer, Wholesale Order checkout (`credit`/`cod`/optional `online`), and Edit-Before-Delivery UI in `app/src/pages/merchant/MerchantPages.tsx` (depends on T009, T010, T011, T012)

**Checkpoint**: User Story 1 is independently functional and testable as the Merchant Portal MVP.

---

## Phase 4: User Story 2 - Track Active Gigs & Receive Delivery Notifications (Priority: P1)

**Goal**: Merchants track live progress of gigs serving their village and receive in-app and FCM push notifications when wholesale orders or shop-pickup retail orders are delivered to their shop.

**Independent Test**: Track an active gig en route to the merchant's village, observe stop progression and ETA updates, deliver a wholesale order and a shop-pickup retail order to the merchant's shop, and verify the merchant receives in-app + push notifications and sees updated delivery statuses.

- [X] T014 [P] [US2] Emit merchant delivery notifications in `microservices/rust-services/services/orders-service/src/main.rs` and `microservices/services/firebase-bridge/src/index.js` when a `MerchantOrder.status` becomes `"delivered"` or a shop-pickup `Order.deliveryToShopStatus` becomes `"delivered_to_shop"`
- [X] T015 [US2] Add live gig tracking view (route stop progression, current village index/status, and shop arrival ETA) and delivery notification center to `app/src/pages/merchant/MerchantPages.tsx` and `app/src/pages/merchant/MerchantDeliveries.tsx` (depends on T010, T014)

**Checkpoint**: User Stories 1 and 2 both work independently.

---

## Phase 5: User Story 3 - Manage Shop Pickup Retail Orders, Cash Collection & Buyer OTP Verification (Priority: P1)

**Goal**: Merchants view retail orders placed for pickup at their shop, inspect items and `paid`/`unpaid` status, collect cash for `unpaid` orders (logged to supplier settlement ledger), verify mandatory buyer OTP (with optional SMS/WhatsApp OTP resend), and complete shop pickup with supplier notifications.

**Independent Test**: View shop-pickup retail orders, open an `unpaid` order to inspect items, verify pickup is blocked without cash collection and valid OTP, collect cash (`paid`), trigger optional SMS/WhatsApp OTP resend, enter buyer OTP to complete pickup, and verify supplier notification.

- [X] T016 [P] [US3] Implement `GET /v1/merchant/retail-orders` in `microservices/rust-services/services/orders-service/src/main.rs` filtering `data-model.md` `Order.fulfillmentType == "shop_pickup"` and `Order.merchantId == caller.merchantId`, exposing `Order.paymentStatus`, `Order.deliveryToShopStatus`, and `Order.pickupStatus` without exposing plaintext OTP
- [X] T017 [P] [US3] Implement `POST /v1/merchant/retail-orders/:orderId/collect-cash` in `microservices/rust-services/services/cash-service/src/main.rs` updating `Order.paymentStatus` to `"paid"`, writing `data-model.md` `MerchantSettlementLedger.entryType` (`retail_cash_collected`), and recording an immutable `AuditLogEntry`
- [X] T018 [P] [US3] Implement `POST /v1/merchant/retail-orders/:orderId/resend-otp` in `microservices/rust-services/services/orders-service/src/main.rs` and `microservices/services/firebase-bridge/src/index.js` for SMS/WhatsApp OTP delivery to the buyer
- [X] T019 [US3] Implement `POST /v1/merchant/retail-orders/:orderId/complete-pickup` in `microservices/rust-services/services/orders-service/src/main.rs` enforcing `Order.paymentStatus == "paid"` and `Order.pickupOtpHash` verification before setting `Order.pickupStatus = "completed"`, writing `AuditLogEntry`, and notifying `supplierId` (depends on T016, T017)
- [X] T020 [US3] Emit supplier notification on shop-pickup retail order creation in `microservices/rust-services/services/orders-service/src/main.rs`
- [X] T021 [US3] Create `app/src/pages/merchant/MerchantRetailOrders.tsx` with retail order list, line-item & `paid`/`unpaid` detail drawer, cash collection confirmation, SMS/WhatsApp OTP resend trigger, and mandatory buyer OTP verification form, and wire routes in `app/src/App.tsx` (depends on T009, T016, T017, T018, T019)

**Checkpoint**: User Stories 1, 2, and 3 are all independently functional.

---

## Phase 6: User Story 4 - Manage Shop Open/Closed Calendar & Operating Timings (Priority: P2)

**Goal**: Merchants manage a weekly open/closed schedule, daily opening/closing timings, and date-specific closures or custom hours, with validation and conflict warnings for scheduled gig arrivals.

**Independent Test**: Open Shop Calendar, configure weekly open/close hours, add a date-specific closure, verify invalid time ranges (`closeTime <= openTime`) are rejected, and confirm valid schedules persist.

- [X] T022 [P] [US4] Implement `GET /v1/merchant/calendar` and `PUT /v1/merchant/calendar` in `microservices/rust-services/services/identity-service/src/main.rs` validating `data-model.md` `ShopCalendar.weekdayHours` and `ShopCalendar.dateOverrides` (`openTime < closeTime` on open days) and returning warnings if a closed date overlaps a `scheduled` gig arrival
- [X] T023 [US4] Create `app/src/pages/merchant/MerchantCalendar.tsx` for managing weekly open/closed timings and date-specific overrides and wire route in `app/src/App.tsx` (depends on T009, T022)

**Checkpoint**: All 4 User Stories (`US1`–`US4`) are independently functional.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: End-to-end verification, security rules, and quickstart validation across `002`, `003`, `004`, and `005`.

- [X] T024 [P] Update Firestore security rules in `firestore.rules` for `ShopCalendars/{merchantId}` read access and ensure `/Orders/{orderId}/private/handover` remains buyer-only read and server-only write
- [X] T025 [P] Add Playwright E2E test suite covering `005-merchant-portal` (`US1`–`US4`) and 24h `scheduled` gig visibility in `app/tests/e2e/pwa/technical/merchant-portal.spec.ts`
- [X] T026 Run `npm run lint` and `npm run build:dev` in `app/`, `cargo check --workspace` and `cargo test` in `microservices/rust-services/`, and validate all scenarios in `specs/005-merchant-portal/quickstart.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: No dependencies — start immediately.
- **Phase 2 (Foundational — `002`/`003`/`004` 24h `scheduled` gigs)**: Depends on Phase 1 — **BLOCKS** all User Stories (`US1`–`US4`).
- **Phases 3–6 (`US1`, `US2`, `US3`, `US4`)**: All depend on Phase 2 completion and can run in parallel or in priority order (`US1` → `US2` → `US3` → `US4`).
- **Phase 7 (Polish)**: Depends on completion of desired User Stories.

### Parallel Opportunities

- Phase 1: `T002` and `T003` can run in parallel after `T001`.
- Phase 2: `T006`, `T007`, `T008` can run in parallel once `T004`/`T005` API shapes are set.
- Phase 3 (`US1`): `T010` and `T011` can run in parallel.
- Phase 5 (`US3`): `T016`, `T017`, `T018` can run in parallel across `orders-service` and `cash-service`.
- Phase 7: `T024` and `T025` can run in parallel.

---

## Implementation Strategy

### MVP First (User Story 1 + Phase 2 Foundation)
1. Complete Phase 1 (Setup) and Phase 2 (24-hour advance `scheduled` gigs across `002`/`003`/`004`).
2. Complete Phase 3 (`US1` — Upcoming gigs, pamphlets, wholesale order placement & edit-before-delivery).
3. Validate `US1` independently before layering `US2` (tracking & delivery notifications), `US3` (retail shop-pickup, cash collection & OTP), and `US4` (shop calendar).

---

## Phase 8: 2026-12-23 Sync Delta (Direct-Inventory Wholesale Orders & Reduce-Only `running` Edits)

- [ ] T027 [US1] Update `POST /v1/merchant/wholesale-orders` in `microservices/rust-services/services/orders-service/src/main.rs` to accept orders directly against **Supplier Inventory**: auto-attach to the **earliest upcoming `scheduled` Gig's Pamphlet** on the Route (`now <= wholesaleOrderCutoffAt`), or save as `pending_dispatch` (reserving Inventory, **7-day** hold with Supplier reminder then auto-cancel/release/refund) when no eligible `scheduled` Gig exists
- [ ] T028 [US1] Update `PATCH /v1/merchant/wholesale-orders/:merchantOrderId` in `microservices/rust-services/services/orders-service/src/main.rs` so edits while the Gig is `running` (before delivery) allow **reducing or cancelling quantities ONLY** (reject additions/new items with `409`) and notify the assigned **Driver** (`004`)
- [ ] T029 [US1] Update `GET /v1/merchant/gigs/upcoming` in `microservices/rust-services/services/gigs-service/src/main.rs` to return **only `scheduled` and `running` Gigs** for browsing (`suspended` shown as **"Paused / Delayed"** on existing order tracking only)
- [ ] T030 [US1] Update `app/src/pages/merchant/MerchantPages.tsx` to browse **Supplier Inventory** directly to place wholesale orders (showing auto-attached Gig ETA or **"Awaiting Gig Dispatch"** badge) and lock quantity increases when the attached Gig is `running`

---

## Phase 9: 2026-12-23 `Gigs` Page UX Delta (`005` FR-002)

- [X] T031 [US1] Rename Merchant page title and nav label from *Incoming Gigs / Upcoming Gigs* to **`Gigs`** and remove credit/cash summary tiles from `MerchantGigsPage` in `app/src/pages/merchant/MerchantPages.tsx`
- [X] T032 [US1] Add search and filter controls (status: `All` / `Scheduled` / `Running`, text query, `Has orders`, date) on `MerchantGigsPage` in `app/src/pages/merchant/MerchantPages.tsx`
- [X] T033 [US1] Enable opening the **Pamphlet** on **both `scheduled` and `running` Gigs** in `app/src/pages/merchant/MerchantPages.tsx` — allowing wholesale ordering on **`scheduled` Gig Pamphlets** and rendering **`running` Gig Pamphlets** strictly **view-only**
- [X] T034 [US2] Display linked **orders** (own wholesale orders + shop-pickup retail orders for the Merchant's shop) directly inside each Gig card/detail on `MerchantGigsPage` in `app/src/pages/merchant/MerchantPages.tsx`
