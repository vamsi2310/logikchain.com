# API Contract: Catalog, Inventory & Pamphlets (`005-catalog-pamphlets`)

All endpoints route through `/v1/**` on API Gateway to `pamphlet-service` (`:4004`). Auth/scope guards marked **Target** reflect verified gaps noted in `plan.md`.

## Product & Inventory Endpoints

| Method | Path | Role / Guard | Key Rules & Status |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/products` *(alias: `/products`)* | Authenticated (if `supplier`: own `supplierId` only; others: optional `?supplierId=`) | `LIMIT 200`, ordered by `updated_at DESC`. |
| `POST` | `/v1/products` *(alias: `/products`)* | **Target**: `require_supplier_session` + `ensure_supplier_scope` *(currently unguarded)* | Requires `supplierId`, `unitWeightKg >= 0`, `unitValue > 0`; upserts `Products` + outbox flush. |
| `PATCH` | `/v1/products/:sku_id` *(alias: `/v1/inventory/:sku_id`)* | **Target**: `require_supplier_session` + `ensure_supplier_scope` *(currently unguarded)* | Updates SKU fields; allows non-colliding `newSkuId` rename (`409` on collision; target: update referencing `Pamphlets`). |
| `POST` | `/v1/products/:sku_id/stock` | **Target**: `require_supplier_session` + `ensure_supplier_scope` *(currently unguarded)* | Additive `delta` or absolute `warehouseStock`/`quantity`; clamped `>= 0`; emits `STOCK_ADJUST` outbox. |
| `POST` | `/v1/inventory` | `require_support_session` | Requires `supplierId, skuCode, name, unit, basePriceInr >= 0, stockQty >= 0`. Target: write directly to Firestore + `Products` doc + `CREATE_INVENTORY_ITEM` audit. |
| `POST` | `/v1/inventory/:sku_id/deactivate` | **Target**: `require_support_session` *(currently unguarded)* | Mandatory `reason`; `404` if missing; soft-deactivates to `inactive` (target: direct Firestore + audit). |
| `POST` | `/v1/suppliers/:supplier_id/inventory/bulk` | `require_supplier_session` + `ensure_supplier_scope` | Partial commit CSV/JSON; rejects cross-supplier SKU overwrite; `Idempotency-Key` replay; emits `BULK_INVENTORY_UPSERT` audit. |

## Pamphlet Endpoints

| Method | Path | Role / Guard | Key Rules & Status |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/pamphlets` *(aliases: `/pamphlets`, `/v1/pamphlets/feed`)* | Authenticated (if `supplier`: own `supplierId` only; others: optional `?supplierId=`) | `LIMIT 50`. |
| `POST` | `/v1/pamphlets` *(alias: `/pamphlets`)* | **Target**: `require_supplier_session` + `ensure_supplier_scope` *(currently unguarded)* | Validates each item has positive `allocatedQty <= warehouseStock` (`422 OVER_ALLOCATION`); upserts `Pamphlets` as `published`. |
| `PATCH` | `/v1/pamphlets/:pamphlet_id` | **Target**: `require_supplier_session` + `ensure_supplier_scope` *(currently unguarded)* | Target: run shared `validate_pamphlet_items` allocation & ownership checks before save. |
| `POST` | `/v1/pamphlets/:pamphlet_id/deactivate` | **Target**: `require_support_session` *(currently unguarded)* | Mandatory `reason`; `409` if `dispatched \| settled \| completed`; sets `cancelled`. |
| `POST` | `/v1/pamphlets/:pamphlet_id/deduct` | Internal (`gigs-service`) / `require_supplier_session` *(currently unguarded)* | `Idempotency-Key` replay protection; decrements `warehouseStock` floored at `0`. Target: emit `Products` outbox event. |

## Support Entity Search (Gateway)
- `GET /v1/support/entities/inventory` → proxies to `GET /v1/products`
- `GET /v1/support/entities/pamphlets` → proxies to `GET /v1/pamphlets`

## Sync Endpoints (Internal)
- `GET /health`, `GET /sync/status`, `POST /sync/trigger`, `POST /internal/sync-inbound`, `POST /internal/reconcile`
