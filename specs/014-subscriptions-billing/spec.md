# Feature Specification: Subscriptions, Plans & Billing

**Feature Directory**: `014-subscriptions-billing`
**Created**: 2026-12-28
**Last Refreshed**: 2026-12-30
**Status**: Draft — Reverse-Engineered Baseline (Ready for Clarify)
**Layer**: Layer 3 — Money & Commercial
**Constitution Baseline**: v2.2.0 (Web PWA Only, Mobile-Centric, Direct Firebase Persistence)

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: SaaS subscription plans (`SubscriptionPlans`), plan entitlements/limits (`Subscriptions` read), upgrade requests (`SubscriptionUpgradeRequests`), and declared target billing entities (`PlanTariffs`, `SubscriptionOffers`, `OfferDiscountCodes`, `PlatformSubscriptions`, `SubscriptionInvoices`)
- **Backend Service**: `config-service` (`:4010`, Firestore-direct via `firebase-bridge`)
- **Affected Portals**: Public (Supplier pricing showcase — presentation owned by `016-public-site`), Supplier (active plan display & upgrade request modal), Support (plans & tariffs admin console)
- **Dependencies**: `001-identity-access` (`activeSubscriptionId` on `UserProfiles`, Supplier/Support auth), `003-audit-governance` (append-only `AuditLogEntries`)
- **Migrates From / Legacy Context**: Subscription/plan/tariff parts of `specs/_archive/001-website-home-page`, `002-support-agent-portal`, `003-supplier-portal`, `_archive/work-management/EPIC-10-PLATFORM-CONFIG.md`

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Public & Authenticated Subscription Plan Catalog (Priority: P1 — Implemented Core)

As a prospective or approved **Supplier**, I want to browse active platform subscription plans (name, monthly/quarterly/annual price in INR, billing cycle, and limits such as max SKUs, max gigs/month, and max routes), so I can choose the tier matching my distribution network.

**Why this priority**: Clear SaaS plans power both public marketing conversion (`016-public-site`) and Supplier self-service upgrades.

**Independent Test**: Call the public plans endpoint (`targetRole=supplier`); confirm active plans return directly from Cloud Firestore (auto-seeding the 3 default Supplier plans — Starter Corridor ₹999, Growth Network ₹2,499, District Enterprise ₹6,999 — when empty).

**Acceptance Scenarios**:

1. **Given** an unauthenticated visitor or signed-in **Supplier** requesting active plans, **When** loaded, **Then** active `SubscriptionPlans` matching `targetRole` return with `planId`, `name`, `priceInr`, `billingCycle`, and `limits`.
2. **Given** an empty `SubscriptionPlans` collection on first read, **When** queried, **Then** three default Supplier tiers are seeded (`plan_starter_supplier` ₹999, `plan_growth_supplier` ₹2,499, `plan_enterprise_supplier` ₹6,999).

---

### User Story 2 - Support Subscription Plan Administration & Reference Guard (Priority: P1 — Implemented Core)

As an authorized **Support** agent, I want to create and update subscription plans directly in Cloud Firestore with a mandatory audit reason, while being blocked from deactivating any plan currently assigned to a non-suspended user, so live Supplier entitlements cannot break accidentally.

**Why this priority**: Plan changes affect commercial terms and revenue; auditability and active-user protection are essential.

**Independent Test**: Online as Support on `/plans`, create a new plan with valid `name`, `priceInr >= 0`, `billingCycle`, and mandatory `reason` (verify `UPSERT_SUBSCRIPTION_PLAN` audit entry). Attempt to deactivate a plan referenced by a non-suspended user's `activeSubscriptionId` and confirm rejection (`409 CONFIG_REFERENCED`).

**Acceptance Scenarios**:

1. **Given** an authorized **Support** agent creating or updating a plan with `name`, `priceInr >= 0`, and mandatory `reason`, **When** saved, **Then** `SubscriptionPlans` updates directly in Cloud Firestore with an immutable `UPSERT_SUBSCRIPTION_PLAN` audit entry.
2. **Given** a **Support** agent attempting to deactivate a plan (`active: false`) referenced by any non-suspended user profile's `activeSubscriptionId`, **When** submitted, **Then** deactivation is blocked (`409 CONFIG_REFERENCED`).
3. **Given** a non-Support user attempting to mutate subscription plans, **When** submitted, **Then** the request is rejected (`403`).

---

### User Story 3 - Supplier Entitlements Read & Plan Upgrade Requests (Priority: P1 — Implemented Core)

As an approved **Supplier**, I want to inspect my active subscription entitlements and submit an upgrade request to another active plan (audited immediately), so I can scale my SKU, gig, and route capacity as my business grows.

**Why this priority**: Self-service upgrade requests create a structured commercial pipeline without granting unapproved tier access.

**Independent Test**: As an approved Supplier, read entitlements and verify `{ subscription, plan }` returns. Open the Upgrade modal on Supplier Dashboard, select an active target plan, submit the request, and confirm a `SubscriptionUpgradeRequests` document creates with `status: "pending"` and emits a `REQUEST_SUBSCRIPTION_UPGRADE` audit entry.

**Acceptance Scenarios**:

1. **Given** an authenticated **Supplier** fetching entitlements, **When** loaded, **Then** their matched subscription record and linked `SubscriptionPlans` definition return.
2. **Given** an approved **Supplier** requesting an upgrade to an active `targetPlanId`, **When** submitted, **Then** a `SubscriptionUpgradeRequests` record creates in Cloud Firestore with `status: "pending"` and an immutable `REQUEST_SUBSCRIPTION_UPGRADE` audit entry emits.
3. **Given** a **Supplier** targeting an inactive or nonexistent `targetPlanId`, **When** submitted, **Then** the request is rejected.

---

### User Story 4 - Tariffs, Offers, Discount Codes & Subscription Invoicing (Priority: P2 — Target / Backend Pending)

As a **Support** agent or **Supplier**, I want to manage platform commission tariffs, promotional offers, discount codes, upgrade approvals, self-serve subscriptions, plan changes/proration, cancellations, and GST SaaS invoices, so the entire commercial billing lifecycle operates inside the platform.

**Why this priority**: Declared in security rules and API client definitions, awaiting backend handlers and Support/Supplier billing UIs.

**Independent Test**: Confirm `/plans` displays read-only `PlanTariffs` list *(no edit/CRUD, invoice, offer, discount-code, or upgrade-approval UI exists yet — tracked in Upstream Alignment Notes)*.

**Acceptance Scenarios**:

1. **Given** an authorized **Support** agent opening `/plans`, **When** loaded, **Then** existing `PlanTariffs` display read-only alongside editable `SubscriptionPlans` *(mutating tariff/offer/invoice/upgrade-review flows pending backend & UI implementation)*.

---

### Edge Cases

- **Default Plan Limits**:
  - `plan_starter_supplier` (₹999/mo): `maxSkus: 100`, `maxGigsPerMonth: 40`, `maxRoutes: 3`.
  - `plan_growth_supplier` (₹2,499/mo): `maxSkus: 1000`, `maxGigsPerMonth: 250`, `maxRoutes: 15`.
  - `plan_enterprise_supplier` (₹6,999/mo): `maxSkus: 10000`, `maxGigsPerMonth: 2000`, `maxRoutes: 100`.
- **Negative Price Rejection**: `priceInr < 0` is rejected on plan upsert.
- **No Buyer / Merchant / Driver Subscription UI**: Subscription screens are currently Supplier- and Support-only.

---

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 (Public Active Plan Listing)**: System MUST expose a read-only active plan catalog filtered by `targetRole` directly from Cloud Firestore (`SubscriptionPlans`).
- **FR-002 (Support Plan CRUD & Reference Guard)**: Authorized **Support** agents MUST be able to upsert `SubscriptionPlans` with `name`, `priceInr >= 0`, `billingCycle`, `limits`, and mandatory `reason`, blocking deactivation (`409 CONFIG_REFERENCED`) when referenced by non-suspended users, and emitting `UPSERT_SUBSCRIPTION_PLAN` audit entries.
- **FR-003 (Entitlements & Upgrade Requests)**: Authenticated callers MUST be able to read their current subscription entitlements, and approved **Suppliers** MUST be able to submit upgrade requests targeting an active plan (`status: "pending"`, audited via `REQUEST_SUBSCRIPTION_UPGRADE`).
- **FR-004 (Direct Firebase Persistence & Support Online-Only)**: Per Constitution v2.2.0 Principle V, all `014-subscriptions-billing` entities MUST persist directly in Cloud Firestore with zero interim SQLite tables, and Support plan edits MUST be online-only.
- **FR-005 (Entitlement Enforcement & Full Billing — Target)**: Plan limits (`maxSkus`, `maxGigsPerMonth`, `maxRoutes`) MUST be enforced by domain services (`005`, `006`, `007`). Tariffs, offers, discount codes, upgrade approvals, self-subscribe/cancel/proration, and SaaS GST invoices are target capabilities pending implementation.
- **FR-006 (Mobile-Centric UI & Web PWA Scope)**: Supplier plan/upgrade modals and Support plan administration screens MUST be mobile-first (`360–430 px` baseline, `>= 44×44 px` touch targets, zero unintended horizontal overflow) for the **Web PWA only**.

### Key Entities

- **SubscriptionPlan** (`SubscriptionPlans` — implemented): `planId`, `name`, `targetRole` (default `"supplier"`), `priceInr`, `billingCycle` (`monthly | quarterly | annual`), `limits` (`maxSkus`, `maxGigsPerMonth`, `maxRoutes`), and `active`.
- **Subscription** (`Subscriptions` — read-only currently; rules define `PlatformSubscriptions`): Links `supplierId`/`userId` to `planId` and `status`.
- **SubscriptionUpgradeRequest** (`SubscriptionUpgradeRequests` — implemented): `requestId`, `supplierId`, `requesterUid`, `currentPlanId`, `targetPlanId`, `status` (`pending`), `reason`, and `createdAt`.
- **PlanTariff / SubscriptionOffer / OfferDiscountCode / SubscriptionInvoice** *(declared in rules/UI, pending backend)*: Commission tariffs, promos, discount codes, and SaaS billing invoices.

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of plan upserts and upgrade requests persist directly to Cloud Firestore with an immutable `AuditLogEntries` record.
- **SC-002**: 100% of deactivation attempts on plans referenced by non-suspended users are rejected (`409 CONFIG_REFERENCED`).
- **SC-003**: 100% of upgrade requests targeting inactive or nonexistent plans are rejected before creation.
- **SC-004**: 100% of Supplier plan/upgrade and Support plan-admin screens render with zero unintended horizontal overflow and `>= 44×44 px` touch targets on `360–430 px` viewports.

---

## Out of Scope

- Public pricing page layout & visual design — owned by `016-public-site`.
- Master geo-hierarchy, product categories, and units (co-hosted in `config-service`) — owned by `002-platform-config`.
- Commodity GST `TaxProfiles` and statutory tax filings — owned by `015-finance-ledger-tax`.
- Native Android/iOS apps — **Web PWA only** per Constitution v2.2.0.

---

## Assumptions

- **Upstream Alignment Notes *(Non-Normative Review Context)***: Current codebase inspection identified these bugs and gaps to resolve during `/speckit-clarify`, `/speckit-plan`, and implementation:
  1. **Data-loss bug editing plans**: `SupportPlansPage` omits `limits` and `active` on `PUT /v1/config/plans/:plan_id`, causing `handle_upsert_plan` to silently wipe the plan's `limits` object to `{}`!
  2. **Collection & rules mismatches**: `config-service` reads `Subscriptions` while `firestore.rules` defines `PlatformSubscriptions` and `SubscriptionInvoices`; `SubscriptionUpgradeRequests` is absent from `firestore.rules` (denied by catch-all). `firestore.rules` also allows direct client `allow write: if isSupport()` on `SubscriptionPlans` and `PlanTariffs`, bypassing backend audit logging and `CONFIG_REFERENCED` checks.
  3. **Entitlement & fallback defects**: Plan `limits` are never enforced in `pamphlet-service` or `gigs-service`; `handle_get_entitlements` treats missing `status` as active and lacks role/status check; `finance-service` dashboard hardcodes conflicting `plan_growth_supplier` limits (`maxActiveGigs: 15, maxSkus: 500, maxPartners: 50` vs `config-service` defaults `maxSkus: 1000, maxGigsPerMonth: 250, maxRoutes: 15`).
  4. **Missing endpoints & UI**: `GET /v1/config/catalog` (called by `SupportPlansPage`), self-subscribe, assign, cancel, plan-change, proration preview, upgrade-request approve/reject, tariffs/offers/discount-codes CRUD, and SaaS invoices are unimplemented.
  5. **Audit `before` snapshot & SQLite residual**: `handle_upsert_plan` logs `before: {}` instead of fetching prior state; `config-service` still initializes unused `/data/config.db` + `OutboxWorker` despite running `firestore-direct`.
