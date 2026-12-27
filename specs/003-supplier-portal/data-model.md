# Data Model: Supplier Portal

**Feature**: `003-supplier-portal` | **Date**: 2026-12-16

## 1. Entities & Fields

### 1.1 SupplierOrganization
- `supplierId` (string, required): Canonical organization identifier (`UserProfiles/{uid}.supplierId` or `uid`).
- `ownerUid` (string, required): Firebase Auth UID of the primary supplier account.
- `role` (enum: `"supplier"`, required): Verified from `/UserProfiles/{uid}` on every request.
- `status` (enum: `"pending" | "approved" | "suspended"`, required): Must be `"approved"` for all portal actions.
- `activeSubscriptionId` (string, optional): Currently active subscription plan ID.

### 1.2 SubscriptionPlan & UpgradeRequest
- **SubscriptionPlan** (read-only reference): `planId`*, `name`*, `targetRole`* (`"supplier"`), `priceInr`*, `billingCycle`* (`"monthly" | "quarterly" | "annual"`), `limits` (object: `maxActiveGigs`, `maxSkus`, `maxPartners`), `active` (boolean).
- **SubscriptionUpgradeRequest**:
  - `requestId` (string, UUID, required)
  - `supplierId` (string, required)
  - `requesterUid` (string, required)
  - `currentPlanId` (string, optional)
  - `targetPlanId` (string, required)
  - `status` (enum: `"PENDING" | "APPROVED" | "REJECTED"`, required)
  - `reason` (string, optional)
  - `createdAt` (ISO-8601, required)

### 1.3 InventoryItem & BulkImportBatch
- **ProductCategory** (read-only Support-controlled reference): `categoryId`*, `name`*, `defaultGstRate`, `active`.
- **ProductUnit** (read-only Support-controlled reference): `unitId`*, `label`*, `weightKg`* (`>= 0`), `active`.
- **InventoryItem**:
  - `itemId` (string, required), `supplierId` (string, required)
  - `skuCode` (string, required, unique per `supplierId`)
  - `name` (string, required), `category` (string, required, must match an active `ProductCategory.name`), `unit` (string, required, must match an active `ProductUnit.label`), `unitWeightKg` (number `>= 0`, derived from `ProductUnit.weightKg`)
  - `basePriceInr` / `priceInr` (number >= 0, required), `wholesaleInr` (number >= 0, required), `stockQty` (integer >= 0, required)
  - `isPerishable` (boolean, default `false`), `needsRefrigeration` (boolean, default `false`), `isFragile` (boolean, default `false`), `needsServedHot` (boolean, default `false`)
  - `hsnCode` (string, optional), `imageUrl` (string, optional)
  - `archived` (boolean, default `false`)
- **BulkImportBatch**:
  - `batchId` (string, UUID, required), `idempotencyKey` (string, required), `supplierId` (string, required)
  - `totalRows` (integer), `validRows` (integer), `failedRows` (integer)
  - `errors` (array of `{ rowNumber, skuCode, field, message }`)

### 1.4 DeliveryRoute & DispatchSchedule
- **DeliveryRoute**:
  - `routeId` (string, required), `supplierId` (string, required), `name` (string, required)
  - `villageIds` (array of string, non-empty, required): Ordered sequence of platform-configured villages.
  - `estimatedDurationMin` (integer > 0, optional), `distanceKm` (number > 0, optional)
  - `isActive` (boolean, required, default `true`)
- **DispatchSchedule**:
  - `scheduleId` (string, required), `supplierId` (string, required), `name` (string, required)
  - `routeId` (string, required), `defaultVehicleId` (string, optional)
  - `daysOfWeek` (array of enum `"MON".."SUN"`, non-empty, required), `departureTime` (string `HH:MM`, required)
  - `isActive` (boolean, required, default `true`)

### 1.5 DeliveryGig & Pamphlet
- **DeliveryGig**:
  - `gigId` (string, required), `supplierId` (string, required)
  - `routeId` (string, required)
  - `driverId` / `vehicleUid` (string, optional at `draft`; **required** with `status === "approved"` in `running` — vehicles are not permanently linked to driver accounts)
  - `vehicleNumber` (string, optional at `draft`; **required** when starting or resuming a gig; may be updated independently of driver account)
  - `driverAcknowledgedAt` (ISO-8601, optional; **required** before clearing pre-departure gate in `running`; cleared on driver reassignment so the new driver must re-acknowledge)
  - `startDatetime` (ISO-8601, optional in `draft`, **required** in `scheduled` and later statuses; `scheduledStartAt >= now + 24h` when scheduled), `wholesaleOrderCutoffAt` (ISO-8601, optional in `draft`, **required** in `scheduled` and later statuses; `< scheduledStartAt`), `scheduledAt` (ISO-8601, optional), `pamphletId` (string, optional)
  - `estimatedWeightKg` (number `>= 0`, computed from pamphlet items & unit weights), `estimatedValueInr` (number `>= 0`, computed from pamphlet items & prices)
  - `checks` (object: `manifestChecked`*, `waybillSigned`*, plus dynamic `temperatureCheck` if any SKU is perishable/needs refrigeration/hot, and `fragileCheck` if any SKU is fragile)
  - `status` (enum: `"draft" | "scheduled" | "running" | "completed" | "suspended"`, required):
    - `draft` (initial staging) → `scheduled` (published `>= 24h` in advance with `wholesaleOrderCutoffAt < scheduledStartAt`; visible to assigned driver if assigned, merchants, and buyers in route; notifies buyers & merchants in route villages) → `running` (merges former `created` and `started` states: approved driver assigned and/or active transit after `driverAcknowledgedAt` + pre-departure checks; clearing pre-departure deducts inventory) → `completed` (after final stop `left`, all gig orders resolved to delivered or failed/returned with optional reason, and cash/unsold stock reconciled) | `suspended` (with mandatory `suspensionReason` and `supportHoldLocked` boolean).
  - `currentVillageIndex` (integer `>= 0`, default `0`): Index into the route's ordered `villages` array.
  - `currentVillageStatus` (enum: `"none" | "arriving" | "reached" | "left"`, default `"none"`): Driven automatically by village GPS geofencing; `left` at stop `i` advances `currentVillageIndex` to `i + 1`.
  - `arrivingTimes` (map of `villageId -> ISO-8601`): Recorded automatically as each stop enters `arriving`/`reached`.
  - `suspensionReason` (string, optional; required when `status === "suspended"`), `supportHoldLocked` (boolean, default `false`; true when suspended by Support).
- **Pamphlet**:
  - `pamphletId` (string, required), `supplierId` (string, required), `gigId` (string, required)
  - `items` (array of `{ skuCode`*, `allocatedQty`* (> 0) `}`, non-empty, required): Validated against `InventoryItem.stockQty`; deducted on gig dispatch/order confirmation.
  - `sealCode` (string, optional)

### 1.6 SupplierPartner
- `uid` (string, required), `supplierId` (string, required)
- `role` (enum: `"vehicle" | "merchant"`, required)
- `status` (enum: `"pending" | "approved" | "suspended"`, required): Newly created partners start as `"pending"` until Support approves.
- `name` (string, required), `phone` (E.164, required)
- `villageId` (string, optional/required for `merchant`), `routeId` (string, optional), `vehicleNumber` (string, optional/required for `vehicle`), `shopDetails` (object/string, optional), `gstin` (string, optional).

### 1.7 SupplierFinancialRecord & AuditLogEntry
- **MerchantCreditAction**: `merchantUid`*, `supplierId`*, `requestedLimitInr`*, `approvedLimitInr`, `decision` (`"APPROVE" | "REJECT"`), `reason`*.
- **BeneficiaryAccount**: `beneficiaryId`*, `supplierId`*, `type` (`"BANK" | "UPI"`), `accountHolderName`*, `verificationStatus` (`"PENDING" | "VERIFIED" | "BLOCKED"`), `coolingUntil` (ISO-8601, optional).
- **PayoutRequest**: `payoutId`*, `supplierId`*, `requesterUid`*, `beneficiaryId`*, `amountInr` (> 0)*, `status` (`"PENDING_APPROVAL" | "APPROVED" | "SETTLED" | "REJECTED"`), `utr` (read-only when settled).
- **AuditLogEntry**: `auditId`*, `correlationId`*, `actorUid`*, `actorRole` (`"supplier"`), `supplierId`*, `action`*, `targetCollection`*, `targetId`*, `before` (object), `after` (object), `reason` (string, optional), `createdAt` (ISO-8601)*. Append-only (`allow write: if false` for all clients).
