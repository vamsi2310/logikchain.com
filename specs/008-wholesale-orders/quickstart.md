# Quickstart Validation: Wholesale Orders & Delivery Disputes (`008-wholesale-orders`)

## Prerequisites
- `app/` dev server, `api-gateway`, `orders-service` (`:4002`), `gigs-service` (`:4003`), `pamphlet-service` (`:4004`), `firebase-bridge` (`:4050`), approved Merchant & Supplier accounts, and a `scheduled` Gig with future `wholesaleOrderCutoffAt`.

## Validation Scenarios
1. **Place Wholesale Order Before Cutoff**: Open Merchant Gigs on `360–430 px` viewport → confirm countdown displays and Pamphlet opens as `"Wholesale ordering open"` → submit order (`cod`, `credit`, `online`) → confirm `placed`, mapped `paymentStatus`, and `wholesale_order_placed` alert to Supplier.
2. **Cutoff Enforcement**: Attempt `POST` and `PATCH` after `wholesaleOrderCutoffAt` → confirm `409 ORDER_CUTOFF_PASSED`.
3. **Edit & Returned Quantity Tracking**: Edit a `placed` order reducing a SKU from `10` to `6` → confirm `edited`, recalculated `totalAmount`, `returnedQtyByProduct[sku] == 4`, and `wholesale_order_edited` alert. Attempt edit on `delivered` order → confirm `409 ORDER_ALREADY_DELIVERED`.
4. **Idempotent Replay**: Retry `POST /v1/merchant/wholesale-orders` with the same `Idempotency-Key` → confirm original order replays (not `500 DB_ERROR`).
5. **Supplier Scoping & Stock Summary**: Query wholesale orders as Supplier A → confirm only Supplier A's orders return. Query `GET /v1/orders/gigs/:gigId/stock-summary` → confirm wholesale + retail quantities sum cleanly.
6. **Automated Checks**: `npm --prefix app run build`, `cargo check && cargo test` in `orders-service`, and Playwright mobile E2E.
