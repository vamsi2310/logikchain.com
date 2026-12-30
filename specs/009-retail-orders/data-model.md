# Data Model: Retail Orders, Pickup OTP & Returns (`009-retail-orders`)

## `Orders/{orderId}` (`orders-service` → Firestore)
- `orderId: string` *(PK, `ord_<uuid>`)*
- `buyerId: string`, `merchantId: string`, `supplierId: string`, `gigId: string`, `pamphletId?: string`, `driverUid?: string` *(align rule field names `buyerId`/`driverUid`)*
- `fulfillmentMode: "merchant_pickup"` *(forced)*
- `items: Array<object>`, `deliveryAddress: object`, `totalAmount: number`
- `paymentType: "online" | "cash_on_pickup" | "cod"`, `paymentStatus: "unpaid" | "pending_payment" | "paid" | "refund_pending"`, `paymentIntentId?: string`
- `status: "placed" | "in_transit" | "ready_for_pickup" | "submitted" | "failed_undelivered" | "disputed" | "completed" | "cancelled" | "rto_initiated"`
- `undeliveredReasonCode?: "shop_closed" | "recipient_unavailable" | "order_refused" | "damaged_item" | "address_issue" | "other"`, `undeliveredReasonText?: string`
- `reconciliationRequired: boolean`, `cancellationReason?: string`, `cancelledBy?: "buyer" | "system_expiry" | "support"`
- `creditNoteNumber?: string` *(`CN-XXXXXXXX`)*, `arrivedAtShopAt?: Timestamp`, `pickedUpAt?: Timestamp`, `pickupExpiryAt?: Timestamp` *(+48h)*, `returnEligibleUntil?: Timestamp` *(+24h)*, `pickupRemindersSent: string[]` *(`["24h","12h","6h"]`)*
- `idempotencyKey?: string` *(UNIQUE)*, `capturedAt: Timestamp`, `updatedAt: Timestamp`, `deliveredAt?: Timestamp`

## `Orders/{orderId}/private/otp` *(Target Subcollection — Buyer & Support Read Only)*
- `handoverOtp: string` *(6 digits)*, `failedAttempts: number`, `lockedUntil?: Timestamp`, `generatedAt: Timestamp`

## `MerchantDeliverySubmissions/{submissionId}`
- `id: string` *(`sub_<uuid>`)*, `gigId`, `villageId`, `merchantId`, `driverUid`, `supplierId`, `orderIds: string[]`
- `status: "submitted" | "acknowledged" | "disputed"` *(masked to `"submitted"` for `vehicle` role)*
- `collectionAmountDue: number`, `collectionStatus: "collected_full" | "partial" | "deferred" | "not_applicable"`, `collectedAmount: number`, `collectionNote?: string`
- `disputeReason?: string`, `disputedAt?: Timestamp`, `disputedByUid?: string` *(stripped for `vehicle` role)*
- `idempotencyKey: string` *(UNIQUE)*, `submittedAt: Timestamp`, `acknowledgedAt?: Timestamp`

## `OrderReturns/{returnId}`
- `returnId: string` *(`ret_<uuid>`)*, `orderId: string`, `buyerId: string`, `reason: string`, `requestedAmount: number`, `lineItems: object[]`, `status: "submitted"`, `createdAt: Timestamp`

## `RetailOtpResends/{id}`
- `orderId: string`, `channel: "sms" | "whatsapp"`, `requestedBy: string`, `createdAt: Timestamp`

## Security Rules Target (`firestore.rules`)
- `Orders`: read for `support`, `buyerId == uid()`, `merchantId == uid()`, `supplierId == uid()`, `driverUid == uid()`; `allow write: if false;`.
- `Orders/{id}/private/{doc}`: read for `support` or `buyerId == uid()` only.
- `MerchantDeliverySubmissions`: read for `support` or `!isVehicleRole()` matching `merchantId`/`supplierId`; `allow write: if false;`.
- `OrderReturns`, `RetailOtpResends`: add explicit read rules (`allow write: if false;`).
