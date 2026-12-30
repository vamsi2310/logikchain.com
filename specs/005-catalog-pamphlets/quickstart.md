# Quickstart Validation: Catalog, Inventory & Pamphlets (`005-catalog-pamphlets`)

## Prerequisites
- `app/` dev server, `api-gateway`, `pamphlet-service` (`:4004`), `firebase-bridge` (`:4050`), Firestore & Storage emulators (or `dev` project), one approved **Supplier** account, one **Support** account, and active categories/units from `002-platform-config`.

## Validation Scenarios
1. **Inventory CRUD & Stock Floor**: As Supplier on a `360–430 px` viewport, create a SKU with image (`<= 10 MB`), dimensions, and handling flags → search/filter by category and `low_stock` → apply negative stock delta larger than current stock → confirm stock floors at `0`.
2. **Bulk Inventory Import & Replay**: Submit a mixed CSV/JSON batch (valid new SKU, same-supplier update, cross-supplier SKU, invalid row) → confirm valid rows commit, cross-supplier row rejects, CSV error report downloads, and replaying with the same `Idempotency-Key` returns the cached result without double-writes.
3. **Pamphlet Over-Allocation Guard**: Create a Pamphlet allocating `qty > warehouseStock` → confirm `422 OVER_ALLOCATION`. Fix quantities → confirm `published`, derived value/weight/volume match, and deactivation returns `409` once status is `dispatched`/`settled`/`completed`.
4. **Shared Pamphlet Preview**: Open `PamphletPreviewModal` from Supplier Pamphlets, Merchant Gigs, and Buyer Home → toggle `list`/`grid` views → verify Allocated/Ordered/Available totals and Escape / `44×44 px` close button.
5. **Idempotent Dispatch Deduction**: Invoke `POST /v1/pamphlets/:id/deduct` twice with the same `Idempotency-Key` → confirm stock drops once only and syncs to Firestore `Products`.
6. **Auth & Scope Checks**: Attempt `POST /v1/pamphlets` or `POST /v1/products/:sku/stock` without valid Supplier/Support session or targeting another Supplier's SKU → confirm `401`/`403` once guards are wired.
7. **Automated Checks**: `npm --prefix app run build`, `cargo check && cargo test` in `pamphlet-service`, and Playwright mobile E2E for Supplier Inventory/Pamphlets.
