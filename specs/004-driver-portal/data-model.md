# Data Model: Driver Portal

**Feature**: `004-driver-portal` | **Date**: 2026-12-21 (updated from 2026-12-16)

## Entities & Relationships

```text
Gig (1) ────────< (N) VillageStop (embedded ordered array: stops / villages)
 │                      │
 │                      └── (N) Order (linked by gigId + villageId + merchantId)
 │
 ├────────< (N) MerchantDeliverySubmission (per gig + village + merchant)
 │                │
 │                └── (0..1) Dispute (status = disputed, reason, notifications)
 │
 └────────< (N) DriverNotification (targeted to vehicleId / driverUid)
```

---

## 1. Gig

Represents a scheduled delivery trip assigned to a driver (`vehicle` role).

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | string | Yes | Unique gig identifier |
| `routeId` | string | Yes | Source route identifier |
| `routeName` | string | Yes | Human-readable route name |
| `supplierId` | string | Yes | Owning supplier UID |
| `vehicleId` | string | Yes | Assigned driver/vehicle UID |
| `hubId` | string | Yes | Origin hub identifier |
| `status` | enum | Yes | `scheduled` \| `loading` \| `running` \| `completed` \| `suspended` *(UI may also show `assigned`/`acknowledged` sub-labels prior to `loading` and `in_transit` for `running`)* |
| `suspensionReason` | string | No | Required when `status == "suspended"`; shown to **Driver**, **Supplier**, and **Support** |
| `suspendedBy` | string | No | UID of the user who initiated the suspension (used to enforce Driver self-resume-only guard) |
| `suspendedByRole` | enum | No | `vehicle` \| `supplier` \| `support` (only `vehicle` may resume when `suspendedByRole == "vehicle"` and `suspendedBy == caller.uid`) |
| `scheduledDepartureAt` | timestamp | Yes | Planned departure time (`>= now + 24h` when published to `scheduled`) |
| `wholesaleOrderCutoffAt` | timestamp | No | Merchant wholesale order deadline (`< scheduledDepartureAt`) |
| `assignedAt` | timestamp | Yes | When gig was assigned to driver |
| `acknowledgedAt` | timestamp | No | Set when driver acknowledges the gig |
| `startedAt` | timestamp | No | Set when driver taps **Start Journey** |
| `completedAt` | timestamp | No | Set when journey finishes |
| `activeVillageIndex` | number | Yes | Index of current/next target village in `stops` (defaults to `0`, overridable by driver) |
| `stops` | `VillageStop[]` | Yes | Ordered array of village stops copied from `Route.villages` |

### State Transitions (Gig)
- `scheduled` → `loading` (Driver taps **Start Loading**; visible to Buyers for retail orders per `006` FR-004/FR-006; **Buyer** cancels during `loading` restore **Pamphlet** stock and immediately alert **Driver** & **Supplier**)
- `loading` (or `acknowledged`) → `running` / `in_transit` (Driver taps **Start Journey**; blocked if another gig is already `running` for the same driver; starts continuous periodic GPS location tracking)
- `running` / `in_transit` → `completed` (Requires ALL orders across the gig to be dispositioned — delivered/`submitted`/`acknowledged` or `failed_undelivered` with a reason; open merchant disputes do NOT block completion; stops GPS tracking)
- `scheduled` \| `loading` \| `running` → `suspended` (Driver with required `suspensionReason`, OR Supplier/Support; halts active navigation, stops GPS tracking, notifies **Supplier** & **Support**, and surfaces **"Paused / Delayed"** on existing **Buyer** order tracking per `006`)
- `suspended` → `loading` \| `running` (**Resume**: Driver may resume **only** if `suspendedBy == caller.uid` and `suspendedByRole == "vehicle"`; Supplier/Support-initiated suspensions can only be resumed by Supplier or Support)

---

## 2. VillageStop (Embedded in `Gig.stops`)

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `villageId` | string | Yes | Canonical village ID from `GeoHierarchy` |
| `villageName` | string | Yes | Display name of the village |
| `sequenceIndex` | number | Yes | 0-based order along the route |
| `location` | `{ lat: number, lng: number }` | Yes | Center coordinates for Google Maps routing and ETA calculation |
| `geofencePolygon` | `GeoJSON Polygon` | No | Custom polygon boundary coordinates (`{ type: "Polygon", coordinates: number[][][] }`, closed ring `>= 3` distinct vertices) sourced from `GeoHierarchy` for point-in-polygon arrival detection |
| `status` | enum | Yes | `pending` \| `arrived` \| `completed` \| `skipped` |
| `arrivedAt` | timestamp | No | Recorded on GPS proximity detection or manual arrival |
| `completedAt` | timestamp | No | Recorded when all village orders are dispositioned (delivered or marked `failed_undelivered` with a reason) or driver advances |
| `totalOrders` | number | Yes | Total orders assigned to this village on this gig |
| `pendingOrders` | number | Yes | Remaining undispositioned orders at this village |

---

## 3. Order (View / Fulfillment Projection for Driver)

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | string | Yes | Order ID (`Orders` or `MerchantOrders`) |
| `gigId` | string | Yes | Assigned gig ID |
| `villageId` | string | Yes | Target delivery village ID |
| `merchantId` | string | Yes | Merchant drop-off location ID |
| `merchantName` | string | Yes | Merchant shop display name |
| `recipientName` | string | Yes | Buyer or merchant contact name |
| `recipientPhone` | string | No | Contact number for delivery coordination |
| `items` | `OrderItem[]` | Yes | Line items (`productId`, `name`, `quantity`, `unit`) |
| `collectionAmount` | number | Yes | Cash-on-delivery / collection amount due (0 if prepaid) |
| `currency` | string | Yes | Immutable currency code (e.g., `INR`) |
| `deliveryStatus` | enum | Yes | `pending` \| `submitted` \| `acknowledged` \| `failed_undelivered` \| `disputed` \| `cancelled` (Note: `disputed` is never exposed to the Driver Portal; driver reads see `submitted`.) |
| `undeliveredReasonCode` | enum | No | Required when `deliveryStatus == "failed_undelivered"`: `shop_closed` \| `recipient_unavailable` \| `order_refused` \| `damaged_item` \| `address_issue` \| `other` |
| `undeliveredReasonText` | string | No | Required when `undeliveredReasonCode == "other"`; custom driver-entered reason |
| `submissionId` | string | No | Reference to `MerchantDeliverySubmission` once submitted |

---

## 4. MerchantDeliverySubmission

Created when a driver selects delivered orders for a merchant at a village stop and submits.

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | string | Yes | Unique submission ID |
| `gigId` | string | Yes | Parent gig ID |
| `villageId` | string | Yes | Village stop ID |
| `merchantId` | string | Yes | Merchant receiving the orders |
| `driverUid` | string | Yes | Submitting driver UID |
| `supplierId` | string | Yes | Owning supplier UID |
| `orderIds` | `string[]` | Yes | Non-empty list of delivered order IDs |
| `collectionAmountDue` | number | Yes | Server-calculated total collection amount due across `orderIds` (0 if prepaid) |
| `collectionStatus` | enum | Yes | `collected_full` \| `partial` \| `deferred` \| `not_applicable` |
| `collectedAmount` | number | Yes | Driver-confirmed amount collected (`>= 0`) |
| `collectionNote` | string | No | Optional/recommended note when `collectionStatus` is `partial` or `deferred` |
| `idempotencyKey` | string | Yes | Client-generated key to prevent duplicate submissions |
| `status` | enum | Yes | `submitted` \| `acknowledged` \| `disputed` (Note: Driver Portal projection masks `disputed` status and dispute fields) |
| `submittedAt` | timestamp | Yes | Server-recorded submission time |
| `acknowledgedAt` | timestamp | No | Optional merchant acknowledgement time |
| `disputeReason` | string | No | Required if `status == "disputed"` (visible to Merchant, Support, Supplier only) |
| `disputedAt` | timestamp | No | Timestamp when merchant raised dispute |
| `disputedByUid` | string | No | Merchant user UID who raised dispute |

### Validation Rules
- `orderIds` MUST be non-empty, and every order MUST belong to `gigId`, `villageId`, and `merchantId` with `deliveryStatus == "pending"`.
- `collectedAmount` MUST be `>= 0`; if `collectionStatus` is `partial` or `deferred`, `collectionNote` is encouraged/stored for settlement reconciliation.
- A submission can transition `submitted` → `acknowledged` (optional) or `submitted` → `disputed` by the owning merchant.
- Transitioning to `disputed` MUST atomically write an `AuditLogEntry` and trigger notifications to **Support** and **Supplier** (`supplierId`) **only**. Drivers MUST NOT receive dispute notifications or see dispute details in the Driver Portal.

---

## 5. DriverLocationPing (Active Transit Telemetry)

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `gigId` | string | Yes | Parent active gig ID (`status == "in_transit"`) |
| `driverUid` | string | Yes | Authenticated driver UID |
| `lat` | number | Yes | Latitude |
| `lng` | number | Yes | Longitude |
| `accuracyMeters` | number | No | Reported browser geolocation accuracy |
| `heading` | number | No | Bearing in degrees if available |
| `recordedAt` | timestamp | Yes | Client/server timestamp of the location sample |

---

## 6. DriverNotification

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `id` | string | Yes | Notification ID |
| `recipientUid` | string | Yes | Target driver UID (dispute notifications target Support/Supplier UIDs only) |
| `category` | enum | Yes | `gig_assigned` \| `gig_updated` \| `gig_suspended` \| `gig_reassigned` (Driver Portal excludes `delivery_disputed`) |
| `title` | string | Yes | Short notification title |
| `body` | string | Yes | Descriptive alert text |
| `gigId` | string | No | Deep-link target gig ID |
| `read` | boolean | Yes | Read status (mutable by recipient only) |
| `createdAt` | timestamp | Yes | Creation timestamp |
