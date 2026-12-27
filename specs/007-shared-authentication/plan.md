# Implementation Plan: Shared Authentication, Role Lifecycle & User Profile

**Branch**: `007-shared-authentication` | **Date**: 2026-12-23 | **Spec**: [spec.md](./spec.md)

## Summary

Harden the shared authentication, role/approval lifecycle, and self-service profile foundation inside `app/` and `identity-service` (`:4001`) + `firestore.rules`. Reuse existing Firebase Phone OTP (`AuthPages.tsx`), **Supplier** self-signup (`SupplierSignupPage.tsx`), and `session.tsx`, adding the clarified requirements: required 1-step **Buyer** setup (**Name** + **Village**) on new phone OTP sign-in, **60-second** OTP resend cooldown and **3-attempt** lockout requiring **Support** unlock, **Buyer**-only self-service account deletion/deactivation (blocked when active orders or open disputes exist), single non-duplicated **English / తెలుగు** language selector, return-to-destination redirect on session expiry, and strict server-authoritative profile checks. Notifications are explicitly out of scope (handled in `008-notifications`).

## Technical Context

**Language/Version**: TypeScript 5.7 (React 19, Vite 6), Rust 2021 (Axum, Tokio)

**Primary Dependencies**: Firebase Auth (Phone OTP, reCAPTCHA/App Check), Cloud Firestore (`persistentLocalCache`), Firebase Storage (profile photos), `react-router-dom`, `axum`, `tokio`, `logikchain-common` auth middleware

**Storage**: Firebase Auth + Cloud Firestore (`UserProfiles/{uid}`) + `identity-service`

**Testing**: `tsc -b`, `vite build`, `cargo test` in `identity-service`, Playwright E2E (`360–430 px` viewport), Firestore security rules tests

**Target Platform**: Web PWA (`app/`) — mobile-first (`360–430 px` baseline)

**Project Type**: Full-stack web application (`app/` + `microservices/` + `firestore.rules`)

**Performance Goals**: OTP sign-in to role workspace under 45 s; zero horizontal overflow on `360–430 px`; immediate enforcement of status changes (`pending` / `approved` / `suspended` / `locked`)

**Constraints**: Web PWA only (no native Android/iOS); no raw passwords in UI; no offline auth/profile mutation outbox; single-place language selector; App Check enforced; notifications explicitly out of scope

**Scale/Scope**: `LoginPage`, `BuyerOnboardingStep`, `SupplierSignupPage`, `ProfilePage`, `PendingSupplierBanner`, `AccountSuspendedPage`, `identity-service` OTP attempt/lockout + Buyer deletion handlers, `firestore.rules` alignment

## Constitution Check

| Principle | Status | Notes |
| :--- | :---: | :--- |
| I. Contract-First & Single Source of Truth | PASS | Documented in [contracts/auth-api.md](./contracts/auth-api.md) |
| II. Thin Clients & Official-Client Boundary | PASS | Privileged fields read-only in UI and blocked in `firestore.rules` & server handlers |
| III. Server-Authoritative Security & App Check | PASS | `logikchain-common` re-reads live profile status; App Check + 3-attempt lockout enforced |
| IV. Financial Integrity & Audit Immutability | PASS | Buyer deletion preserves immutable financial/audit records; Support unlock audited |
| V. Service Isolation & Direct Firebase Persistence | PASS | Auth/profile identity isolated to `identity-service` + Firebase Auth/Firestore |
| VI. Verification, Type Safety & Env Isolation | PASS | `tsc -b`, `cargo check`, rules tests, and mobile E2E before PR |
| VII. Mobile-Centric UI for All Roles | PASS | `360–430 px` layout, `>= 44×44 px` touch targets, high-contrast status gates |

## Project Structure

### Documentation (this feature)

```text
specs/007-shared-authentication/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/
│   └── requirements.md
└── contracts/
    └── auth-api.md
```

### Source Code (repository root)

```text
app/src/pages/auth/
├── AuthPages.tsx                     # LoginPage (60s cooldown, 3-attempt lockout, 1-step Buyer setup), ProfilePage (Buyer-only delete), UnauthorizedPage (suspended/pending gates)
└── SupplierSignupPage.tsx            # Dedicated /signup/supplier creating pending Supplier accounts
app/src/state/
└── session.tsx                       # Return-to-destination redirect, live profile refresh, safe logout
app/src/shared/
└── guard.tsx                         # Route role & status guards (pending Supplier preview/draft vs suspended block)
app/src/i18n/
└── strings.ts                        # Complete EN/TE translations for auth, gates, profile
firestore.rules                       # Verify self-service keys (add `locale` if needed, keep privileged keys forbidden — delegate edits to firestore-rules-author)
microservices/rust-services/services/identity-service/src/
└── main.rs                           # Lockout/unlock endpoints, 1-step Buyer onboarding, Buyer-only deactivation check, duplicate-phone guard
```

## Complexity Tracking

No constitution violations requiring justification.
