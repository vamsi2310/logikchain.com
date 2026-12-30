# Research: Wholesale Orders & Delivery Disputes (`008-wholesale-orders`)

## Decision 1: Rewire Frontend onto Canonical `/v1/merchant/wholesale-orders`
- **Decision**: Standardize all Merchant and Supplier wholesale UI calls on `/v1/merchant/wholesale-orders` and retire dead `/v1/merchant-orders*` client stubs.
- **Rationale**: `/v1/merchant/wholesale-orders` is already implemented in `orders-service` and proxied by `gateway`, whereas `/v1/merchant-orders*` returns `404`.
- **Alternatives considered**: Implementing duplicate `/v1/merchant-orders*` routes (rejected — violates Principle I single `/v1` contract).

## Decision 2: Server-Authoritative Pricing & Cutoff Verification
- **Decision**: Fetch SKU `wholesaleInr` from `pamphlet-service` (`005`) and `wholesaleOrderCutoffAt` from `gigs-service` (`007`) on `POST` and `PATCH` rather than accepting client values.
- **Rationale**: Prevents price tampering and cutoff-spoofing (Constitution v2.2.0 Principles II & IV).
- **Alternatives considered**: Validating only in the React UI (rejected).

## Decision 3: Cumulative `returnedQtyByProduct` & Full `MerchantOrders` Sync
- **Decision**: Accumulate SKU reduction deltas across edits (instead of overwriting prior deltas), include `pamphletId`, `villageId`, `wholesaleOrderCutoffAt`, and `returnedQtyByProduct` in outbox `CREATE`/`UPDATE` payloads, and register `MerchantOrders` in `orders-service` inbound sync and reconcile handlers.
- **Rationale**: Prevents data loss during reconcile and gives Suppliers accurate total reduction history.
- **Alternatives considered**: Overwriting deltas on each edit (rejected — hides earlier reductions).

## Decision 4: Integrate `credit-service` & `payments-service` Before Setting `paymentStatus`
- **Decision**: Only set `paymentStatus = "credit_debited"` after a successful 2-phase hold in `012-merchant-credit` (returning `402` on insufficient headroom), and create a `PaymentIntent` in `010-payments-refunds` for `"online"` orders.
- **Rationale**: Eliminates unbacked credit orders and orphaned `"pending_payment"` orders.
- **Alternatives considered**: Optimistic local status update (rejected — violates financial integrity).
