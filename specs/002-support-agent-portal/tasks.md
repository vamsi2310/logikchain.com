---

description: "Task list for Support Agent Portal (Web App PWA)"
---

# Tasks: Support Agent Portal

**Input**: Design documents from `/specs/002-support-agent-portal/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [support-portal-api.md](./contracts/support-portal-api.md)

**Organization**: Tasks are grouped by user story (`US1`–`US5`) to enable independent implementation and testing across the Web App PWA (`app/`) and backend microservices (`microservices/`).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: User story label (`[US1]`–`[US5]`) for story phases only
- Exact file paths included in every task

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Verify baseline builds and prepare shared Support API client scaffolding

- [X] T001 Verify baseline PWA type-check (`npm --prefix app run lint`) and Rust workspace check (`cargo check --manifest-path microservices/rust-services/Cargo.toml`) — *PWA lint passed; Rust workspace built & tested via Docker Desktop (`rust:alpine`)*
- [X] T002 [P] Audit existing Support API helpers in `app/src/api/` and `app/src/pages/support/SupportPages.tsx` against `contracts/support-portal-api.md`
- [X] T003 [P] Verify Support `/v1` proxy routes in `microservices/services/gateway/src/index.ts` for `identity-service`, `pamphlet-service`, `gigs-service`, `config-service`, `payouts-service`, `payments-service`, `orders-service`, and `governance-service`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Auth, App Check, idempotency, and immutable audit primitives required by all Support stories

**⚠️ CRITICAL**: Complete this phase before starting User Story phases.

- [X] T004 Enforce backend Support caller verification (`SupportAgentSession.uid`, `SupportAgentSession.role`, `SupportAgentSession.status` per `data-model.md`) in `microservices/rust-services/crates/logikchain-common/src/`
- [X] T005 [P] Enforce `X-Idempotency-Key` and `X-Firebase-AppCheck` header forwarding for Support routes in `microservices/services/gateway/src/index.ts`
- [X] T006 [P] Implement shared `AuditLogEntry` writer (`AuditLogEntry.auditId`, `AuditLogEntry.correlationId`, `AuditLogEntry.actorUid`, `AuditLogEntry.actorRole`, `AuditLogEntry.action`, `AuditLogEntry.targetCollection`, `AuditLogEntry.targetId`, `AuditLogEntry.reason`, `AuditLogEntry.createdAt` per `data-model.md`) in `microservices/rust-services/services/governance-service/src/main.rs`
- [X] T007 [P] Add shared Support API request helper with `X-Idempotency-Key` generation in `app/src/api/`

**Checkpoint**: Foundation ready — user story implementation can proceed in parallel or priority order.

---

## Phase 3: User Story 1 - User Directory, Account Creation, Editing & Suspension (Priority: P1) 🎯 MVP

**Goal**: Enable Support agents to search all roles (including `support`), create operational accounts (`buyer`, `merchant`, `vehicle`, `supplier`), edit operational profiles, and suspend/restore them while keeping peer `support` accounts strictly view-only.

**Independent Test**: Sign in as a backend-provisioned Support agent, search across all 5 roles, verify a `support` account is view-only (`403` on edit/suspend), create a `merchant`, edit it, and suspend/restore it with an audit reason.

- [X] T008 [P] [US1] Implement `GET /v1/users` and `GET /v1/users/:uid` directory search across all roles (`ManagedUserAccount.uid`, `ManagedUserAccount.phone`, `ManagedUserAccount.name`, `ManagedUserAccount.role`, `ManagedUserAccount.status` per `data-model.md`) in `microservices/rust-services/services/identity-service/src/main.rs`
- [X] T009 [P] [US1] Implement `POST /v1/users`, `PATCH /v1/users/:uid`, `POST /v1/users/:uid/suspend`, and `POST /v1/users/:uid/restore` enforcing `403` when target `ManagedUserAccount.role` is `support` or on self-suspension (see `data-model.md: ManagedUserAccount.role, ManagedUserAccount.status`) in `microservices/rust-services/services/identity-service/src/main.rs`
- [X] T010 [US1] Update `SupportUsersPage` and `SupportUserAccountPanel` in `app/src/pages/support/SupportPages.tsx` to render all-role search, role-specific creation forms (`supplier`, `driver`, `merchant`, `buyer`), edit menu with Suspend/Restore + mandatory reason, and read-only lock when viewing `support` accounts
- [X] T011 [US1] Wire Support user directory and lifecycle API calls in `app/src/api/` and flush identity outbox synchronously via `microservices/services/firebase-bridge/`

**Checkpoint**: User Story 1 is independently functional and testable as the MVP.

---

## Phase 4: User Story 2 - Logistics Entity Search & Form-Based Creation (Priority: P1)

**Goal**: Enable Support agents to search all 8 logistics entity types (`inventory`, `gigs`, `pamphlets`, `routes`, `villages`, `shops`, `orders`, `payments`) and create the 6 creatable entities (`inventory`, `gigs`, `pamphlets`, `routes`, `villages`, `shops`) via dedicated forms with mandatory-field validation, while keeping `orders` and `payments` search/view and financial-review only.

**Independent Test**: Search each of the 8 entity types, submit a `Gig` or `Village` creation form missing a mandatory field (verify blocked with inline errors), submit valid data (verify creation and searchability), and confirm `orders`/`payments` expose no create form.

- [X] T012 [P] [US2] Implement unified entity search endpoint `GET /v1/support/entities/:type` across `inventory`, `gigs`, `pamphlets`, `routes`, `villages`, `shops`, `orders`, and `payments` in `microservices/services/gateway/src/index.ts`
- [X] T013 [P] [US2] Implement `POST /v1/inventory` and `POST /v1/pamphlets` with mandatory validation (`InventoryItem.supplierId`, `InventoryItem.skuCode`, `InventoryItem.name`, `InventoryItem.unit`, `InventoryItem.basePriceInr`, `InventoryItem.stockQty`, `Pamphlet.supplierId`, `Pamphlet.gigId`, `Pamphlet.items` per `data-model.md`) in `microservices/rust-services/services/pamphlet-service/src/main.rs`
- [X] T014 [P] [US2] Implement `POST /v1/routes` and `POST /v1/gigs` with mandatory validation (`Route.supplierId`, `Route.name`, `Route.villageIds`, `Gig.supplierId`, `Gig.vehicleId`, `Gig.routeId`, `Gig.startDatetime` per `data-model.md`) in `microservices/rust-services/services/gigs-service/src/main.rs`
- [X] T015 [P] [US2] Implement `POST /v1/villages` and `POST /v1/shops` with mandatory validation (`Village.country`, `Village.state`, `Village.district`, `Village.name`, `Village.pincode`, `Village.latitude`, `Village.longitude`, `Shop.ownerUid`, `Shop.supplierId`, `Shop.villageId`, `Shop.shopName` per `data-model.md`) in `microservices/rust-services/services/config-service/src/main.rs` and `microservices/rust-services/services/identity-service/src/main.rs`
- [X] T016 [US2] Add dedicated search tabs and entity creation forms (with mandatory-field validation and no create form for `orders`/`payments`) in `app/src/pages/support/SupportPages.tsx` and `app/src/api/`

**Checkpoint**: User Stories 1 and 2 both work independently.

---

## Phase 5: User Story 3 - Platform Configuration Search & Management (Priority: P2)

**Goal**: Enable Support agents to search, add, and edit geographic hierarchy locations (`country`, `state`, `district`, `village`, `latitude`, `longitude`) and subscription plans with coordinate bounds validation and audit logging.

**Independent Test**: Search geo hierarchy and subscription plans, edit village latitude/longitude (verify out-of-bounds values are rejected), add a new plan, and confirm audit log entries.

- [X] T017 [P] [US3] Implement `GET /v1/config/geo`, `PUT /v1/config/geo/:villageId`, `GET /v1/config/plans`, and `PUT /v1/config/plans/:planId` validating `GeoHierarchy.country`, `GeoHierarchy.state`, `GeoHierarchy.district`, `GeoHierarchy.village`, `GeoHierarchy.pincode`, `GeoHierarchy.latitude`, `GeoHierarchy.longitude`, `SubscriptionPlan.planId`, `SubscriptionPlan.name`, `SubscriptionPlan.targetRole`, `SubscriptionPlan.priceInr` (see `data-model.md`) in `microservices/rust-services/services/config-service/src/main.rs`
- [X] T018 [US3] Update `SupportConfigPage` in `app/src/pages/support/SupportPages.tsx` to support searching, adding, and editing geo locations and subscription plans with client-side bounds feedback and mandatory reason input

**Checkpoint**: User Stories 1–3 are independently functional.

---

## Phase 6: User Story 4 - Bulk Inventory & Supplier Configuration Loading (Priority: P2)

**Goal**: Enable Support agents to bulk-load inventory (partial commit, upsert-by-SKU/key, downloadable error report for failed rows) and supplier/geo configurations (atomic all-or-nothing validation) for a target supplier organization.

**Independent Test**: Select a supplier, upload a mixed valid/invalid bulk inventory file of 100+ rows (verify valid rows upsert by SKU and failed rows download as an error report), and upload an invalid bulk configuration batch (verify atomic rejection).

- [X] T019 [P] [US4] Implement `POST /v1/suppliers/:supplierId/inventory/bulk` with partial-commit upsert by `skuCode`, `BulkImportBatch.idempotencyKey`, `BulkImportBatch.batchId`, `BulkImportBatch.supplierId`, `BulkImportBatch.importType`, and `BulkImportBatch.errors` row diagnostics (see `data-model.md`) in `microservices/rust-services/services/pamphlet-service/src/main.rs`
- [X] T020 [P] [US4] Implement `POST /v1/config/bulk` with atomic all-or-nothing validation returning `422` and `BulkImportBatch.errors` on any invalid row (see `data-model.md`) in `microservices/rust-services/services/config-service/src/main.rs`
- [X] T021 [US4] Update bulk ingestion UI in `SupportConfigPage` / `SupportSupplierPanel` in `app/src/pages/support/SupportPages.tsx` to preview validation results, commit valid inventory rows, and trigger a downloadable CSV/JSON error report for failed inventory rows

**Checkpoint**: User Stories 1–4 are independently functional.

---

## Phase 7: User Story 5 - Financial Actions: Payment Method Verification & Approval (Priority: P3)

**Goal**: Enable Support agents to review pending beneficiary payment method verifications and payout/payment approvals while enforcing segregation of duties, approval ceilings, cooling periods, read-only settled records, and immutable audit logging.

**Independent Test**: Open a pending beneficiary verification and payout approval, verify self-approval is rejected, complete verification/approval with a mandatory reason, and confirm an immutable `AuditLogEntry` is recorded.

- [X] T022 [P] [US5] Implement `GET /v1/support/financial-queue` (auditing financial read access) and `POST /v1/beneficiaries/:id/verify` (`FinancialReviewAction.actionType`, `FinancialReviewAction.targetId`, `FinancialReviewAction.actorUid`, `FinancialReviewAction.reason` per `data-model.md`) in `microservices/rust-services/services/payouts-service/src/main.rs`
- [X] T023 [P] [US5] Implement `POST /v1/payouts/:id/review` enforcing segregation of duties (`callerId !== requesterId`) and dual-approval (`FinancialReviewAction.secondApproverUid` per `data-model.md`) above `PAYOUT_SINGLE_APPROVAL_CEILING_INR` in `microservices/rust-services/services/payouts-service/src/main.rs`
- [X] T024 [US5] Update `SupportCashPage` and `SupportAuditPage` in `app/src/pages/support/SupportPages.tsx` to display the pending financial review queue, beneficiary verification/block controls, payout approval actions with mandatory reason, and read-only settled transaction views

**Checkpoint**: All 5 User Stories are independently functional.

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: End-to-end validation, type-safety verification, and security checks across the Web App PWA and microservices

- [X] T025 [P] Add/update Playwright E2E coverage for Support user boundaries, entity forms, bulk inventory partial commit, and financial approvals in `app/tests/e2e/pwa/technical/`
- [X] T026 Run full validation suite (`npm --prefix app run lint`, `npm --prefix app run build:dev`, `cargo check --manifest-path microservices/rust-services/Cargo.toml`) and execute `quickstart.md` walkthrough

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)** → **Foundational (Phase 2)** → **User Stories (Phases 3–7)** → **Polish (Phase 8)**
- All User Story phases (`US1`–`US5`) depend on Phase 2 completion and can run in parallel or sequentially by priority (`P1` → `P2` → `P3`).

### Parallel Opportunities

- **Phase 1**: `T002` and `T003` can run in parallel.
- **Phase 2**: `T005`, `T006`, and `T007` can run in parallel after `T004`.
- **US1**: `T008` and `T009` can run in parallel before `T010`–`T011`.
- **US2**: `T012`, `T013`, `T014`, and `T015` can run in parallel before `T016`.
- **US4**: `T019` and `T020` can run in parallel before `T021`.
- **US5**: `T022` and `T023` can run in parallel before `T024`.

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 (Setup) and Phase 2 (Foundational).
2. Complete Phase 3 (`US1`: User Directory, Creation, Editing & Suspension with view-only peer `support`).
3. Validate `US1` independently before moving to `US2`–`US5`.

---

## Phase 9: Convergence

- [X] T027 Allow Support `POST /v1/beneficiaries/:id/verify` and `POST /v1/payouts/:id/review` through `supplierProxyMiddleware` in `microservices/services/gateway/src/index.ts` while continuing to block unapproved payout/banking mutations per FR-008 and Constitution IV (contradicts)
- [X] T028 Emit server-side `AuditLogEntry` records from `identity-service` (`POST /v1/users`, `PATCH /v1/users/:uid`, `POST /v1/users/:uid/suspend`, `POST /v1/users/:uid/restore`) instead of relying on best-effort client audit calls per FR-010 and Constitution IV (partial)
- [ ] T029 Configure local C toolchain (`gcc.exe` or `x86_64-pc-windows-msvc`) so `cargo check --manifest-path microservices/rust-services/Cargo.toml` passes on Windows per Constitution VI (partial)
- [X] T030 Implement unified `GET /v1/support/entities/:type` search endpoint across all 8 logistics entity types in `microservices/services/gateway/src/index.ts` per FR-004 (missing)
- [X] T031 Implement missing entity creation endpoints (`POST /v1/inventory`, `POST /v1/routes`, `POST /v1/villages`, `POST /v1/shops`) and wire 6-entity forms with mandatory-field validation and no-create guard for `orders`/`payments` in `app/src/pages/support/SupportPages.tsx` per FR-005 (missing)
- [X] T032 Implement `GET/PUT /v1/config/geo` (with coordinate bounds validation) and `GET/PUT /v1/config/plans` in `microservices/rust-services/services/config-service/src/main.rs` and wire `SupportConfigPage` per FR-006 (missing)
- [X] T033 Implement `POST /v1/suppliers/:supplierId/inventory/bulk` (partial commit, upsert by `skuCode`, row error report) in `pamphlet-service`, `POST /v1/config/bulk` (atomic `422` validation) in `config-service`, and bulk UI in `app/src/pages/support/SupportPages.tsx` per FR-007 (missing)
- [X] T034 Implement `GET /v1/support/financial-queue`, `POST /v1/beneficiaries/:id/verify`, and `POST /v1/payouts/:id/review` (maker-checker & ceiling enforcement) in `payouts-service` and wire `SupportCashPage` / `SupportAuditPage` per FR-008 and FR-009 (missing)
- [X] T035 Add Playwright E2E coverage for peer-`support` read-only enforcement, 6-entity creation forms, bulk inventory partial-commit error reports, and maker-checker financial approvals in `app/tests/e2e/pwa/technical/` per SC-001–SC-005 (missing)
- [X] T036 [P] [US3] Implement `GET /v1/config/categories` and `PUT /v1/config/categories/:categoryId` (`ProductCategory.categoryId`, `ProductCategory.name`, `ProductCategory.defaultGstRate`, `ProductCategory.active` per `data-model.md`) with `AuditLogEntry` outbox write in `microservices/rust-services/services/config-service/src/main.rs`
- [X] T037 [US3] Add Support-controlled Product Category management UI to `SupportConfigPage` in `app/src/pages/support/SupportPages.tsx` and `app/src/api/support.ts`

---

## Phase 10: Operational Updates & Unit Config (`002` Clarifications)

- [X] T038 [P] [US3] Implement `GET /v1/config/units` and `PUT /v1/config/units/:unitId` (`ProductUnit.unitId`, `ProductUnit.label`, `ProductUnit.weightKg`, `ProductUnit.active` per `data-model.md`) with `AuditLogEntry` outbox write in `microservices/rust-services/services/config-service/src/main.rs` and `microservices/services/gateway/src/index.ts`
- [X] T039 [US3] Add Support-controlled Product Unit management UI (`unitId`, `label`, `weightKg`, `active`, mandatory `reason`) to `SupportConfigPage` in `app/src/pages/support/SupportPages.tsx` and `app/src/api/microservices.ts`
- [X] T040 [P] [US1] Update `POST /v1/users` (`ManagedUserAccount.status` defaulting to `"approved"` with optional `"pending"` toggle, Firebase phone OTP / invite provisioning without raw password per `data-model.md`) in `microservices/rust-services/services/identity-service/src/main.rs` and `app/src/pages/support/SupportPages.tsx`
- [X] T041 [P] [US2] Implement `PATCH /v1/{inventory|gigs|pamphlets|routes|villages|shops}/:id` and `POST /v1/{inventory|gigs|pamphlets|routes|villages|shops}/:id/deactivate` (`LogisticsEntity` non-settled edit/cancel with mandatory `AuditLogEntry.reason` per `data-model.md`) across `microservices/rust-services/services/` and `microservices/services/gateway/src/index.ts`, and wire edit/deactivate controls in `app/src/pages/support/SupportPages.tsx`
- [X] T042 [P] Add Rust unit/integration and Playwright E2E tests for Support `ProductUnit` config, default-`approved` user creation, and non-settled logistics entity editing/deactivation in `microservices/rust-services/services/config-service/src/main.rs` and `app/tests/e2e/pwa/technical/support-portal.spec.ts`

---

## Phase 11: Durable Firebase Persistence & Measurement Unit Alignment

- [X] T043 [P] [US3] Enqueue entity outbox writes (`ProductCategories`, `ProductUnits`, `GeoHierarchy`, `SubscriptionPlans`, `SubscriptionUpgradeRequests` per `data-model.md`) alongside `AuditLogEntry` and hydrate SQLite from Firestore on cold start in `microservices/rust-services/services/config-service/src/main.rs` per Constitution Principle V
- [X] T044 [P] [US3] Align `ProductUnit` documentation (`unitType`, `symbol`, `conversionToBase`) in `specs/002-support-agent-portal/data-model.md` and add Playwright E2E assertions for measurement-type unit creation in `app/tests/e2e/pwa/technical/support-portal.spec.ts`

---

## Phase 12: Direct Firebase Persistence & Guardrails (`002` v1.2)

- [X] T045 [P] [US3] Refactor `config-service` (`GET/PUT /v1/config/{geo,categories,units,plans}`, `POST/PATCH/deactivate /v1/villages`) to read, seed defaults if empty, and write directly to Cloud Firestore via `BridgeClient` (`ProductCategories`, `ProductUnits`, `GeoHierarchy`, `SubscriptionPlans`, `AuditLogEntries` per `data-model.md`) with no interim SQLite tables in `microservices/rust-services/services/config-service/src/main.rs`
- [X] T046 [P] [US3] Enforce `409` referenced-configuration deactivation guard (`PlatformConfiguration` deactivation blocked when referenced by active `Products`, `Routes`, or `UserProfiles` per `data-model.md`) in `microservices/rust-services/services/config-service/src/main.rs`
- [X] T047 [P] [US5] Enforce two-step dual-approval (`pending` -> `first_approved` -> `approved` by a second distinct Support agent, `FinancialReviewAction.secondApproverUid` per `data-model.md`) in `microservices/rust-services/services/payouts-service/src/main.rs` and `app/src/pages/support/SupportPages.tsx`
- [X] T048 [P] Add Rust unit/integration tests and Playwright E2E coverage for direct-Firestore `config-service`, `409` referenced-config guard, and two-step dual-approval in `microservices/rust-services/services/config-service/src/main.rs`, `microservices/rust-services/services/payouts-service/src/main.rs`, and `app/tests/e2e/pwa/technical/support-portal.spec.ts`

---

## Phase 13: Gig Interventions, Parity Validation, User Suspension & Bulk Config Formats (`002` v1.3)

- [X] T049 [P] [US2] Enforce strict `onBehalfOf` (`supplierId`) validation parity for Support-created/edited supplier-scoped `LogisticsEntity` records (`InventoryItem`, `Route`, `Gig`, `Pamphlet` per `data-model.md`) in `microservices/rust-services/services/gigs-service/src/main.rs` and `microservices/rust-services/services/pamphlet-service/src/main.rs`
- [X] T050 [P] [US2] Wire Support gig lifecycle intervention endpoints (`PATCH /v1/gigs/:gigId/assignment`, `POST /v1/gigs/:gigId:suspend` setting `Gig.supportHoldLocked = true`, `POST /v1/gigs/:gigId:resume` lifting `supportHoldLocked` at saved `currentVillageIndex`, per `data-model.md`) in `microservices/rust-services/services/gigs-service/src/main.rs`, `app/src/api/microservices.ts`, and `SupportOpsPage` in `app/src/pages/support/SupportPages.tsx`
- [X] T051 [P] [US1] Ensure `ManagedUserAccount` suspension (`POST /v1/users/:uid/suspend`) blocks future assignments and new gig starts while allowing already-`started` gigs to finish reconciliation unless explicitly suspended separately in `microservices/rust-services/services/identity-service/src/main.rs` and `microservices/rust-services/services/gigs-service/src/main.rs`
- [X] T052 [P] [US3] Propagate `PlatformConfiguration` updates (`GeoHierarchy` coordinates, `ProductUnit` weights, `SubscriptionPlan` limits per `data-model.md`) immediately to active gigs and active supplier subscriptions in `microservices/rust-services/services/config-service/src/main.rs` and `microservices/rust-services/services/gigs-service/src/main.rs`
- [X] T053 [P] [US4] Support CSV and JSON formats in `POST /v1/config/bulk` (`BulkImportBatch.configScope` for supplier-scoped `routes`/`schedules` and platform-wide `geo`/`categories`/`units`, `BulkImportBatch.format` per `data-model.md`) with all-or-nothing validation in `microservices/rust-services/services/config-service/src/main.rs` and `SupportConfigPage` in `app/src/pages/support/SupportPages.tsx`
- [X] T054 [P] Add Rust unit/integration and Playwright E2E tests for Support gig hold/resume/reassignment, `onBehalfOf` parity, user-suspension vs. active-gig behavior, live config propagation, and CSV/JSON `POST /v1/config/bulk` in `microservices/rust-services/services/gigs-service/src/main.rs`, `microservices/rust-services/services/config-service/src/main.rs`, and `app/tests/e2e/pwa/technical/support-portal.spec.ts`

---

## Phase 14: Village Geofence Management (`002` v1.4)

- [X] T055 [P] [US3] Add `Village.geofencePolygon` and `GeoHierarchy.geofencePolygon` (GeoJSON `Polygon` closed ring `>= 3` distinct vertices within `-90..90` / `-180..180` per `data-model.md`) validation, persistence, and immediate live propagation to active gigs in `POST /v1/villages` and `PUT /v1/config/geo/:villageId` in `microservices/rust-services/services/config-service/src/main.rs` and `microservices/rust-services/services/gigs-service/src/main.rs`
- [X] T056 [P] [US4] Support `GeoHierarchy.geofencePolygon` (GeoJSON `Polygon` per `data-model.md`) in CSV and JSON `POST /v1/config/bulk` all-or-nothing validation in `microservices/rust-services/services/config-service/src/main.rs`
- [X] T057 [US3] Add GeoJSON polygon geofence editor/upload (draw or paste vertex coordinates with closed-ring validation) to `SupportConfigPage` and Village create/edit forms in `app/src/pages/support/SupportPages.tsx` and `app/src/api/microservices.ts`
- [X] T058 [P] Add Rust unit/integration and Playwright E2E tests for village GeoJSON polygon geofence configuration, bulk `GeoHierarchy` polygon loading, and live propagation in `microservices/rust-services/services/config-service/src/main.rs` and `app/tests/e2e/pwa/technical/support-portal.spec.ts`

---

## Phase 15: 24-Hour Advance `scheduled` Gig Publishing (`002` FR-012)

- [X] T059 [P] [US2] Support `Gig.status` (`scheduled`), `Gig.scheduledStartAt` (`>= now + 24h` per `data-model.md`), `Gig.wholesaleOrderCutoffAt` (`< scheduledStartAt`), and `Gig.scheduledAt` in `POST /v1/gigs/:gigId/schedule`, `POST /v1/gigs`, and `PATCH /v1/gigs/:gigId` in `microservices/rust-services/services/gigs-service/src/main.rs` and `microservices/services/firebase-bridge/src/index.js` (exposing to assigned driver if assigned, merchants, and buyers in route, and notifying buyers & merchants in route villages)
- [X] T060 [US2] Add `scheduledStartAt` (`>= 24h` lead time) and `wholesaleOrderCutoffAt` (`< scheduledStartAt`) fields plus **Publish Scheduled Gig** action to Support gig creation/edit forms in `app/src/pages/support/SupportPages.tsx` and `app/src/api/microservices.ts` (depends on T059)
- [X] T061 [P] Add Rust unit tests and Playwright E2E tests for 24-hour advance `scheduled` gig validation (`<24h` rejection, `cutoff >= start` rejection) and route notifications in `microservices/rust-services/services/gigs-service/src/main.rs` and `app/tests/e2e/pwa/technical/support-portal.spec.ts`

---

## Phase 16: Pending Supplier Approval Queue & Onboarding Profile Management (`002` v1.5)

- [X] T062 [P] [US1] Implement `POST /v1/users/:uid/approve` and `POST /v1/users/:uid/reject` (requiring `reason` on reject, rejecting peer `support` targets with `403`, recording immutable `AuditLogEntry`, and emitting a Supplier notification outbox event per `contracts/support-portal-api.md` §1) in `microservices/rust-services/services/identity-service/src/main.rs`
- [X] T063 [P] [US1] Add `approveUser(uid, body)` and `rejectUser(uid, body)` API wrappers to `app/src/api/microservices.ts` per `contracts/support-portal-api.md` §1
- [X] T064 [US1] Add `Pending` status filter/queue pill in `SupportUsersPage` user directory with explicit **Approve** and **Reject** buttons (opening a reason prompt on reject) and refresh directory on completion in `app/src/pages/support/SupportPages.tsx` (depends on T062, T063)
- [X] T065 [US1] Support editing `ManagedUserAccount` Supplier profile metadata (`companyName`, `gstNumber`, `email`, `vehicleCount`, `regionServed`, `productCategories[]`, `selectedPlanId` per `data-model.md` §1.2) in `PATCH /v1/users/:uid` (`microservices/rust-services/services/identity-service/src/main.rs`) and `SupportUsersPage` edit modal (`app/src/pages/support/SupportPages.tsx`)
- [X] T066 [P] [US2] Align Support Portal gig status filters, labels, and badges with merged `running` lifecycle (`draft` → `scheduled` → `running` → `completed`, plus `suspended` per `data-model.md` §1.3) in `app/src/pages/support/SupportPages.tsx`
- [X] T067 Run `npm --prefix app run build` and verify pending Supplier approve/reject flow, mandatory rejection reason, audit logging, and Supplier profile field persistence end-to-end
