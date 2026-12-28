# Phase 0 Research: Merchant Portal & 24-Hour Advance Gig Scheduling

**Feature**: `005-merchant-portal` (with cross-portal `002`, `003`, `004` gig scheduling updates)  
**Date**: 2026-12-18

## Research Decisions

### 1. `scheduled` Gig State & 24-Hour Advance Scheduling Gate
- **Decision**: Introduce `scheduled` as a distinct pre-start gig state between `draft` and `created` (or parallel to `created` before driver assignment):
  - `draft` → `scheduled` (when published with `scheduledStartAt >= now + 24h` and `wholesaleOrderCutoffAt < scheduledStartAt`).
  - `scheduled` → `created` (when an approved driver/vehicle is assigned, or if driver was already assigned at schedule time, `scheduled` remains visible to the assigned driver, merchants, and buyers until `started` or `created` transitions).
  - Specifically, `gigs-service` enforces `scheduledStartAt >= Utc::now() + Duration::hours(24)` and `wholesaleOrderCutoffAt < scheduledStartAt` whenever Support (`002`) or Supplier (`003`) schedules a gig.
- **Rationale**: Separating `scheduled` from `draft` guarantees unvalidated drafts are never exposed to buyers or merchants, while allowing `scheduled` gigs (with or without an assigned driver) to be immediately visible to merchants, buyers, and the assigned driver (if assigned) and trigger village-wide notifications.
- **Alternatives Considered**: Reusing `draft` for 24h-published gigs (rejected because `draft` is supplier/support private staging); requiring driver assignment before `scheduled` (rejected because `002`/`003`/`005` explicitly specify visibility to "assigned driver (if assigned)").

### 2. Route-Wide Visibility & Village Notifications
- **Decision**: On transition to `scheduled`, `gigs-service` emits a `GigScheduled` outbox event carrying `villageIds` (already denormalized on `Gig.villageIds`). `firebase-bridge` queries `UserProfiles` where `role in ["merchant", "buyer"]`, `status == "approved"`, and `villageId in gig.villageIds`, creating `Notifications` documents and dispatching FCM Web Push alerts.
- **Rationale**: Reuses the existing `Gig.villageIds` index and `firebase-bridge` notification fan-out pipeline established in `004-driver-portal`.
- **Alternatives Considered**: Client-side polling for new gigs (rejected because push notifications are required for buyers and merchants).

### 3. Wholesale Order Placement, Settlement & Edit-Before-Delivery
- **Decision**:
  - **Placement**: Merchants place `MerchantOrders` from a `scheduled` gig's pamphlet only when `now <= gig.wholesaleOrderCutoffAt`. Checkout supports `credit` (checking supplier-approved merchant credit limit in `credit-service`), `cod` (collected by driver on delivery), or optional `online` payment (via `payments-service`).
  - **Edit Before Delivery**: Merchants can edit `MerchantOrders` any time while `order.status != "delivered"` (including while the gig is in transit). If the gig has not started, `pamphlet-service`/`orders-service` adjusts pamphlet allocation directly; if the gig is already `started`, quantity reductions/cancellations record `returnedQty` for driver/warehouse reconciliation on gig completion, and quantity increases are permitted only up to unallocated vehicle/pamphlet stock. Every creation and edit emits a `MerchantOrderUpdated` notification to the supplier.
- **Rationale**: Satisfies both the strict cutoff for new orders and the requirement that existing wholesale orders remain editable until delivery with full stock reconciliation.
- **Alternatives Considered**: Locking edits at cutoff (rejected by user clarification in favor of edit-until-delivery with stock reconciliation).

### 4. Shop-Pickup Retail Orders, Cash Collection & Mandatory Buyer OTP
- **Decision**:
  - **Fulfillment Scope**: Retail orders (`Orders` with `fulfillmentType == "shop_pickup"` and `merchantId`) are fulfilled strictly via buyer pickup at the merchant's shop (doorstep drop-off by merchant is out of scope).
  - **Payment & Ledger**: Unpaid (`paymentStatus == "unpaid"`) retail orders require the merchant to confirm cash collection via `cash-service` (`POST /v1/merchant/retail-orders/:orderId/collect-cash`), which updates `paymentStatus` to `"paid"` and posts a debit/liability entry to the merchant's supplier settlement ledger (`MerchantSettlementLedger`) without blocking immediate buyer pickup.
  - **Mandatory OTP**: `orders-service` generates a 6-digit `pickupOtpHash` (stored in `/Orders/{orderId}/private/handover`, readable by the buyer in their app) when the order is placed/arrives at the shop. `POST /v1/merchant/retail-orders/:orderId/complete-pickup` requires `otp` verification + `paymentStatus == "paid"` before transitioning the order to `completed` and notifying the supplier. Merchants can also call `POST /v1/merchant/retail-orders/:orderId/resend-otp` to trigger an SMS/WhatsApp OTP delivery via `firebase-bridge`.
- **Rationale**: Keeps OTPs and financial state server-authoritative (Constitution Principles II & IV) while supporting both in-app OTP display and SMS/WhatsApp fallback.
- **Alternatives Considered**: Client-side OTP comparison (rejected as a security boundary violation).

### 5. Shop Open/Closed Calendar & Timings
- **Decision**: Store `ShopCalendar` per `merchantId` in `identity-service` / Firestore (`ShopCalendars/{merchantId}`), containing weekly recurring `weekdayHours` (Mon–Sun `isOpen`, `openTime`, `closeTime`) and `dateOverrides` (`YYYY-MM-DD` → `isOpen`, optional `openTime`/`closeTime`, `reason`). Server validates `openTime < closeTime` on all open days and warns (via response metadata) if a closed date overlaps with an already-`scheduled` gig arrival.
- **Rationale**: Lightweight single-document-per-shop model that is fast to read for buyers, suppliers, and drivers.
- **Alternatives Considered**: Per-day document fan-out (unnecessary read amplification).
