# Research: Shared Authentication, Role Lifecycle & User Profile (`007-shared-authentication`)

## Decision 1: New Phone OTP Sign-In Requires 1-Step Buyer Setup
- **Decision**: When `bootstrapAuth` detects a brand-new UID without an existing `UserProfile`, keep the user in a gated `/onboarding/buyer` step collecting **Name** and **Village** (loaded from configured villages) before creating the `approved` **Buyer** profile and routing to `/shop`.
- **Rationale**: User clarification Q1 — village selection is mandatory to discover **Gigs** and **Merchant** pickup shops.
- **Alternatives considered**: Auto-creating a village-less **Buyer** profile (rejected by user).

## Decision 2: 60-Second Cooldown & 3-Attempt Lockout Requiring Support Unlock
- **Decision**: Enforce a client **and** server **60-second** OTP resend cooldown timer, plus a server-tracked `otpFailedAttempts` counter keyed by normalized phone/UID. At `3` failed attempts, set `otpLocked: true` and block further OTP sign-in until **Support** triggers an audited unlock endpoint.
- **Rationale**: User clarification Q2 — strict fraud/brute-force protection posture.
- **Alternatives considered**: Provider-only throttling or 15-minute auto-unlock (rejected by user).

## Decision 3: Buyer-Only Self-Service Account Deactivation
- **Decision**: Expose **Delete / Deactivate Account** only when `role === "buyer"`. Server verifies zero non-terminal orders (`placed`, `in_transit`, `ready_for_pickup`) and zero open disputes; if clear, anonymizes mutable PII, disables sign-in / sets `status: "deactivated"`, and preserves immutable order/financial/audit records. Other roles see a **Request Deactivation via Support** note.
- **Rationale**: User clarification Q3 — protects operational custody and financial traceability for **Merchant**, **Driver**, and **Supplier** accounts.
- **Alternatives considered**: All-role self-deletion or Support-only deletion for all roles (rejected by user).

## Decision 4: Single-Place Language Selector
- **Decision**: Ensure auth, status-gate, and profile pages render the **English / తెలుగు** selector in **one** place only (removing any duplicate selector between `PublicLayout` header and `LoginPage` card).
- **Rationale**: Aligns directly with `001-website-home-page` and `007-shared-authentication` FR-010.

## Decision 5: `firestore.rules` Self-Service Field Allowlist
- **Decision**: Allow `locale` in `profileSelfServiceKeys()` (alongside `name`, `firstName`, `lastName`, `photoUrl`, `villageId`, etc.) while keeping `role`, `status`, `supplierId`, `activeSubscriptionId`, `otpLocked`, and `otpFailedAttempts` strictly forbidden. Rules edits MUST be delegated to `firestore-rules-author`.
- **Rationale**: Prevents privilege escalation and lockout bypass while allowing users to persist their language preference.
