# API Contract: Subscriptions, Plans & Billing (`014-subscriptions-billing`)

All endpoints route through `/v1/**` on API Gateway to `config-service` (`:4010`, Firestore-direct).

## Currently Implemented Endpoints

| Method | Path | Role / Guard | Key Rules & Status |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/config/plans` | Public (`GET` only) | Filters by `targetRole`; lazy-seeds 3 default Supplier plans when empty. |
| `PUT` | `/v1/config/plans/:plan_id` | `require_support_session` | Requires `name`, `priceInr >= 0`, `reason`. `409 CONFIG_REFERENCED` if deactivating assigned plan. Target: preserve `limits`/`active` if omitted & capture real `before` audit snapshot. |
| `GET` | `/v1/entitlements` | Authenticated *(target: enforce live status)* | Reads `Subscriptions`/`PlatformSubscriptions` + linked `SubscriptionPlans`. |
| `POST` | `/v1/subscriptions/upgrade-requests` | `require_supplier_session` | Validates `targetPlanId` exists & active; creates `status: "pending"` + `REQUEST_SUBSCRIPTION_UPGRADE` audit. |

## Target Endpoints (UI/Client-Referenced, Pending Backend)

| Method | Path | Role / Guard | Key Rules |
| :--- | :--- | :--- | :--- |
| `POST` | `/v1/subscriptions/upgrade-requests/:id/review` | `require_support_session` | Approve/reject upgrade request; updates `activeSubscriptionId` + audit. |
| `POST` / `PATCH` | `/v1/subscriptions:self`, `/v1/subscriptions`, `/v1/subscriptions/:id:cancel`, `/v1/subscriptions/:id/plan`, `GET .../preview` | Role-scoped / `support` | Self-subscribe, assign, cancel, change plan, proration preview. |
| `PUT` | `/v1/config/tariffs/:id`, `/v1/config/offers/:id`, `/v1/config/discount-codes/:id` | `require_support_session` | Audited commission tariffs, promos, and discount codes. |
