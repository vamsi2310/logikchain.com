# Research: Subscriptions, Plans & Billing (`014-subscriptions-billing`)

## Decision 1: Preserve `limits` & `active` on Plan Edit (Fix Data-Loss Bug)
- **Decision**: Update `handle_upsert_plan` in `config-service` to merge omitted `limits`/`active` against the existing Firestore document (fetched first so `before` audit snapshot is real too) AND update `SupportPlansPage` to send full `limits` & `active` controls.
- **Rationale**: Stops editing a plan's name or price from silently wiping `{ maxSkus, maxGigsPerMonth, maxRoutes }` to `{}`.
- **Alternatives considered**: Requiring full replacement payload only (rejected — risky for API clients).

## Decision 2: Standardize Subscription Collection Name & Rules
- **Decision**: Align `config-service` and `firestore.rules` onto one canonical collection name (`PlatformSubscriptions` — matching `firestore.rules` and `collections.ts`), add rules for `SubscriptionUpgradeRequests`, and set `allow write: if false;` on `SubscriptionPlans` and `PlanTariffs`.
- **Rationale**: Eliminates silent misses between `Subscriptions` and `PlatformSubscriptions` and blocks unaudited direct client edits.
- **Alternatives considered**: Allowing `isSupport()` direct writes in Firestore (rejected — bypasses `409 CONFIG_REFERENCED` and audit logging).

## Decision 3: Single Source for Default Plan Limits
- **Decision**: Read Supplier active plan limits exclusively from `config-service` (`SubscriptionPlans`) and remove hardcoded conflicting fallback limits in `finance-service` dashboard (`maxActiveGigs: 15, maxSkus: 500, maxPartners: 50` vs `maxSkus: 1000, maxGigsPerMonth: 250, maxRoutes: 15`).
- **Rationale**: Satisfies Principle I single source of truth.
- **Alternatives considered**: Duplicating defaults across services (rejected — causes drift).
