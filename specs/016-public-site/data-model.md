# Data Model: Public Website & Marketing Shell (`016-public-site`)

`016-public-site` owns **zero** Firestore collections; it consumes read-only projections from other domains.

## `PublicAggregateStats` (Gateway In-Memory Cache, 60s TTL)
- `suppliersCount: number` *(fallback display: `"Growing"` when `0`)*
- `districtsServedCount: number` *(fallback display: `"Launching soon"` when `0`)*
- `merchantsCount: number` *(fallback display: `"Growing"` when `0`)*
- `ordersServedCount: number` *(fallback display: `"Launching soon"` when `0`)*
- `updatedAt: string` *(ISO 8601 timestamp)*

## `ServiceCatalogEntry` (`app/src/api/microservices.ts` Fallback Metadata)
- `id`, `name`, `port`, `purpose`, `persistence` *(target fix: mark `social-connect-service` & `config-service` as `Firestore Direct`, not `SQLite WAL`)*, `syncV2` badges (`Sync v2`, `Delete Sync`, `Startup Hydrate`, `Reconcile`).

## External Read-Only Projections
- `SubscriptionPlan[]` — owned by `014-subscriptions-billing`.
