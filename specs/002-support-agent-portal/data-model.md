# Data Model: Support Agent Portal

**Feature**: `002-support-agent-portal` | **Date**: 2026-12-15

## 1. Entities & Fields

### 1.1 SupportAgentSession
- `uid` (string, required): Firebase Auth UID.
- `role` (enum: `"support"`, required): Verified from `/UserProfiles/{uid}` on every mutating call.
- `status` (enum: `"approved" | "suspended"`, required): Must be `"approved"` to execute any Support action.

### 1.2 ManagedUserAccount
- `uid` (string, required): Unique user identifier.
- `phone` (string, E.164, required): Primary login phone number.
- `name` (string, required): Display/legal name.
- `role` (enum: `"buyer" | "merchant" | "vehicle" | "supplier" | "support"`, required).
- `status` (enum: `"pending" | "approved" | "suspended"`, required): Defaults to `"approved"` on Support creation (with optional `"pending"` toggle). First sign-in uses Firebase phone OTP or a generated password-reset/invite link (no raw password in UI).
- `supplierId` (string, optional): Linked supplier organization (for supplier/driver/merchant).
- `villageId` (string, optional): Assigned village/geo reference.
- `shopDetails` / `vehicleNumber` (object/string, optional): Role-specific profile metadata for `merchant` and `vehicle` accounts.
- **Supplier Profile Metadata** (for `role === "supplier"`): `companyName` (string, required on self-signup/creation alongside `phone`), `phone` (string, E.164, required & OTP-verified on self-signup), `gstNumber` (string, optional), `email` (string, optional), `vehicleCount` (integer `>= 0`, optional), `regionServed` (string, optional), `productCategories` (array of active `ProductCategory` IDs/names, optional), `selectedPlanId` (string, optional onboarding plan intent).
- **Access Rules**:
  - `role === "support"` is **read-only** in the Support directory (cannot be created, edited, or suspended via portal).
  - Operational roles (`buyer`, `merchant`, `vehicle`, `supplier`) can be created, edited, and suspended/restored with a mandatory `reason`. Suspending a `driver` or `supplier` blocks future assignments and new gig starts while allowing already-departed `running` gigs to finish reconciliation unless explicitly suspended separately.

### 1.3 LogisticsEntity (Searchable & Creatable Subset)
- **Searchable across all 8 types**: `inventory`, `gigs`, `pamphlets`, `routes`, `villages`, `shops`, `orders`, `payments`.
- **Creatable, Editable & Deactivatable/Cancellable (non-settled) via dedicated forms (6 types, edits/deactivations require `reason`)**:
  - `InventoryItem`: `supplierId`*, `skuCode`*, `name`*, `unit`*, `basePriceInr`*, `stockQty`*, `category`, `hsnCode`, `imageUrl`.
  - `Village`: `country`*, `state`*, `district`*, `name`*, `pincode`*, `latitude`*, `longitude`*, `geofencePolygon` (GeoJSON `Polygon` closed ring `>= 3` distinct vertices within `-90..90` / `-180..180`), `isActive`.
  - `Shop`: `ownerUid`*, `supplierId`*, `villageId`*, `shopName`*, `address`, `gstin`.
  - `Route`: `supplierId`*, `name`*, `villageIds`*, `estimatedDurationMin`, `distanceKm`.
  - `Gig`: `supplierId`*, `routeId`*, `startDatetime`* (`scheduledStartAt >= now + 24h` when scheduled), `wholesaleOrderCutoffAt` (`< scheduledStartAt`, set at creation/edit), `scheduledAt`, `driverId` (optional at `draft`/`scheduled`), `vehicleNumber` (independent of driver), `pamphletId`, `status` (`"draft" | "scheduled" | "running" | "completed" | "suspended"`), `driverAcknowledgedAt`, `supportHoldLocked`, `suspensionReason`, `notes`. For supplier-scoped entities (`InventoryItem`, `Route`, `Gig`, `Pamphlet`), Support targets an approved `supplierId` (`onBehalfOf`) and enforces identical stock/driver/pre-departure validation as the Supplier Portal; `scheduled` gigs are visible to the assigned driver (if assigned), merchants, and buyers in the route and notify buyers and merchants in the route's villages.
  - `Pamphlet`: `supplierId`*, `gigId`*, `items` (`skuCode`*, `allocatedQty`*)*, `sealCode`.
  *(Asterisk `*` denotes mandatory fields validated before submission.)*
- **Search/View & Financial-Review Only (2 types)**:
  - `Order`: Read-only operational view (items, buyer/merchant, pricing snapshot, custody state).
  - `Payment`: Read-only settled/gateway record; pending review actions routed through `FinancialReviewAction`.

### 1.4 PlatformConfiguration
- **GeoHierarchy**: `country`*, `state`*, `district`*, `village`*, `pincode`*, `latitude`* (`-90..90`), `longitude`* (`-180..180`), `geofencePolygon` (GeoJSON `Polygon` `{ type: "Polygon", coordinates: number[][][] }`, closed ring with `>= 3` distinct vertices within geographic bounds), `active` (boolean).
- **ProductCategory**: `categoryId`*, `name`*, `defaultGstRate` (`0..28`), `active` (boolean, controlled by Support for warehouse inventory).
- **ProductUnit**: `unitId`*, `label`*, `symbol`*, `unitType`* (`"weight" | "volume" | "length"`), `conversionToBase`* (`> 0`), `weightKg` (`>= 0`, derived for weight/volume), `active` (boolean, controlled by Support for warehouse inventory & gig weight estimation).
- **SubscriptionPlan**: `planId`*, `name`*, `targetRole`* (`"supplier"`), `priceInr`*, `billingCycle`*, `limits` (object), `active` (boolean).

### 1.5 BulkImportBatch
- `batchId` (string, UUID, required)
- `idempotencyKey` (string, required): Prevents duplicate batch commits.
- `supplierId` (string, optional; required for supplier-scoped `"inventory"` and supplier-scoped `"config"` routes/schedules): Target supplier organization.
- `importType` (enum: `"inventory" | "config"`, required)
- `configScope` (enum: `"routes" | "schedules" | "geo" | "categories" | "units"`, optional; applies when `importType === "config"`), `format` (enum: `"csv" | "json"`, required).
- `totalRows` (integer), `validRows` (integer), `failedRows` (integer)
- `errors` (array of `{ rowNumber, identifier, field, message }`): Downloadable as CSV/JSON for `"inventory"` partial commits.
- **State Transitions**:
  - `VALIDATED` -> `PARTIALLY_COMMITTED` (inventory with `failedRows > 0`) | `COMMITTED` (`failedRows === 0`) | `REJECTED` (config with `failedRows > 0`).

### 1.6 FinancialReviewAction
- `actionType` (enum: `"BENEFICIARY_VERIFY" | "BENEFICIARY_BLOCK" | "PAYOUT_APPROVE" | "PAYOUT_REJECT"`, required)
- `targetId` (string, required): Beneficiary account ID or Payout request ID.
- `actorUid` (string, required): Must not equal `creatorUid` or `requesterUid` (segregation of duties).
- `secondApproverUid` (string, optional): Required when `amountInr > PAYOUT_SINGLE_APPROVAL_CEILING_INR`.
- `reason` (string, required): Mandatory justification for audit trail.

### 1.7 AuditLogEntry
- `auditId` (string, required), `correlationId` (string, required), `actorUid` (string, required), `actorRole` (`"support"`), `onBehalfOfId` (string, optional), `action` (string, required), `targetCollection` (string, required), `targetId` (string, required), `before` (object), `after` (object), `reason` (string, required), `createdAt` (ISO-8601).
- **Immutability**: Append-only; `allow write: if false` for all clients including Support.
