# API Contracts: Support Agent Portal

**Feature**: `002-support-agent-portal` | **Base Path**: `/v1` (routed via `api-gateway`)

All endpoints require:
- `Authorization: Bearer <Firebase ID Token>` (caller profile re-read; must have `role: "support"` and `status: "approved"`).
- `X-Firebase-AppCheck: <App Check Token>` (reCAPTCHA Enterprise on web).
- `X-Idempotency-Key: <UUID>` on all mutating `POST`/`PATCH`/`PUT` requests.

## 1. User Management (`identity-service`)

| Method | Path | Purpose | Constraints |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/users` | Search all users (`role`, `status`, `q`, `supplierId`) | Returns all roles including `support` |
| `GET` | `/v1/users/:uid` | View single user account details | Read-only when target `role === "support"` |
| `POST` | `/v1/users` | Create `buyer`, `merchant`, `vehicle`, or `supplier` | Rejects `role === "support"` (`403`); defaults `status: "approved"` (optional `"pending"`); OTP/invite provisioning |
| `PATCH` | `/v1/users/:uid` | Edit operational user profile | Rejects if target `role === "support"` (`403`) |
| `POST` | `/v1/users/:uid/suspend` | Suspend operational user (`reason` required) | Rejects self-suspension or `support` target (`403`) |
| `POST` | `/v1/users/:uid/restore` | Restore suspended operational user (`reason` required) | Rejects `support` target (`403`) |
| `POST` | `/v1/users/:uid/approve` | Approve a `pending` Supplier/partner account | Audits approval, sets `status: "approved"`, notifies user |
| `POST` | `/v1/users/:uid/reject` | Reject a `pending` Supplier/partner account (`reason` required) | Mandatory `reason`; audits rejection and notifies user |

## 2. Logistics Entities (`pamphlet-service`, `gigs-service`, `config-service`, `orders-service`, `payments-service`)

| Method | Path | Purpose | Constraints |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/support/entities/:type` | Search `inventory`, `gigs`, `pamphlets`, `routes`, `villages`, `shops`, `orders`, `payments` | Paginated (`limit`, `cursor`, `q`) |
| `POST` | `/v1/inventory` | Create inventory item (`InventoryItem`) | Mandatory field validation |
| `POST` | `/v1/gigs` | Create delivery gig (`Gig`) | Mandatory `supplierId`, `routeId`; optional `gigId` (auto-assigned if empty), `targetDate`/`startDatetime`, `wholesaleOrderCutoffAt` (`< scheduledStartAt`), `driverId`, `vehicleNumber`; enforces Supplier Portal stock/driver rules (`onBehalfOf`) |
| `POST` | `/v1/gigs/:gigId/schedule` | Publish gig to `scheduled` state | Enforces `scheduledStartAt >= now + 24h` and `wholesaleOrderCutoffAt < scheduledStartAt`; exposes to assigned driver (if assigned), merchants, and buyers in route; notifies buyers & merchants in route villages |
| `PATCH` | `/v1/gigs/:gigId` | Edit non-completed gig (`newGigId`, `targetDate`, `wholesaleOrderCutoffAt`, `routeId`, `vehicleNumber`, `driverId`) | Supplier or Support; `gigId` is editable (`409` on collision or `completed`) |
| `PATCH` | `/v1/gigs/:gigId/assignment` | Reassign driver or update independent `vehicleNumber` | Mandatory `reason`; changing driver clears `driverAcknowledgedAt`; updating `vehicleNumber` only preserves ack |
| `POST` | `/v1/gigs/:gigId:suspend` | Place Support-locked `suspended` hold on a gig | Mandatory `reason`; sets `supportHoldLocked = true` (only Support can lift) |
| `POST` | `/v1/gigs/:gigId:resume` | Resume operational or Support-locked `suspended` gig | Mandatory `reason`; resumes at saved `currentVillageIndex`; requires `driverAcknowledgedAt` if driver changed |
| `POST` | `/v1/pamphlets` | Create pamphlet manifest (`Pamphlet`) | Mandatory `supplierId`, `gigId`, `items` |
| `POST` | `/v1/routes` | Create delivery route (`Route`) | Mandatory `supplierId`, `name`, `villageIds` |
| `POST` | `/v1/villages` | Create village (`Village`) | Validates `latitude`/`longitude` bounds and `geofencePolygon` (GeoJSON `Polygon` closed ring `>= 3` distinct vertices) |
| `POST` | `/v1/shops` | Create merchant shop (`Shop`) | Mandatory `ownerUid`, `supplierId`, `villageId`, `shopName` |
| `PATCH` | `/v1/{inventory\|gigs\|pamphlets\|routes\|villages\|shops}/:id` | Edit non-settled logistics/master entity | Mandatory `reason`; rejects settled/locked entities (`409`); writes audit |
| `POST` | `/v1/{inventory\|gigs\|pamphlets\|routes\|villages\|shops}/:id/deactivate` | Deactivate/cancel non-settled entity | Mandatory `reason`; rejects settled/dispatched entities (`409`); writes audit |

## 3. Configuration Management (`config-service`)

| Method | Path | Purpose | Constraints |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/config/geo` | Search geo hierarchy (`country`, `state`, `district`, `village`) | Reads directly from Firestore `GeoHierarchy` |
| `PUT` | `/v1/config/geo/:villageId` | Add or edit geo location (`latitude`, `longitude`, `geofencePolygon`) | Writes directly to Firestore; propagates immediately to active gigs (coordinates + GeoJSON polygon boundary); `409` on deactivation if referenced by active route/supplier; writes audit |
| `GET` | `/v1/config/categories` | List/search warehouse inventory product categories | Reads directly from Firestore `ProductCategories` (seeds defaults if empty) |
| `PUT` | `/v1/config/categories/:categoryId` | Add or edit product category (`name`, `defaultGstRate`, `active`) | Support-only; writes directly to Firestore; `409` on deactivation if referenced by active SKU; writes audit with `reason` |
| `GET` | `/v1/config/units` | List/search warehouse inventory units (`unitType`, `symbol`, `conversionToBase`) | Reads directly from Firestore `ProductUnits` (seeds defaults if empty) |
| `PUT` | `/v1/config/units/:unitId` | Add or edit unit (`label`, `symbol`, `unitType`, `conversionToBase`, `active`) | Support-only; writes directly to Firestore; propagates immediately to active gigs; `409` on deactivation if referenced by active SKU; writes audit with `reason` |
| `GET` | `/v1/config/plans` | Search subscription plans | Reads directly from Firestore `SubscriptionPlans` |
| `PUT` | `/v1/config/plans/:planId` | Add or edit subscription plan | Writes directly to Firestore; propagates immediately to active supplier subscriptions; `409` on deactivation if referenced by active supplier; writes audit with `reason` |

## 4. Bulk Ingestion (`pamphlet-service`, `config-service`)

| Method | Path | Purpose | Constraints |
| :--- | :--- | :--- | :--- |
| `POST` | `/v1/suppliers/:supplierId/inventory/bulk` | Bulk upsert supplier inventory (CSV/JSON) | Partial commit: valid rows upsert by `skuCode`; returns `errors[]` for downloadable report |
| `POST` | `/v1/config/bulk` | Bulk load supplier/platform configuration (CSV/JSON) | All-or-nothing: supports supplier-scoped routes/schedules and platform-wide `GeoHierarchy` (including `geofencePolygon`), `ProductCategories`, `ProductUnits`; rejects entire batch if any row fails (`422`) |

## 5. Financial Actions (`payouts-service`, `payments-service`)

| Method | Path | Purpose | Constraints |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/support/financial-queue` | List pending beneficiary verifications & payout approvals | Read access audited |
| `POST` | `/v1/beneficiaries/:id/verify` | Verify or block beneficiary payment method (`reason` required) | Checks name-match floor; enforces cooling period |
| `POST` | `/v1/payouts/:id/review` | Approve or reject payout (`reason` required) | Enforces `callerId !== requesterId`; two-step dual-approval (`pending` -> `first_approved` -> `approved`) above ceiling |
