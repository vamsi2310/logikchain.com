# Research: Website Home Page (`001-website-home-page`)

**Date**: 2026-12-21 | **Spec**: [spec.md](./spec.md)

## Decisions

### 1. Public Aggregate Stats Endpoint (Privacy Boundary)
- **Decision**: Expose a single public, unauthenticated read-only endpoint `GET /v1/public/stats` on the API gateway (or `governance-service` / `config-service` via gateway) returning only four integer aggregates: `suppliersCount`, `districtsServedCount`, `merchantsCount`, and `ordersServedCount`.
- **Rationale**: The spec strictly forbids exposing vehicle numbers, live Gig details, Supplier info, or Merchant info to signed-out visitors. Direct Firestore collection reads from `/` for `Gigs` or `Villages` would risk exposing operational data or failing under security rules.
- **Alternatives considered**:
  - Client-side Firestore queries on `Gigs` and `Villages` (current behavior in `app/src/pages/public/PublicPages.tsx`): Rejected because it exposes route stops/vehicle numbers and fails or stalls for unauthenticated visitors.
  - Hardcoded static counters: Rejected because real aggregate counts build stronger supplier credibility.

### 2. Separate Supplier Signup Flow (`/signup/supplier`) with Phone OTP
- **Decision**: Add a dedicated route `/signup/supplier` (`SupplierSignupPage`) reusing Firebase Auth `RecaptchaVerifier` + `sendOtp`/`confirmOtp` from `useSession()`, followed by `POST /v1/suppliers/signup` on `identity-service` to create/update the caller's `UserProfiles/{uid}` document in `pending` status and record the optional Supplier profile fields.
- **Rationale**: Constitution Principle III requires privileged profile fields (`role`, `status`, `supplierId`) to be written exclusively by authorized backend operations rather than direct client Firestore writes. Only `companyName` and OTP-verified `phone` are mandatory; `gstNumber`, `email`, `vehicleCount`, `regionServed`, `productCategories[]`, and `selectedPlanId` are optional.
- **Alternatives considered**:
  - Direct client write to `UserProfiles/{uid}`: Rejected by Constitution Principle III.
  - Reusing `/login` only: Rejected by user clarification — main **Sign In** stays fast and focused for **Buyers**, while **I am a Supplier** → **Create Supplier Account** opens the dedicated signup flow.

### 3. Pending Supplier Preview Gating
- **Decision**: Allow newly registered `supplier` accounts in `pending` status to open a read-only preview of the Supplier Portal and create draft **Inventory** and **Routes**, while blocking active **Gig** publishing, dispatch, partner mutations, and financial actions on both UI and server until Support sets `status: "approved"`.
- **Rationale**: Matches Q2 (Option C) while keeping operational and financial safety gates enforced server-side.
- **Alternatives considered**:
  - Full block screen until approval: Rejected in Q2 clarification.
  - Auto-approval on signup: Rejected due to fraud/KYB risk.

### 4. Single Language Selector Placement
- **Decision**: Render the language selector **once** inside `PublicLayout` (top header bar) and remove the duplicate pill bar currently rendered inside `PublicHomePage`'s hero section (`app/src/pages/public/PublicPages.tsx` lines 117–134).
- **Rationale**: Satisfies Q5 requirement that language selection lives in exactly one place on the page. Complete updated copy ships in `en` and `te`, with `hi`, `kn`, `ta`, and `mr` falling back cleanly to `en` for any new keys.
- **Alternatives considered**:
  - Keeping selector in hero only: Would leave `/suppliers`, `/merchants`, `/drivers`, `/signup/supplier`, and `/login` without consistent header placement.

### 5. Public Supplier Plans Display
- **Decision**: Show exact INR prices, billing cycle, and key limits on every active Supplier plan card on `/` using the existing public plans endpoint (`rustApi.listSupplierPlans()`), with a **Create Supplier Account** button passing `?plan=<planId>` to `/signup/supplier`.
- **Rationale**: Matches Q3 (Option A) and keeps plan pricing single-sourced from platform configuration (`SubscriptionPlans`).
- **Alternatives considered**:
  - Hardcoding plan prices in React copy: Rejected because pricing would drift from Support-managed `SubscriptionPlans`.
