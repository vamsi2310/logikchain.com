# API Contracts: Supplier Portal

**Feature**: `003-supplier-portal` | **Base Path**: `/v1` (routed via `api-gateway`)

Shared contract for both **Web App PWA** and **native mobile clients**. All endpoints require:
- `Authorization: Bearer <Firebase ID Token>` (server re-reads `/UserProfiles/{uid}`; caller must have `role: "supplier"`, `status: "approved"`, and matching `supplierId`).
- `X-Firebase-AppCheck: <App Check Token>`.
- `X-Idempotency-Key: <UUID>` on all mutating `POST`/`PATCH`/`PUT` requests.

## 1. Dashboard & Subscriptions (`config-service`, `finance-service`)

| Method | Path | Purpose | Constraints |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/suppliers/:supplierId/dashboard` | Operational summary + active subscription plan only | Scoped to caller `supplierId` (`403` otherwise) |
| `GET` | `/v1/config/plans?targetRole=supplier` | Browse available supplier subscription plans & rates | Read-only |
| `POST` | `/v1/subscriptions/upgrade-requests` | Submit plan upgrade request (`targetPlanId`, `reason`) | Writes `AuditLogEntry`; Support/billing activates |

## 2. Inventory & Bulk Catalog (`pamphlet-service`, `config-service`)

| Method | Path | Purpose | Constraints |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/config/categories?activeOnly=true` | List active Support-controlled product categories | Read-only reference for Add SKU form |
| `GET` | `/v1/config/units?activeOnly=true` | List active Support-controlled units & `weightKg` | Read-only reference for Add SKU & weight estimate |
| `GET` | `/v1/products?supplierId=:supplierId` | Search/list supplier SKUs (`q`, `archived`) | Scoped to `supplierId` |
| `POST` | `/v1/products` | Create SKU (`skuCode`, `name`, `unit`, `basePriceInr`, `stockQty`) | Unique `(supplierId, skuCode)` |
| `PATCH` | `/v1/products/:itemId` | Edit SKU or set `archived: true` | Scoped to `supplierId` |
| `POST` | `/v1/suppliers/:supplierId/inventory/bulk` | Bulk CSV/JSON inventory upsert | Partial commit; upsert by `skuCode`; returns `errors[]` |

## 3. Routes & Recurring Dispatch Schedules (`gigs-service`)

| Method | Path | Purpose | Constraints |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/routes?supplierId=:supplierId` | List supplier delivery routes | Scoped to `supplierId` |
| `POST` | `/v1/routes` | Create route (`name`, `villageIds`, `estimatedDurationMin`, `distanceKm`) | Validates `villageIds` |
| `PATCH` | `/v1/routes/:routeId` | Edit route or toggle `isActive` | Scoped to `supplierId` |
| `GET` | `/v1/gigs/schedules?supplierId=:supplierId` | List recurring dispatch schedule templates | Scoped to `supplierId` |
| `POST` | `/v1/gigs/schedules` | Create recurring schedule template | Mandatory `routeId`, `daysOfWeek`, `departureTime` |
| `POST` | `/v1/gigs/schedules/:scheduleId/generate` | Pre-stage gigs on demand from template | Idempotent per `(scheduleId, targetDate)` |

## 4. Gigs & Pamphlet Manifests (`gigs-service`, `pamphlet-service`, `orders-service`)

| Method | Path | Purpose | Constraints |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/gigs?supplierId=:supplierId` | List gigs & live custody/order/stop status | Scoped to `supplierId`; includes `currentVillageIndex`, `currentVillageStatus`, `arrivingTimes` |
| `POST` | `/v1/gigs` | Configure delivery gig (`routeId`, optional `gigId`, `targetDate`/`startDatetime`, `wholesaleOrderCutoffAt`, optional `pamphletId`, optional `driverId`/`vehicleNumber`) | Auto-assigns `gigId` if empty; creates `draft` (no driver) or `created` (approved driver assigned); `wholesaleOrderCutoffAt < scheduledStartAt`; estimates `estimatedWeightKg` & `estimatedValueInr` |
| `POST` | `/v1/gigs/:gigId/schedule` | Publish gig to `scheduled` state | Enforces `scheduledStartAt >= now + 24h` and `wholesaleOrderCutoffAt < scheduledStartAt`; exposes to assigned driver (if assigned), merchants, and buyers in route; notifies buyers & merchants in route villages |
| `PATCH` | `/v1/gigs/:gigId` | Edit non-completed gig (`newGigId`, `targetDate`, `wholesaleOrderCutoffAt`, `routeId`, `vehicleNumber`, `driverId`) | Supplier or Support; `gigId` is editable (`409` on collision or `completed`) |
| `PATCH` | `/v1/gigs/:gigId/assignment` | Assign/reassign driver or update independent `vehicleNumber` | Supplier, Support, or current Driver; changing driver clears `driverAcknowledgedAt`; updating only `vehicleNumber` preserves acknowledgment |
| `POST` | `/v1/gigs/:gigId:acknowledge` | Driver acknowledges assigned gig | Assigned `vehicle` driver only; sets `driverAcknowledgedAt` |
| `POST` | `/v1/gigs/:gigId:start` | Start gig after driver ack & pre-departure checks | Requires `created` status, approved driver, `vehicleNumber`, `driverAcknowledgedAt`, `manifestChecked`, `waybillSigned`, + dynamic `temperatureCheck`/`fragileCheck`; deducts stock; sets `started` |
| `POST` | `/v1/gigs/:gigId/geofence-event` | Automatic geofence stop progression (`arriving` / `reached` / `left`) | System/telemetry only (blocked for manual driver advances); monotonic per `currentVillageIndex`; `reached` triggers `gig_arrival` & unlocks handovers |
| `POST` | `/v1/gigs/:gigId/report-problem` | Driver raises breakdown/route problem | Assigned driver only; notifies Supplier & Support; optionally triggers `suspended` |
| `POST` | `/v1/gigs/:gigId:suspend` | Suspend a gig mid-route | Requires `suspensionReason`; Support-initiated sets `supportHoldLocked = true` |
| `POST` | `/v1/gigs/:gigId:resume` | Resume a `suspended` gig at saved `currentVillageIndex` | Supplier or Support for operational holds; Support-only if `supportHoldLocked`; requires `driverAcknowledgedAt` if driver changed |
| `POST` | `/v1/gigs/:gigId:complete` | Complete gig after reconciliation | Requires final stop `left`, all gig orders resolved (delivered or failed/returned with optional reason), and cash/unsold stock reconciled |
| `POST` | `/v1/pamphlets` | Create pamphlet manifest (`gigId`, `items[]`, `sealCode`) | Validates `allocatedQty <= stockQty`; deducts on dispatch |
| `PATCH` | `/v1/pamphlets/:pamphletId` | Update pamphlet allocations before dispatch | Blocks over-allocation |

## 5. Partner Network (`identity-service`)

| Method | Path | Purpose | Constraints |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/suppliers/:supplierId/partners` | Search/list linked `vehicle` and `merchant` partners | Scoped to `supplierId` |
| `POST` | `/v1/suppliers/:supplierId/partners` | Link existing or create new `vehicle`/`merchant` partner | New accounts created as `pending` until Support approves |
| `PATCH` | `/v1/suppliers/:supplierId/partners/:uid` | Edit partner operational metadata | Rejects role changes or cross-supplier edits (`403`) |

## 6. Supplier Finance (`credit-service`, `payouts-service`, `finance-service`)

| Method | Path | Purpose | Constraints |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/credit-increase-requests?supplierId=:supplierId` | List merchant credit requests | Scoped to `supplierId` |
| `POST` | `/v1/credit-increase-requests/:id/review` | Approve/reject merchant credit limit within rules | Writes `AuditLogEntry` |
| `GET` | `/v1/beneficiaries?supplierId=:supplierId` | List supplier beneficiary accounts | Shows verification & cooling status |
| `POST` | `/v1/beneficiaries` | Add beneficiary bank/UPI account | Enters verification & cooling period |
| `POST` | `/v1/payout-requests` | Submit payout request (`beneficiaryId`, `amountInr`) | Blocks unverified/cooling beneficiary; no self-approval |
| `GET` | `/v1/finance/ledger?supplierId=:supplierId` | View/export read-only settled payments, payouts, ledger | Strictly read-only (`utr`, gateway refs immutable) |
