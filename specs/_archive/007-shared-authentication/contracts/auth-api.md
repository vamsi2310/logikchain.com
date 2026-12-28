# API Contract: Shared Authentication (`007-shared-authentication`)

All authenticated requests pass through `/v1/**` with Firebase Auth Bearer token + Web App Check. Mutating endpoints re-read `UserProfiles/{uid}` server-side on every request.

## Endpoints

| Method | Path | Purpose | Key Rules |
| :--- | :--- | :--- | :--- |
| `POST` | `/v1/auth/otp/check` | Pre-check cooldown & lockout before OTP send | Enforces **60s** resend cooldown (`429 OTP_COOLDOWN`) and `otpLocked` (`423 OTP_LOCKED_SUPPORT_REQUIRED`) |
| `POST` | `/v1/auth/otp/attempt` | Record failed OTP verification attempt | Increments `otpFailedAttempts`; sets `otpLocked = true` on attempt **3** |
| `POST` | `/v1/auth/bootstrap` | Resolve existing profile or signal `needsBuyerOnboarding: true` | Never overwrites an existing account's role/status |
| `POST` | `/v1/auth/onboarding/buyer` | Complete 1-step **Buyer** setup | Requires `name` and valid configured `villageId`; creates `role: "buyer", status: "approved"` |
| `POST` | `/v1/auth/supplier-signup` | Create `pending` **Supplier** account | Requires `companyName` + OTP-verified `phone`. Rejects duplicate phone (`409 PHONE_EXISTS`). Stores optional GST/email/vehicles/region/categories/plan. |
| `PATCH` | `/v1/auth/profile` | Update non-privileged profile fields | Rejects (`403`) any payload containing `role`, `status`, `supplierId`, `activeSubscriptionId`, `otpLocked`, `otpFailedAttempts` |
| `DELETE` | `/v1/auth/account` | **Buyer**-only self-service deactivation | Rejects non-`buyer` roles (`403`). Blocks (`409`) if active orders or open disputes exist. Preserves immutable audit/financial records. |
| `POST` | `/v1/support/users/{uid}/unlock-otp` | **Support**-only unlock for locked OTP account | Resets `otpFailedAttempts = 0`, `otpLocked = false`; writes immutable audit log entry |

## Note on Out-of-Scope
Notifications, FCM token registration alerts, SMS/WhatsApp operational templates, and notification preferences are intentionally **excluded** from this contract and live in `008-notifications`.
