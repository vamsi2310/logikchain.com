# Data Model: Shared Authentication (`007-shared-authentication`)

## Entities

### `UserProfile` (`UserProfiles/{uid}`)
- **Privileged (server-managed only; forbidden in self-service writes)**:
  - `role: "buyer" | "merchant" | "vehicle" | "supplier" | "support"`
  - `status: "pending" | "approved" | "suspended" | "rejected" | "deactivated"`
  - `supplierId?: string`, `activeSubscriptionId?: string`
  - `suspensionReason?: string`
  - `otpFailedAttempts: number` *(0–3)*, `otpLocked: boolean`, `otpLockedAt?: ISO8601`
  - `otpLastSentAt?: ISO8601` *(60s cooldown check)*
- **Non-privileged (user-editable)**:
  - `name` / `display_name`, `firstName`, `lastName`, `email`, `photoUrl`
  - `villageId` *(mandatory for **Buyer** onboarding)*
  - `locale: "en" | "te" | ...`
- **Supplier Onboarding Metadata (from `/signup/supplier`)**:
  - `companyName` *(mandatory)*, `phone` *(mandatory, OTP-verified)*
  - Optional: `gstNumber`, `email`, `vehicleCount`, `regionServed`, `productCategories[]`, `selectedPlanId`

### `SessionContext` (client runtime state)
- `boot: "loading" | "ready" | "timeout"`
- `user: FirebaseUser | null`
- `profile: UserProfile | null`
- `returnTo: string | null` *(stored in `sessionStorage` when redirected to `/login` after expiry; cleared after post-login redirect)*

## State Transitions (`UserProfile.status`)
- New **Buyer** OTP → 1-step setup (**Name** + **Village**) → `approved`
- New **Supplier** `/signup/supplier` → `pending` (read-only portal + draft **Inventory**/**Routes**; active **Gig** publishing blocked) → **Support** approves (`approved`) or rejects (`rejected`)
- Any role → **Support** suspends → `suspended` (blocks protected mutations immediately via live server profile check) → **Support** restores (`approved`)
- **Buyer** self-service delete (no active orders/disputes) → `deactivated` (PII scrubbed, immutable financial/audit records preserved)
