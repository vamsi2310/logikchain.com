# API Contract: Identity & Access (`001-identity-access`)

All endpoints route through the API Gateway (`/v1/**`) with Web App Check enforced (fail-closed in test/prod). Protected mutations re-read the caller's live `UserProfiles/{uid}` and reject non-`approved` statuses (except explicit onboarding/signup flows below). All Support mutations are online-only, require `idempotencyKey`, and write immutable `AuditLogEntries` (`003-audit-governance`) server-side.

## Pre-Login Public Endpoints (App Check Only)

| Method | Path | Purpose | Key Rules |
| :--- | :--- | :--- | :--- |
| `POST` | `/v1/auth/otp/check` | Check resend cooldown & lockout before sending OTP | Central Firestore `OtpThrottle`; 60s cooldown; fail-closed if unavailable; does NOT advance `lastSentAt` until SMS dispatch succeeds |
| `POST` | `/v1/auth/otp/attempt` | Record OTP verification outcome (`success` resets, `failure` increments) | Locks after 3 consecutive failures; does NOT reset `lastSentAt` on failure; fail-closed |

## Authenticated Self-Service Endpoints

| Method | Path | Purpose | Key Rules |
| :--- | :--- | :--- | :--- |
| `POST` | `/v1/auth/bootstrap` | Hydrate/create auth record & custom claims `{ role, status }` | Never defaults new users to `"active"`; preserves existing profile role/status |
| `POST` | `/v1/auth/onboarding/buyer` | Complete 1-step Buyer setup (`name`, `villageId`) | Validates active village (`002`); creates `role: "buyer"`, `status: "approved"`, `UserPii/{uid}` |
| `POST` | `/v1/suppliers/signup` | Self-service Supplier signup (`companyName` <= 120, optional metadata) | Verifies phone from Auth token (ignores body phone); `409 PHONE_EXISTS` on duplicate; never overwrites existing account; sets `role: "supplier"`, `status: "pending"` |
| `GET` | `/v1/users/me` | Return caller's profile (masked phone) | Live Firestore read |
| `GET` | `/v1/users/:uid` | Read own profile (or any profile for Support) | Rejects cross-user reads for non-Support |
| `PATCH` | `/v1/users/:uid` | Update allowed non-privileged profile fields | Strict allow-list; returns `403` on any privileged field (`role`, `status`, `supplierId`, `activeSubscriptionId`, `otp*`, `isAdmin`, `deviceTokens`, financial fields) |
| `DELETE` | `/v1/auth/account` | Buyer-only self-service deactivation | Rejects non-Buyers (`403`); rejects if active orders/returns/disputes exist (`409`); scrubs `UserPii`, revokes tokens, sets `status: "deactivated"` |

## Supplier & Directory Endpoints

| Method | Path | Purpose | Key Rules |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/suppliers` | List approved suppliers (public/buyer summary) | Non-PII summary fields only |
| `GET` | `/v1/suppliers/:supplierId/partners` | List `merchant`/`vehicle` partners | Enforces `ensure_supplier_scope` (Supplier owns `:supplierId`, or Support) |
| `POST` | `/v1/suppliers/:supplierId/partners` | Create/associate partner (`vehicle` or `merchant`) | `ensure_supplier_scope`; initial status `pending` (Supplier) or `approved` (Support); raw phone to `UserPii` only |
| `PATCH` | `/v1/suppliers/:supplierId/partners/:partnerId` | Update/disassociate partner (`disassociate: true`) | `ensure_supplier_scope`; Supplier cannot edit `role`/`status` |
| `POST` | `/v1/merchants/:merchantId:disassociate` | Legacy-compatible alias for clearing `supplierId` | `ensure_supplier_scope`; preserves user account & history |

## Support Endpoints (Online-Only, `role == "support"`, `status == "approved"`)

| Method | Path | Purpose | Key Rules |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/users` | Search/filter directory (`role`, `status`, `villageId`, `q`, `supplierId`) | Masked phone only; `support` accounts shown view-only |
| `POST` | `/v1/users` | Provision `buyer \| merchant \| vehicle \| supplier` (no passwords) | Rejects `role: "support"` and any password field; honors requested `status` (`approved` default, or `pending`); raw phone to `UserPii`; atomic audit |
| `POST` | `/v1/suppliers` | Create Supplier organization + owner profile | Same passwordless rules as `POST /v1/users` with `role: "supplier"`; returns `201` |
| `POST` | `/v1/buyers/:buyerId/role` | Support-only role conversion (`merchant` or `vehicle`) | Updates claims + profile; atomic audit; notifies user (`004`) |
| `POST` | `/v1/users/:uid/approve` | Approve `pending` user/Supplier | Blocks `support` accounts; sets `approved` + claims; audit + `ACCOUNT_APPROVED` notification (`004`) |
| `POST` | `/v1/users/:uid/reject` | Reject `pending` user/Supplier | Mandatory `reason`; blocks `support` accounts; sets `rejected` + claims; audit + `ACCOUNT_REJECTED` notification (`004`) |
| `POST` | `/v1/users/:uid/suspend` *(alias: `/suspension`)* | Suspend non-Support user | Mandatory `reason`; blocks self & `support`; sets `suspended` + claims + **revokes refresh tokens**; atomic audit |
| `POST` | `/v1/users/:uid/restore` *(alias: `DELETE /suspension`)* | Restore suspended user to `approved` | Mandatory `reason`; blocks `support`; updates claims; atomic audit |
| `POST` | `/v1/support/users/:uid/unlock-otp` | Clear `OtpThrottle.locked` & `failedAttempts` | Mandatory `reason`; atomic audit |

## Support Proxy Header Contract
- Requests carrying `X-Supplier-Context: <supplierId>` from an approved `support` caller are permitted unconditionally for operational unblocking and **must** attach `onBehalfOfId: <supplierId>` + `reason` to resulting `AuditLogEntries`.
- Gateway blocks `support` mutations (`403 FINANCIAL_MUTATION_PROXY_BLOCKED`) on `/payouts`, `/payout-requests`, `/beneficiaries`, and `/banking` except explicit review/verify routes (`:verify-manual`, `POST /v1/beneficiaries/:id/verify`, `POST /v1/payouts/:id/review`).

## Secondary Business Profile Endpoints (Two-Profile Model — `1:N` Shops & Vehicles, Company Profile)

| Method | Path | Caller | Purpose & Key Rules |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/shops` | Authenticated | List shops (filter by `ownerUid`, `villageId`, `supplierId`, `activeOnly`); Merchants see own shops when `mine=true` |
| `POST` | `/v1/shops` | **Merchant** (own) or **Support** | Create shop profile (`shopName`, `villageId`, optional `address`, `landmark`, `pincode`, `gstin`, `openingHours`, `isPrimary`) |
| `PATCH` | `/v1/shops/:shopId` | Owning **Merchant** or **Support** | Update shop fields; sets single `isPrimary` shop per owner when `isPrimary: true` |
| `POST` | `/v1/shops/:shopId/deactivate` | Owning **Merchant** or **Support** | Soft-deactivate shop (`isActive: false`, mandatory `reason`) |
| `GET` | `/v1/vehicles` | Authenticated | List vehicles (filter by `ownerUid`, `supplierId`, `activeOnly`); Drivers see own vehicles when `mine=true` |
| `POST` | `/v1/vehicles` | **Driver (`vehicle`)** (own) or **Support** | Create vehicle profile (`vehicleNumber`, `vehicleType`, optional `capacityKg`, `capacityVolumeL`, `refrigerated`, `rcNumber`, `insuranceValidTill`, `isPrimary`) |
| `PATCH` | `/v1/vehicles/:vehicleId` | Owning **Driver** or **Support** | Update vehicle fields; sets single `isPrimary` vehicle per owner when `isPrimary: true` |
| `POST` | `/v1/vehicles/:vehicleId/deactivate` | Owning **Driver** or **Support** | Soft-deactivate vehicle (`isActive: false`, mandatory `reason`) |
| `GET` | `/v1/suppliers/:supplierId/company-profile` | Authenticated | Read non-PII `SupplierProfiles/{supplierId}` (company name, GST/FSSAI, depot, categories) |
| `PUT` | `/v1/suppliers/:supplierId/company-profile` | Owning **Supplier** or **Support** | Upsert company profile (`companyName`, `legalName`, `gstNumber`, `fssaiNumber`, `depotAddress`, `villageId`, `regionServed`, `productCategories`, `contactEmail`, `vehicleCount`); cannot edit `kycStatus` as non-Support |

## Decoupled / Removed Routes
- **Removed** (`001` Q3 = B): `GET/POST/PATCH /v1/users/role-requests`, `*/delegated-access`.
- **Relocated**: `/v1/merchant/calendar` → `006-routes-schedules`; `PATCH /v1/notifications/:id/read` → `004-notifications`; `POST /v1/devices/token` → `004-notifications` (`/v1/notifications/fcm-token`).
