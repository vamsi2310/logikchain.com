# Research: Identity & Access (`001-identity-access`)

## Decision 1: Strict Canonical `status` Enum (`approved`, No `active` Alias)
- **Decision**: Standardize strictly on `pending | approved | suspended | rejected | deactivated` across Firebase Auth custom claims, `UserProfiles`, `gateway`, `logikchain-common/auth.rs`, `firestore.rules`, and `app/src/types/domain.ts`. Run a one-time migration converting all `status: "active"` records/claims (including `bootstrapIdentity` and `create-support-user.mjs`) to `"approved"`.
- **Rationale**: User decision Q1 = Option A; eliminates inconsistent checks across `bootstrapIdentity`, `firestore.rules`, and Constitution v2.2.0 Principle III.
- **Alternatives considered**: Keeping `active` as a permanent alias (rejected — ongoing drift risk).

## Decision 2: Unconditional Audited Support Proxy (`X-Supplier-Context`)
- **Decision**: Any approved `support` agent may operate inside a Supplier's workspace by supplying `X-Supplier-Context: <supplierId>` with a mandatory reason logged as `onBehalfOfId` in `AuditLogEntries`. No `DelegatedAccessGrant` or subscription-tier prerequisite is enforced. Existing gateway financial mutation exclusions (`403 FINANCIAL_MUTATION_PROXY_BLOCKED` on payouts/beneficiaries/banking outside explicit review/verify routes) remain strictly enforced.
- **Rationale**: User decision Q2 = Option B; prioritizes rapid rural operational unblocking while preserving full auditability and financial segregation of duties.
- **Alternatives considered**: Subscription-gated `DelegatedAccessGrant` (`EPIC-01`) (rejected — unnecessary friction for Support unblocking).

## Decision 3: Keep `"vehicle"` Machine Enum; Remove Self-Service `RoleRequests`
- **Decision**: Retain `"vehicle"` as the immutable machine role identifier in Auth claims, Firestore, rules, and `/v1` contracts (displaying **Driver** in all UI copy). Remove Buyer-initiated self-service `RoleRequests` ("Become a Merchant or Driver"); role provisioning/conversion happens solely via Supplier self-signup, Supplier partner management, or Support provisioning.
- **Rationale**: User decision Q3 = Option B; avoids risky breaking claim migrations while eliminating an unused/unimplemented approval queue.
- **Alternatives considered**: Migrating enum to `"driver"` (rejected — unnecessary breaking migration); keeping `RoleRequests` (rejected — extra surface area).

## Decision 4: Direct Cloud Firestore Persistence for `UserProfiles`, `UserPii` & `OtpThrottle`
- **Decision**: Remove local SQLite `user_profiles` and `otp_throttle` tables from `identity-service` and route all reads/writes through `firebase-bridge` directly to Cloud Firestore.
- **Rationale**: Constitution v2.2.0 Principle V prohibits interim SQLite tables for Support/identity/platform state, and container-local `otp_throttle` breaks horizontal scaling/restarts.
- **Alternatives considered**: Retaining SQLite WAL with outbox sync (rejected — breaks multi-instance OTP lockout and violates Principle V).

## Decision 5: Fail-Closed Live Status & Self-Service Field Allow-List
- **Decision**: Replace JWT-only status checks in `gateway`/`authMiddleware` with live profile verification (rejecting non-`approved` callers on mutating routes). Enforce an explicit non-privileged field allow-list in BOTH `identity-service` (`PATCH /v1/users/:uid`) AND `firebase-bridge` (`PATCH /v1/bridge/identity/users/:uid`) — rejecting privileged keys (`role`, `status`, `supplierId`, `supplier_id`, `activeSubscriptionId`, `isAdmin`, `otpLocked`, `otpFailedAttempts`, `otpLastSentAt`, `deviceTokens`, financial fields) with `403`. Separate raw E.164 phone writes exclusively to `UserPii/{uid}` across all create/update paths.
- **Rationale**: Remediates critical privilege-escalation and PII-leak defects discovered during codebase review.
- **Alternatives considered**: Client-side-only Firestore rule restrictions (rejected — doesn't protect Admin SDK/backend routes).

## Decision 6: Decouple Out-of-Domain Routes Currently Hosted in `identity-service`
- **Decision**: Track relocation of `/v1/shops`, `/v1/merchant/calendar` (`006-routes-schedules`), and `PATCH /v1/notifications/:id/read` (`004-notifications`) out of `identity-service` so `001` strictly owns identity/access entities.
- **Rationale**: Preserves Constitution Principle V service isolation and single-source-of-truth taxonomy.
