# Quickstart Validation: Retail Orders, Pickup OTP & Returns (`009-retail-orders`)

## Prerequisites
- `app/` dev server, `api-gateway`, `orders-service` (`:4002`), `cash-service` (`:4007`), `firebase-bridge` (`:4050`), Firestore emulator (or `dev`), approved Buyer, Merchant, Driver, Supplier, and Support accounts, plus a village-matched active Gig.

## Validation Scenarios
1. **Checkout & OTP Privacy**: Place a retail pickup order with `Idempotency-Key` → replay with same key (verify `200`, `idempotentReplay: true`). Read order as owning Buyer (OTP visible) vs Merchant/Supplier/Driver (OTP omitted from API and parent Firestore doc).
2. **Driver Submission & Dispute Masking**: Batch-submit delivered orders with `collected_full` (`submitted`); mark another `failed_undelivered` with `other` (requires `reasonText`). Dispute submission as Merchant → verify Supplier & Support notified, Driver receives zero alerts, and Driver APIs remap `disputed → submitted`.
3. **Collect Cash → Resend OTP → Handover**: Record positive cash collection on an unpaid pickup order → trigger OTP resend (`sms`/`whatsapp`) → attempt handover with wrong OTP (`INVALID_PICKUP_OTP`) → submit exact 6-digit OTP → confirm `completed`, `pickedUpAt`, `returnEligibleUntil` (+24h), audit entry, and `retail_pickup_completed` alert.
4. **Online Pay, Cancel & 48h Expiry Sweep**: Cancel a paid order (verify `refund_pending`, `CN-XXXXXXXX`, `reconciliationRequired` if post-dispatch). Run `/internal/sweep-unclaimed-pickups` across 24h/12h/6h/>48h → confirm single reminders and `system_expiry` auto-cancel.
5. **24-Hour Return Window**: Submit return within 24h of pickup (accepted `submitted`) and after 24h (`409 RETURN_WINDOW_EXPIRED`).
6. **Automated Checks**: `npm --prefix app run build`, `cargo check && cargo test` in `orders-service`, Firestore rules tests, and Playwright mobile E2E.
