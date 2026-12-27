# Data Model: Website Home Page (`001-website-home-page`)

**Feature**: `001-website-home-page` | **Date**: 2026-12-21

## 1. Public Read-Only Models

### 1.1 PublicAggregateStats
Returned by `GET /v1/public/stats` (no auth required; zero PII or operational identifiers):
- `suppliersCount` (integer `>= 0`, required): Total approved/active **Suppliers**.
- `districtsServedCount` (integer `>= 0`, required): Distinct districts with active villages.
- `merchantsCount` (integer `>= 0`, required): Total integrated **Merchants**.
- `ordersServedCount` (integer `>= 0`, required): Total **Orders** served to date.
- `updatedAt` (ISO-8601 string, required): Timestamp when counts were computed/cached.

### 1.2 SupplierPlanPreview
Returned by public `GET /v1/plans` (or `GET /v1/supplier-plans`):
- `planId` (string, required)
- `name` (string, required)
- `targetRole` (enum: `"supplier"`, required)
- `priceInr` (number `>= 0`, required)
- `billingCycle` (string, e.g. `"monthly"` | `"annual"`, required)
- `highlights` (string[], optional): Plain-language plan features/limits.
- `limits` (object, optional): Structured limits (e.g. `maxRoutes`, `maxDrivers`, `maxSkus`).

## 2. Supplier Onboarding & Profile Fields

### 2.1 SupplierSignupRequest (`POST /v1/suppliers/signup`)
Submitted after Firebase Phone OTP verification (caller authenticated with valid Firebase ID token):
- `companyName` (string, **required**, non-empty, max 120 chars)
- `phone` (string, E.164, **required**, must match verified Firebase Auth phone number)
- `gstNumber` (string, optional, max 20 chars)
- `email` (string, optional, valid email format if provided)
- `vehicleCount` (integer `>= 0`, optional)
- `regionServed` (string, optional, max 160 chars)
- `productCategories` (string[], optional): Selected active `ProductCategory` IDs/names.
- `selectedPlanId` (string, optional): Plan intent carried from `/#plans`.

### 2.2 UserProfile Extensions (`role === "supplier"`)
Persisted in Firestore `UserProfiles/{uid}` (and mirrored in `specs/002-support-agent-portal/data-model.md`):
- `role`: `"supplier"` (server-assigned)
- `status`: `"pending"` (server-assigned on self-signup; Support transitions to `"approved"` or `"suspended"`)
- `supplierId`: `sup_<shortId>` (server-assigned, immutable)
- `companyName`, `phone`, `gstNumber`, `email`, `vehicleCount`, `regionServed`, `productCategories`, `selectedPlanId`

## 3. State & Access Rules

- **`pending` Supplier permissions**:
  - Allowed: Read-only preview of Supplier Portal; create/edit **draft** `Inventory` items and **draft** `Routes`.
  - Blocked (`403` server-side): Publishing `scheduled` or `running` **Gigs**, dispatching, creating/approving partners, and all financial/payout mutations until `status === "approved"`.
