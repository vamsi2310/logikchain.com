# Feature Specification: Public Website & Marketing Shell

**Feature Directory**: `016-public-site`
**Created**: 2026-12-28
**Last Refreshed**: 2026-12-30
**Status**: Draft — Reverse-Engineered Baseline (Ready for Clarify)
**Layer**: Layer 4 — Experience & Platform
**Constitution Baseline**: v2.2.0 (Web PWA Only, Mobile-Centric, Direct Firebase Persistence)

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: Public landing page layout and sections, role information pages (`/suppliers`, `/merchants`, `/drivers`), public aggregate stats presentation, Supplier pricing showcase UI, public platform status & microservices inspector (`/status`, `/microservices`), static legal/grievance/contact pages, and PWA install prompt presentation (does NOT redefine signup, auth, or plan APIs)
- **Backend Service / Surface**: Web PWA (`app/src/pages/public/`); reads aggregate stats and active plans via `api-gateway` (`GET /v1/public/stats`, `GET /v1/config/plans?targetRole=supplier`, `GET /health/services`)
- **Affected Portals**: Public / Unauthenticated visitors (and anyone checking `/status`)
- **Dependencies**: `001-identity-access` (sign-in & Supplier signup routes), `014-subscriptions-billing` (active Supplier plan definitions), `017-app-shell-mobile-i18n` (`PublicLayout`, mobile header/drawer, locale selector, `PwaBanner`), `018-runtime-infra-security` (gateway health probes & caching)
- **Migrates From / Legacy Context**: `specs/_archive/001-website-home-page` (presentation & layout only)

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Landing Page Value Proposition, Glossary & Conversion (Priority: P1)

As a prospective **Supplier**, **Merchant**, **Driver**, or **Buyer** visiting the public home page (`/`), I want to understand how Logikchain works in plain language—seeing live platform scale, key domain terms, role pathways, FAQ answers, and clear helpline/signup calls to action—so I can confidently choose my role and start onboarding.

**Why this priority**: The public home page is the sole acquisition funnel and trust anchor for all user roles.

**Independent Test**: Load `/` on both `360–430 px` mobile and desktop viewports. Verify all 10 sections render cleanly with zero horizontal overflow: Hero + live snapshot, Why Suppliers Choose Logikchain (4 cards), How Logikchain Works (4 steps, `#how-it-works`), Key Terms at a Glance (6 glossary cards: Inventory, Pamphlet, Route, Gig, Order Cutoff, Pickup Code), Who Uses Logikchain (4 role cards + Support Sign In link), Public Supplier Plans (`#plans`), Platform Coverage (`#coverage`), Trust & Financial Safety, FAQ accordion (5 items), and Assisted Support + closing CTA banner.

**Acceptance Scenarios**:

1. **Given** a visitor loading `/`, **When** aggregate stats return `0` or fail, **Then** the UI formats gracefully with localized fallback text (`"Growing"` for Suppliers/Merchants, `"Launching soon"` for Districts/Orders) rather than showing broken numbers or blank tiles.
2. **Given** a visitor tapping a role CTA or **How It Works**, **When** clicked, **Then** `/suppliers` links to Supplier signup (`/signup/supplier`), `/merchants` and `/drivers` link to `/login` + helpline (`tel:+918001234567`), and `/how-it-works` jumps to `/#how-it-works`.
3. **Given** a visitor opening the FAQ section, **When** tapping any question, **Then** the `<details>` accordion expands/collapses accessibly without extra scripts.

---

### User Story 2 - Public Supplier Pricing Showcase (Priority: P1)

As a prospective **Supplier**, I want to view current active platform subscription tiers (sorted from lowest price to highest, with `"Custom"` for null prices and a clean fallback card when empty) directly on the home page, so I can evaluate pricing before starting signup.

**Why this priority**: Transparent pricing pre-qualifies Supplier leads before onboarding.

**Independent Test**: Visit `/#plans` with active Supplier plans returned from `014-subscriptions-billing` and confirm ascending sort, billing cycle labels, feature highlights, and fallback card when no plans are returned.

**Acceptance Scenarios**:

1. **Given** active Supplier plans available via `GET /v1/config/plans?targetRole=supplier`, **When** `/#plans` renders, **Then** plans display sorted ascending by price (showing `"Custom"` when price is null) with billing cycle and feature highlights.
2. **Given** no active plans returned (or API unreachable), **When** `/#plans` renders, **Then** a generic `"Flexible Supplier Plans"` card displays linking directly to `/signup/supplier`.

---

### User Story 3 - Role Overview Pages & Assisted Support Routes (Priority: P2)

As a prospective **Supplier**, **Merchant**, or **Driver**, I want dedicated plain-language overview pages (`/suppliers`, `/merchants`, `/drivers`, with `/riders` redirecting to `/drivers` and `/signup` redirecting to `/suppliers`) plus accessible contact, download, roadmap, grievance, and legal info pages, so I can verify eligibility and reach assisted support.

**Why this priority**: Clear role-specific expectations reduce confused signups and support calls.

**Independent Test**: Visit `/suppliers` (4 qualification checks, 6 included modules, `/signup/supplier` CTA), `/merchants` (3 benefits, 3-step day flow), `/drivers` (3 highlights, 3-step gig flow), `/riders` (redirects to `/drivers`), `/signup` (redirects to `/suppliers`), `/help` (redirects to `/contact`), and unknown route `*` (redirects to `/`).

**Acceptance Scenarios**:

1. **Given** a visitor navigating to `/suppliers`, `/merchants`, or `/drivers`, **When** loaded, **Then** role-specific benefits, workflows, helpline callout (`1800-123-4567`), and onboarding CTAs render cleanly on mobile and desktop.
2. **Given** a visitor visiting legacy aliases (`/riders`, `/signup`, `/help`, `/how-it-works`) or unknown paths (`*`), **When** resolved, **Then** they redirect to their canonical destinations cleanly.

---

### User Story 4 - Platform Status & Microservices Inspector (Priority: P2)

As an operator, prospective partner, or **Support** agent, I want to inspect live health across all 12 backend microservices on `/status` and `/microservices` (with fallback catalog metadata when offline, Sync Contract v2 badges, and Support-gated **Flush Outbox CDC** / **Reconcile** controls), so platform uptime and synchronization health are transparent.

**Why this priority**: Provides rapid operational visibility during rural field incidents and rollouts.

**Independent Test**: Visit `/status` and `/microservices` both with gateway reachable and unreachable; verify fallback 12-service catalog renders cleanly when offline and Support-only sync actions reject unauthenticated clicks.

**Acceptance Scenarios**:

1. **Given** any visitor opening `/status` or `/microservices`, **When** `GET /health/services` succeeds, **Then** live service health and Sync Contract v2 badges (`Sync v2`, `Delete Sync`, `Startup Hydrate`, `Reconcile`) display; **When** unreachable, **Then** the fallback 12-service catalog renders without crashing.
2. **Given** an authenticated **Support** agent clicking **Flush Outbox CDC** or **Reconcile**, **When** triggered, **Then** the action executes through the authorized gateway route; **When** clicked unauthenticated, **Then** the gateway rejects it and an error message displays.

---

### Edge Cases

- **Aggregate Stats Caching**: Gateway caches `GET /v1/public/stats` in memory for **60 seconds** (`Cache-Control: public, max-age=60`).
- **Offline Public Rendering**: Static marketing copy, glossary, FAQs, and helpline remain readable even when live stats/plans/health endpoints fail.
- **Hardcoded Support Contact**: Helpline (`1800-123-4567` / `tel:+918001234567`) and Ongole hub address (`Mon–Sat 07:00–20:00 IST`) are currently hardcoded presentation constants.

---

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 (Public Landing Page & Canonical Sections)**: `/` MUST present the Logikchain value proposition, live aggregate stats (with graceful fallback copy when `0`/unavailable), 4-step workflow, 6-term glossary, 4 role cards + Support sign-in link, live Supplier plans showcase, trust/safety section, 5-item FAQ accordion, and assisted-support/closing CTAs.
- **FR-002 (Role Overview Pages & Route Redirects)**: System MUST serve `/suppliers`, `/merchants`, `/drivers`, `/contact`, `/download`, `/roadmap`, `/grievance`, and `/legal/:doc`, and redirect `/how-it-works → /#how-it-works`, `/riders → /drivers`, `/signup → /suppliers`, `/help → /contact`, and unknown paths `* → /`.
- **FR-003 (Public Plans Showcase)**: `/#plans` MUST read active Supplier plans from `014-subscriptions-billing`, sort ascending by price (`"Custom"` for null), and display a clean fallback card when empty or unreachable.
- **FR-004 (Public Aggregate Stats)**: Gateway MUST serve cached (60s) public aggregate counts (`suppliersCount`, `districtsServedCount`, `merchantsCount`, `ordersServedCount`, `updatedAt`) without exposing individual PII or raw records.
- **FR-005 (Status & Microservices Health Page)**: `/status` and `/microservices` MUST probe `GET /health/services`, fall back gracefully to the 12-service catalog when offline, and keep manual CDC flush/reconcile actions strictly authorized to **Support** (`403`/`401` otherwise).
- **FR-006 (Mobile-Centric UI & Web PWA Scope)**: All public pages MUST be mobile-first (`360–430 px` baseline, `>= 44×44 px` touch targets, zero unintended horizontal overflow) for the **Web PWA only**, using canonical role terminology (**Supplier**, **Merchant**, **Driver**, **Buyer**, **Support**).

### Key Entities

- **PublicAggregateStats**: Cached aggregate summary (`suppliersCount`, `districtsServedCount`, `merchantsCount`, `ordersServedCount`, `updatedAt`).
- **ServiceCatalogEntry** *(status fallback)*: Metadata describing each of the 12 backend services and its sync contract capabilities.
- *(Note: `SubscriptionPlan` is owned by `014-subscriptions-billing`, not redefined here.)*

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Prospective users can locate their role overview, pricing, and helpline/signup CTA within 2 taps from `/` on a `360–430 px` mobile viewport.
- **SC-002**: 0 PII records or individual user/order documents are exposed by public aggregate stats or plan endpoints.
- **SC-003**: 100% of public pages render usable content even when backend stats, plans, or health endpoints are temporarily unreachable.
- **SC-004**: 100% of public routes render with zero unintended horizontal overflow and `>= 44×44 px` touch targets on `360–430 px` viewports.

---

## Out of Scope

- Phone OTP sign-in, Buyer onboarding, and Supplier self-signup submission logic — owned by `001-identity-access`.
- Subscription plan CRUD and entitlements — owned by `014-subscriptions-billing`.
- App shell layout, locale switcher, and PWA manifest/service worker — owned by `017-app-shell-mobile-i18n`.
- Native Android/iOS apps — **Web PWA only** per Constitution v2.2.0.

---

## Assumptions

- **Upstream Alignment Notes *(Non-Normative Review Context)***: Current codebase inspection identified these gaps to resolve during `/speckit-clarify`, `/speckit-plan`, and implementation:
  1. **Broken `/v1/public/stats` internal auth**: `gateway/src/index.ts` calls internal services with `{ 'x-user-role': 'support', 'x-user-status': 'approved' }` but **omits `x-user-uid` and Cloud Run OIDC ID token** (and expects `json.orders` where `orders-service` returns a bare array), causing live stats to silently fall back to `0`.
  2. **Localization gaps**: Most public marketing copy (`PUBLIC_NAV`, footer, benefits, glossary, trust points, FAQs, `/suppliers`, `/merchants`, `/drivers`, `/status`, and info pages) is hardcoded English instead of using `useI18n()` across all 6 locales.
  3. **Stubbed legal & grievance pages**: `/legal/terms` and `/legal/privacy` render identical placeholder copy regardless of `:doc`; `/grievance` lacks a working submission form despite referencing SLA tracking.
  4. **Status metadata drift & public action buttons**: `RUST_SERVICES_CATALOG` labels all 12 services as SQLite WAL (`socialConnect.db`), whereas `social-connect-service` is Firestore-direct. Also `/status` exposes **Flush Outbox CDC** / **Reconcile** buttons to unauthenticated visitors (guarded server-side, producing error strings on click).
  5. **No App Check on public stats/config reads**: Intentional for public marketing/plan reads; confirm acceptable risk boundary in `/speckit-clarify` (note `/v1/config/hierarchy` currently permits non-GET methods — tracked in `018-runtime-infra-security`).
