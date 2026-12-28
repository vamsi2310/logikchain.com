# Implementation Plan: Identity & Access

**Branch**: `001-identity-access` | **Date**: 2026-12-28 | **Spec**: [spec.md](./spec.md)

## Summary

Harden and complete the **Identity & Access** foundation across `identity-service` (`:4001`), `firebase-bridge` (`:4050`), API Gateway, `firestore.rules`, and `app/`. Key deliverables: eliminate the `PATCH /v1/users/:uid` privilege-escalation defect via a strict self-service allow-list; standardize `status` strictly to `pending | approved | suspended | rejected | deactivated` (migrating `active` → `approved`); keep `"vehicle"` machine enum (UI label **Driver**) and remove self-service `RoleRequests`; enforce unconditional audited Support proxy access (`X-Supplier-Context` + `onBehalfOfId` + reason, financial mutations still blocked); migrate `identity-service` user/OTP throttle state off SQLite directly onto Cloud Firestore via `firebase-bridge`; separate raw E.164 phones strictly into `UserPii/{uid}`; enforce live profile status re-reads & App Check fail-closed; revoke refresh tokens on suspend/phone-change; and implement missing `/v1` endpoints (`POST /v1/suppliers`, `POST /v1/auth/onboarding/buyer`, `DELETE /v1/auth/account`, `POST /v1/support/users/:uid/unlock-otp`, `POST /v1/buyers/:id/role`, `POST /v1/merchants/:id:disassociate`).

## Technical Context

**Language/Version**: TypeScript 5.7 (React 19, Vite 6), Rust 2021 (Axum, Tokio), Node.js `>=22` (`gateway`, `firebase-bridge`)

**Primary Dependencies**: Firebase Auth (Phone OTP, custom claims `{ role, status }`), Web App Check, Cloud Firestore via `firebase-bridge` (`firebase-admin` SDK), `logikchain-common` (`auth.rs`, `bridge_client.rs`), React Router

**Storage**: **Cloud Firestore exclusively** for `UserProfiles`, `UserPii`, and `OtpThrottle` (remove local SQLite `user_profiles` & `otp_throttle` tables from `identity-service` per Constitution v2.2.0 Principle V)

**Testing**: `tsc -b`, `vite build`, `cargo check`/`cargo test` in `identity-service`, Firestore security rules tests (`UserProfiles`, `UserPii`), Bruno `/v1/auth` & `/v1/identity` suites, Playwright mobile E2E (`360–430 px`)

**Target Platform**: Web PWA (`app/`, `360–430 px` primary viewport) + Cloud Run (`asia-south1`: `api-gateway`, `identity-service`, `firebase-bridge`)

**Project Type**: Full-stack web application (`app/` + `microservices/` + `firestore.rules`)

**Performance Goals**: Live profile re-read adds minimal latency via gateway/service read path (zero stale hour-old JWT bypass); OTP cooldown/lockout check fails closed and stays consistent across horizontal replicas; zero horizontal overflow at `360–430 px`

**Constraints**: Web PWA only (no native Android/iOS); zero raw passwords anywhere; zero raw E.164 phone numbers outside `UserPii`; Support strictly online-only with zero offline mutation outbox; `>= 44×44 px` touch targets

**Scale/Scope**: Auth/OTP/Onboarding/Profile pages, Support Users Directory, Supplier Partner Management, `identity-service`, `firebase-bridge` identity handlers, `gateway` auth/proxy middleware, `firestore.rules`, out-of-domain route decoupling (`/v1/shops`, `/v1/merchant/calendar`, `/v1/notifications/:id/read`)

## Constitution Check (Honest Baseline vs Planned State)

| Principle | Current Code | Planned State | Notes / Remediation |
| :--- | :---: | :---: | :--- |
| I. Contract-First & Single Source of Truth | **WARN** | PASS | Several frontend/Bruno calls hit missing endpoints; `contracts/identity-api.md` becomes the authoritative `/v1` contract. |
| II. Thin Clients & Official-Client Boundary | **FAIL** | PASS | `ProfilePage` currently writes directly to Firestore (`updateDoc`). Plan routes all profile edits through `PATCH /v1/users/:uid`. |
| III. Server-Authoritative Security, Identity & App Check | **FAIL** | PASS | `PATCH /v1/users/:uid` lets callers mutate `role`/`status`; `authMiddleware` trusts stale JWTs; App Check fails open unless `ENFORCE_APP_CHECK=true`; `POST /v1/suppliers/signup` trusts body phone; `suspend` doesn't revoke refresh tokens. All remediated in this plan. |
| IV. Financial Integrity & Audit Immutability | **WARN** | PASS | Remove client-side `recordSupportAudit` calls in `SupportUsersPage`; emit atomic server-side `AuditLogEntries` (`003-audit-governance`) on all Support/identity mutations including real `before`/`after`. |
| V. Service Isolation & Direct Firebase Persistence | **FAIL** | PASS | `identity-service` currently stores `user_profiles` & `otp_throttle` in local SQLite (`identity.db`). Plan removes domain SQLite in favor of direct Cloud Firestore via `firebase-bridge`. Also decouples out-of-domain routes (`/v1/shops`, `/v1/merchant/calendar`, `/v1/notifications/:id/read`). |
| VI. Verification, Type Safety & Env Isolation | **WARN** | PASS | Bruno `00-auth` tests legacy email/password instead of Phone OTP; update Bruno suites + add Firestore rules tests for `UserProfiles`/`UserPii` + Playwright `360–430 px` auth flows. |
| VII. Mobile-Centric UI for All Roles | **PASS** | PASS | Keep mobile-first layouts (`360–430 px`, `>= 44×44 px` touch targets) across Auth, Onboarding, Profile, Unauthorized, and Support Users screens. |

## Project Structure

### Documentation (this feature)

```text
specs/001-identity-access/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/requirements.md
└── contracts/identity-api.md
```

### Target Source Files

```text
microservices/
├── packages/common/src/auth.ts                                # Live profile re-read (reject non-approved), fail-closed App Check in test/prod
├── services/gateway/src/index.ts                              # Unconditional audited X-Supplier-Context proxy; block restricted financial mutations
├── services/firebase-bridge/src/index.ts & bridge.ts          # Strict field allow-list, UserPii separation on all writes, revokeRefreshTokens, active->approved migration
├── rust-services/crates/logikchain-common/src/auth.rs         # Remove empty-status -> "approved" default; enforce live status
└── rust-services/services/identity-service/src/main.rs        # Direct Firestore via BridgeClient (drop SQLite user_profiles/otp_throttle); add missing endpoints; enforce ensure_supplier_scope; fix mojibake mask_phone
firestore.rules                                                # Tighten UserProfiles self-update keys & supplier read scope (delegate edits to firestore-rules-author)
app/src/
├── types/domain.ts                                            # Align UserStatus to pending|approved|suspended|rejected|deactivated
├── pages/auth/AuthPages.tsx & SupplierSignupPage.tsx          # Route Profile edits via /v1; add OTP throttle to SupplierSignupPage; fail-closed OTP checks
├── pages/support/SupportPages.tsx                             # Remove hardcoded test_operator_01/sup_ongole_01, client filter (pwa/android/ios), client-side audit calls; wire unlock-otp & createSupplier
└── api/microservices.ts & support.ts                          # Align /v1/identity endpoints & idempotency keys
```

## Complexity Tracking

No unjustified Constitution exceptions. Removing SQLite `user_profiles` and `otp_throttle` from `identity-service` resolves Principle V, and moving `ProfilePage` writes behind `/v1` resolves Principle II.
