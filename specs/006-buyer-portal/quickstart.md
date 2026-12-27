# Quickstart Validation: Buyer Portal (`006-buyer-portal`)

## Prerequisites
- Local dev stack running (or `dev` environment): `app/` dev server + API Gateway + `orders-service`, `pamphlet-service`, `gigs-service`, `payments-service`, `config-service`.
- Seeded village with 2 approved **Merchant** shops, 2 upcoming **Gigs** (with distinct **Pamphlets**), and an approved **Buyer** account.

## Validation Scenarios
1. **Multi-Gig / Multi-Merchant Browsing (`360 px` viewport)**: Open `/shop`, select village, verify both **Merchant** shops and **Gigs** appear, confirm canonical labels (**Shop**, **Pamphlet**, **Merchant Shop Pickup** — no "Truck Feed"/"PUDO" or home delivery toggle).
2. **Per-Pamphlet Saved Carts**: Add an item from **Gig A**'s **Pamphlet**, then add an item from **Gig B**'s **Pamphlet**; verify both carts persist independently without wiping each other and check out as separate single-**Pamphlet** orders.
3. **In-Transit Ordering Cutoff**: Confirm checkout succeeds while **Gig A** is `scheduled` or `running` before reaching the village, and is blocked once the village stop becomes `reached`.
4. **Checkout & Idempotency**: Complete checkout with **Cash on Pickup** (retry with same `idempotencyKey` → single order created, `unpaid` status, 6-digit **Pickup OTP** visible).
5. **Cancel Anytime Before OTP**: Cancel an order in `placed` (stock restored immediately) and decline a separate order in `ready_for_pickup` (flagged `reconciliationRequired: true`, **Supplier** & **Merchant** notified).
6. **24h Return Window & 48h Expiry**: Verify return submission succeeds within 24h of `pickedUpAt` and is disabled/rejected past 24h; verify `ready_for_pickup` expiry sweep auto-cancels past 48h and refunds prepaid orders.
7. **Automated Checks**: Run `npm --prefix app run build`, `npx playwright test app/tests/e2e/pwa/technical/buyer-portal.spec.ts`, and Bruno `/v1/orders` tests.
