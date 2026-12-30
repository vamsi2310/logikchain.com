# Data Model: Subscriptions, Plans & Billing (`014-subscriptions-billing`)

All collections live directly in **Cloud Firestore** (zero SQLite tables target).

## `SubscriptionPlans/{planId}` *(implemented)*
- `planId: string` *(PK)*, `name: string`, `targetRole: string` *(default `"supplier"`)*
- `priceInr: number` *(`>= 0`)*, `billingCycle: "monthly" | "quarterly" | "annual"`
- `limits: { maxSkus?: number; maxGigsPerMonth?: number; maxRoutes?: number }`
- `active: boolean`
- Default seeded plans: `plan_starter_supplier` (`₹999/mo`), `plan_growth_supplier` (`₹2,499/mo`), `plan_enterprise_supplier` (`₹6,999/mo`).

## `PlatformSubscriptions/{subscriptionId}` *(currently `config-service` reads `Subscriptions`)*
- `subscriptionId: string`, `supplierId`/`userId`, `planId`, `status: "active" | "cancelled" | "expired"`, `startedAt`, `renewsAt`.

## `SubscriptionUpgradeRequests/{requestId}` *(implemented)*
- `requestId: string` *(PK)*, `supplierId: string`, `requesterUid: string`
- `currentPlanId?: string`, `targetPlanId: string` *(must exist & be `active`)*
- `status: "pending" | "approved" | "rejected"` *(currently only `"pending"` created)*
- `reason?: string`, `createdAt: Timestamp`

## Declared Target Collections
- **`PlanTariffs`**, **`SubscriptionOffers`**, **`OfferDiscountCodes`**, **`SubscriptionInvoices`** (GST SaaS billing invoices).

## Security Rules Target (`firestore.rules`)
- `SubscriptionPlans`, `PlanTariffs`, `SubscriptionOffers`, `OfferDiscountCodes`, `PlatformSubscriptions`, `SubscriptionUpgradeRequests`, `SubscriptionInvoices`: `allow write: if false;` (backend-only via `/v1`).
