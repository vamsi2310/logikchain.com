# Phase 1 Contracts: Merchant Portal & 24-Hour Advance Gig Scheduling

**Feature**: `005-merchant-portal` (with `002`, `003`, `004` gig scheduling)  
**Date**: 2026-12-18

All endpoints are served behind `/v1/**` via `api-gateway`, require Firebase Auth ID Token + App Check, and require a client-minted `idempotencyKey` on every mutating request.

## 1. Cross-Portal Gig Scheduling (`002` & `003`)

### `POST /v1/gigs/:gigId/schedule` (Supplier / Support)
Transitions a `draft` gig to `scheduled`.
- **Auth**: `supplier` (own `supplierId`) or `support` (`onBehalfOf`).
- **Request**: `{ idempotencyKey: string, scheduledStartAt: string, wholesaleOrderCutoffAt: string }`
- **Validation**:
  - `scheduledStartAt >= now + 24 hours` (else `400 GIG_SCHEDULE_MIN_24H`).
  - `wholesaleOrderCutoffAt < scheduledStartAt` (else `400 INVALID_ORDER_CUTOFF`).
- **Side-Effects**: Sets `status = "scheduled"`, surfaces gig to assigned driver (if `vehicleId` set), merchants, and buyers in `villageIds`, and dispatches notifications to all buyers and merchants in `villageIds`.

## 2. Merchant Upcoming Gigs, Pamphlets & Wholesale Orders (`005`)

### `GET /v1/merchant/gigs/upcoming`
Returns `scheduled`, `created`, and `started` gigs whose `villageIds` includes the merchant's `villageId`, with `scheduledStartAt`, shop `arrivingTimes[villageId]`, `wholesaleOrderCutoffAt`, `status`, and live `currentVillageIndex` / `currentVillageStatus`.

### `GET /v1/merchant/gigs/:gigId/pamphlet`
Returns the pamphlet items, units, wholesale prices, and available quantities for `gigId`.

### `POST /v1/merchant/wholesale-orders`
Places a wholesale order before `gig.wholesaleOrderCutoffAt`.
- **Request**: `{ idempotencyKey: string, gigId: string, paymentMethod: "credit" | "cod" | "online", items: Array<{ productId: string, quantity: number }> }`
- **Validation**: Rejects with `409 ORDER_CUTOFF_PASSED` if `now > gig.wholesaleOrderCutoffAt`.
- **Side-Effects**: Server-calculates totals, persists `MerchantOrder`, and notifies `supplierId`.

### `PATCH /v1/merchant/wholesale-orders/:merchantOrderId`
Edits an existing wholesale order any time before delivery (`status != "delivered"`).
- **Request**: `{ idempotencyKey: string, items: Array<{ productId: string, quantity: number }> }`
- **Validation**: Rejects with `409 ORDER_ALREADY_DELIVERED` if `status == "delivered"`.
- **Side-Effects**: Updates `MerchantOrder`, records `returnedQtyByProduct` if gig already `started`, and notifies `supplierId`.

## 3. Merchant Retail Orders, Cash Collection & OTP Pickup (`005`)

### `GET /v1/merchant/retail-orders`
Lists all `Orders` with `fulfillmentType == "shop_pickup"` and `merchantId == caller.merchantId`, including items, `paymentStatus` (`paid` | `unpaid`), `deliveryToShopStatus`, and `pickupStatus`.

### `POST /v1/merchant/retail-orders/:orderId/collect-cash`
Records cash collected from the buyer for an `unpaid` retail order.
- **Request**: `{ idempotencyKey: string, collectedAmount: number }`
- **Validation**: Rejects if `paymentStatus == "paid"` or `collectedAmount != order.totalAmount`.
- **Side-Effects**: Sets `paymentStatus = "paid"`, creates `MerchantSettlementLedger` entry (`retail_cash_collected`), and writes `AuditLogEntry`.

### `POST /v1/merchant/retail-orders/:orderId/resend-otp`
Triggers an SMS/WhatsApp resend of the buyer's pickup OTP via `firebase-bridge`.
- **Request**: `{ idempotencyKey: string, channel: "sms" | "whatsapp" }`

### `POST /v1/merchant/retail-orders/:orderId/complete-pickup`
Verifies the buyer's OTP and marks the shop pickup completed.
- **Request**: `{ idempotencyKey: string, otp: string }`
- **Validation**:
  - Requires `paymentStatus == "paid"` (else `409 PAYMENT_UNPAID`).
  - Verifies `otp` against `/Orders/{orderId}/private/handover.pickupOtpHash` (else `400 INVALID_PICKUP_OTP`).
- **Side-Effects**: Sets `pickupStatus = "completed"`, writes `AuditLogEntry`, and notifies `supplierId`.

## 4. Merchant Shop Calendar (`005`)

### `GET /v1/merchant/calendar`
Returns `ShopCalendars/{merchantId}`.

### `PUT /v1/merchant/calendar`
Updates weekly timings and date-specific open/closed overrides.
- **Request**: `{ idempotencyKey: string, weekdayHours: ..., dateOverrides: ... }`
- **Validation**: Rejects with `400 INVALID_SHOP_HOURS` if any open day has `openTime >= closeTime`. Returns `warnings` if a closed date overlaps an already-`scheduled` gig arrival.
