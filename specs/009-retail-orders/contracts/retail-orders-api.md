# API Contract: Retail Orders, Pickup OTP & Returns (`009-retail-orders`)

All endpoints route through `/v1/**` on API Gateway to `orders-service` (`:4002`), except retail cash collection (`cash-service :4007`).

## Buyer & Read Endpoints

| Method | Path | Role / Guard | Key Rules & Status |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/orders/serviceability/:village_id` | Authenticated | Reads active approved `merchant` profiles in village (`LIMIT 500`). |
| `POST` | `/v1/orders` | Approved `buyer` | `Idempotency-Key` replay (`200`); forces `merchant_pickup`; generates 6-digit OTP (target: `private/otp`); notifies Supplier & Merchant. |
| `GET` | `/v1/orders` | Role-scoped (`support\|buyer\|merchant\|supplier\|vehicle`) | Max `50` of latest `200`; masks disputes for `vehicle`. Target: wrap or align gateway `/v1/public/stats`. |
| `GET` | `/v1/orders/:id` | Role-scoped | Exposes `handoverOtp` strictly to owning `buyer`. Target: include `paymentStatus`, `escrowStatus`, `creditNoteNumber`, `pickupExpiryAt`, `gigStatus`. |
| `POST` | `/v1/orders/:id/pay-online` | Owning `buyer` | Requires verified payment ref; idempotent replay if `paid`; rejects `completed\|cancelled` (`409`). |
| `POST` | `/v1/orders/:id/cancel` | Owning `buyer` | Rejects `completed`; `refund_pending` + `CN-XXXXXXXX` if `paid`; `reconciliationRequired` if post-dispatch. |
| `POST` | `/v1/orders/:id/returns` | Owning `buyer` | `409 RETURN_WINDOW_EXPIRED` past 24h from `pickedUpAt`. Target: require `completed` & cap `requestedAmount`. |

## Driver Delivery & Merchant Pickup Endpoints

| Method | Path | Role / Guard | Key Rules & Status |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/gigs/:gig_id/orders` | **Target**: role/gig scoped *(currently unguarded)* | Optional `villageId`, `merchantId`; masks `disputed → submitted` for `vehicle`. |
| `POST` | `/v1/gigs/:gig_id/delivery-submissions` | Approved `vehicle` | Unique `idempotencyKey` (`409` or replay); sets orders `submitted`; computes COD `collectionAmountDue`. |
| `POST` | `/v1/gigs/:gig_id/orders/disposition` | Approved `vehicle` | `status: "failed_undelivered"`, canonical `reasonCode` (`other` requires `reasonText`). Target: emit `status` (not `deliveryStatus`). |
| `POST` | `/v1/delivery-submissions/:submission_id/acknowledge` | **Target**: owning `merchant` *(currently unguarded)* | `submitted → acknowledged`. |
| `POST` | `/v1/delivery-submissions/:submission_id/dispute` | **Target**: owning `merchant` *(currently unguarded)* | Sets `disputed` on submission & orders; emits audit; notifies **Supplier & Support only**. |
| `GET` | `/v1/merchant/retail-orders` | `merchant` (`x-user-uid`) | Lists Merchant's retail pickup orders. |
| `POST` | `/v1/merchant/retail-orders/:order_id/collect-cash` *(in `cash-service`)* | **Target**: owning `merchant` *(currently unguarded)* | Validates `collectedAmount > 0`; writes `MerchantSettlementLedger` & updates order `paymentStatus: "paid"`. |
| `POST` | `/v1/merchant/retail-orders/:order_id/resend-otp` | **Target**: owning `merchant` *(currently unguarded)* | `channel: "sms" \| "whatsapp"`; emits `RetailOtpResends` (target: rate limit & provider dispatch). |
| `POST` | `/v1/merchant/retail-orders/:order_id/complete-pickup` | **Target**: owning `merchant` *(currently unguarded)* | Constant-time 6-digit OTP match; checks `paymentStatus == "paid"` (target fix); sets `completed`, `pickedUpAt`, `returnEligibleUntil`. |

## Internal Scheduler
- `POST /internal/sweep-unclaimed-pickups` (**Target**: internal IAM auth) — sends `24h/12h/6h` reminders and auto-cancels at `48h`.
