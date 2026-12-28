# Data Model: Identity & Access (`001-identity-access`)

All collections live directly in **Cloud Firestore** (sole system of record — zero local SQLite tables in `identity-service`).

## `UserProfiles/{uid}`
- `uid: string` *(opaque Firebase Auth UID preferred; legacy IDs read-compatible during transition)*
- `role: "buyer" | "merchant" | "vehicle" | "supplier" | "support"` *(`"vehicle"` displayed as **Driver** in UI)*
- `status: "pending" | "approved" | "suspended" | "rejected" | "deactivated"` *(no `"active"` alias)*
- `supplierId?: string` *(set on `supplier` org owner and associated `merchant`/`vehicle` partners)*
- `name: string`, `displayName?: string`, `firstName?: string`, `lastName?: string`, `photoUrl?: string`
- `phoneMasked?: string` *(e.g. `+91******1234` — never raw E.164)*
- `phoneHash?: string` *(HMAC-SHA256 keyed lookup hash — never plaintext)*
- `villageId?: string` *(FK → `Villages/{villageId}` owned by `002-platform-config`)*
- `address?: string`, `locale: "en" | "hi" | "te" | "kn" | "ta" | "mr"`
- `companyName?: string`, `gstNumber?: string`, `vehicleCount?: number`, `regionServed?: string`, `productCategories?: string[]`, `kycStatus?: "pending" | "verified" | "rejected"` *(supplier fields)*
- `shopDetails?: object`, `vehicleNumber?: string`, `vehicleType?: string` *(descriptive non-privileged metadata)*
- `activeSubscriptionId?: string` *(read-only reference; owned by `014-subscriptions-billing`)*
- `approvedBy?: string`, `approvedAt?: Timestamp`
- `rejectionReason?: string`, `rejectedBy?: string`, `rejectedAt?: Timestamp`
- `suspensionReason?: string`, `suspendedBy?: string`, `suspendedAt?: Timestamp`
- `deactivatedAt?: Timestamp` *(Buyer-only self-service deactivation)*
- `createdAt: Timestamp`, `updatedAt: Timestamp`

**Firestore Rule Constraints**:
- `allow create, delete: if false;` (backend-only)
- `allow read`: self (`uid == userId`), `isSupport()`, or approved supplier for own partners (`resource.data.supplierId == callerSupplierId`). *(Tighten broad `role == "supplier"` public read to non-PII public summary or backend `/v1/suppliers`.)*
- `allow update`: **prefer `/v1` API only** (`allow write: if false` once `ProfilePage` migrates off direct `updateDoc`); during migration restrict strictly to non-privileged keys and forbid `role`, `status`, `supplierId`, `activeSubscriptionId`, `deviceTokens`, `otp*`, `isAdmin`, `permissions`, `panNumber`, `activeBeneficiaryId`, `payoutMethod`.

## `UserPii/{uid}`
*(Backend Admin SDK only — `allow read, write: if false` for all clients including Support)*
- `uid: string`
- `phoneNumber: string | null` *(E.164 format; set to `null` upon Buyer deactivation scrub)*
- `email?: string | null`
- `updatedAt: Timestamp`

## `OtpThrottle/{phoneHash}`
*(Backend-only central store — replaces SQLite `otp_throttle`; `allow read, write: if false` for all clients)*
- `phoneHash: string` *(HMAC-SHA256 of normalized E.164 phone)*
- `lastSentAt: Timestamp` *(set only after OTP challenge dispatch succeeds)*
- `failedAttempts: number` *(0..3)*
- `locked: boolean` *(true when `failedAttempts >= 3`)*
- `lockedAt?: Timestamp`
- `unlockedBy?: string`, `unlockedReason?: string`, `unlockedAt?: Timestamp`
- `updatedAt: Timestamp`

## Removed / Excluded Entities
- **`DelegatedAccessGrants`**: Excluded per 2026-12-28 Q2 decision (unconditional audited Support proxy).
- **`RoleRequests`**: Excluded per 2026-12-28 Q3 decision (Supplier/Support provisioning only).

## State Transitions (`status`)
```text
(new Buyer)    ──▶ approved
(new Supplier) ──▶ pending ──(approve)──▶ approved
                   pending ──(reject + reason)──▶ rejected
(non-Support)  ──▶ approved ──(suspend + reason + revoke tokens)──▶ suspended ──(restore + reason)──▶ approved
(Buyer only)   ──▶ approved ──(deactivate, 0 active orders/disputes)──▶ deactivated (terminal, UserPii scrubbed)
```
