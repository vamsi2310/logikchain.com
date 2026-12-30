# Feature Specification: Catalog, Inventory & Pamphlets

**Feature Directory**: `005-catalog-pamphlets`
**Created**: 2026-12-28
**Last Refreshed**: 2026-12-30
**Status**: Draft — Reverse-Engineered Baseline (Ready for Clarify)
**Layer**: Layer 2 — Supply, Logistics & Commerce
**Constitution Baseline**: v2.2.0 (Web PWA Only, Mobile-Centric, Direct Firebase Persistence)

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: Supplier product catalog (`Products`), bulk inventory import batches (`BulkImportBatches`), digital **Pamphlets** (`Pamphlets`) with per-SKU stock allocations, product image upload rules, and SKU handling/pricing attributes
- **Backend Service**: `pamphlet-service` (`:4004`)
- **Affected Portals**: Supplier (full catalog, bulk import, and pamphlet management), Support (inventory creation, deactivation, and entity search), Merchant & Buyer (read-only pamphlet preview and live availability)
- **Dependencies**: `001-identity-access` (Supplier/Support identity & scope), `002-platform-config` (active `ProductCategories` & `ProductUnits`), `003-audit-governance` (append-only `AuditLogEntries`)
- **Migrates From / Legacy Context**: Catalog/pamphlet parts of `specs/_archive/002-support-agent-portal` & `specs/_archive/003-supplier-portal`, `_archive/work-management/EPIC-04-PAMPHLET-INVENTORY.md`

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Supplier Product Inventory Management (Priority: P1)

As an approved **Supplier**, I want to create, search, filter, edit, adjust stock for, and deactivate my product SKUs (including pack size, unit, retail/wholesale/MRP pricing, physical dimensions, handling flags, and product image) so my rural catalog stays accurate for **Pamphlets** and orders.

**Why this priority**: Every **Pamphlet**, **Gig**, wholesale order, and retail order depends on accurate Supplier SKUs, prices, and warehouse stock quantities.

**Independent Test**: On a `360–430 px` mobile viewport, create a product SKU with name, category, pack size/unit (loaded from `002-platform-config`), retail and wholesale prices, stock quantity, dimensions, handling flags (perishable, refrigeration, fragile, served hot), and an optional image. Search and filter by category and stock/handling state, edit the SKU, adjust stock upward/downward (confirming stock never drops below zero), and verify the updated values appear immediately.

**Acceptance Scenarios**:

1. **Given** an approved **Supplier** in the Inventory workspace, **When** they create a product SKU with a valid supplier scope, name, category, pack size, unit, pricing, stock count, physical dimensions, handling flags, and optional image, **Then** the SKU is saved with status `active` and appears in their inventory list.
2. **Given** an existing **Supplier** SKU, **When** the Supplier edits its details, renames its SKU identifier (when not colliding with another SKU), or applies a stock delta or absolute stock count, **Then** the updated SKU persists and stock never falls below zero.
3. **Given** a **Supplier** browsing their catalog, **When** they search by name, SKU code, HSN, category, or unit, or filter by category or stock/handling state (`in_stock`, `low_stock` 1–10 units, `out_of_stock`, `perishable`, `fragile`, `hot`), **Then** matching SKU cards display accurately.
4. **Given** a **Supplier** uploading a product photo, **When** the file is an accepted image format within the 10 MB size limit, **Then** it is stored under the Supplier's product storage prefix and linked to the SKU.
5. **Given** an authorized **Support** agent creating a product SKU for a Supplier or deactivating a SKU with a mandatory reason, **When** submitted, **Then** creation records an immutable `AuditLogEntries` event and deactivation sets status to `inactive` (never hard-deleting historical items).

---

### User Story 2 - Bulk Inventory Import with Row-Level Error Reporting (Priority: P1)

As an approved **Supplier**, I want to bulk-upload or update multiple product SKUs via CSV or JSON with partial-commit support and a downloadable error report, so I can onboard large seasonal catalogs quickly without fixing every row offline first.

**Why this priority**: Rural Suppliers manage dozens to hundreds of SKUs; manual one-by-one entry slows onboarding.

**Independent Test**: Paste a mixed CSV/JSON batch containing valid new SKUs, an existing SKU owned by the same Supplier, a SKU owned by a different Supplier, and an invalid row. Submit the batch, confirm valid rows commit, cross-supplier overwrites and invalid rows are rejected with row-level reasons, and download the CSV error report. Replay the request with the same idempotency key and confirm the cached batch result returns without duplicating writes.

**Acceptance Scenarios**:

1. **Given** an approved **Supplier** submitting a CSV or JSON bulk inventory batch, **When** processed, **Then** valid rows belonging to that Supplier are created or updated as `active`, invalid rows are skipped with row-level errors, and an immutable `BULK_INVENTORY_UPSERT` audit entry is recorded.
2. **Given** a bulk batch attempting to overwrite a SKU owned by a different **Supplier**, **When** validated, **Then** that row is rejected without altering the other Supplier's product.
3. **Given** one or more failed rows in a bulk batch, **When** processing completes, **Then** the Supplier can download a CSV error report (`bulk-inventory-errors-{batchId}.csv`) to correct and re-upload failed items.
4. **Given** a retried bulk request carrying the same idempotency key, **When** resubmitted, **Then** the stored batch result is returned without re-applying mutations.

---

### User Story 3 - Pamphlet Creation, SKU Allocation & Over-Allocation Guard (Priority: P1)

As an approved **Supplier**, I want to compose **Pamphlets** by selecting SKUs from my warehouse inventory and allocating quantities to each SKU—seeing live totals for value, weight, and volume—while being blocked from allocating more stock than I have available.

**Why this priority**: **Pamphlets** are the sole catalog unit attached to a **Gig**; over-allocating stock causes unfulfillable Buyer and Merchant orders.

**Independent Test**: Open Pamphlets, create a Pamphlet with title, description, and selected SKUs with allocated quantities. Attempt to allocate more than a SKU's warehouse stock and confirm rejection (`OVER_ALLOCATION`). Adjust to valid quantities, confirm total value (₹), total weight (kg), and total volume (L) compute cleanly, edit the Pamphlet, and confirm deactivation requires a mandatory reason and is blocked once dispatched/settled/completed.

**Acceptance Scenarios**:

1. **Given** an approved **Supplier** creating a **Pamphlet**, **When** they supply a title, content, language (default Telugu `te`), and SKU allocations with positive quantities within each SKU's available warehouse stock, **Then** the Pamphlet is saved as `published` with live totals for value (₹), weight (kg), and volume (L) derived from SKU dimensions.
2. **Given** a Pamphlet allocation exceeding a SKU's current warehouse stock (or referencing a SKU with zero/unavailable stock), **When** submitted on creation, **Then** the system rejects the Pamphlet (`OVER_ALLOCATION`) without persisting partial allocations.
3. **Given** a **Supplier** searching or filtering Pamphlets by ID, title, content, SKU, item presence (`with_items`, `empty`), or handling flag (`perishable`, `fragile`), **When** applied, **Then** matching Pamphlet cards display accurately.
4. **Given** an attempt to deactivate a **Pamphlet** with a mandatory reason, **When** its status is `published`, **Then** it transitions to `cancelled`; **When** its status is `dispatched`, `settled`, or `completed`, **Then** deactivation is blocked (`409`).

---

### User Story 4 - Shared Read-Only Pamphlet Preview & Live Availability (Priority: P2)

As a **Supplier**, **Merchant**, or **Buyer**, I want to open a clean, mobile-friendly **Pamphlet** preview showing each item's photo, pricing, allocated quantity, ordered quantity, and remaining availability (in list or grid layout), so I can verify catalog availability before committing an order or dispatch.

**Why this priority**: Shared preview clarity across roles eliminates mismatches between what a Supplier packed, what a Merchant stocks, and what a Buyer sees.

**Independent Test**: Open a **Pamphlet** preview from Supplier Pamphlets, Merchant Gigs, and Buyer Home on a `360–430 px` viewport. Toggle between `list` and `grid` views, verify totals (Allocated / Ordered / Available units), MRP strikethrough, `N left` / sold-out badges, and confirm Escape or the `44×44 px` close button dismisses the modal.

**Acceptance Scenarios**:

1. **Given** a **Supplier**, **Merchant**, or **Buyer** viewing a Pamphlet preview, **When** it opens, **Then** it displays Allocated, Ordered, and Available totals along with SKU details (name, unit, price, optional strikethrough MRP, handling badges, and sold-out or `N left` status).
2. **Given** a user inspecting a Pamphlet attached to a **Gig**, **When** live order counts are available (`008-wholesale-orders`, `009-retail-orders`), **Then** remaining available quantities reflect ordered units subtracted from allocated units.
3. **Given** a user switching layout or dismissing the modal, **When** toggling between list and grid views or pressing Escape / tapping the close button, **Then** the view updates smoothly with `>= 44×44 px` touch controls.

---

### User Story 5 - Idempotent Stock Deduction on Gig Dispatch (Priority: P2)

As the **Gig** dispatch workflow (`007-gig-lifecycle`), I want to deduct allocated **Pamphlet** SKU quantities from the Supplier's warehouse stock idempotently when a **Gig** clears its pre-departure gate, so repeated dispatch retries never double-deduct inventory.

**Why this priority**: Accurate warehouse stock prevents overselling across concurrent **Gigs**.

**Independent Test**: Dispatch a Pamphlet deduction with an idempotency key, verify warehouse stock drops by the requested quantity (floored at zero), retry with the same key and verify stock is not deducted a second time.

**Acceptance Scenarios**:

1. **Given** a dispatch deduction request carrying an idempotency key and SKU quantities, **When** processed the first time, **Then** each SKU's warehouse stock decreases by the specified quantity (clamped at minimum `0`) and the deduction result is cached under that key.
2. **Given** a retried deduction request with the same idempotency key, **When** received, **Then** the cached result is returned with zero additional stock reduction.

---

### Edge Cases

- **Missing Wholesale Price Default**: Where a SKU's wholesale price is omitted during entry/creation, UI and Support creation default wholesale price to `92%` of retail price (`round(price * 0.92)`), and MRP defaults to retail price on Support creation.
- **Image Size & Format Constraints**: Product images are capped at **10 MB**; UI file pickers accept JPEG, PNG, WebP, and GIF.
- **List Caps**: Current catalog listings cap Pamphlets at `50` records and Products at `200` records (ordered by most recently updated).
- **Volume Calculation Fallbacks**: Pamphlet total volume converts SKU dimensions (`mm`, `cm`, `in`, `ft`, `m`) into cubic centimeters divided by `1,000` (liters), falling back to explicit item volume when dimensions are absent.
- **Dimension & Handling Defaults**: Default language is `te`, default unit is `kg`, default dimension unit is `cm`, default `unitWeightKg` and `unitValue` are `1.0`, and default `minOrderQty` is `1`.
- **Renaming a SKU Identifier**: Renaming an existing SKU's identifier fails with a conflict (`409`) if the target SKU identifier already exists.
- **Deactivation Reason Required**: Deactivating either an inventory SKU or a Pamphlet without a non-empty reason is rejected.
- **Support Entity Search**: Authorized **Support** agents can search products and pamphlets through unified entity search views without modifying Supplier data outside audited actions.

---

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 (Supplier Product Catalog CRUD & Search)**: System MUST allow creating, listing (up to 200), searching, filtering (by category, stock level, handling flags), updating (including non-colliding SKU rename), and soft-deactivating (`active` → `inactive` with mandatory reason) product SKUs scoped to a Supplier, capturing name, category, unit, pack size, retail/wholesale/MRP prices, warehouse stock, minimum order quantity, weight, dimensions (`L × W × H` + unit), handling flags (perishable, refrigeration, fragile, served hot), and optional image URL.
- **FR-002 (Stock Adjustments & Non-Negative Floor)**: System MUST support both additive (`delta`) and absolute stock adjustments, clamping warehouse stock at a minimum of `0`.
- **FR-003 (Bulk Inventory Import & Error Reporting)**: Approved **Suppliers** MUST be able to bulk-upsert SKUs via CSV or JSON with partial-commit semantics, cross-supplier overwrite rejection, idempotency-key replay protection, an immutable `BULK_INVENTORY_UPSERT` audit entry, and a downloadable CSV error report for failed rows.
- **FR-004 (Pamphlet Publishing & Allocation Validation)**: System MUST allow creating, listing (up to 50), searching, filtering, updating, and soft-deactivating (`published` → `cancelled` with mandatory reason, blocked `409` if `dispatched`, `settled`, or `completed`) **Pamphlets** containing SKU allocations, language (default `te`), title, content, and optional audio URL. Creation MUST reject allocations with non-positive quantities or quantities exceeding available warehouse stock (`OVER_ALLOCATION`).
- **FR-005 (Derived Pamphlet Totals)**: Pamphlet views MUST compute total value (₹), total weight (kg), and total volume (L) from allocated SKUs and their physical dimensions/units.
- **FR-006 (Idempotent Dispatch Stock Deduction)**: System MUST deduct allocated SKU quantities from warehouse stock on **Gig** dispatch using idempotency-key protection so retried requests never double-deduct stock.
- **FR-007 (Shared Pamphlet Preview & Live Availability)**: **Suppliers**, **Merchants**, and **Buyers** MUST be able to preview a Pamphlet in a shared modal supporting list and grid layouts, allocated/ordered/available counts, strikethrough MRP, handling badges, and sold-out / remaining-stock indicators.
- **FR-008 (Product Image Upload Boundary)**: Product images MUST enforce a 10 MB size cap and image MIME validation, stored under Supplier-scoped storage prefixes.
- **FR-009 (Audit & Master-Config Integration)**: Catalog categories and units MUST load dynamically from `002-platform-config` (`ProductCategories`, `ProductUnits`). Support inventory creation and Supplier bulk imports MUST emit immutable `AuditLogEntries` records (`003-audit-governance`).
- **FR-010 (Mobile-Centric UI & Web PWA Scope)**: Inventory, Pamphlet composer, bulk import, and shared preview screens MUST be mobile-first (`360–430 px` baseline, `>= 44×44 px` touch targets, zero unintended horizontal overflow) for the **Web PWA only**.

### Key Entities

- **Product** (`Products`): Supplier-owned SKU containing `skuId`/`skuCode`, `supplierId`, `name`, `category`, `unit`, `unitValue`, `unitType`, `retailInr`, `wholesaleInr`, `mrpInr`, `warehouseStock`, `minOrderQty`, `unitWeightKg`, physical `dimensions` (`length`, `width`, `height`, `unit`), handling flags (`isPerishable`, `needsRefrigeration`, `isFragile`, `needsServedHot`), `imageUrl`, `status` (`active | inactive`), and timestamps.
- **Pamphlet** (`Pamphlets`): Supplier-owned digital catalog sheet containing `pamphletId`, `supplierId`, `title`, `content`, `language`, optional `audioUrl`/`villageId`, `status` (`published | cancelled | dispatched | settled | completed`), `skuAllocations` (list of SKU + allocated quantity), and timestamps.
- **BulkImportBatch** (`BulkImportBatches` — currently internal): Tracks bulk inventory and idempotent deduction replays via `batchId`, `idempotencyKey`, `supplierId`, cached result payload, and `createdAt`.

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Approved **Suppliers** can create a product SKU or publish a **Pamphlet** in under 2 minutes on a `360–430 px` mobile viewport.
- **SC-002**: 100% of Pamphlet creation requests allocating more than available warehouse stock are rejected before persistence.
- **SC-003**: 0 duplicate stock deductions or duplicate bulk import writes occur when a request is retried with the same idempotency key.
- **SC-004**: 100% of bulk import rows targeting a SKU owned by another **Supplier** are rejected without modifying the other Supplier's catalog.
- **SC-005**: 100% of inventory, pamphlet, and preview screens render with zero unintended horizontal overflow and `>= 44×44 px` touch targets on `360–430 px` viewports.

---

## Out of Scope

- Master **Product Categories**, **Product Units**, and default GST rates — owned by `002-platform-config`.
- **Routes**, **Dispatch Schedules**, and **Gigs** that reference a Pamphlet — owned by `006-routes-schedules` and `007-gig-lifecycle`.
- Order-time pricing/tax calculation and cart checkout — owned by `008-wholesale-orders` and `009-retail-orders`.
- Native Android/iOS apps — **Web PWA only** per Constitution v2.2.0.

---

## Assumptions

- **Config Fallback**: UI retains minimal hardcoded fallback category/unit options only when config APIs are temporarily unreachable during offline reads.
- **Upstream Alignment Notes *(Non-Normative Review Context)***: Current codebase inspection identified these gaps to resolve during `/speckit-clarify`, `/speckit-plan`, and implementation:
  1. **Missing auth & scope guards**: `POST/PATCH/deactivate/deduct` on pamphlets, `POST/PATCH/stock` on products, and `POST /v1/inventory/:sku_id/deactivate` lack `require_supplier_session` / `require_support_session` / `ensure_supplier_scope`.
  2. **Constitution V persistence violation**: `pamphlet-service` stores domain data in SQLite WAL + outbox (including Support endpoints `POST /v1/inventory` and `/deactivate`) rather than direct Cloud Firestore writes for Support actions.
  3. **Outbox sync defects**: `POST /v1/inventory` omits a `Products` outbox event (emits only `AuditLogEntries`), and `POST /v1/pamphlets/:id/deduct` deducts SQLite stock without emitting a `Products` outbox event.
  4. **Over-allocation & rename integrity**: `PATCH /v1/pamphlets/:id` skips stock allocation validation; `validate_pamphlet_items` reports unknown SKUs as `OVER_ALLOCATION` (stock `0`) without checking SKU supplier ownership; renaming `sku_id` via `PATCH /v1/products/:sku_id` does not update existing `pamphlets.sku_allocations_json`.
  5. **Dropped fields & type drift**: `hsnCode` and `gstRate` are not persisted on SQLite `products`; `gigId` and `sealCode` are not persisted on SQLite `pamphlets`; `bulk_import_batches` lacks a `UNIQUE (idempotency_key, supplier_id)` constraint and shares storage with `deduct_` keys; `app/src/types/domain.ts` `Product`/`Pamphlet` types diverge from actual API payloads.
  6. **Missing deactivate UI & low-stock drift**: Backend deactivate endpoints exist for inventory and pamphlets, but no UI button or client wrapper calls them; dashboard low-stock threshold is `<= 5` while Inventory filter uses `1–10`.
  7. **Direct client reads & storage bypass**: `SupplierPages.tsx` merges direct Firestore reads for `Products`/`Pamphlets` with REST responses; `storage.rules` currently allows any authenticated user to write under `/products/{supplierId}/...` (documented further in `018-runtime-infra-security`).
