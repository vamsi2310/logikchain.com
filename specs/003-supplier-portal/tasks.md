---

description: "Task list for Supplier Portal (Web App PWA + Shared /v1 Contract)"
---

# Tasks: Supplier Portal

**Input**: Design documents from `/specs/003-supplier-portal/`  
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [supplier-portal-api.md](./contracts/supplier-portal-api.md)

**Organization**: Tasks are grouped by user story (`US1`–`US6`) to enable independent implementation and testing across the Web App PWA (`app/`) and backend microservices (`microservices/`).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: User story label (`[US1]`–`[US6]`) for story phases only
- Exact file paths included in every task

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Verify baseline builds, audit existing Supplier APIs, and align governing contracts

- [X] T001 Verify baseline PWA type-check (`npm --prefix app run lint`) and Docker Compose Rust build (`docker compose -f microservices/docker-compose.yml ps`)
- [X] T002 [P] Audit existing Supplier API helpers in `app/src/api/` and `app/src/pages/supplier/SupplierPages.tsx` against `contracts/supplier-portal-api.md`
- [X] T003 [P] Verify `/v1` proxy routes in `microservices/services/gateway/src/index.ts` for `identity-service`, `pamphlet-service`, `gigs-service`, `orders-service`, `config-service`, `credit-service`, `payouts-service`, and `finance-service`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: `supplierId` scoping, caller re-verification, `X-Idempotency-Key` forwarding, and immutable `AuditLogEntry` primitives required by all Supplier stories

**⚠️ CRITICAL**: Complete this phase before starting User Story phases.

- [X] T004 Enforce backend supplier caller verification and `supplierId` ownership checks (`SupplierOrganization.supplierId`, `SupplierOrganization.ownerUid`, `SupplierOrganization.role`, `SupplierOrganization.status` per `data-model.md`) in `microservices/rust-services/crates/logikchain-common/src/`
- [X] T005 [P] Enforce `X-Idempotency-Key`, `X-Firebase-AppCheck`, and `supplierId` header forwarding on supplier `/v1` routes in `microservices/services/gateway/src/index.ts`
- [X] T006 [P] Implement shared supplier `AuditLogEntry` outbox writer (`AuditLogEntry.auditId`, `AuditLogEntry.correlationId`, `AuditLogEntry.actorUid`, `AuditLogEntry.actorRole`, `AuditLogEntry.supplierId`, `AuditLogEntry.action`, `AuditLogEntry.targetCollection`, `AuditLogEntry.targetId`, `AuditLogEntry.createdAt` per `data-model.md`) in `microservices/rust-services/crates/logikchain-common/src/` and `microservices/rust-services/services/governance-service/src/main.rs`
- [X] T007 [P] Add shared Supplier API request helper with `X-Idempotency-Key` generation in `app/src/api/`

**Checkpoint**: Foundation ready — user story implementation can proceed in parallel or priority order.

---

## Phase 3: User Story 1 - Supplier Dashboard & Active Subscription Overview (Priority: P1) 🎯 MVP

**Goal**: Display organization-scoped operational summaries and **only** the supplier's active subscription plan on the dashboard, with an **Upgrade** button to browse other plans/rates and submit a tracked upgrade request.

**Independent Test**: Sign in as an approved supplier, verify dashboard metrics reflect only that `supplierId`, confirm only the active subscription plan is shown on the dashboard, click **Upgrade** to browse plans/rates, and submit an upgrade request.

- [X] T008 [P] [US1] Implement `GET /v1/suppliers/:supplierId/dashboard` and `GET /v1/config/plans?targetRole=supplier` (`SubscriptionPlan.planId`, `SubscriptionPlan.name`, `SubscriptionPlan.targetRole`, `SubscriptionPlan.priceInr`, `SubscriptionPlan.billingCycle` per `data-model.md`) in `microservices/rust-services/services/finance-service/src/main.rs` and `microservices/rust-services/services/config-service/src/main.rs`
- [X] T009 [P] [US1] Implement `POST /v1/subscriptions/upgrade-requests` (`SubscriptionUpgradeRequest.requestId`, `SubscriptionUpgradeRequest.supplierId`, `SubscriptionUpgradeRequest.requesterUid`, `SubscriptionUpgradeRequest.targetPlanId`, `SubscriptionUpgradeRequest.status`, `SubscriptionUpgradeRequest.createdAt` per `data-model.md`) with `AuditLogEntry` outbox write in `microservices/rust-services/services/config-service/src/main.rs`
- [X] T010 [US1] Update `SupplierDashboardPage` in `app/src/pages/supplier/SupplierPages.tsx` and `app/src/api/` to render live `supplierId` operational counts, display only the active subscription plan, and open the Upgrade plan browser & upgrade request submission flow

**Checkpoint**: User Story 1 is independently functional and testable as the MVP.

---

## Phase 4: User Story 2 - Inventory & Catalog Management (Single & Bulk) (Priority: P1)

**Goal**: Enable suppliers to search, create, edit, and archive SKUs and bulk-upload CSV/JSON catalogs with partial commit, upsert-by-SKU, and a downloadable row-level error report.

**Independent Test**: Create, edit, and archive a SKU; upload a 100+ row mixed valid/invalid bulk inventory file and verify valid rows upsert by `skuCode` while failed rows download as a row-level error report.

- [X] T011 [P] [US2] Implement `GET /v1/products`, `POST /v1/products`, and `PATCH /v1/products/:itemId` (`InventoryItem.itemId`, `InventoryItem.supplierId`, `InventoryItem.skuCode`, `InventoryItem.name`, `InventoryItem.unit`, `InventoryItem.basePriceInr`, `InventoryItem.stockQty` per `data-model.md`) in `microservices/rust-services/services/pamphlet-service/src/main.rs`
- [X] T012 [P] [US2] Implement `POST /v1/suppliers/:supplierId/inventory/bulk` with partial-commit upsert by `skuCode` (`BulkImportBatch.batchId`, `BulkImportBatch.idempotencyKey`, `BulkImportBatch.supplierId` per `data-model.md`) returning `errors[]` in `microservices/rust-services/services/pamphlet-service/src/main.rs`
- [X] T013 [US2] Update `SupplierInventoryPage` in `app/src/pages/supplier/SupplierPages.tsx` and `app/src/api/` for single SKU CRUD/archive and bulk CSV/JSON upload with downloadable row-level error report

**Checkpoint**: User Stories 1 and 2 work independently.

---

## Phase 5: User Story 3 - Delivery Routes & Recurring Dispatch Schedules (Priority: P1)

**Goal**: Enable suppliers to create, edit, and toggle delivery routes across platform-configured villages and configure recurring dispatch schedule templates with on-demand gig pre-staging.

**Independent Test**: Create an active multi-village route, save a recurring dispatch schedule template, and trigger on-demand gig generation.

- [X] T014 [P] [US3] Implement `GET /v1/routes`, `POST /v1/routes`, and `PATCH /v1/routes/:routeId` (`DeliveryRoute.routeId`, `DeliveryRoute.supplierId`, `DeliveryRoute.name`, `DeliveryRoute.villageIds`, `DeliveryRoute.isActive` per `data-model.md`) in `microservices/rust-services/services/gigs-service/src/main.rs`
- [X] T015 [P] [US3] Implement `GET /v1/gigs/schedules`, `POST /v1/gigs/schedules`, and `POST /v1/gigs/schedules/:scheduleId/generate` (`DispatchSchedule.scheduleId`, `DispatchSchedule.supplierId`, `DispatchSchedule.name`, `DispatchSchedule.routeId`, `DispatchSchedule.daysOfWeek`, `DispatchSchedule.departureTime`, `DispatchSchedule.isActive` per `data-model.md`) in `microservices/rust-services/services/gigs-service/src/main.rs`
- [X] T016 [US3] Update `SupplierRoutesPage` and `SupplierSchedulePage` in `app/src/pages/supplier/SupplierPages.tsx` and `app/src/api/` for route management, recurring schedule templates, and on-demand gig generation

**Checkpoint**: User Stories 1–3 work independently.

---

## Phase 6: User Story 4 - Delivery Gigs & Pamphlet Manifests (Priority: P1)

**Goal**: Enable suppliers to create delivery gigs, attach pamphlet manifests validated against current SKU stock (deducting inventory on gig dispatch/order confirmation), and monitor real-time gig custody/delivery status.

**Independent Test**: Create a gig with an approved vehicle/driver, attach a pamphlet manifest (verify over-allocation is blocked), dispatch the gig, and verify stock deduction and live custody view.

- [X] T017 [P] [US4] Implement `GET /v1/gigs` and `POST /v1/gigs` (`DeliveryGig.gigId`, `DeliveryGig.supplierId`, `DeliveryGig.routeId`, `DeliveryGig.vehicleId`, `DeliveryGig.startDatetime`, `DeliveryGig.status` per `data-model.md`) rejecting unapproved `vehicleId` in `microservices/rust-services/services/gigs-service/src/main.rs`
- [X] T018 [P] [US4] Implement `POST /v1/pamphlets` and `PATCH /v1/pamphlets/:pamphletId` (`Pamphlet.pamphletId`, `Pamphlet.supplierId`, `Pamphlet.gigId`, `Pamphlet.items`, `Pamphlet.items[].skuCode`, `Pamphlet.items[].allocatedQty` per `data-model.md`) validating against `InventoryItem.stockQty` in `microservices/rust-services/services/pamphlet-service/src/main.rs`
- [X] T019 [P] [US4] Implement dispatch/order-confirmation stock deduction hook between `gigs-service`, `orders-service`, and `pamphlet-service` with `X-Idempotency-Key` protection in `microservices/rust-services/services/gigs-service/src/main.rs` and `microservices/rust-services/services/pamphlet-service/src/main.rs`
- [X] T020 [US4] Update `SupplierGigsPage` and `SupplierPamphletsPage` in `app/src/pages/supplier/SupplierPages.tsx` and `app/src/api/` for gig creation, live custody/order status, and pamphlet allocation validation

**Checkpoint**: User Stories 1–4 work independently.

---

## Phase 7: User Story 5 - Partner Network Management (Vehicles & Merchants) (Priority: P2)

**Goal**: Enable suppliers to search, link existing, or onboard new `vehicle` and `merchant` partners (newly created partners start in `pending` until Support approves) and edit partner operational metadata scoped to `supplierId`.

**Independent Test**: Onboard a new `vehicle` and `merchant` partner (verify `pending` status and dispatch block until Support approves), edit operational metadata, and verify cross-supplier/role-escalation attempts return `403`.

- [X] T021 [P] [US5] Implement `GET /v1/suppliers/:supplierId/partners`, `POST /v1/suppliers/:supplierId/partners`, and `PATCH /v1/suppliers/:supplierId/partners/:uid` (`SupplierPartner.uid`, `SupplierPartner.supplierId`, `SupplierPartner.role`, `SupplierPartner.status`, `SupplierPartner.name`, `SupplierPartner.phone` per `data-model.md`) enforcing `pending` default on new partners and `403` on role escalation/cross-supplier edits in `microservices/rust-services/services/identity-service/src/main.rs`
- [X] T022 [US5] Update `SupplierPartnersPage` in `app/src/pages/supplier/SupplierPages.tsx` and `app/src/api/` for partner search, create-or-link forms, `pending` badge indicators, and operational metadata editing

**Checkpoint**: User Stories 1–5 work independently.

---

## Phase 8: User Story 6 - Supplier Finance: Merchant Credit, Payouts & Ledger (Priority: P2)

**Goal**: Enable suppliers to review merchant credit requests, manage beneficiary payment methods (with verification & cooling-period enforcement), submit payout requests (blocking self-approval), and view/export read-only settled payments and ledger entries.

**Independent Test**: Review a merchant credit request, add a beneficiary account (verify cooling/verification gate), submit a payout request (verify self-approval blocked), and export the read-only financial ledger.

- [X] T023 [P] [US6] Implement `GET /v1/credit-increase-requests` and `POST /v1/credit-increase-requests/:id/review` (`MerchantCreditAction.merchantUid`, `MerchantCreditAction.supplierId`, `MerchantCreditAction.requestedLimitInr`, `MerchantCreditAction.reason` per `data-model.md`) in `microservices/rust-services/services/credit-service/src/main.rs`
- [X] T024 [P] [US6] Implement `GET /v1/beneficiaries` and `POST /v1/beneficiaries` (`BeneficiaryAccount.beneficiaryId`, `BeneficiaryAccount.supplierId`, `BeneficiaryAccount.type`, `BeneficiaryAccount.accountHolderName`, `BeneficiaryAccount.verificationStatus` per `data-model.md`) with cooling-period enforcement in `microservices/rust-services/services/payouts-service/src/main.rs`
- [X] T025 [P] [US6] Implement `POST /v1/payout-requests` and `GET /v1/finance/ledger` (`PayoutRequest.payoutId`, `PayoutRequest.supplierId`, `PayoutRequest.requesterUid`, `PayoutRequest.beneficiaryId`, `PayoutRequest.amountInr`, `PayoutRequest.status` per `data-model.md`) enforcing cooling/verification gates, no self-approval, and read-only settled records in `microservices/rust-services/services/payouts-service/src/main.rs` and `microservices/rust-services/services/finance-service/src/main.rs`
- [X] T026 [US6] Update `SupplierFinancePage` in `app/src/pages/supplier/SupplierPages.tsx` and `app/src/api/` for merchant credit review, beneficiary management, payout requests, and read-only ledger statement exports

**Checkpoint**: All 6 User Stories are independently functional.

---

## Phase 9: Polish, Contracts & Cross-Cutting Verification

**Purpose**: Governing contract sync, automated test suites, and end-to-end validation per Constitution Principles I and VI

- [X] T027 [P] Update governing contract docs (`constitution/Logikchain_API_Specifications.md`, `constitution/Logikchain_Data_Structures.md`, `constitution/Logikchain_Financial_Controls.md`) with finalized Supplier Portal `/v1` contracts and rules per Constitution I
- [X] T028 [P] Add Playwright E2E coverage for `US1`–`US6` (dashboard active-plan + upgrade browser, 100+ SKU bulk upload error report, pamphlet over-allocation guard, `pending` partner gating, cross-supplier `403`, and read-only ledger) in `app/tests/e2e/pwa/`
- [X] T029 [P] Add/update Bruno `/v1` API contract tests for Supplier endpoints in `microservices/tests/bruno/` and Rust unit/integration tests (`cargo test`) in `microservices/rust-services/`
- [X] T030 Run full verification suite (`npm --prefix app run lint`, `npm --prefix app run build:dev`, `npm --prefix app run test:e2e`, `cargo test` via Docker/toolchain, Bruno `/v1` tests, and Firestore/Storage security rules tests) and execute `quickstart.md` walkthrough

---

## Phase 10: Comprehensive Test Suite (`US1`–`US6`)

- [X] T031 [P] Add Rust unit tests for `require_supplier_session`, `ensure_supplier_scope`, and `build_supplier_audit_entry` in `microservices/rust-services/crates/logikchain-common/src/auth.rs`
- [X] T032 [P] [US1] Add Rust unit/integration tests for `GET /v1/config/plans`, `POST /v1/subscriptions/upgrade-requests`, `GET /v1/suppliers/:supplierId/dashboard`, and `GET /v1/finance/ledger` in `microservices/rust-services/services/config-service/src/main.rs` and `microservices/rust-services/services/finance-service/src/main.rs`
- [X] T033 [P] [US2] Add Rust unit/integration tests for bulk inventory partial-commit upsert, idempotency, pamphlet over-allocation rejection, and dispatch-time stock deduction in `microservices/rust-services/services/pamphlet-service/src/main.rs`
- [X] T034 [P] [US3] Add Rust unit/integration tests for route creation/toggling and recurring schedule template on-demand gig generation in `microservices/rust-services/services/gigs-service/src/main.rs`
- [X] T035 [P] [US5] [US6] Add Rust unit/integration tests for `pending` partner gating, `403` role-escalation/cross-supplier blocks, credit review, beneficiary cooling/verification gates, and payout creation in `microservices/rust-services/services/identity-service/src/main.rs`, `microservices/rust-services/services/credit-service/src/main.rs`, and `microservices/rust-services/services/payouts-service/src/main.rs`
- [X] T036 [P] Add Bruno `/v1` API test requests for all Supplier Portal endpoints (`US1`–`US6`) in `microservices/tests/bruno/14-ops/`
- [X] T037 Expand Playwright E2E coverage for `US1`–`US6` (dashboard active-plan + Upgrade modal, single/bulk inventory + error report, routes & schedules, gigs & pamphlet over-allocation, partners `pending` badge, and finance/ledger export) in `app/tests/e2e/pwa/technical/supplier-portal.spec.ts`
- [X] T038 [US2] Wire Support-controlled `ProductCategory` reference dropdown (`ProductCategory.categoryId`, `ProductCategory.name`, `ProductCategory.active` per `data-model.md`) into the "Add SKU to Warehouse Inventory" and Edit SKU forms in `app/src/pages/supplier/SupplierPages.tsx` and `app/src/api/microservices.ts`

---

## Phase 11: Units, SKU Handling Flags, Gig Estimation & Dynamic Start Gate

- [X] T039 [P] [US2] Add `unitWeightKg` and handling flags (`InventoryItem.isPerishable`, `InventoryItem.needsRefrigeration`, `InventoryItem.isFragile`, `InventoryItem.needsServedHot` per `data-model.md`) to `GET/POST/PATCH /v1/products` and bulk inventory upsert in `microservices/rust-services/services/pamphlet-service/src/main.rs`
- [X] T040 [US2] Wire Support-controlled `ProductUnit` dropdown (`GET /v1/config/units?activeOnly=true`, `ProductUnit.unitId`, `ProductUnit.label`, `ProductUnit.weightKg` per `data-model.md`) and SKU handling flag checkboxes (`isPerishable`, `needsRefrigeration`, `isFragile`, `needsServedHot`) into the "Add SKU to Warehouse Inventory" and Edit SKU forms in `app/src/pages/supplier/SupplierPages.tsx` and `app/src/api/microservices.ts`
- [X] T041 [P] [US4] Update `POST /v1/gigs` to allow draft configuration with `DeliveryGig.routeId` and `DeliveryGig.pamphletId` (optional `DeliveryGig.vehicleId` at draft) and compute `DeliveryGig.estimatedWeightKg` and `DeliveryGig.estimatedValueInr` from pamphlet items and `ProductUnit.weightKg` (`data-model.md`) in `microservices/rust-services/services/gigs-service/src/main.rs`
- [X] T042 [P] [US4] Implement `POST /v1/gigs/:gigId:start` enforcing an assigned `approved` `DeliveryGig.vehicleId`, core checks (`DeliveryGig.checks.manifestChecked`, `DeliveryGig.checks.waybillSigned`), and dynamic SKU-flag checks (`DeliveryGig.checks.temperatureCheck`, `DeliveryGig.checks.fragileCheck` per `data-model.md`) before transitioning to `dispatched` and deducting stock in `microservices/rust-services/services/gigs-service/src/main.rs`
- [X] T043 [US4] Update `SupplierGigsPage` in `app/src/pages/supplier/SupplierPages.tsx` and `app/src/api/microservices.ts` to configure draft gigs (route + pamphlet, optional driver), display `estimatedWeightKg` and `estimatedValueInr`, and render the Start Gig modal with driver assignment and core + dynamic pre-departure checks
- [X] T044 [P] [US2] [US4] Add Rust unit/integration tests and Playwright E2E tests for `ProductUnit` dropdown + SKU handling flags, draft gig weight/value estimation, and `POST /v1/gigs/:gigId:start` dynamic check gating in `microservices/rust-services/services/gigs-service/src/main.rs`, `microservices/rust-services/services/pamphlet-service/src/main.rs`, and `app/tests/e2e/pwa/technical/supplier-portal.spec.ts`

---

## Phase 12: Durable Firebase Persistence & SKU Dimensions Verification

- [X] T045 [P] [US2] [US3] [US4] Ensure `Products`, `Pamphlets`, `Routes`, `Gigs`, `DispatchSchedules`, and `SupplierPartners` outbox writes (`InventoryItem`, `Pamphlet`, `DeliveryRoute`, `DeliveryGig`, `DispatchSchedule`, `SupplierPartner` per `data-model.md`) and cold-start Firestore hydration conform to Constitution Principle V in `microservices/rust-services/services/pamphlet-service/src/main.rs`, `microservices/rust-services/services/gigs-service/src/main.rs`, and `microservices/rust-services/services/identity-service/src/main.rs`
- [X] T046 [P] [US2] Add Playwright E2E and Rust unit test assertions for SKU pack size (`unitValue`), measurement-type unit dropdown, and Product Dimensions (`length`, `width`, `height`, `dimUnit`) in `app/tests/e2e/pwa/technical/supplier-portal.spec.ts` and `microservices/rust-services/services/pamphlet-service/src/main.rs`

---

## Phase 13: Gig Lifecycle, Geofencing, Driver/Vehicle Decoupling & Completion Reconciliation

- [X] T047 [P] [US4] Enforce canonical gig status state machine (`DeliveryGig.status`: `"draft" | "created" | "started" | "completed" | "suspended"` per `data-model.md`) in `POST /v1/gigs` and `POST /v1/gigs/:gigId:start`, requiring `DeliveryGig.driverId` (`status === "approved"`), independent `DeliveryGig.vehicleNumber`, and explicit `DeliveryGig.driverAcknowledgedAt` before transitioning `created` -> `started` in `microservices/rust-services/services/gigs-service/src/main.rs`
- [X] T048 [P] [US4] Implement `PATCH /v1/gigs/:gigId/assignment` (Supplier, Support, or current Driver reassigning `DeliveryGig.driverId` or updating independent `DeliveryGig.vehicleNumber`; clearing `DeliveryGig.driverAcknowledgedAt` only when `driverId` changes) and `POST /v1/gigs/:gigId:acknowledge` (assigned driver setting `driverAcknowledgedAt`) in `microservices/rust-services/services/gigs-service/src/main.rs` and `microservices/services/gateway/src/index.ts`
- [X] T049 [P] [US4] Implement `POST /v1/gigs/:gigId/geofence-event` (system/telemetry-only monotonic `DeliveryGig.currentVillageStatus` transitions `"none" -> "arriving" -> "reached" -> "left"`, `DeliveryGig.currentVillageIndex` advancement, `DeliveryGig.arrivingTimes` recording, `gig_arrival` notifications, and blocking manual driver stop advances) in `microservices/rust-services/services/gigs-service/src/main.rs` and `microservices/services/gateway/src/index.ts`
- [X] T050 [P] [US4] Implement `POST /v1/gigs/:gigId/report-problem` (assigned driver raising breakdown/route alert notifying Supplier and Support), `POST /v1/gigs/:gigId:suspend` (requiring `DeliveryGig.suspensionReason`, setting `DeliveryGig.supportHoldLocked`), and `POST /v1/gigs/:gigId:resume` (resuming at saved `currentVillageIndex`; enforcing `supportHoldLocked` Support-only lift and `driverAcknowledgedAt` if driver changed) in `microservices/rust-services/services/gigs-service/src/main.rs` and `microservices/services/gateway/src/index.ts`
- [X] T051 [P] [US4] Implement `POST /v1/gigs/:gigId:complete` enforcing final stop `left`, all gig orders resolved to delivered or failed/returned (failure/return reason optional), and collected cash plus unsold pamphlet stock custody reconciliation before setting `DeliveryGig.status = "completed"` in `microservices/rust-services/services/gigs-service/src/main.rs` and `microservices/rust-services/services/orders-service/src/main.rs`
- [X] T052 [US4] Update `app/src/types/domain.ts`, `app/src/api/microservices.ts`, and `SupplierGigsPage` in `app/src/pages/supplier/SupplierPages.tsx` to display `draft`/`created`/`started`/`completed`/`suspended` badges, `driverAcknowledgedAt` readiness, independent `vehicleNumber` editing, village stop geofence progress (`currentVillageIndex`, `currentVillageStatus`, `arrivingTimes`), and suspend/resume/complete actions
- [X] T053 [P] [US4] Add Rust unit/integration tests and Bruno `/v1` contract tests for the full gig state machine, driver ack gate, automatic geofence stop progression, driver/vehicle decoupling, suspension/resume, and completion reconciliation in `microservices/rust-services/services/gigs-service/src/main.rs` and `microservices/tests/bruno/`
- [X] T054 [P] [US4] Add Playwright E2E coverage for `draft` -> `created` -> `started` (driver ack + pre-departure gate), independent `vehicleNumber` update, `suspended` -> `resumed`, and `completed` reconciliation in `app/tests/e2e/pwa/technical/supplier-portal.spec.ts`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)** → **Foundational (Phase 2)** → **User Stories (Phases 3–8)** → **Polish & Verification (Phase 9)**
- All User Story phases (`US1`–`US6`) depend on Phase 2 completion and can run in parallel or in priority order (`P1` → `P2`).

### Parallel Opportunities

- **Phase 1**: `T002` and `T003` can run in parallel.
- **Phase 2**: `T005`, `T006`, and `T007` can run in parallel after `T004`.
- **US1**: `T008` and `T009` can run in parallel before `T010`.
- **US2**: `T011` and `T012` can run in parallel before `T013`.
- **US3**: `T014` and `T015` can run in parallel before `T016`.
- **US4**: `T017`, `T018`, and `T019` can run in parallel before `T020`.
- **US6**: `T023`, `T024`, and `T025` can run in parallel before `T026`.
- **Phase 9**: `T027`, `T028`, and `T029` can run in parallel before `T030`.

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 (Setup) and Phase 2 (Foundational `supplierId` scoping & audit primitives).
2. Complete Phase 3 (`US1`: Supplier Dashboard with active-only subscription plan + Upgrade browser/request).
3. Validate `US1` independently before moving to `US2`–`US6`.

---

## Phase: 24-Hour Advance `scheduled` Gig Publishing (`003` FR-013, FR-017)

- [X] T055 [P] [US4] Implement `POST /v1/gigs/:gigId/schedule` and `wholesaleOrderCutoffAt` validation in `microservices/rust-services/services/gigs-service/src/main.rs` and `microservices/services/firebase-bridge/src/index.js` enforcing `data-model.md` `DeliveryGig.status` (`draft` → `scheduled`), `DeliveryGig.startDatetime` (`>= now + 24h`), and `DeliveryGig.wholesaleOrderCutoffAt` (`< scheduledStartAt`), exposing the gig to assigned driver (if assigned), merchants, and buyers in route, and notifying buyers & merchants in route villages
- [X] T056 [US4] Update Supplier gig creation/edit & schedule UI in `app/src/pages/supplier/SupplierPages.tsx` and `app/src/api/microservices.ts` with 24h minimum lead time, `wholesaleOrderCutoffAt` input, and **Publish Scheduled Gig** action (depends on T055)
- [X] T057 [P] [US4] Add Rust unit tests and Playwright E2E coverage for `draft` → `scheduled` 24h validation, cutoff validation, and route notifications in `microservices/rust-services/services/gigs-service/src/main.rs` and `app/tests/e2e/pwa/technical/supplier-portal.spec.ts`

---

## Phase: 2026-12-23 Sync Delta (Direct-Inventory Wholesale Orders & Visibility Rules)

- [ ] T058 [P] [US4] Update `GET /v1/gigs` visibility filters in `microservices/rust-services/services/gigs-service/src/main.rs` so **Buyers** and **Merchants** browse **only `scheduled` and `running` Gigs** (`draft`, `completed`, and `suspended` hidden; `suspended` returned as **"Paused / Delayed"** on existing order tracking only)
- [ ] T059 [US4] Add **Pending Wholesale Demand** queue (`status = "pending_dispatch"` grouped by Route/village with total weight, value, and order count) and **Create Gig from Demand** action (auto-populating Pamphlet + optional extra retail stock for Buyers) in `microservices/rust-services/services/gigs-service/src/main.rs` and `app/src/pages/supplier/SupplierPages.tsx` (`FR-018`)
- [ ] T060 [US4] Add 7-day `pending_dispatch` wholesale expiry sweep (sending Supplier reminder before expiry, then auto-cancelling, releasing reserved Inventory, and refunding if prepaid) in `microservices/rust-services/services/orders-service/src/main.rs`
