# Implementation Plan: Website Home Page

**Branch**: `001-website-home-page` | **Date**: 2026-12-21 | **Spec**: [spec.md](./spec.md)

## Summary

Redesign the Logikchain public home page (`/`) to keep the main **Sign In** fast for **Buyers** while adding a clear **I am a Supplier** button navigating to a dedicated `/suppliers` qualification page (4 fit statements + education summary + **Create Supplier Account**), which leads to `/signup/supplier` (OTP-verified phone + `companyName` mandatory; GST, email, vehicle count, region served, and product categories optional; account created in `pending` status with draft preview). Standardize all copy on the Canonical Terminology Glossary across `English` and `తెలుగు` (single language selector in header), display aggregate-only public stats (zero PII/vehicle/gig details; neutral `"Launching soon"` / `"Growing"` label when `0` or unavailable), and show exact INR **Supplier Plans** pricing publicly.

## Technical Context

**Language/Version**: TypeScript 5.7 (React 19, Vite 6, Tailwind CSS v4) for `app/`; Rust 2021 (Axum/Tokio) + Node.js >=22 for `microservices/`  
**Primary Dependencies**: `react-router-dom`, `@phosphor-icons/react`, `firebase` (Auth phone OTP + App Check), `vite-plugin-pwa`  
**Storage**: Cloud Firestore (`UserProfiles`, `SubscriptionPlans`, `ProductCategories`, `Villages`) via `firebase-bridge` (sole system of record)  
**Testing**: `tsc -b` + `vite build`, Playwright E2E in `app/`, Bruno `/v1` API contract tests  
**Target Platform**: Web PWA (`app/` — desktop and mobile browsers, sole official client per Constitution v2.0.0)  
**Project Type**: Full-stack web application (`app/` frontend + `microservices/` API gateway & domain services)  
**Performance Goals**: Hero headline, CTAs, and language selector render immediately (LCP < 2.5s) without blocking on public stats/plans fetches  
**Constraints**: Aggregate-only public stats (no vehicle numbers, Gig details, Supplier/Merchant identities); single language selector in header; minimum 44px touch targets; no internal service names/ports on `/`  
**Scale/Scope**: Public `/` home page, `/suppliers` qualification view, `/signup/supplier` onboarding page, aligned `/how-it-works`, `/merchants`, `/drivers`, `/download` info pages, plus `en` & `te` dictionaries

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

- **I. Contract-First & Single Source of Truth**: PASS — `contracts/home-page-api.md` defines `GET /v1/public/stats` and `POST /v1/suppliers/signup` on the shared `/v1` REST contract; mirrors Supplier profile fields in `specs/002-support-agent-portal`.
- **II. Thin Clients & Official-Client Security Boundary**: PASS — Web PWA only; `/signup/supplier` calls backend `POST /v1/suppliers/signup` rather than writing privileged `role`/`status`/`supplierId` directly to Firestore.
- **III. Server-Authoritative Security, Identity & App Check**: PASS — Phone OTP verified via Firebase Auth; backend assigns `role: "supplier"`, `status: "pending"`, and `supplierId`.
- **IV. Financial Integrity, Segregation of Duties & Audit Immutability**: PASS — No payments collected on `/`; `pending` Suppliers are blocked from active dispatch and financial actions until Support approval.
- **V. Service Isolation, Direct Firebase Persistence & Simplicity**: PASS — Uses existing gateway, `identity-service`, and `firebase-bridge` to Firestore.
- **VI. Verification, Type Safety & Environment Isolation**: PASS — Build verified with `npm --prefix app run build` (`tsc -b` + `vite build`) and E2E/contract validation steps in `quickstart.md`.

## Project Structure

### Documentation (this feature)

```text
specs/001-website-home-page/
├── plan.md              # This file
├── research.md          # Phase 0 decisions
├── data-model.md        # Phase 1 entities & rules
├── quickstart.md        # Phase 1 validation guide
├── contracts/
│   └── home-page-api.md # API & route contracts
├── checklists/
│   └── requirements.md  # Spec quality checklist
└── tasks.md             # Phase 2 output (/speckit-tasks — not created here)
```

### Source Code (repository root)

```text
app/src/
├── App.tsx                         # Wire /signup/supplier and aligned public info routes
├── api/microservices.ts            # Add getPublicStats(), supplierSignup()
├── i18n/strings.ts                 # Canonical en + te copy (clean English fallback for others)
├── ui/Layout.tsx                   # Single language selector in PublicLayout header
├── pages/
│   ├── public/PublicPages.tsx      # Supplier-educating home page + I am a Supplier qualification
│   └── auth/SupplierSignupPage.tsx # Dedicated /signup/supplier form with OTP verification
microservices/
├── services/gateway/src/index.ts                       # Public routes for /v1/public/stats & /v1/suppliers/signup
└── rust-services/services/identity-service/src/main.rs # Handle supplier self-signup (pending + profile fields)
```

**Structure Decision**: Extends the existing `app/` Web PWA and `microservices/` gateway + `identity-service` structure without adding new packages or services.

## Complexity Tracking

No Constitution violations require justification.
