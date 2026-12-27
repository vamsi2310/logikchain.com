# Data Model: Buyer Portal (`006-buyer-portal`)

## Entities

### `BuyerCart` (client-only drafts in `localStorage` under `lc_buyer_carts_by_pamphlet`, keyed by `pamphletId`)
- `villageId: string`
- `merchantId: string` *(selected at checkout)*
- `merchantName: string` *(selected at checkout)*
- `gigId: string`
- `pamphletId: string`
- `items: Record<skuId, number>` (capped at available **Pamphlet** qty)

**Rule**: Each **Pamphlet** maintains an independent saved cart (`Record<pamphletId, BuyerCart>`); browsing or adding items from a second **Pamphlet** never wipes another **Pamphlet**'s cart. Each **Pamphlet** cart checks out separately, and the server re-validates single `pamphletId`/`gigId` on checkout.

### `BuyerOrder` (`Orders/{orderId}`)
- `orderId: string`
- `buyerId: string` (immutable owner)
- `merchantId: string`, `merchantName: string`, `villageId: string`
- `supplierId: string`, `gigId: string`, `pamphletId: string`
- `fulfillmentMode: "merchant_pickup"` *(fixed for this release)*
- `paymentMode: "online" | "cash_on_pickup"`
- `paymentStatus: "paid" | "unpaid" | "refund_pending" | "refunded"`
- `status: "placed" | "in_transit" | "ready_for_pickup" | "completed" | "cancelled"`
- `gigStatus?: "scheduled" | "loading" | "running" | "suspended" | "completed"` *(derived/synced from **Gig**; when `"suspended"` on a non-terminal order, UI displays **"Paused / Delayed"** without showing the **Gig** in browsing)*
- `handoverOtp: string` (6-digit numeric; visible only to owning **Buyer** and authorized resend flow)
- `items: Array<{ skuId, name, qty, unitPrice, hsnCode, gstRate }>`
- `subTotal: number`, `cgstAmount: number`, `sgstAmount: number`, `totalAmount: number` *(server-calculated)*
- `invoiceNumber: string`, `creditNoteNumber?: string`
- `reconciliationRequired: boolean` *(set `true` on in-transit/post-arrival cancel or 48h auto-expiry)*
- `cancellationReason?: string`, `cancelledBy?: "buyer" | "system_expiry" | "support"`
- `arrivedAtShopAt?: ISO8601`, `pickedUpAt?: ISO8601`, `pickupExpiryAt?: ISO8601` (`arrivedAtShopAt + 48h`)
- `returnEligibleUntil?: ISO8601` (`pickedUpAt + 24h`)
- `idempotencyKey: string`

### `OrderReturnRequest` (`OrderReturns/{returnId}`)
- `returnId: string`, `orderId: string`, `buyerId: string`
- `reason: string`, `requestedAmount: number`, `lineItems: Array<{ skuId, qty }>`
- `status: "submitted" | "under_review" | "approved" | "rejected" | "refunded"`
- `createdAt: ISO8601`

## State Transitions (`BuyerOrder.status`)
- `placed` → `in_transit` (when **Gig** starts `running`)
- `placed` / `in_transit` → `ready_for_pickup` (when **Gig** delivers order to **Merchant** shop; sets `arrivedAtShopAt`, `pickupExpiryAt = +48h`)
- `ready_for_pickup` → `completed` (when **Merchant** verifies **Pickup OTP** and collects cash if `unpaid`; sets `pickedUpAt`, `returnEligibleUntil = +24h`)
- `placed` / `in_transit` / `ready_for_pickup` → `cancelled` (**Buyer** cancels/declines anytime prior to `completed`, or system auto-cancels at `pickupExpiryAt`)
  - If **Gig** is `scheduled` or `loading` (pre-dispatch): restore **Pamphlet** stock immediately (and when `loading`, immediately alert **Driver** & **Supplier** to remove items from the load).
  - If **Gig** is `running` (`in_transit`) or order is `ready_for_pickup`: set `reconciliationRequired = true` for **Merchant**/**Supplier** return reconciliation.
  - If `paymentStatus == "paid"`: transition to `refund_pending` → `refunded` and emit `creditNoteNumber`.
  - Unclaimed `ready_for_pickup` orders trigger **3 reminders** at `24h`, `12h`, and `6h` before `pickupExpiryAt` (i.e., `24h`, `36h`, `42h` after `arrivedAtShopAt`); reminders stop immediately on `completed` or `cancelled`.
