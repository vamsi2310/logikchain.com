# Tasks: Buyer Portal

**Input**: Design documents from `/specs/006-buyer-portal/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/buyer-portal-api.md](./contracts/buyer-portal-api.md)

**Organization**: Tasks are grouped by user story (`US1`–`US5`) to enable independent implementation and testing of each increment.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (`US1`, `US2`, `US3`, `US4`, `US5`)

---

## Phase 1: Setup (Shared Types & Copy)

- [X] T001 [P] Update canonical Buyer Portal EN/TE strings (replace "Truck Feed"/"PUDO Pickup" with "Shop"/"Pamphlet"/"Merchant Shop Pickup", add cancel/decline, 24h return window, and 48h pickup expiry copy) in `app/src/i18n/strings.ts`
- [X] T002 [P] Update typed Buyer Portal API client methods for multi-gig/merchant feed, `cancel`/`decline`, `pay-online`, and `24h` return window in `app/src/api/microservices.ts`
- [X] T003 [P] Add/align `BuyerCart` and `BuyerOrder` TypeScript types in `app/src/types/domain.ts` referencing `data-model.md` (`BuyerCart.villageId`, `BuyerCart.merchantId`, `BuyerCart.merchantName`, `BuyerCart.gigId`, `BuyerCart.pamphletId`, `BuyerCart.items`, `BuyerOrder.orderId`, `BuyerOrder.buyerId`, `BuyerOrder.merchantId`, `BuyerOrder.merchantName`, `BuyerOrder.villageId`, `BuyerOrder.supplierId`, `BuyerOrder.gigId`, `BuyerOrder.pamphletId`, `BuyerOrder.fulfillmentMode`, `BuyerOrder.paymentMode`, `BuyerOrder.paymentStatus`, `BuyerOrder.status`, `BuyerOrder.gigStatus`, `BuyerOrder.reconciliationRequired`, `BuyerOrder.cancellationReason`, `BuyerOrder.cancelledBy`, `BuyerOrder.arrivedAtShopAt`, `BuyerOrder.pickedUpAt`, `BuyerOrder.pickupExpiryAt`, `BuyerOrder.returnEligibleUntil`, `BuyerOrder.idempotencyKey`)

---

## Phase 2: Foundational (Backend Contract & Rules in `orders-service`)

- [X] T004 Update `POST /v1/orders` in `microservices/rust-services/services/orders-service/src/main.rs` to enforce `data-model.md` `BuyerOrder.fulfillmentMode` (`"merchant_pickup"` only), single `BuyerOrder.pamphletId`/`BuyerOrder.gigId` across `BuyerOrder.items`, in-transit ordering cutoff (`villageStatus` not in `{"reached","left"}`), atomic stock check, server-calculated `BuyerOrder.subTotal`, `BuyerOrder.cgstAmount`, `BuyerOrder.sgstAmount`, `BuyerOrder.totalAmount`, `BuyerOrder.idempotencyKey`, `BuyerOrder.orderId`, and 6-digit `BuyerOrder.handoverOtp`
- [X] T005 Enforce App Check, caller profile re-read (`role == "buyer"` and `status == "approved"`), and owner-only scoping (`BuyerOrder.buyerId == caller.uid`) on `GET /v1/orders`, `GET /v1/orders/:orderId`, `POST /v1/orders/:orderId/pay-online`, `POST /v1/orders/:orderId/cancel`, and `POST /v1/orders/:orderId/returns` in `microservices/rust-services/services/orders-service/src/main.rs`

**Checkpoint**: Backend order creation and owner-isolation guards are ready for all Buyer Portal stories.

---

## Phase 3: User Story 1 - Select Village, Browse Upcoming Gigs & Pamphlet Items (Priority: P1) 🎯 MVP

**Goal**: Buyers select their village, view all approved Merchant shops and upcoming/active Gigs serving it, and browse/search/filter Pamphlet items with single-Pamphlet cart enforcement.

**Independent Test**: Open `/shop` at `360–430 px`, select a village with multiple Gigs/Merchants, confirm canonical labels, verify adding from a second Pamphlet prompts to replace or keep the current cart.

- [X] T006 [US1] Update `BuyerHomePage` in `app/src/pages/buyer/BuyerPages.tsx` to display all approved **Merchant** pickup shops (with shop open/closed state) and all upcoming/active **Gigs** serving the selected `BuyerCart.villageId`
- [X] T007 [US1] Implement single-**Pamphlet** cart guard (`BuyerCart.pamphletId`, `BuyerCart.gigId`, `BuyerCart.merchantId`) with max-stock stepper checks in `app/src/pages/buyer/BuyerPages.tsx` *(replace-cart prompt superseded by per-Pamphlet saved carts in `T024`)*
- [X] T008 [US1] Ensure unserviceable villages and `reached`/`left` **Gigs** show plain-language empty/closed states and disable adding items in `app/src/pages/buyer/BuyerPages.tsx`

---

## Phase 4: User Story 2 - Mobile Cart & Shop-Pickup Checkout (Priority: P1)

**Goal**: Buyers complete shop-pickup checkout (no home delivery toggle) using Pay Online (UPI) or Cash on Pickup with idempotent submission.

**Independent Test**: Add items, open `/cart`, verify no home delivery toggle exists, place Cash on Pickup order (retrying with same key yields 1 order), verify redirect to `/orders/:orderId` with 6-digit Pickup OTP.

- [X] T009 [US2] Remove `merchant_home_delivery` toggle and align `BuyerCartPage` in `app/src/pages/buyer/BuyerPages.tsx` to **Merchant Shop Pickup** only (`BuyerOrder.fulfillmentMode`) with server-aligned subtotal/GST breakdown and `BuyerOrder.idempotencyKey`
- [X] T010 [US2] Verify `POST /v1/orders` emits `order.placed` notification event for **Supplier** and **Merchant** in `microservices/rust-services/services/orders-service/src/main.rs`

---

## Phase 5: User Story 3 - Track Orders, View Pickup OTP & Tax Invoice (Priority: P1)

**Goal**: Buyers view all orders, track status, read their prominent 6-digit Pickup OTP, and view GST invoice/credit notes.

**Independent Test**: Open `/orders` and `/orders/:orderId` on `360–430 px`, verify status badge, shop schedule, GST breakdown, credit note display, and high-contrast 6-digit Pickup OTP.

- [X] T011 [US3] Polish `BuyerOrdersPage` and `BuyerOrderDetailPage` in `app/src/pages/buyer/BuyerPages.tsx` for `360–430 px` stacked cards, prominent 6-digit `BuyerOrder.handoverOtp`, **Merchant** shop open/closed notice, `BuyerOrder.invoiceNumber` / `BuyerOrder.creditNoteNumber`, and `BuyerOrder.pickupExpiryAt` countdown when `ready_for_pickup`

---

## Phase 6: User Story 4 - Pay Online Later, Cancel Anytime & 24h Return/Dispute (Priority: P2)

**Goal**: Buyers switch unpaid orders to online UPI, cancel/decline any order before Pickup OTP verification, and submit returns/disputes within 24 hours of pickup.

**Independent Test**: Pay an unpaid order online; cancel a `placed` order (stock restored) and a `ready_for_pickup` order (flagged for return reconciliation); confirm return submission succeeds within 24h of `pickedUpAt` and is rejected past 24h.

- [X] T012 [US4] Update `POST /v1/orders/:orderId/cancel` in `microservices/rust-services/services/orders-service/src/main.rs` to allow **Buyer** cancel/decline on `placed`, `in_transit`, and `ready_for_pickup` (restoring **Pamphlet** stock on `scheduled`/`loading` and alerting **Driver**+**Supplier** on `loading`; setting `BuyerOrder.reconciliationRequired = true` on `running`/`ready_for_pickup`; setting `BuyerOrder.cancelledBy = "buyer"` and `BuyerOrder.cancellationReason`; emitting refund + `BuyerOrder.creditNoteNumber` if `paid`, emitting `order.cancelled`, and writing an atomic append-only `AuditLogEntry` with actor, before/after state, reason code, and correlation ID)
- [X] T013 [US4] Enforce `now <= BuyerOrder.returnEligibleUntil` (`BuyerOrder.pickedUpAt + 24h`) on `POST /v1/orders/:orderId/returns` in `microservices/rust-services/services/orders-service/src/main.rs`, persisting `data-model.md` `OrderReturnRequest` (`returnId`, `orderId`, `buyerId`, `reason`, `requestedAmount`, `lineItems`, `status`, `createdAt`) and writing an atomic append-only `AuditLogEntry`
- [X] T014 [US4] Add 48-hour unclaimed pickup sweep (checking `BuyerOrder.pickupExpiryAt` on unclaimed `ready_for_pickup` orders only — never completed/cancelled orders) emitting `order.pickup_expiring_soon` reminders at **24h, 12h, and 6h before expiry** (i.e., 24h, 36h, and 42h after `arrivedAtShopAt`) and auto-cancelling at 48h with `BuyerOrder.reconciliationRequired = true`, `BuyerOrder.cancelledBy = "system_expiry"`, prepaid refund + `BuyerOrder.creditNoteNumber`, `order.cancelled` event, and an atomic append-only `AuditLogEntry` in `microservices/rust-services/services/orders-service/src/main.rs`
- [X] T026 [US4] Implement `POST /v1/orders/:orderId/pay-online` and UPI escrow capture reconciliation in `microservices/rust-services/services/orders-service/src/main.rs` (enforcing `BuyerOrder.idempotencyKey`, rejecting `completed`/`cancelled` orders, transitioning `BuyerOrder.paymentMode` to `"online"` and `BuyerOrder.paymentStatus` to `"paid"`, emitting `order.payment_updated`, and writing an atomic append-only `AuditLogEntry`)
- [X] T015 [US4] Update `BuyerOrderDetailPage` in `app/src/pages/buyer/BuyerPages.tsx` with **Cancel / Decline Order** (showing pre-dispatch vs post-arrival note), **Pay Online Now**, and **24-hour** return/dispute gate messaging

---

## Phase 7: User Story 5 - Mobile-First Accessibility, Offline Read Cache & Notifications (Priority: P2)

**Goal**: Buyer Portal works cleanly on `360–430 px`, keeps orders/OTP readable offline without mutation outbox, and displays EN/TE labels.

- [X] T016 [P] [US5] Verify offline read-only banner & retry notice for mutating actions in `app/src/pages/buyer/BuyerPages.tsx` (no service-worker mutation outbox)
- [X] T017 [P] [US5] Create mobile-viewport (`360–430 px`) Playwright E2E suite covering `US1`–`US5` (per-Pamphlet saved carts, shop-pickup checkout, duplicate-tap `idempotencyKey` replay `SC-003`, cross-buyer access rejection `SC-005`, anytime cancel, 24h return gate, zero horizontal overflow, `>= 44×44 px` touch targets) in `app/tests/e2e/pwa/technical/buyer-portal.spec.ts`
- [ ] T027 [P] [US5] Verify `orders-service` and `gigs-service` emit all `FR-011` events (`gig.scheduled`, `gig.village_arrived`, `order.ready_for_pickup`, `order.completed`, `order.payment_updated`, `order.pickup_otp_resent`, `order.pickup_expiring_soon`) and confirm real-time/in-app updates surface in `BuyerOrdersPage`/`BuyerOrderDetailPage` without manual refresh (`SC-006`)

---

## Phase 8: Polish & Verification

- [ ] T018 Run `tsc -b` (`npm --prefix app run lint`), `npm --prefix app run build`, `cargo test` in `microservices/rust-services/services/orders-service`, and Playwright `buyer-portal.spec.ts`
- [ ] T019 Update Bruno `/v1/orders` API tests in `microservices/tests/bruno/` to assert single-pamphlet, shop-pickup-only, duplicate `idempotencyKey` replay (`SC-003`), cross-buyer `403`/`404` rejection (`SC-005`), `pay-online` conversion and rejection on terminal orders, anytime pre-OTP cancel (including `loading` stock restore vs `running`/`ready_for_pickup` reconciliation), and 24h return window

## Dependencies & Execution Order

- **Phase 1–2** (`T001`–`T005`) block all UI stories (`T006`–`T015`).
- **MVP Scope**: Complete Phases 1–3 (`T001`–`T008`) for browsable multi-gig/single-pamphlet shopping, or through Phase 5 (`T011`) for full end-to-end shop-pickup ordering + Pickup OTP.
- **Parallel Opportunities**: `T001`, `T002`, `T003` run in parallel; `T012`, `T013`, `T014` (backend) can proceed alongside `T016`/`T017`.

---

## Phase 9: 2026-12-23 Sync Delta (Gig Visibility & Live Driver Alert)

- [X] T020 [P] [US1] Enforce `status` in `{"scheduled", "loading", "running"}` on **Buyer** browsing (`GET /v1/gigs`) in `microservices/rust-services/services/gigs-service/src/main.rs` (`suspended` displayed as **"Paused / Delayed"** on existing order tracking in `app/src/pages/buyer/BuyerPages.tsx`)
- [X] T021 [P] [US4] Ensure `POST /v1/orders/:orderId/cancel` notifies the assigned **Driver** (and **Supplier** on `loading`) and updates their load/stop order list and collection amount due immediately when cancelling/declining an order on a `loading` or `running` **Gig** (`004`) in `microservices/rust-services/services/orders-service/src/main.rs`

---

## Phase 10: 2026-12-23 Gigs-First Popup & Per-Pamphlet Carts (`006` FR-004, FR-005)

- [X] T022 [US1] Add optional item action slot (`renderItemAction`) to shared `app/src/shared/PamphletPreviewModal.tsx` so **Buyers** can add/adjust quantities directly inside the exact same Pamphlet popup used by **Supplier**, **Merchant**, and **Driver**
- [X] T023 [US1] Update `BuyerHomePage` in `app/src/pages/buyer/BuyerPages.tsx` to list **only `scheduled` and `running` Gigs** as clickable cards opening `<PamphletPreviewModal />` with live dynamic remaining stock & value
- [X] T024 [US2] Store **separate saved carts per Pamphlet** (`lc_buyer_carts_by_pamphlet` keyed by `pamphletId`/`gigId`, storing `data-model.md` `BuyerCart.items` capped at available Pamphlet qty) in `app/src/pages/buyer/BuyerPages.tsx` so browsing/adding from a second Pamphlet never wipes the first
- [X] T025 [US2] Update `BuyerCartPage` in `app/src/pages/buyer/BuyerPages.tsx` to display each saved **Pamphlet** cart independently, let the **Buyer** select an approved **Merchant** pickup shop for that village/route, and place that **Pamphlet**'s order
