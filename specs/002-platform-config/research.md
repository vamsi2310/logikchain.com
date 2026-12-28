# Research: Platform Configuration & Geo-Hierarchy (`002-platform-config`)

## Decision 1: Normalized Geo Collections (Retire Flat `GeoHierarchy`)
- **Decision**: Standardize on normalized Cloud Firestore collections: **`Countries`**, **`States`**, **`Districts`**, **`Hubs`**, **`Villages`** (including `geofencePolygon`), and **`VillageRequests`**. Run a migration copying existing `GeoHierarchy` entries into normalized records, then retire `GeoHierarchy`.
- **Rationale**: User decision Q1 = Option A; matches existing `firestore.rules`, `app/src/data/collections.ts`, `SupportConfigPage`, and read-only selectors across Auth/Buyer/Supplier.
- **Alternatives considered**: Unified flat `GeoHierarchy` (rejected — requires rewriting rules and all frontend portals).

## Decision 2: Move `TaxProfiles` Ownership to `015-finance-ledger-tax`
- **Decision**: `TaxProfiles` (versioned commodity GST slabs / HSN prefixes) belong strictly to `015-finance-ledger-tax` (`finance-service`, `/v1/tax-profiles`). `002-platform-config` owns geo hierarchy, village requests, product categories (with simple default GST rate hint), product units, postal lookup, and bulk config import.
- **Rationale**: User decision Q2 = Option B; aligns with gateway already routing `/v1/tax-profiles` to `finance-service` and keeps tax logic consolidated in Layer 3 finance.
- **Alternatives considered**: Keeping `TaxProfiles` in `config-service` (rejected).

## Decision 3: Server-Side Postal Directory (`/v1/config/postal/*`)
- **Decision**: Serve the 19,312-entry Indian postal directory from `config-service` (loaded into memory at startup from the compressed/structured dataset or Parquet/JSON asset in container image, not inside `app/public/`) via `/v1/config/postal/{circles,regions,divisions,pincodes}` endpoints. Delete `app/public/india-pincodes-index.json` (2.2 MB) from the Web PWA bundle.
- **Rationale**: User decision Q3 = Option B; removes 2.2 MB from rural mobile PWA downloads and matches `docs/operations/pincode_hierarchy_integration_guide.md`.
- **Alternatives considered**: Keeping the 2.2 MB static JSON in `app/public/` (rejected — wastes mobile bandwidth).

## Decision 4: Remove Residual SQLite & Direct Client Writes
- **Decision**: Strip SQLite initialization (`init_sqlite_pool`, `ensure_outbox_schema`) and `OutboxWorker` from `config-service`. Remove all browser `setDoc`/`writeBatch` calls from `SupportConfigPage` and tighten `firestore.rules` to `allow write: if false` on config collections (backend-only).
- **Rationale**: Satisfies Constitution v2.2.0 Principles II & V (zero interim SQLite tables, thin clients, authoritative server validation + audit).

## Decision 5: RFC 4180 CSV + All-or-Nothing Bulk Import & Full Ref-Check Pagination
- **Decision**: Replace naive `split(',')` with a real RFC 4180 CSV parser so quoted GeoJSON polygons survive intact. Validate 100% of rows up front (`422` on any error), write via batched/rollback-safe bridge calls, and paginate Firestore queries beyond the 500-doc `firebase-bridge` cap for referenced-config deactivation checks (`409`). Align active-gig propagation statuses with `007-gig-lifecycle` canonical enum (`draft | scheduled | running | completed | suspended`).
- **Rationale**: Fixes real data-corruption and scalability defects found in `config-service/src/main.rs`.
