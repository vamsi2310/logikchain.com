# Phase 1 Data Model: Merchant Portal & 24-Hour Advance Gig Scheduling

**Feature**: `005-merchant-portal` (with `002`/`003`/`004` `scheduled` gig extensions)  
**Date**: 2026-12-18

## Entities & Extensions

### 1. `Gig` (Extended in `Gigs/{gigId}`)
Extends the existing `Gig` entity in `constitution/Logikchain_Data_Structures.md`:
- `status`: `"draft" | "scheduled" | "running" | "completed" | "suspended"`
- `scheduledStartAt`: ISO-8601 UTC timestamp — MUST be `>= now + 24h` when transitioning to `scheduled`
- `wholesaleOrderCutoffAt`: ISO-8601 UTC timestamp — MUST be `< scheduledStartAt`, set during gig creation/edit (`002`/`003`)
- `scheduledAt`: ISO-8601 UTC timestamp when the gig entered `scheduled`
- `villageIds`: `string[]` — ordered route village IDs (used for buyer/merchant visibility & notifications)
- `arrivingTimes`: `Record<string, string>` — estimated arrival timestamp per `villageId`
- `vehicleId`: `string | null` — optional at `scheduled`; when assigned, visible to that driver (`004`)

**State Transitions**:
- `draft` → `scheduled` (24h lead-time + `wholesaleOrderCutoffAt < scheduledStartAt` validated)
- `scheduled` → `running` (driver assigned and/or departed after pre-departure checks) | `suspended`
- `running` → `completed` (or `suspended`)

### 2. `MerchantOrder` (Wholesale Order in `MerchantOrders/{merchantOrderId}`)
- `id`: `string`
- `gigId`: `string`
- `pamphletId`: `string`
- `supplierId`: `string`
- `merchantId`: `string`
- `villageId`: `string`
- `items`: `Array<{ productId: string; name: string; unit: string; quantity: number; unitPrice: number; lineTotal: number }>` (server-calculated totals)
- `totalAmount`: `number` (server-calculated)
- `paymentMethod`: `"credit" | "cod" | "online"`
- `paymentStatus`: `"pending" | "paid" | "credit_debited"`
- `status`: `"placed" | "edited" | "delivered" | "cancelled"`
- `returnedQtyByProduct`: `Record<string, number>` (populated when edited downward after gig start for return reconciliation)
- `createdAt`, `updatedAt`, `deliveredAt`: ISO-8601 timestamps

**Validation Rules**:
- Creation allowed only when `gig.status in ["scheduled", "running"]` and `now <= gig.wholesaleOrderCutoffAt`.
- Edits allowed any time while `order.status != "delivered"` (blocked once `delivered`); triggers supplier notification.

### 3. `Order` (Retail Shop-Pickup Order in `Orders/{orderId}`)
Extends existing `Order` entity for shop pickup:
- `fulfillmentType`: `"shop_pickup"` (doorstep drop-off by merchant out of scope)
- `merchantId`: `string`
- `villageId`: `string`
- `supplierId`: `string`
- `gigId`: `string`
- `items`: `Array<{ productId: string; name: string; quantity: number; unitPrice: number; lineTotal: number }>`
- `totalAmount`: `number`
- `paymentStatus`: `"paid" | "unpaid"`
- `cashCollectedAt`: `string | null`
- `cashCollectedBy`: `string | null` (`merchantId`)
- `deliveryToShopStatus`: `"pending" | "delivered_to_shop"`
- `pickupStatus`: `"awaiting_arrival" | "ready_for_pickup" | "completed"`
- `completedAt`: `string | null`
- `/Orders/{orderId}/private/handover`: `{ pickupOtpHash: string; pickupOtpPlaintextForBuyer: string; lastResentAt?: string }` (plaintext readable only by buyer; never exposed to merchant)

### 4. `MerchantSettlementLedger` (`MerchantSettlementLedger/{entryId}`)
- `id`: `string`
- `merchantId`: `string`
- `supplierId`: `string`
- `orderId`: `string` (retail `Order.id`)
- `entryType`: `"retail_cash_collected" | "settlement_remitted"`
- `amount`: `number` (positive liability for collected cash)
- `recordedBy`: `string` (`uid`)
- `createdAt`: ISO-8601 timestamp

### 5. `ShopCalendar` (`ShopCalendars/{merchantId}`)
- `merchantId`: `string`
- `villageId`: `string`
- `weekdayHours`: `Record<"mon"|"tue"|"wed"|"thu"|"fri"|"sat"|"sun", { isOpen: boolean; openTime: string; closeTime: string }>`
- `dateOverrides`: `Record<string, { isOpen: boolean; openTime?: string; closeTime?: string; reason?: string }>` (keyed by `YYYY-MM-DD`)
- `updatedAt`: ISO-8601 timestamp

**Validation Rules**:
- On every open day or open override, `openTime < closeTime` (24h `HH:mm` format).
