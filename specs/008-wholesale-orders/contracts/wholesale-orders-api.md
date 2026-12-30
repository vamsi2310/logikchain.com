# API Contract: Wholesale Orders & Delivery Disputes (`008-wholesale-orders`)

All endpoints route through `/v1/**` on API Gateway to `orders-service` (`:4002`). Dead `/v1/merchant-orders*` client routes are retired in favor of the canonical endpoints below.

| Method | Path | Role / Guard | Key Rules & Status |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/merchant/wholesale-orders` | `merchant` (own), `supplier` (own `supplierId` — **Target**), `support` | `LIMIT 100`. Target: add `supplierId` and `status` filters (`pending_dispatch`, `placed`, `edited`, `delivered`, `cancelled`). |
| `POST` | `/v1/merchant/wholesale-orders` | **Target**: approved `merchant` *(currently unguarded, `merchant_demo` fallback)* | Requires `gigId`, `paymentMethod` (`credit \| cod \| online`), positive `items[]`; `409 ORDER_CUTOFF_PASSED` past cutoff. Target: server-side price/cutoff lookup, `Idempotency-Key` replay, `credit-service` hold / `PaymentIntent`, `AuditLogEntries`, full outbox fields. |
| `PATCH` | `/v1/merchant/wholesale-orders/:merchant_order_id` | **Target**: owning `merchant` *(currently no ownership check)* | `409 ORDER_ALREADY_DELIVERED` if `delivered`; `409 ORDER_CUTOFF_PASSED` past cutoff; sets `edited`, tracks `returnedQtyByProduct` (target: cumulative), notifies Supplier. Must NOT overwrite `merchantId` on Firestore update. |
| `GET` | `/v1/orders/gigs/:gig_id/stock-summary` | Authenticated *(add guard)* | Sums retail + wholesale SKU quantities excluding `cancelled \| rto_initiated \| rejected`. |

## Retired / Dead Client Routes (Remove from `app/src/api/microservices.ts`)
- `GET /v1/merchant-orders`, `POST /v1/merchant-orders`, `PATCH /v1/merchant-orders/:id/status`, `POST /v1/merchant-orders/:id:cancel`
