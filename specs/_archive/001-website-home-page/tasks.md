---
description: "Task list for 001-website-home-page implementation"
---

# Tasks: Website Home Page (`001-website-home-page`)

**Input**: Design documents from `/specs/001-website-home-page/`  
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [home-page-api.md](./contracts/home-page-api.md), [quickstart.md](./quickstart.md)

**Tests**: Validation via `tsc -b` + `vite build` and quickstart scenarios (no separate TDD test suite requested in `spec.md`).

**Organization**: Grouped by user story (`US1`–`US5`) so each slice is independently testable.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: User story label (`[US1]`–`[US5]`)

---

## Phase 1: Setup & Shared Contracts

**Purpose**: Add shared API client types/methods and clean up single-selector layout chrome.

- [x] T001 [P] Add `PublicAggregateStats`, `SupplierSignupRequest`, `getPublicStats()`, and `supplierSignup()` to `app/src/api/microservices.ts` per `contracts/home-page-api.md` and `data-model.md` (`PublicAggregateStats.suppliersCount`, `districtsServedCount`, `merchantsCount`, `ordersServedCount`, `updatedAt`; `SupplierSignupRequest.companyName`, `phone`, `gstNumber`, `email`, `vehicleCount`, `regionServed`, `productCategories`, `selectedPlanId`).
- [x] T002 [P] Update `app/src/types/domain.ts` `UserProfile` type with optional Supplier profile fields (`companyName`, `gstNumber`, `email`, `vehicleCount`, `regionServed`, `productCategories`, `selectedPlanId`) per `data-model.md` §2.2.
- [x] T003 Verify `PublicLayout` in `app/src/ui/Layout.tsx` renders the **single** language selector for all public pages (`/` through `/signup/supplier`) with >= 44px touch target height and no duplication.

---

## Phase 2: Foundational Backend Endpoints (Blocking for US1 & US4)

**Purpose**: Implement privacy-safe aggregate stats and server-authoritative Supplier self-signup on the backend before connecting UI submission.

- [x] T004 Implement public read-only `GET /v1/public/stats` endpoint (returning only `suppliersCount`, `districtsServedCount`, `merchantsCount`, `ordersServedCount`, `updatedAt` with zero PII/vehicle/gig fields, `Cache-Control: public, max-age=60`) and mount it in `microservices/services/gateway/src/index.ts` per `contracts/home-page-api.md` §1 and `data-model.md` §1.1.
- [x] T005 Implement `POST /v1/suppliers/signup` in `microservices/rust-services/services/identity-service/src/main.rs` and proxy it in `microservices/services/gateway/src/index.ts`: verify Firebase ID token phone matches `SupplierSignupRequest.phone`, enforce `SupplierSignupRequest.companyName` (required, max 120 chars) and optional fields (`gstNumber` max 20 chars, `email`, `vehicleCount >= 0`, `regionServed` max 160 chars, `productCategories[]`, `selectedPlanId`) per `data-model.md` §2.1, assign `role: "supplier"`, `status: "pending"`, and immutable `supplierId`, and return `201 Created` (`200 OK` on idempotent replay).
- [x] T006 Enforce `pending` Supplier server-side permissions in `microservices/rust-services/services/gigs-service/src/main.rs` (allow draft `Inventory`/`Routes` creation, block publishing `scheduled` or `running` **Gigs** and dispatch mutations with `403` while `status === "pending"` per `data-model.md` §3).

**Checkpoint**: Backend endpoints ready; UI user stories can proceed independently.

---

## Phase 3: User Story 1 - Buyer Sign In, "I am a Supplier" & Separate Signup Flow (Priority: P1) 🎯 MVP

**Goal**: Keep the main **Sign In** focused on **Buyers**, add the **I am a Supplier** button navigating to `/suppliers` (4 qualification statements + **Create Supplier Account**), and implement the dedicated `/signup/supplier` OTP signup page.

**Independent Test**: Open `/` signed out → confirm **Sign In** targets **Buyers** and **I am a Supplier** is visible above the fold → click **I am a Supplier** → confirm `/suppliers` shows all 4 statements + **Create Supplier Account** → complete `/signup/supplier` with only Name + OTP-verified Phone (and optionally GST, Email, Vehicles, Region, Product Categories) → verify `pending` Supplier profile is created and adapts hero CTA to **Go to My Workspace** when signed in.

- [x] T007 [US1] Create `app/src/pages/auth/SupplierSignupPage.tsx` implementing the dedicated `/signup/supplier` form with Firebase Phone OTP (`RecaptchaVerifier` + `sendOtp`/`confirmOtp` via `useSession()`), reading optional `?plan=` query param, requiring only `companyName` and OTP-verified `phone`, providing optional inputs for `gstNumber`, `email`, `vehicleCount`, `regionServed`, and `productCategories` (loaded from `GET /v1/product-categories?activeOnly=true`), and calling `rustApi.supplierSignup(...)`.
- [x] T008 [US1] Build the dedicated `/suppliers` qualification view in `app/src/pages/public/PublicPages.tsx` (or `SupplierQualificationPage`) displaying the 4 exact qualification statements ("I supply any type of goods to multiple shops in my region.", "I have a dedicated vehicle (auto or truck) to deliver goods.", "I want to grow my business.", "I want to create an online presence where people in my region can directly place orders from me and collect in their local shops."), concise Supplier education summary, and the **Create Supplier Account** CTA linking to `/signup/supplier`.
- [x] T009 [US1] Update the Hero section in `app/src/pages/public/PublicPages.tsx` to: (a) remove the duplicate inline language pill bar (`FR-005`), (b) keep main **Sign In** focused on **Buyers** (and returning users), (c) add the prominent **I am a Supplier** button linking to `/suppliers`, (d) add secondary **See How It Works** link, (e) adapt to **Go to My Workspace** when signed in, and (f) replace the live Gig card with the aggregate-only **Platform Snapshot Card** (`suppliersCount`, `districtsServedCount`, `merchantsCount`, `ordersServedCount`, rendering `"Launching soon"` / `"Growing"` when `0` or unavailable).
- [x] T010 [US1] Register `/signup/supplier` and wire the updated `/suppliers` page in `app/src/App.tsx` (replacing the `/signup` redirect only where appropriate while keeping `/login` for **Buyers** and returning users).

**Checkpoint**: User Story 1 MVP funnel (`/` → `/suppliers` → `/signup/supplier` → `pending` profile) is complete and independently testable.

---

## Phase 4: User Story 2 - Consistent Terminology & Education Flow (`en` + `te`) (Priority: P1)

**Goal**: Align every visible word on `/`, linked info pages, and `en`/`te` dictionaries to the Canonical Terminology Glossary (`FR-003`), add the 4-step workflow and **Key Terms at a Glance** strip, and fix mismatched color/speech copy.

**Independent Test**: Review `/` and `/how-it-works`, `/suppliers`, `/merchants`, `/drivers`, `/download` in `English` and `తెలుగు` confirming zero conflicting synonyms, accurate Web PWA copy (no native APK requirement), and clean English fallback for `hi`/`kn`/`ta`/`mr`.

- [x] T011 [P] [US2] Update `app/src/i18n/strings.ts` with complete, terminology-aligned **`en`** and **`te`** copy for hero, **Why Suppliers Choose Logikchain**, 4-step workflow, **Key Terms at a Glance** (`Inventory`, `Pamphlet`, `Route`, `Gig`, `Order Cutoff`, `Pickup Code`), role cards, FAQs, trust points, `/suppliers` qualification statements, and `/signup/supplier` labels; fix `welcomeSpeech` color/label mismatch; ensure `hi`/`kn`/`ta`/`mr` fall back cleanly to `en`.
- [x] T012 [US2] Add **Why Suppliers Choose Logikchain** (4 benefit pillars), **How Logikchain Works** (4 canonical steps), and **Key Terms at a Glance** sections to `app/src/pages/public/PublicPages.tsx`.
- [x] T013 [P] [US2] Align public info route copy in `app/src/App.tsx` (`/how-it-works`, `/merchants`, `/drivers`, `/download`) with the Canonical Terminology Glossary (`FR-003`) and Web PWA-only scope (`FR-006`, removing legacy native Android APK requirement copy).

---

## Phase 5: User Story 3 - Role Pathways with Clear Hierarchy (Priority: P2)

**Goal**: Present **Supplier** as the primary paying account card followed by **Merchant**, **Driver**, and **Buyer** cards using canonical terms, matching color themes, and subtle **Support Sign In**.

**Independent Test**: Scroll to **Who Uses Logikchain** on `/` and confirm Supplier is visually highlighted first, all 4 role cards use canonical names/links, and Support Sign In is accessible without distracting from Buyers/Suppliers.

- [x] T014 [US3] Update the **Who Uses Logikchain** role cards section in `app/src/pages/public/PublicPages.tsx` to highlight **Supplier** first with a primary badge linking to `/suppliers`, keep **Merchant**, **Driver**, and **Buyer** cards clear and color-matched, and retain the subtle **Support Sign In** link.

---

## Phase 6: User Story 4 - Public Supplier Plans, Coverage & Trust/FAQ (Priority: P2)

**Goal**: Show exact INR **Supplier Plans** pricing publicly (with `?plan=` carry-through to `/signup/supplier`), aggregate-only **Platform Coverage & Scale** counters, **Trust & Financial Safety**, and expandable **FAQ**.

**Independent Test**: Visit `/` signed out → verify all active Supplier plans show exact INR price, billing cycle, limits, and **Create Supplier Account** button → verify Coverage shows aggregate-only counts (or `"Launching soon"`/`"Growing"` on `0`/error) → expand every FAQ item.

- [x] T015 [US4] Replace the truncated 2-row plans box in `app/src/pages/public/PublicPages.tsx` with a full public **Supplier Plans & Pricing** grid displaying `SupplierPlanPreview` (`name`, exact INR `priceInr`, `billingCycle`, `highlights`/limits per `data-model.md` §1.2) and a **Create Supplier Account** button navigating to `/signup/supplier?plan=<planId>` (with graceful empty/fallback state).
- [x] T016 [US4] Replace the old `Villages Served` Firestore list in `app/src/pages/public/PublicPages.tsx` with **Platform Coverage & Scale** displaying aggregate-only `PublicAggregateStats` (`suppliersCount`, `districtsServedCount`, `merchantsCount`, `ordersServedCount`), removing all client-side `Col.Villages` / `Col.Gigs` queries from `/`.
- [x] T017 [US4] Add **Trust & Financial Safety** (24-hour advance Gig scheduling, Order Cutoff, Pickup Code, approval gating, immutable audit log, GST/TDS readiness) and expandable **FAQ** sections to `app/src/pages/public/PublicPages.tsx`.

---

## Phase 7: User Story 5 - Assisted Onboarding & Closing Conversion Band (Priority: P3)

**Goal**: Keep human helpline support, `/contact`, `/status`, and a final **I am a Supplier** / **Create Supplier Account** closing banner accessible on all viewports.

**Independent Test**: Verify `tel:` helpline link, `/contact`, `/status`, and closing CTA work cleanly across 360px, 768px, and 1280px+ with >= 44px touch targets and zero horizontal overflow.

- [x] T018 [US5] Add the **Talk to Onboarding Support** card (`tel:` link, `/contact`, `/status`) and closing conversion banner (**I am a Supplier** → `/suppliers` / **Create Supplier Account** → `/signup/supplier`) to `app/src/pages/public/PublicPages.tsx`.

---

## Phase 8: Polish & Cross-Cutting Verification

- [x] T019 [P] Mirror updated Supplier profile fields in Support Portal user edit/view UI (`app/src/pages/support/SupportPages.tsx`) so Support sees `companyName`, `gstNumber`, `email`, `vehicleCount`, `regionServed`, `productCategories`, and `selectedPlanId` per `specs/002-support-agent-portal/data-model.md`.
- [x] T020 [P] Confirm `pending` Supplier banner & draft-only UI gating in `app/src/pages/supplier/SupplierPages.tsx` (allow draft `Inventory`/`Routes`, show clear pending-approval banner blocking active **Gig** publishing).
- [x] T021 Audit `/` and `/suppliers` against `FR-003` (terminology), `FR-005` (single language selector), `FR-007` (44px touch targets, semantic headings `h1` once), and `FR-009` (zero port numbers/service names on `/`).
- [x] T022 Run `npm --prefix app run build` (`tsc -b` + `vite build`) and execute the scenarios in `specs/001-website-home-page/quickstart.md`.

---

## Dependencies & Execution Order

- **Phase 1 (Setup)**: T001, T002 can run in parallel; T003 checks `Layout.tsx`.
- **Phase 2 (Foundational)**: T004, T005, T006 depend on contracts in `contracts/home-page-api.md` and can be implemented in parallel across `gateway`, `identity-service`, and `gigs-service`.
- **Phase 3 (US1 - MVP)**: Depends on T001–T003, T004, T005. Unblocks primary `/` → `/suppliers` → `/signup/supplier` flow.
- **Phase 4 (US2)**: T011 and T013 can run in parallel; T012 integrates copy into `PublicPages.tsx` after T009/T011.
- **Phase 5 (US3)**: T014 builds on updated `PublicPages.tsx` and `strings.ts`.
- **Phase 6 (US4)**: T015, T016, T017 depend on T001, T004, and T011.
- **Phase 7 (US5)**: T018 follows T015–T017.
- **Phase 8 (Polish)**: T019, T020 can run in parallel after Phase 3; T021–T022 run last.

## Implementation Strategy

- **MVP First**: Complete Phases 1–3 (`T001`–`T010`) to ship the Buyer **Sign In** + **I am a Supplier** → `/suppliers` → `/signup/supplier` funnel with aggregate stats and single language selector.
- **Incremental Delivery**: Add US2 (`T011`–`T013`) → US3 (`T014`) → US4 (`T015`–`T017`) → US5 (`T018`) → Polish (`T019`–`T022`).
