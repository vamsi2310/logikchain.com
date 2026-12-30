# Quickstart Validation: Cash Custody, Handovers & Discrepancies (`011-cash-custody`)

## Prerequisites
- `app/` dev server, `api-gateway`, `cash-service` (`:4007`), `orders-service` (`:4002`), `firebase-bridge` (`:4050`), approved Driver, Merchant, Supplier, and Support accounts.

## Validation Scenarios
1. **Custody Read Scoping**: Record CoD collection → query `/v1/cash/custody` as `support` (sees all, max 200) and as `vehicle` (own entries only). Query `/v1/cash/summary/:otherDriverId` as `vehicle` → confirm `403`.
2. **Retail Cash Collect**: On an unpaid retail pickup order, submit `collectedAmount <= 0` (rejected) → submit valid amount → confirm `MerchantSettlementLedger` entry and order `paymentStatus: "paid"`.
3. **₹50k Daily Limit & OTP Handover *(Target)***: Attempt collection exceeding ₹50,000 in custody → confirm `DAILY_CUSTODY_LIMIT_EXCEEDED`. Declare handover → confirm with 6-digit OTP → confirm `settled` transition.
4. **Discrepancy Lock & Support Unlock *(Target)***: Flag shortfall as Supplier → confirm custody locked → resolve as Support with mandatory reason → confirm audit entry and unlock.
5. **Automated Checks**: `npm --prefix app run build`, `cargo check && cargo test` in `cash-service`.
