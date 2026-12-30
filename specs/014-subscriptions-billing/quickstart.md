# Quickstart Validation: Subscriptions, Plans & Billing (`014-subscriptions-billing`)

## Prerequisites
- `app/` dev server, `api-gateway`, `config-service` (`:4010`), `firebase-bridge` (`:4050`), Firestore emulator (or `dev`), approved Supplier and Support accounts.

## Validation Scenarios
1. **Public Plans & Auto-Seed**: Call `GET /v1/config/plans?targetRole=supplier` on an empty collection → confirm the 3 default Supplier tiers return (`₹999`, `₹2,499`, `₹6,999`).
2. **Support Plan Edit & Reference Guard**: Edit a plan's price on `/plans` with a mandatory reason → verify `UPSERT_SUBSCRIPTION_PLAN` audit entry and (once fixed) `limits` remain intact. Attempt to deactivate a plan assigned to a non-suspended user's `activeSubscriptionId` → confirm `409 CONFIG_REFERENCED`.
3. **Entitlements & Upgrade Request**: Fetch `GET /v1/entitlements` as Supplier. Submit upgrade request to an active plan → confirm `SubscriptionUpgradeRequests` doc created (`status: "pending"`) + `REQUEST_SUBSCRIPTION_UPGRADE` audit. Target an inactive plan → confirm rejected.
4. **No Direct Browser Writes**: Attempt client Firestore write to `SubscriptionPlans` as Support → confirm denied once rules tightened.
5. **Automated Checks**: `npm --prefix app run build`, `cargo check && cargo test` in `config-service`.
