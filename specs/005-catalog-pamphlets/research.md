# Research: Catalog, Inventory & Pamphlets (`005-catalog-pamphlets`)

## Decision 1: Keep Catalog, Bulk Import & Pamphlet Allocations in `pamphlet-service`
- **Decision**: Retain `Products`, `Pamphlets`, and `BulkImportBatches` ownership inside `pamphlet-service` (`:4004`), consuming dynamic category/unit selectors from `002-platform-config`.
- **Rationale**: Matches deployed gateway routes (`/v1/pamphlets`, `/v1/products`, `/v1/inventory`, `/v1/suppliers/:supplierId/inventory`) and keeps stock allocation/deduction tightly coupled to the warehouse catalog.
- **Alternatives considered**: Folding products into `orders-service` (rejected — couples catalog lifecycle to fulfillment).

## Decision 2: Direct Firestore Writes for Support Actions & Reliable Outbox for Dispatch
- **Decision**: Migrate Support-initiated endpoints (`POST /v1/inventory`, `POST /v1/inventory/:sku_id/deactivate`, `POST /v1/pamphlets/:pamphlet_id/deactivate`) to write directly to Cloud Firestore via `firebase-bridge`, and fix missing `Products` outbox writes on `POST /v1/pamphlets/:id/deduct`.
- **Rationale**: Eliminates Constitution v2.2.0 Principle V violations (Support online-only directly against Firebase) and prevents silent stock drift between SQLite and Firestore.
- **Alternatives considered**: Retaining SQLite-only writes on `/deduct` (rejected — Firestore shows stale warehouse stock).

## Decision 3: Enforce Allocation & Ownership Validation on Both Create and Patch
- **Decision**: Share `validate_pamphlet_items` across `POST /v1/pamphlets` and `PATCH /v1/pamphlets/:id`, verifying each SKU exists (`404 SKU_NOT_FOUND`), belongs to the caller's `supplierId` (`403`), and has `allocatedQty <= warehouseStock` (`422 OVER_ALLOCATION`).
- **Rationale**: Prevents bypassing stock checks via `PATCH` and eliminates the misleading `OVER_ALLOCATION` error for unknown SKUs.
- **Alternatives considered**: Client-side validation only (rejected — violates Principle II).

## Decision 4: Prevent Orphaned Pamphlet References on SKU Rename
- **Decision**: Either disallow renaming `sku_id` once referenced by any active `Pamphlet`, or atomically update `pamphlets.sku_allocations_json` in the same transaction.
- **Rationale**: Current `PATCH /v1/products/:sku_id` emits DELETE + UPSERT on `Products` without updating referencing `Pamphlets`.
- **Alternatives considered**: Leaving references stale (rejected — breaks dispatch deduction).

## Decision 5: Unify Low-Stock Threshold & Separate Deduction Idempotency
- **Decision**: Align Dashboard and Inventory filter low-stock threshold (recommended: `1..=10`), and add a `UNIQUE (idempotency_key, supplier_id)` constraint on `bulk_import_batches` (or separate `deduct_idempotency` table).
- **Rationale**: Eliminates conflicting UI numbers (`<= 5` vs `1–10`) and prevents cross-purpose key collisions.
