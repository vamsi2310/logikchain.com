# Data Model: Catalog, Inventory & Pamphlets (`005-catalog-pamphlets`)

Authoritative cloud collection schema in **Cloud Firestore** (currently mirrored from `pamphlet.db` SQLite WAL via `OutboxWorker` + Sync Contract v2; Support paths moving to direct Firestore writes).

## `Products/{skuId}`
- `skuId: string` *(PK; aliased as `skuCode` / `sku_id` in API responses)*
- `supplierId: string` *(owning Supplier org ID)*
- `name: string`
- `category: string` *(default `"Grains & Pulses"`; selected from `002-platform-config`)*
- `unit: string` *(default `"kg"`; selected from `002-platform-config`)*
- `unitValue: number` *(default `1.0`, `> 0`)*, `unitType: "weight" | "volume" | "length"` *(default `"weight"`)*
- `retailInr: number` *(aliased `priceInr`)*, `wholesaleInr: number` *(UI/Support default `round(retailInr * 0.92)`)*, `mrpInr: number`
- `warehouseStock: number` *(integer `>= 0`; aliased `availableQty`)*
- `minOrderQty: number` *(default `1`)*, `unitWeightKg: number` *(default `1.0`, `>= 0`)*
- `dimensions?: { length: number; width: number; height: number; unit: "mm" | "cm" | "in" | "ft" | "m" }` *(default unit `"cm"`)*
- `isPerishable: boolean`, `needsRefrigeration: boolean`, `isFragile: boolean`, `needsServedHot: boolean`
- `hsnCode?: string`, `gstRate?: number` *(currently dropped by SQLite; target persisted)*
- `imageUrl?: string` *(Cloud Storage under `/products/{supplierId}/...`, `<= 10 MB`)*
- `status: "active" | "inactive"` *(default `"active"`)*, `deactivatedReason?: string`
- `createdAt: Timestamp`, `updatedAt: Timestamp`

## `Pamphlets/{pamphletId}`
- `pamphletId: string` *(PK; aliased `id`)*
- `supplierId: string`
- `title: string`, `content: string`, `language: string` *(default `"te"`)*
- `audioUrl?: string`, `villageId?: string`
- `gigId?: string`, `sealCode?: string` *(currently echoed only; target persisted if needed)*
- `status: "published" | "cancelled" | "dispatched" | "settled" | "completed"` *(default `"published"`; deactivation blocked `409` in `dispatched | settled | completed`)*
- `skuAllocations: Array<{ skuId: string; skuCode?: string; name?: string; unit?: string; allocatedQty: number; unitPriceInr?: number; mrpInr?: number; unitWeightKg?: number; dimensions?: object }>` *(aliased `items`)*
- `deactivatedReason?: string`
- `createdAt: Timestamp`, `updatedAt: Timestamp`

## `BulkImportBatches/{batchId}` *(currently SQLite-only)*
- `batchId: string` *(PK)*
- `idempotencyKey: string` *(target: `UNIQUE (idempotencyKey, supplierId)`)*
- `supplierId: string`
- `responseJson: object` *(cached summary & per-row error report)*
- `createdAt: Timestamp`

## Derived UI Metrics (Not Persisted)
- **Pamphlet Totals**: `totalValueInr`, `totalWeightKg`, `totalVolumeL` (dimensions converted to `cm³ / 1000`, fallback `unitVolumeL`).
- **Live Availability**: `availableQty = allocatedQty - orderedQty` (joined with `008`/`009` `stock-summary`).

## Security Rules Target (`firestore.rules` / `storage.rules`)
- `Products` / `Pamphlets`: `allow read: if signedIn(); allow write: if false;` (backend-only via `/v1`).
- Storage `/products/{supplierId}/**`: `allow read: if signedIn(); allow write: if isSupplierOwner(supplierId) || isSupport();` with image MIME validation (`<= 10 MB`, no `application/octet-stream`).
