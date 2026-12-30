# Feature Specification: Platform Configuration & Geo-Hierarchy

**Feature Directory**: `002-platform-config`
**Created**: 2026-12-28
**Last Refreshed**: 2026-12-30
**Status**: Draft — Clarified (Ready for Plan)
**Layer**: Layer 1 — Foundation
**Constitution Baseline**: v2.2.0 (Web PWA Only, Mobile-Centric, Direct Firebase Persistence)

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status values, or configuration rules.

## Ownership & Boundaries

- **Owns**: Normalized geographic hierarchy (`Countries`, `States`, `Districts`, `Hubs`, `Villages` including optional GeoJSON geofence polygons), `VillageRequests`, server-side India postal pincode directory lookup, `ProductCategories`, `ProductUnits`, and bulk configuration ingestion (CSV/JSON)
- **Backend Service**: `config-service` (`:4010`)
- **Affected Portals**: Support (read/write, strictly online-only), Public/Auth/Buyer/Merchant/Supplier/Driver (read-only selectors and geofence evaluation)
- **Dependencies**: `001-identity-access` (Support authorization & live profile status), `003-audit-governance` (immutable audit entries)
- **Migrates From / Legacy Context**: Config/geo/category/unit/bulk parts of `specs/_archive/002-support-agent-portal`, `_archive/work-management/EPIC-10-PLATFORM-CONFIG.md`, `docs/operations/pincode_hierarchy_integration_guide.md`

---

## Clarifications

### Resolved — Session 2026-12-28

- **Q1 (Canonical Geo-Hierarchy Model)** → **Option A**: Standardize on normalized collections (`Countries`, `States`, `Districts`, `Hubs`, `Villages`, `VillageRequests`) and migrate `config-service` off flat `GeoHierarchy`.
- **Q2 (Tax Profiles Ownership)** → **Option B**: Move `TaxProfiles` ownership fully to `015-finance-ledger-tax` (`finance-service`); `002-platform-config` owns strictly geo hierarchy, village requests, product categories, product units, postal lookup, and bulk config ingestion.
- **Q3 (All-India Postal Pincode Directory Strategy)** → **Option B**: Serve the 19,312-entry India postal pincode directory server-side via `/v1/config/postal/*` endpoints in `config-service` and remove the 2.2 MB static `app/public/india-pincodes-index.json` asset from the PWA bundle.

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Geographic Hierarchy & Village Geofence Management (Priority: P1)

As an authorized **Support** agent, I want to create, search, update, and safely deactivate geographic entities (country, state, district, hub, and village with 6-digit pincode, coordinates, and an optional custom GeoJSON polygon geofence), with changes propagating immediately to active **Gigs**, so rural routes and automatic arrival detection stay accurate.

**Why this priority**: Every user profile, **Route**, **Gig** stop, and order depends on an accurate, validated geographic hierarchy and reliable village geofences.

**Independent Test**: Online as Support on `360–430 px` and desktop viewports, add a village with a 6-digit pincode and valid coordinates, draw/upload a valid closed-ring GeoJSON polygon (confirm invalid/unclosed polygons are rejected), confirm an active Gig containing that stop receives the updated coordinates/polygon, attempt to deactivate a village referenced by an active Route/User/Gig (blocked `409`), and deactivate an unreferenced village with a mandatory reason and audit entry.

**Acceptance Scenarios**:

1. **Given** an authorized **Support** agent managing geographic records, **When** they create or update a village with country, state, district, village name, 6-digit pincode, latitude (`-90` to `90`), longitude (`-180` to `180`), and optional GeoJSON `Polygon`, **Then** the record saves directly to Cloud Firestore with an immutable audit entry capturing actor, before/after state, and timestamp.
2. **Given** a village configured with a custom GeoJSON polygon, **When** saved, **Then** the system validates that it is a closed ring (`first == last` coordinate) with at least 3 distinct vertices and valid `[lng, lat]` bounds, rejecting invalid geometry with a clear validation message.
3. **Given** an active village whose coordinates or geofence polygon are updated, **When** the save completes, **Then** active/upcoming **Gigs** referencing that village stop receive the updated location and geofence data immediately (and **Drivers** without a polygon continue falling back to the 500-meter radius check).
4. **Given** a Support agent attempting to deactivate a village referenced by active **Routes**, non-suspended **UserProfiles**, or active **Gigs**/**Orders**, **When** submitted, **Then** deactivation is blocked (`409`) listing the blocking reference types.
5. **Given** a Support agent deactivating an unreferenced village with a mandatory reason, **When** confirmed, **Then** the village is marked inactive (soft deactivation, never deleted), removed from active selectors, and recorded in `AuditLogEntries`.

---

### User Story 2 - Product Categories & Measurement Units Master Data (Priority: P1)

As an authorized **Support** agent, I want to manage platform-wide **Product Categories** (with default GST rate) and **Product Units** (weight, volume, or length with base conversion factor) directly in Cloud Firestore, while blocking deactivation of any category or unit currently referenced by active catalog items.

**Why this priority**: **Suppliers** rely on canonical categories and unit conversion factors to build **Pamphlets**, inventory, and accurate tax calculations across the platform.

**Independent Test**: Create a new Product Category (GST `0%–28%`) and Product Unit (`weight | volume | length`, positive finite conversion factor), verify they immediately appear in Supplier selectors (`activeOnly=true`), attempt to deactivate one referenced by an active Product (blocked `409`), and deactivate an unreferenced one with audit logging.

**Acceptance Scenarios**:

1. **Given** an authorized **Support** agent creating or editing a **Product Category**, **When** they supply a name and valid default GST rate (`0` to `28`), **Then** it persists directly to Cloud Firestore and writes an audit entry with before/after values.
2. **Given** an authorized **Support** agent creating or editing a **Product Unit**, **When** they supply a label, symbol, measurement type (`weight`, `volume`, or `length`), and positive finite conversion factor to base unit, **Then** it persists directly to Cloud Firestore (also exposing weight-in-kg equivalence for weight units) and logs an audit entry.
3. **Given** an attempt to deactivate a category or unit referenced by active/non-archived products, **When** submitted, **Then** the request is rejected (`409`).
4. **Given** an unauthenticated or non-Support user attempting to create, edit, or deactivate categories or units, **When** submitted, **Then** the request is rejected (`403`).

---

### User Story 3 - Read-Only Configuration Selectors Across Portals (Priority: P1)

As a **Buyer**, **Merchant**, **Driver**, **Supplier**, or prospective user, I want fast, read-only access to active villages, geographic hierarchy, product categories, and measurement units across onboarding, shopping, and catalog workflows, with cached read availability if my connection temporarily drops.

**Why this priority**: All operational portals consume master configuration data; read availability must stay resilient without exposing write paths to non-Support users.

**Independent Test**: Verify village pickers work on Buyer onboarding, public/buyer shopping filters, and Supplier route forms, and verify active category/unit pickers work on Supplier self-signup and catalog forms, returning only active items where `activeOnly=true` is requested.

**Acceptance Scenarios**:

1. **Given** any user selecting a village during onboarding (`001-identity-access`), shopping (`009-retail-orders`), or route creation (`006-routes-schedules`), **When** the selector loads, **Then** only active serviceable villages are offered (deactivated villages hidden from new selections).
2. **Given** a prospective or approved **Supplier** loading product categories or units (`001-identity-access`, `005-catalog-pamphlets`), **When** active-only filtering is requested, **Then** only active categories and units are returned.
3. **Given** a user whose network drops temporarily, **When** viewing previously loaded selectors, **Then** cached read values remain visible while any mutating Support action remains blocked with an online-required notice.

---

### User Story 4 - Village Addition Requests & Support Review Workflow (Priority: P2)

As a **Buyer**, **Merchant**, **Supplier**, or **Driver**, I want to request an unlisted village (name, pincode, district/state, optional coordinates) from my profile/onboarding flow, and as **Support**, I want to review, approve (creating the active village), or reject (with reason) pending village requests.

**Why this priority**: Rural expansion happens organically from field demand; structured requests prevent ad-hoc free-text village names from fragmenting routes and delivery discovery.

**Independent Test**: Submit a village request as a signed-in user (`status: pending_support_review`), confirm the requester sees only their own request, sign in as Support to approve one request (verifying the active village is created and audited) and reject another (requiring a reason and logging an audit entry).

**Acceptance Scenarios**:

1. **Given** an authenticated user whose village is missing from the selector, **When** they submit a village request with village name, 6-digit pincode, district, state, and optional landmark/coordinates, **Then** a `VillageRequest` record is created with status `pending_support_review`.
2. **Given** a non-Support user querying village requests, **When** results load, **Then** they can view only requests they submitted themselves (never other users' requests).
3. **Given** a Support agent approving a pending village request, **When** confirmed with verified coordinates/geofence, **Then** the request moves to `approved`, the corresponding active village is created via the server configuration flow, and an immutable audit entry is written.
4. **Given** a Support agent rejecting a pending village request with a mandatory reason, **When** confirmed, **Then** the request moves to `rejected` with reviewer/reason metadata and an audit entry is written.

---

### User Story 5 - Bulk Configuration Import (CSV / JSON) with All-or-Nothing Validation (Priority: P2)

As an authorized **Support** agent, I want to bulk-load master configuration records (`geo`, `categories`, `units`) and Support-assisted supplier configurations (`routes`, `dispatch schedules` for a selected `supplierId`) from CSV or JSON files with strict all-or-nothing validation so onboarding new districts or corridors is fast and error-free.

**Why this priority**: Manual row-by-row entry is slow and error-prone when launching a new district or onboarding a Supplier's corridor.

**Independent Test**: Upload a CSV containing quoted GeoJSON polygons (with embedded commas) and a JSON file with one deliberately invalid row; verify the entire batch fails with row-level error details and zero partial writes occur. Then fix the row and re-upload to verify all records persist with a single bulk audit summary and active-gig propagation for geo rows.

**Acceptance Scenarios**:

1. **Given** an authorized **Support** agent submitting a bulk CSV or JSON payload for `geo`, `categories`, `units`, or supplier-scoped `routes`/`schedules` (requiring a valid `supplierId`), **When** validation runs, **Then** every row is validated before any record is written—including proper RFC 4180 CSV parsing so quoted fields like GeoJSON polygons with commas are preserved intact.
2. **Given** a bulk batch with one or more invalid rows, **When** submitted, **Then** the entire batch is rejected (`422`) with exact row numbers and validation errors, and **zero** records are created or modified.
3. **Given** a fully valid bulk batch, **When** committed, **Then** all records persist directly to Cloud Firestore (atomically or with guaranteed rollback on write failure), active **Gigs** receive updated geo/geofence data for `geo` batches, and an immutable `BULK_CONFIG_IMPORT` audit entry captures scope, row counts, and actor.
4. **Given** a Support agent importing configuration using **sync/replace** mode, **When** records would be deactivated, **Then** the referenced-config deactivation guard (`409`) still applies and hard deletion of master records is forbidden.

---

### User Story 6 - Server-Side India Postal Directory Lookup (Priority: P2)

As an authorized **Support** agent, I want to search the official 19,312-entry Indian postal pincode directory via a server-side lookup so I can quickly pre-fill country, state, district, village/office, and 6-digit pincode without bundling a large static file into the mobile PWA.

**Why this priority**: Server-side postal lookup eliminates typo-ridden manual entry across 19,000+ Indian postal areas while keeping the mobile Web PWA bundle lean for rural networks.

**Independent Test**: Open Directory Lookup in Support Config, search by pincode, district, state, or office name (confirm calls hit the server endpoint and the 2.2 MB static JSON is absent from the PWA build), select an entry to pre-fill village creation, and verify the village saves through the backend API with audit logging.

**Acceptance Scenarios**:

1. **Given** a **Support** agent searching the server-side India postal directory by pincode, office/village name, division, region, or circle, **When** they select an entry to enable, **Then** country, state, district, village/office name, and 6-digit pincode pre-fill cleanly for review before saving through the backend.
2. **Given** a mobile user loading the Web PWA, **When** inspecting downloaded static assets, **Then** the 2.2 MB `india-pincodes-index.json` file is NOT bundled into the client app.

---

### Edge Cases

- **Invalid GeoJSON Geofence Polygon**: Unclosed rings, fewer than 3 distinct vertices, swapped `[lat, lng]` outside bounds, or malformed JSON strings MUST be rejected with a clear error message.
- **Referenced Config Guard at Scale**: Checking whether a village, category, or unit is referenced by active products, routes, users, gigs, or orders MUST NOT silently miss references due to fixed arbitrary caps (e.g., scanning only the first 500 records).
- **Partial Write Failure in Bulk Import**: If a transient persistence failure occurs mid-batch during a bulk config import, the system MUST avoid leaving half-applied master data without rollback/reconciliation telemetry.
- **Canonical Gig Status Alignment**: Geo propagation to active gigs MUST match the canonical gig lifecycle statuses defined in `007-gig-lifecycle` (not stale/legacy status names).
- **Pincode Validation Consistency**: Both client UI and backend MUST enforce valid 6-digit Indian pincode format (`^\d{6}$`) on Indian village records.
- **No Unauthenticated Mutations**: Public read endpoints (such as active hierarchy or plans read by public pages) MUST be restricted strictly to read-only HTTP methods (`GET`), never exposing unauthenticated writes.
- **Browser Direct Write Prohibition**: No client portal (including Support) may write directly to configuration collections bypassing backend validation, deactivation guards, propagation, or audit logging.

---

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 (Normalized Geographic Hierarchy Ownership)**: System MUST standardize on normalized collections (**`Countries`**, **`States`**, **`Districts`**, **`Hubs`**, **`Villages`**, **`VillageRequests`**) — retiring flat `GeoHierarchy` — providing Support-only CRUD and public/authenticated read-only selectors with mandatory 6-digit pincode validation, lat/lng bounds validation, and optional closed-ring GeoJSON `Polygon` geofences.
- **FR-002 (Live Geofence Propagation & Fallback)**: Saving a village's coordinates or GeoJSON polygon MUST immediately propagate updates to active/upcoming **Gigs** referencing that stop (matching `007-gig-lifecycle` canonical statuses). Villages without a polygon MUST continue using a 500-meter radius arrival fallback.
- **FR-003 (Product Categories & Measurement Units)**: System MUST support Support-only create/update/deactivate and read-only `activeOnly` listing for **Product Categories** (name, default GST rate `0–28%`, active flag) and **Product Units** (label, symbol, `weight | volume | length`, positive finite `conversionToBase`, active flag).
- **FR-004 (Referenced-Config Deactivation Guard)**: System MUST soft-deactivate (never hard-delete) config records with a mandatory audit reason, and MUST block deactivation (`409`) whenever referenced by active products (categories/units) or active routes, non-suspended users, or active gigs/orders (villages) across the **full** dataset (not truncated by arbitrary 500-doc limits).
- **FR-005 (Village Addition Requests)**: Authenticated users MUST be able to submit `VillageRequests` (`status: pending_support_review`) and read only their own requests; **Support** MUST be able to list, approve (creating the active village via server validation), or reject (with mandatory reason) pending requests.
- **FR-006 (Server-Side India Postal Pincode Directory)**: System MUST serve the 19,312-entry Indian postal hierarchy and pincode lookup server-side via `/v1/config/postal/*` endpoints (`circles`, `regions`, `divisions`, `pincodes` search), removing the 2.2 MB static `india-pincodes-index.json` asset from the Web PWA bundle.
- **FR-007 (All-or-Nothing Bulk Config Import)**: Support MUST be able to bulk-load CSV (proper RFC 4180 quoted-field parsing) or JSON payloads for `geo`, `categories`, `units`, and supplier-scoped `routes`/`schedules` (`supplierId` required). All rows MUST be validated before any write; any validation error rejects the entire batch (`422`) with zero partial writes.
- **FR-008 (Direct Firebase Persistence & No Interim SQLite)**: Per Constitution v2.2.0 Principle V, Cloud Firestore MUST be the sole system of record for all `002-platform-config` entities—with **zero interim local SQLite tables or residual outbox workers** in `config-service`. All Support configuration mutations MUST be strictly online-only with zero background mutation outbox.
- **FR-009 (Thin Client & Authoritative Backend Writes)**: All configuration writes (including single edits, village request approvals, directory enables, and bulk imports) MUST execute via `/v1` backend handlers enforcing live Support profile verification (no stale-token or empty-status-defaults-to-approved bypass).
- **FR-010 (Atomic Audit Logging with Real Before/After State)**: Every configuration create, update, deactivation, village-request decision, and bulk import MUST emit an immutable `AuditLogEntries` record (`003-audit-governance`) containing actor, real `before` snapshot (fetched prior to write, not hardcoded `{}`), `after` snapshot, reason, and correlation ID.
- **FR-011 (Mobile-Centric UI, Web PWA Scope & Canonical Terminology)**: All Support configuration, category/unit, village-request, and selector screens MUST follow mobile-first design (`360–430 px` baseline, `>= 44×44 px` touch targets, zero unintended horizontal overflow, stacked cards/sheets instead of dense multi-column desktop grids) for the **Web PWA only**.

### Key Entities

- **Country / State / District / Hub / Village** *(normalized collections)*: Hierarchical geography with unique IDs, names, 6-digit pincode (for Indian villages), `latitude`/`longitude`, optional closed-ring GeoJSON `Polygon` `geofencePolygon`, `active` flag, and audit timestamps.
- **VillageRequest**: User-submitted request for an unlisted village containing `requestedBy`, village name, pincode, district, state, optional coordinates/landmark, `status` (`pending_support_review | approved | rejected`), reviewer metadata, and rejection reason.
- **ProductCategory**: Master catalog category with `categoryId`, `name`, `defaultGstRate` (`0–28`), `active` flag, and timestamps.
- **ProductUnit**: Master measurement unit with `unitId`, `label`, `symbol`, `unitType` (`weight | volume | length`), `conversionToBase`, `weightKg` (for weight units), `active` flag, and timestamps.
- **BulkConfigBatch**: Transient validation/import record (or audit summary payload) capturing `configScope`, optional `supplierId`, input format (`csv | json`), total/accepted/rejected row counts, error details, and correlation ID.

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of configuration mutations (geo, village requests, categories, units, bulk imports) flow through `/v1` backend validation directly to Cloud Firestore with zero direct client Firestore writes and zero interim SQLite domain tables.
- **SC-002**: 100% of invalid GeoJSON polygons or out-of-range coordinates/GST rates/pincodes are rejected before persistence with actionable errors.
- **SC-003**: 0% of bulk config imports containing one or more invalid rows result in partial writes.
- **SC-004**: 100% of deactivation attempts on referenced categories, units, or villages return a conflict error (`409`) regardless of total collection size (not capped at 500 records).
- **SC-005**: 100% of active **Gigs** referencing a modified village receive updated coordinates and geofence polygons immediately upon save.
- **SC-006**: 100% of Support config, categories/units, and directory-lookup screens render with zero unintended horizontal overflow and `>= 44×44 px` touch targets on `360–430 px` viewports.

---

## Out of Scope

- **Subscription plans, tariffs, offers, discount codes, platform subscriptions, upgrade requests, and invoices** — owned exclusively by `014-subscriptions-billing` (even where currently co-located inside `config-service`).
- **Operational route/schedule lifecycle ownership** — owned by `006-routes-schedules` (bulk config import only acts as a validated Support ingestion trigger).
- **Commodity GST `TaxProfiles`, TDS configurations, and statutory tax filings** — owned exclusively by `015-finance-ledger-tax` (`finance-service`), per Q2 decision on 2026-12-28.
- **Merchant PUDO commission tiers & home-delivery toggles** — belong to commercial/order specs (`008`, `009`, `014`).
- **Native Android/iOS apps** — **Web PWA only** per Constitution v2.2.0.

---

## Assumptions

- **Single Source for Active Selectors**: All portals fetch active config lists exclusively from `002-platform-config` records (never hardcoding village lists or GST categories in UI components).
- **Upstream Alignment Notes *(Non-Normative Review Context)***: Current codebase inspection identified these gaps to resolve during `/speckit-plan` & implementation:
  1. `config-service` already uses `firebase-bridge` directly for domain data, but still initializes SQLite WAL + outbox worker on startup (residual violation of Constitution v2.2.0 Principle V).
  2. `SupportConfigPage` currently performs direct browser `setDoc`/`writeBatch` mutations (including destructive deletes in `"sync"` mode) and calls several unimplemented endpoints (`GET /v1/config/catalog`, `PUT /v1/config/villages/:id`, `POST/approve/reject` village requests).
  3. Split geo model exists today: `config-service` writes `GeoHierarchy` while `firestore.rules` and frontend portals read `Countries`/`States`/`Districts`/`Hubs`/`Villages`/`VillageRequests`.
  4. `handle_bulk_config` uses naive `split(',')` CSV parsing (breaks on GeoJSON commas) and sequential non-atomic writes.
  5. `propagate_geo_to_active_gigs` checks legacy gig statuses (`assigned|acknowledged|in_transit|created|started`) instead of canonical `007-gig-lifecycle` statuses; `check_config_not_referenced` is capped at 500 records.
  6. `write_audit_direct` runs best-effort post-write with hardcoded `before: {}`.
  7. Gateway exposes `/v1/config/catalog` without auth for all HTTP verbs (should be `GET`-only) and routes `/v1/tax-profiles` to `finance-service` (unimplemented there).
  8. `docs/operations/pincode_hierarchy_integration_guide.md` references DuckDB/Parquet `/v1/config/postal/*`, which does not exist; app currently bundles `app/public/india-pincodes-index.json` (2.2 MB).
  9. `SupportPlansPage` currently mixes `014` plans/tariffs with `002` `TaxProfiles`, and `config-service` still co-hosts `014` handlers (`GET/PUT /v1/config/plans`, `/v1/entitlements`, `/v1/subscriptions/upgrade-requests`).
  10. Additional verified drift (2026-12-30): `firestore.rules` still grants `allow write: if isSupport()` directly on `Countries`, `States`, `Districts`, `Hubs`, `Villages`, `SubscriptionPlans`, `PlanTariffs`, and `TaxProfiles` (bypassing backend validation and audit logging); `handle_upsert_category`/`handle_upsert_unit` default omitted `reason` to a generic string instead of requiring it.
