# API Contract: Platform Configuration & Geo-Hierarchy (`002-platform-config`)

All endpoints route through `/v1/**` on API Gateway. Support mutations require live `role == "support"` + `status == "approved"`, `idempotencyKey`, and Web App Check; all writes target Cloud Firestore directly via `firebase-bridge` and emit immutable `AuditLogEntries` (`003-audit-governance`) with real `before`/`after` snapshots.

## Public / Authenticated Read Endpoints (`GET` Only)

| Method | Path | Purpose | Key Rules |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/config/catalog` | Consolidated read-only catalog (`countries`, `states`, `districts`, `hubs`, `villages`) | Strictly **`GET`** only (public/cached read; no unauthenticated `POST`) |
| `GET` | `/v1/config/hierarchy` | Nested geographic hierarchy (`countries → states → districts → villages`) | Replaces hardcoded AP/Prakasam/Kandukur response |
| `GET` | `/v1/config/geo` | List villages (`activeOnly`, `districtId`, `stateId`) | Reads normalized `Villages` collection |
| `GET` | `/v1/config/categories` | List `ProductCategories` (`activeOnly=true`) | Read-only selector |
| `GET` | `/v1/config/units` | List `ProductUnits` (`activeOnly=true&unitType=`) | Read-only selector |
| `GET` | `/v1/config/postal/circles` | List Indian postal circles | Server-side postal dataset (no 2.2 MB PWA asset) |
| `GET` | `/v1/config/postal/regions` | List postal regions filtered by `circle` | Server-side lookup |
| `GET` | `/v1/config/postal/divisions` | List postal divisions filtered by `region` | Server-side lookup |
| `GET` | `/v1/config/postal/pincodes` | Search postal entries (`q`, `pincode`, `division`, `district`, `limit`) | Server-side lookup; returns structured hierarchy for pre-fill |

## Village Request Endpoints

| Method | Path | Purpose | Key Rules |
| :--- | :--- | :--- | :--- |
| `POST` | `/v1/config/village-requests` | Submit unlisted village request (any signed-in user) | Validates 6-digit pincode; creates `status: "pending_support_review"` |
| `GET` | `/v1/config/village-requests` | List requests | Owners see own only; Support sees all (filterable by `status`) |
| `POST` | `/v1/config/village-requests/:id/approve` | Support approves request & creates active `Villages/{id}` | Validates coordinates/geofence; atomic audit |
| `POST` | `/v1/config/village-requests/:id/reject` | Support rejects request | Mandatory `reason`; atomic audit |

## Support Master-Data Mutation Endpoints (Online-Only, `role == "support"`, `status == "approved"`)

| Method | Path | Purpose | Key Rules |
| :--- | :--- | :--- | :--- |
| `PUT` | `/v1/config/countries/:id` | Create/update country | Real `before`/`after` audit |
| `PUT` | `/v1/config/states/:id` | Create/update state | Validates `countryId`; audit |
| `PUT` | `/v1/config/districts/:id` | Create/update district | Validates `stateId`; audit |
| `PUT` | `/v1/config/hubs/:id` | Create/update hub | Validates `districtId` & coordinates; audit |
| `PUT` | `/v1/config/villages/:id` *(aliases: `POST /v1/villages`, `PATCH /v1/villages/:id`)* | Create/update village & optional `geofencePolygon` | Enforces `^\d{6}$`, lat/lng, closed-ring polygon (`>=3` distinct vertices); propagates to active `Gigs` (`007` canonical statuses); audit |
| `PATCH` | `/v1/config/:collection/:id:deactivate` *(alias: `POST /v1/villages/:id/deactivate`)* | Soft-deactivate config record | Mandatory `reason`; **full-dataset** ref check (`409 CONFIG_REFERENCED` if referenced by active products/routes/users/gigs/orders); never hard-deletes |
| `PUT` | `/v1/config/categories/:categoryId` | Create/update category (`defaultGstRate: 0..=28`) | Full-dataset `409` guard if deactivating referenced category; audit |
| `PUT` | `/v1/config/units/:unitId` | Create/update unit (`weight \| volume \| length`, `conversionToBase > 0`) | Full-dataset `409` guard if deactivating referenced unit; audit |
| `POST` | `/v1/config/bulk` | All-or-nothing CSV (RFC 4180) / JSON bulk import | `configScope` in `geo \| categories \| units \| routes \| schedules` (`supplierId` required for routes/schedules); validates 100% of rows first (`422`); rollback-safe; propagates geo to active gigs; `BULK_CONFIG_IMPORT` audit |

## Relocated Endpoints (Out of `002-platform-config`)
- **`TaxProfiles`** → `015-finance-ledger-tax` (`finance-service`, `/v1/tax-profiles/:id`).
- **Subscriptions & Entitlements** → `014-subscriptions-billing` (`GET/PUT /v1/config/plans`, `/v1/entitlements`, `/v1/subscriptions/upgrade-requests`).
