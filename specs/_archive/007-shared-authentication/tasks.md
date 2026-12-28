# Tasks: Shared Authentication, Role Lifecycle & User Profile

**Input**: Design documents from `/specs/007-shared-authentication/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/auth-api.md](./contracts/auth-api.md)

**Organization**: Tasks are grouped by user story (`US1`–`US4`) with foundational `identity-service` and `firestore.rules` updates first.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (`US1`, `US2`, `US3`, `US4`)

---

## Phase 1: Setup & Rules

- [ ] T001 [P] Update EN/TE copy for 60s OTP cooldown, 3-attempt lockout/Support unlock, 1-step Buyer setup (Name + Village), pending/suspended status screens, and Buyer-only deactivation in `app/src/i18n/strings.ts`
- [X] T002 [P] Delegate `firestore.rules` update to `firestore-rules-author` subagent to allow `UserProfile.locale` in `profileSelfServiceKeys()` and ensure `UserProfile.otpLocked`, `UserProfile.otpFailedAttempts`, and `UserProfile.otpLastSentAt` are in `profileForbiddenKeys()` per `data-model.md`
- [X] T003 [P] Add typed API methods (`otpCheck`, `otpFailedAttempt`, `completeBuyerOnboarding`, `deleteBuyerAccount`, `supportUnlockOtp`) in `app/src/api/microservices.ts`

---

## Phase 2: Foundational (Backend Guards in `identity-service`)

- [ ] T004 Implement `POST /v1/auth/otp/check` (60s cooldown via `UserProfile.otpLastSentAt` + `UserProfile.otpLocked` check) and `POST /v1/auth/otp/attempt` (increment `UserProfile.otpFailedAttempts`, lock at 3 attempts) in `microservices/rust-services/services/identity-service/src/main.rs`
- [ ] T005 Implement `POST /v1/support/users/:uid/unlock-otp` (Support-only, resets `UserProfile.otpFailedAttempts` & `UserProfile.otpLocked`, writes immutable audit entry) in `microservices/rust-services/services/identity-service/src/main.rs`

**Checkpoint**: OTP throttling, lockout, and Support unlock are active server-side.

---

## Phase 3: User Story 1 - Phone OTP Sign-In & First-Time Buyer Setup (Priority: P1) 🎯 MVP

**Goal**: Phone OTP sign-in with 60s cooldown, 3-attempt lockout, subtle Support Sign In link, and required 1-step Buyer setup (Name + Village) for new phone numbers.

**Independent Test**: Sign in with a fresh phone number on `360–430 px`, complete 1-step Name + Village form, land in `/shop`; verify 60s resend timer and 3-attempt lockout banner.

- [ ] T006 [US1] Implement `POST /v1/auth/onboarding/buyer` requiring `UserProfile.name` and valid configured `UserProfile.villageId` to create `role: "buyer", status: "approved"` in `microservices/rust-services/services/identity-service/src/main.rs`
- [X] T007 [US1] Update `LoginPage` in `app/src/pages/auth/AuthPages.tsx` to call `otpCheck`/`otpFailedAttempt`, display 60s resend countdown and 3-attempt lockout Support contact screen, and render the required 1-step **Buyer** setup (**Name** + **Village**) when `needsBuyerOnboarding` is returned
- [ ] T008 [US1] Verify public home/footer exposes the subtle **Support Sign In** link routing to `/login` cleanly in `app/src/pages/public/PublicPages.tsx`

---

## Phase 4: User Story 2 - Supplier Self-Signup & Support-Provisioned Onboarding (Priority: P1)

**Goal**: Dedicated `/signup/supplier` creates `pending` Supplier accounts without overwriting existing accounts; Support-provisioned accounts authenticate without raw passwords.

- [ ] T009 [US2] Verify duplicate-phone rejection (`409 PHONE_EXISTS`) on `POST /v1/auth/supplier-signup` in `microservices/rust-services/services/identity-service/src/main.rs`
- [ ] T010 [US2] Align `SupplierSignupPage` in `app/src/pages/auth/SupplierSignupPage.tsx` to handle duplicate-phone errors, OTP lockout/cooldown feedback, and clear `pending` status handoff to `/dashboard`

---

## Phase 5: User Story 3 - Role Routing, Status Gates & Session Recovery (Priority: P1)

**Goal**: Live server-authoritative status checks, clear `pending`/`suspended` gates, safe sign-out, and return-to-destination redirect after session expiry.

- [X] T011 [US3] Persist `returnTo` route on auth redirect/session expiry and restore it post-login (if authorized for caller's role) in `app/src/state/session.tsx` and `app/src/shared/guard.tsx`
- [X] T012 [US3] Polish `pending` **Supplier** banner (read-only preview + draft **Inventory**/**Routes**, active **Gig** publishing blocked) and `suspended` screen (showing `UserProfile.suspensionReason` + support contact) in `app/src/shared/guard.tsx` and `app/src/pages/auth/AuthPages.tsx`

---

## Phase 6: User Story 4 - Self-Service Profile, Buyer-Only Deletion & Single Language Selector (Priority: P2)

**Goal**: Safe self-service profile editing, Buyer-only account deactivation, and single non-duplicated EN/TE selector across auth/profile screens.

- [ ] T013 [US4] Implement `DELETE /v1/auth/account` (rejects non-`buyer` roles with `403`, blocks with `409` if active orders or open disputes exist, scrubs mutable PII, sets `UserProfile.status = "deactivated"`, preserves immutable audit/financial records) in `microservices/rust-services/services/identity-service/src/main.rs`
- [X] T014 [US4] Update `ProfilePage` in `app/src/pages/auth/AuthPages.tsx` to show **Delete / Deactivate Account** for **Buyers** only (other roles see Support request note) and enforce read-only display for privileged fields (`role`, `status`, `supplierId`, `activeSubscriptionId`)
- [ ] T015 [US4] Remove any duplicate language selector on `LoginPage`, `ProfilePage`, and status-gate screens so exactly one EN/TE selector renders per screen in `app/src/pages/auth/AuthPages.tsx`

---

## Phase 7: Polish & Verification

- [ ] T016 [P] Add mobile-viewport (`360–430 px`) Playwright E2E suite verifying 1-step Buyer setup, 60s cooldown, 3-attempt lockout, return-to-destination redirect, Buyer-only deletion, and single language selector in `app/tests/e2e/pwa/technical/auth-lifecycle.spec.ts`
- [ ] T017 Run `npm --prefix app run build`, `cargo check` in `microservices/rust-services/services/identity-service`, and Firestore rules tests

## Dependencies & Execution Order

- **Phase 1–2** (`T001`–`T005`) unlock all user stories (`T006`–`T015`).
- **MVP Scope**: Phases 1–3 (`T001`–`T008`) for Phone OTP + lockout + 1-step Buyer setup.
- **Note**: `T002` (`firestore.rules`) MUST be executed by the `firestore-rules-author` subagent.
