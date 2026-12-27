# Driver Portal `/v1` API Contract

**Feature**: `004-driver-portal` | **Date**: 2026-12-21 (updated from 2026-12-16)  
**Auth**: Firebase Auth ID Token + App Check. Backend re-reads `UserProfiles/{uid}` and rejects `status != "approved"`.

---

## 1. Driver Gig Lifecycle & Navigation

### `GET /v1/gigs`
Lists gigs assigned to the authenticated `vehicle` user (including `scheduled` gigs published `>= 24h` in advance when `vehicleId == caller.uid`).

- **Role**: `vehicle` (scoped to `vehicleId == caller.uid`)
- **Response `200`**:
  ```json
  {
    "gigs": [
      {
        "id": "gig_123",
        "routeName": "East Cluster Loop",
        "status": "assigned",
        "scheduledDepartureAt": "2026-12-17T06:00:00Z",
        "activeVillageIndex": 0,
        "stops": [
          {
            "villageId": "vil_01",
            "villageName": "Rampur",
            "sequenceIndex": 0,
            "location": { "lat": 17.385, "lng": 78.4867 },
            "geofencePolygon": {
              "type": "Polygon",
              "coordinates": [[[78.482, 17.382], [78.491, 17.382], [78.491, 17.388], [78.482, 17.388], [78.482, 17.382]]]
            },
            "status": "pending",
            "totalOrders": 6,
            "pendingOrders": 6
          }
        ]
      }
    ]
  }
  ```

### `POST /v1/gigs/:gig_id` (Gig State Actions)
Executes driver lifecycle transitions (`acknowledge`, `start_journey`, `complete`).

- **Role**: `vehicle` (must own `gig.vehicleId == caller.uid`)
- **Request**:
  ```json
  {
    "action": "acknowledge",
    "idempotencyKey": "uuid-v4"
  }
  ```
  Supported `action` values:
  - `"acknowledge"`: `assigned` \| `scheduled` → `acknowledged` (records `acknowledgedAt`)
  - `"start_loading"`: `scheduled` \| `acknowledged` → `loading` (allows **Buyers** to continue ordering per `006` FR-006; **Buyer** cancellations during `loading` restore stock and alert **Driver** & **Supplier**)
  - `"start_journey"`: `loading` \| `acknowledged` → `running` (`in_transit`; records `startedAt`; returns `409` if another gig is already `running` for this driver)
  - `"suspend"`: `scheduled` \| `loading` \| `running` → `suspended` (requires non-empty `reason`; records `suspendedBy = caller.uid` & `suspendedByRole`; notifies **Supplier** & **Support**; stops GPS tracking and halts navigation)
  - `"resume"`: `suspended` → prior active state (`loading` \| `running`); returns `403` to a `vehicle` caller unless `suspendedBy == caller.uid` and `suspendedByRole == "vehicle"` (**Supplier**/**Support** suspensions may only be resumed by **Supplier**/**Support**)
  - `"complete"`: `running` (`in_transit`) → `completed` (records `completedAt`; returns `409` if any order on the gig is still `pending` — all orders must be delivered/`submitted`/`acknowledged` or `failed_undelivered` with a reason; open merchant disputes MUST NOT block completion)
- **Errors**: `400` (missing `reason` on `suspend`), `403` (not assigned driver / unapproved / resuming another role's suspension), `409` (invalid state transition or concurrent active gig)

### `PATCH /v1/gigs/:gig_id/stop-progress`
Updates village stop status or overrides the active target village during transit.

- **Role**: `vehicle` (must own `gig.vehicleId == caller.uid`, `gig.status == "in_transit"`)
- **Request**:
  ```json
  {
    "villageId": "vil_01",
    "action": "arrive",
    "activeVillageIndex": 1,
    "driverLocation": { "lat": 17.3851, "lng": 78.4865 },
    "idempotencyKey": "uuid-v4"
  }
  ```
  Supported `action` values: `"arrive"` | `"complete"` | `"skip"` | `"select_target"`
- **Response `200`**: Updated `gig` object with recalculated `activeVillageIndex` and `stops`.

### `POST /v1/gigs/:gig_id/geofence-event`
Records a milestone location/geofence event when the driver's live GPS enters or exits a village's `geofencePolygon` boundary.

- **Role**: `vehicle` (must own `gig.vehicleId == caller.uid`, `gig.status == "in_transit"`)
- **Request**:
  ```json
  {
    "villageId": "vil_01",
    "eventType": "enter",
    "driverLocation": { "lat": 17.3851, "lng": 78.4865 },
    "idempotencyKey": "uuid-v4"
  }
  ```
- **Response `200`**: Recorded geofence milestone and updated `VillageStop` arrival state if applicable.

### `POST /v1/gigs/:gig_id/location`
Records continuous periodic GPS location updates throughout an active `in_transit` gig (including best-effort background updates where the browser permits). Client MUST stop sending once the gig is `completed` or `suspended`.

- **Role**: `vehicle` (must own `gig.vehicleId == caller.uid`, `gig.status == "in_transit"`)
- **Request**:
  ```json
  {
    "lat": 17.3851,
    "lng": 78.4865,
    "accuracyMeters": 12.5,
    "heading": 140,
    "recordedAt": "2026-12-21T09:15:30Z"
  }
  ```
- **Response `204`**: Location ping accepted (returns `409` if gig is no longer `in_transit`).

---

## 2. Village Orders & Merchant Delivery Submissions

### `GET /v1/gigs/:gig_id/orders`
Returns all orders on the gig, with `villageId` and `merchantId` for client-side grouping/filtering.

- **Role**: `vehicle` (must own `gig.vehicleId == caller.uid`)
- **Query Params**: Optional `?villageId=...&merchantId=...`
- **Response `200`**:
  ```json
  {
    "orders": [
      {
        "id": "ord_901",
        "gigId": "gig_123",
        "villageId": "vil_01",
        "merchantId": "mer_44",
        "merchantName": "Sri Sai Kirana",
        "recipientName": "Ramesh Kumar",
        "items": [{ "productId": "prd_1", "name": "Rice 25kg", "quantity": 2, "unit": "bag" }],
        "collectionAmount": 2400,
        "currency": "INR",
        "deliveryStatus": "pending"
      }
    ]
  }
  ```

### `POST /v1/gigs/:gig_id/delivery-submissions`
Driver selects delivered orders at a merchant stop, confirms collected amount (or marks `deferred`/`partial` with a note) against the server-calculated amount due, and submits the batch.

- **Role**: `vehicle` (must own `gig.vehicleId == caller.uid`, `gig.status == "in_transit"`)
- **Request**:
  ```json
  {
    "villageId": "vil_01",
    "merchantId": "mer_44",
    "orderIds": ["ord_901", "ord_902"],
    "collectionStatus": "collected_full",
    "collectedAmount": 2400,
    "collectionNote": null,
    "idempotencyKey": "uuid-v4"
  }
  ```
  Supported `collectionStatus` values: `"collected_full"` | `"partial"` | `"deferred"` | `"not_applicable"`.
- **Behavior**:
  - Validates all `orderIds` belong to `gig_id`, `villageId`, `merchantId` and are `pending`.
  - Computes authoritative `collectionAmountDue` server-side and stores driver's `collectedAmount`/`collectionStatus`/`collectionNote`.
  - Creates `MerchantDeliverySubmission` (`status: "submitted"`), marks those orders `"submitted"`, decrements `pendingOrders` on the `VillageStop`, and advances `activeVillageIndex` if `pendingOrders == 0`.
  - Surfaces submission to the merchant for optional acknowledgement.
- **Response `201`**: Created `MerchantDeliverySubmission` + updated `VillageStop` summary.

### `POST /v1/gigs/:gig_id/orders/disposition`
Marks one or more undelivered orders at a village/merchant stop as `failed_undelivered` with a selected reason code (clickable buttons / dropdown in UI) or custom **Other** reason text.

- **Role**: `vehicle` (must own `gig.vehicleId == caller.uid`, `gig.status == "in_transit"`)
- **Request**:
  ```json
  {
    "villageId": "vil_01",
    "merchantId": "mer_44",
    "orderIds": ["ord_903"],
    "status": "failed_undelivered",
    "reasonCode": "other",
    "reasonText": "Shop shutter locked for renovation",
    "idempotencyKey": "uuid-v4"
  }
  ```
  Supported `reasonCode` values: `"shop_closed"` | `"recipient_unavailable"` | `"order_refused"` | `"damaged_item"` | `"address_issue"` | `"other"` (`reasonText` required when `reasonCode == "other"`).
- **Behavior**:
  - Marks selected `pending` orders as `"failed_undelivered"` with reason metadata.
  - Decrements `pendingOrders` on the `VillageStop` and advances `activeVillageIndex` if `pendingOrders == 0`.
- **Response `200`**: Updated order dispositions + updated `VillageStop` summary.

### `POST /v1/delivery-submissions/:submission_id/acknowledge`
Optional merchant acknowledgement of a driver's delivery submission.

- **Role**: `merchant` (must match `submission.merchantId`)
- **Request**: `{ "idempotencyKey": "uuid-v4" }`
- **Response `200`**: Submission updated to `status: "acknowledged"`.

### `POST /v1/delivery-submissions/:submission_id/dispute`
Merchant disputes a driver's delivery submission.

- **Role**: `merchant` (must match `submission.merchantId`)
- **Request**:
  ```json
  {
    "reason": "Missing 1 bag of Rice 25kg",
    "idempotencyKey": "uuid-v4"
  }
  ```
- **Behavior**:
  - Transitions submission to `status: "disputed"` and updates affected orders to `"disputed"` on backend/Support/Supplier/Merchant projections (masked from Driver Portal reads, which continue to show `"submitted"`).
  - Atomically writes an `AuditLogEntry` (actor, before/after, reason, correlationId).
  - Sends push + in-app notifications (`category: "delivery_disputed"`) to **Support** and **Supplier only**. Drivers MUST NOT receive dispute alerts; Supplier handles resolution offline with the driver and merchant if needed.
- **Response `200`**: Disputed submission record.

---

## 3. Driver Notifications & Push Registration

### `POST /v1/devices/token`
Registers or refreshes the Web Push (FCM) token for the authenticated driver's browser session.

- **Role**: `vehicle` (and other authenticated roles)
- **Request**: `{ "token": "<fcm-web-push-token>", "platform": "web" }`
- **Response `204`**

### `PATCH /v1/notifications/:notification_id/read`
Marks a driver notification as read.

- **Role**: `vehicle` (must match `notification.recipientUid == caller.uid`)
- **Response `200`**
