# Quickstart Validation: Payments, Escrow & Refunds (`010-payments-refunds`)

## Prerequisites
- `app/` dev server, `api-gateway`, `payments-service` (`:4005`), `firebase-bridge` (`:4050`), Firestore emulator (or `dev`), approved Buyer and Support accounts.

## Validation Scenarios
1. **Current Core — Escrow Lock & Release**: Lock escrow for a valid `orderId` + positive `amount` → confirm `escrow_locked` / `locked` synced to Firestore. Release escrow → confirm `settled` / `released` (and `404` on unknown `orderId` once hardened).
2. **Idempotency Replay *(Target)***: Retry escrow lock, intent capture, and refund with the same `Idempotency-Key` → confirm zero duplicate charges/refunds.
3. **HMAC Webhook Verification *(Target)***: Post an unsigned or tampered payload to `/v1/webhooks/gateway` → confirm `401`/`403`. Post a valid signed webhook twice with the same `providerTransactionId` → confirm processed at most once.
4. **Buyer & Support UI**: Inspect UPI QR modal (`BuyerCartPage`), escrow/credit note badge (`BuyerOrderDetailPage`), and refunds/credit notes panel (`SupportCashPage`) on `360–430 px` viewport.
5. **Automated Checks**: `npm --prefix app run build`, `cargo check && cargo test` in `payments-service`.
