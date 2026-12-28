# Quickstart Validation: Identity & Access (`001-identity-access`)

## Prerequisites
- `app/` dev server, `api-gateway`, `identity-service` (`:4001`), `firebase-bridge` (`:4050`), Firebase Auth/Firestore emulators (or `dev` project).
- Seeded out-of-band **Support** account (`docs/runbooks/create_support_user_runbook.md` with `status: "approved"`).

## Validation Scenarios
1. **OTP Cooldown, Lockout & Fail-Closed (`360–430 px`)**: Request OTP → confirm 60s cooldown blocks repeat requests across reload. Submit 3 wrong OTPs → confirm `OtpThrottle.locked == true` persists across service restart. Unlock as Support with mandatory reason → verify audit entry and sign-in resumes.
2. **Buyer 1-Step Onboarding**: Sign in with a new phone → complete `name` + active `villageId` → confirm `UserProfiles` has `role: "buyer"`, `status: "approved"`, masked phone only, and raw E.164 exists strictly in `UserPii`.
3. **Supplier Self-Signup Guard**: Sign up via `/signup/supplier` → confirm `status: "pending"`, drafting allowed, active Gig publishing blocked. Replay with an existing phone → confirm `409` without overwriting existing account. Submit mismatched body phone → confirm rejected.
4. **Privilege Escalation Block**: Send `PATCH /v1/users/me` containing `{ "role": "support", "status": "approved", "supplierId": "sup_other" }` → confirm `403` and custom claims unchanged.
5. **Suspension & Immediate Revocation**: Suspend an approved user with mandatory reason → confirm refresh tokens revoked and next mutating API call rejects immediately (without waiting for token expiry). Confirm self-suspension and editing another `support` account are blocked.
6. **Buyer Deactivation**: Attempt `DELETE /v1/auth/account` with an active order → confirm `409`. Clear orders and retry → confirm `status: "deactivated"`, `UserPii` scrubbed, audit/financial history retained.
7. **Support Proxy Context**: Act inside a Supplier workspace with `X-Supplier-Context` → confirm operational actions succeed with `onBehalfOfId` in `AuditLogEntries`, and payout/beneficiary mutation attempts return `403`.
8. **Automated Checks**: `npm --prefix app run lint && npm --prefix app run build`, `cargo check && cargo test` in `identity-service`, Firestore rules tests (`UserProfiles`, `UserPii`), Bruno `01-identity` suite, and Playwright `360–430 px` auth E2E.
