# Feature Specification: Identity & Access

**Feature Directory**: `001-identity-access`
**Created**: 2026-12-28
**Last Refreshed**: 2026-12-30
**Status**: Draft — Clarified (Ready for Plan)
**Layer**: Layer 1 — Foundation
**Constitution Baseline**: v2.2.0 (Web PWA Only, Mobile-Centric, Direct Firebase Persistence)

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status values, or access rules.

## Ownership & Boundaries

- **Owns**: User profiles (`UserProfiles`), separated personal contact records (`UserPii`), identity claims (`{ role, status }`), phone OTP sign-in and lockout throttling, new Buyer onboarding, Supplier self-signup, account approval/rejection, suspension/restoration, Buyer account deactivation, Supplier partner association, and Support-as-Supplier proxy context
- **Backend Service**: `identity-service` (`:4001`)
- **Affected Portals**: Public, Auth, Profile, Support, Supplier (and session gating across all portals)
- **Dependencies**: `002-platform-config` (valid village & category selectors), `003-audit-governance` (append-only audit entries & policy consent gate), `004-notifications` (account approval/rejection/suspension alerts)
- **Migrates From / Legacy Context**: `specs/_archive/007-shared-authentication`, identity/signup/approval parts of `specs/_archive/001-website-home-page` & `specs/_archive/002-support-agent-portal`, `_archive/work-management/EPIC-01-IDENTITY-ACCESS.md`, `docs/runbooks/create_support_user_runbook.md`

---

## Clarifications

### Resolved — Session 2026-12-28

- **Q1 (Canonical Status Value)** → **Option A**: Standardize strictly on `pending | approved | suspended | rejected | deactivated` across identity claims and `UserProfiles`; migrate all existing `active` values to `approved` (no permanent `active` alias).
- **Q2 (Support-as-Supplier Proxy Context Policy)** → **Option B**: Unconditional audited **Support** proxy access (`X-Supplier-Context`) with `onBehalfOfId` and mandatory reason for operational unblocking (no `DelegatedAccessGrant` prerequisite); restricted financial mutation blocks remain intact (`403`).
- **Q3 (Role Identifier & Self-Service Role Requests)** → **Option B**: Keep `"vehicle"` as the internal machine role enum (display **Driver** in all UI copy); **remove** Buyer-initiated self-service `RoleRequests` (role changes/provisioning handled exclusively by **Supplier** or **Support**).
- **Q4 (Deactivated Buyer Phone Retention & Re-Signup)** → **Option B**: Keep the phone number bound to the `deactivated` Firebase Auth account and block sign-in/re-signup permanently until **Support** manually reactivates the account or frees the phone number (while still scrubbing `UserPii` contact details and preserving historical financial/audit records).
- **Q5 (Rejected Supplier Resubmission Lifecycle)** → **Option A**: Show the rejection reason to the `rejected` Supplier and allow them to edit their application details and resubmit (returning status to `pending` for **Support** review, with prior rejection history preserved in audit logs).
- **Q6a (Supplier Adding Existing Buyer as Partner)** → **Option B (with SMS OTP validation)**: Send an in-app/SMS invite requiring the **Buyer** to explicitly accept **with SMS OTP validation** before converting their role to `merchant`/`vehicle` and linking `supplierId` (never silently converting the account).
- **Q6b (Supplier Adding Unassociated Driver/Merchant)** → **Option B (with SMS OTP validation)**: Send an in-app/SMS invite requiring the unassociated **Driver (`vehicle`)** or **Merchant** to explicitly accept **with SMS OTP validation** before linking `supplierId`.
- **Q6c (Driver/Merchant Already Linked to Another Supplier — Multi-Supplier Affiliation)** → **Option C (with SMS OTP validation)**: **Drivers (`vehicle`)** and **Merchants** MAY work with **multiple Suppliers** simultaneously (replacing the single-`supplierId` partner assumption). Adding an already-linked Driver or Merchant sends an in-app/SMS invite requiring explicit acceptance **with SMS OTP validation** before adding the new Supplier association; disassociating removes only the calling Supplier's association without affecting other Suppliers. Phones belonging to `supplier` or `support` accounts remain blocked (`409`).
- **Q7 (OTP Lockout Recovery & Expiry)** → **Option B**: **Support** can unlock OTP lockouts by **phone number** (covering unregistered callers with no `uid` yet, in addition to existing accounts), and OTP lockouts also automatically expire after **24 hours**.
- **Q8 (Partner Status After Last Supplier Disassociation)** → **Option A**: Keep `status: "approved"` when a **Driver (`vehicle`)** or **Merchant** is disassociated from their last remaining Supplier so they can still sign in, view historical records, and accept new Supplier invites (with SMS OTP validation); Supplier-scoped operational actions remain unavailable until linked to a Supplier again.

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Phone OTP Sign-In, Throttling & Lockout Recovery (Priority: P1)

As any returning **Buyer**, **Merchant**, **Driver**, **Supplier**, or **Support** user, I want to sign in using my mobile phone number (default `+91`) and a 6-digit one-time passcode (OTP) with clear resend timing and lockout protection, so I can securely access my role workspace without managing passwords.

**Why this priority**: Phone OTP is the sole entry gate for the entire platform and protects rural field accounts from credential stuffing and SMS abuse.

**Independent Test**: On a `360–430 px` viewport, verify phone entry with `+91` default and country selector, verify 60-second resend cooldown, submit 3 incorrect OTP codes to trigger lockout (blocking further attempts until 24-hour expiry or Support unlocks by phone number), verify Support can unlock both registered and unregistered phone numbers, and confirm successful sign-in routes to the caller's role home or saved `returnTo` path.

**Acceptance Scenarios**:

1. **Given** an unauthenticated user on the sign-in screen, **When** they enter a valid phone number and request an OTP, **Then** a 6-digit OTP challenge is issued and a 60-second resend cooldown begins before another code can be requested.
2. **Given** a user requesting an OTP while on cooldown or locked out, **When** they attempt to send or verify another OTP, **Then** the request is rejected server-side with a clear remaining cooldown or account-locked message (never bypassed by reloading or clearing client storage).
3. **Given** a user entering 3 consecutive incorrect OTP codes, **When** the third failure occurs, **Then** the phone/account is locked against further OTP verification until **24 hours** elapse (auto-expiry) or an authorized **Support** agent unlocks it **by phone number** (including unregistered phones with no `uid` yet) with a recorded audit reason.
4. **Given** an expired session when a user was visiting a deep link, **When** they sign back in successfully, **Then** they are returned to their prior allowed route (or their role's default home if the prior route is unauthorized).
5. **Given** an OTP check occurring when the throttling service is unreachable, **When** a user attempts to send or verify an OTP, **Then** the system fails closed (denying the attempt with a clear retry-later message) rather than bypassing lockout limits.

---

### User Story 2 - New Buyer Onboarding (Priority: P1)

As a first-time **Buyer**, I want to verify my phone number and complete a single-step setup providing my name and home village so I can immediately browse **Pamphlets** and place retail orders.

**Why this priority**: Rural buyers expect frictionless onboarding in under 2 minutes without lengthy forms or waiting for manual approval.

**Independent Test**: Sign in with a brand-new phone number, verify the user is prompted for name and home village (loaded from `002-platform-config`), submit the form, and confirm the profile is created as `buyer` with `approved` status and routed to the Buyer shopping home.

**Acceptance Scenarios**:

1. **Given** a phone number with no existing user profile after successful OTP verification, **When** the onboarding step renders, **Then** the user is asked only for their name and a valid selectable village from platform configuration.
2. **Given** a new Buyer submitting a valid name and active village, **When** onboarding completes, **Then** their account is saved with role `buyer`, status `approved`, and a separated private phone record, and they land on the Buyer home screen.
3. **Given** a new Buyer submitting an empty name or invalid/inactive village, **When** they submit, **Then** submission is rejected with clear field-level validation messages.

---

### User Story 3 - Supplier Self-Signup & Pending Approval Workflow (Priority: P1)

As a prospective **Supplier**, I want to sign up through a dedicated **Supplier Sign Up** flow by verifying my phone number and entering my company name (plus optional business details and preferred plan) so I can preview the Supplier workspace and prepare drafts while waiting for **Support** approval.

**Why this priority**: Self-service Supplier acquisition drives platform supply while gating live **Gig** publishing behind **Support** vetting protects Buyers and Merchants.

**Independent Test**: Open `/signup/supplier`, complete OTP verification for a new phone, submit company name and optional metadata, confirm status is `pending` (with duplicate-phone rejected), confirm drafting is allowed while active Gig publishing is blocked, then have **Support** approve or reject (with reason) and confirm status updates and alerts fire.

**Acceptance Scenarios**:

1. **Given** a prospective Supplier on the Supplier Sign Up screen, **When** they verify their phone via OTP and submit a valid company name (up to 120 characters) and optional GST number, email, vehicle count, region served, product categories, and selected plan, **Then** their profile is created with role `supplier`, status `pending`, and a unique supplier organization identifier.
2. **Given** a phone number that already belongs to an existing account, **When** someone attempts Supplier self-signup with that phone number, **Then** the request is rejected with a duplicate-phone conflict error and MUST NOT overwrite the existing user's role or status.
3. **Given** a request whose body phone number does not match the verified authenticated identity's phone number, **When** submitted, **Then** the system rejects the request rather than trusting the body value.
4. **Given** a `pending` Supplier, **When** they sign in, **Then** they can preview their Supplier workspace and prepare drafts (such as Inventory/Routes), while active **Gig** publishing and live operational mutations remain blocked until approved.
5. **Given** a `pending` Supplier reviewed by **Support**, **When** Support approves the account, **Then** status transitions to `approved` (with approver and timestamp) and `004-notifications` is triggered; **When** Support rejects the account, **Then** a mandatory reason is required, status transitions to `rejected`, an immutable audit record is written, and the applicant is notified with the reason.
6. **Given** a `rejected` Supplier signing back in, **When** they view their application screen, **Then** they see the rejection reason and can edit their business details and resubmit their application, transitioning status back to `pending` for **Support** review (with prior rejection history preserved in immutable audit logs) while live operational mutations remain blocked until approved.

---

### User Story 4 - Support Account Directory, Provisioning, Suspension & Restoration (Priority: P1)

As an authorized **Support** agent, I want to search and filter all platform accounts (including a **Pending Approval Queue**), provision new non-Support accounts without passwords, unlock OTP-locked accounts, approve/reject pending Suppliers, and suspend/restore accounts with mandatory audit reasons so I can safely govern platform access online.

**Why this priority**: Central account lifecycle control prevents fraud, unblocks locked rural users, and enforces live access revocation across all services.

**Independent Test**: Sign in as Support (strictly online), filter the directory by role/status/village/search, create a Supplier/Driver/Merchant/Buyer account with `approved` or `pending` toggle (no password fields), suspend a user with a reason and confirm their active session tokens are revoked and subsequent mutating calls are immediately rejected, attempt to suspend self or modify another Support account (blocked), then restore the user with a reason.

**Acceptance Scenarios**:

1. **Given** an authenticated **Support** agent in the Users Directory (strictly online-only), **When** they search by name/phone/ID or filter by role, status (including `pending`), or village, **Then** matching accounts display with masked phone numbers (never exposing raw PII across broad lists).
2. **Given** a Support agent creating a `buyer`, `merchant`, `driver` (`vehicle`), or `supplier` account, **When** they submit valid details and choose initial status (`approved` by default, or `pending`), **Then** the account is provisioned via phone OTP / passwordless onboarding (zero password fields accepted or displayed), and Support account creation through client-facing endpoints is rejected.
3. **Given** a Support agent viewing another `support` account, **When** they inspect it, **Then** it is strictly **view-only** (no edit, approve, reject, suspend, or restore actions permitted).
4. **Given** a Support agent suspending a non-Support user with a mandatory reason, **When** confirmed, **Then** status becomes `suspended`, refresh tokens are revoked, an immutable audit entry is recorded atomically, and every subsequent mutating backend request from that user is rejected immediately based on live profile status (not waiting for an hour-old token to expire).
5. **Given** a Support agent attempting to suspend themselves or omit a reason on reject/suspend/restore/unlock, **When** submitted, **Then** the action is rejected.
6. **Given** a Support agent restoring a suspended user with a mandatory reason, **When** confirmed, **Then** status returns to `approved` and an immutable audit entry is recorded.
7. **Given** a suspended user signing in or hitting a gated screen, **When** rendered, **Then** they see a clear restricted-access screen showing the suspension reason, a **Call Support** option, and **Sign out**.

---

### User Story 5 - Two-Profile Separation (Personal vs Shop / Vehicle / Company) & Buyer Deactivation (Priority: P2)

As a **Merchant**, **Driver**, or **Supplier**, I want my **Personal Profile** (`/profile`) kept strictly separate from my business/operational profile — **Shop Profile** (`/shop-profile`, **1:N** multiple shops for **Merchants**), **Vehicle Profile** (`/vehicle-profile`, **1:N** multiple vehicles for **Drivers**), and **Company Profile** (`/company-profile` for **Suppliers**) — so personal identity stays clean and private while business entities can be managed independently and displayed safely to Buyers and route partners.

**Why this priority**: Keeps personal contact info separated from operational entities, enables multi-shop Merchants and multi-vehicle Drivers, and lets Buyers read clean company/shop/vehicle info without exposing personal `UserProfiles`.

**Independent Test**: Open `/profile` as Merchant/Driver/Supplier and confirm only personal fields appear. Navigate via sidebar/menu to `/shop-profile` (Merchant creates/edits/deactivates multiple shops), `/vehicle-profile` (Driver creates/edits/deactivates multiple vehicles), or `/company-profile` (Supplier edits company details/GST/depot). Attempt to submit privileged fields (`role`, `status`, `supplierId`) and confirm rejection (`403`). Test Buyer deactivation with and without active orders.

**Acceptance Scenarios**:

1. **Given** any authenticated user opening `/profile`, **When** it renders, **Then** it displays **only** personal profile fields (photo, first/last name, language, village, address, masked phone) — never shop, vehicle, or company fields.
2. **Given** an approved **Merchant** navigating to `/shop-profile`, **When** they add, edit, set primary, or deactivate a shop, **Then** multiple `Shops/{shopId}` records (**1:N**) persist for their account with name, address, landmark, village, pincode, GSTIN, and opening hours.
3. **Given** an approved **Driver** navigating to `/vehicle-profile`, **When** they add, edit, set primary, or deactivate a vehicle, **Then** multiple `Vehicles/{vehicleId}` records (**1:N**) persist for their account with registration number, type, capacity (kg/L), refrigeration flag, and optional RC/insurance validity.
4. **Given** an approved **Supplier** navigating to `/company-profile`, **When** they update company details, **Then** `SupplierProfiles/{supplierId}` updates company name, legal name, GST/FSSAI numbers, depot address, village, region served, product categories, and contact email without exposing personal `UserProfiles`.
5. **Given** any caller attempting to modify privileged fields (`role`, `status`, `supplierId`, `activeSubscriptionId`, `otpLocked`, `otpFailedAttempts`, `otpLastSentAt`, `deviceTokens`, or financial/payout fields) via self-service update, **When** submitted, **Then** the request is rejected (`403`) and no privileged attribute or identity claim changes.
6. **Given** a **Buyer** requesting account deactivation, **When** they have any open order, active return, or unresolved dispute, **Then** deactivation is blocked with a clear explanation (`409`).
7. **Given** a **Buyer** with no active orders or disputes confirming deactivation, **When** processed, **Then** their status transitions to `deactivated`, personal identifying contact data in `UserPii` is scrubbed/anonymized, tokens are revoked, the phone remains bound to the `deactivated` auth account (blocking self-service sign-in or re-signup until **Support** manually reactivates or frees the number), and historical financial/audit records remain intact for statutory retention.

---

### User Story 6 - Supplier Partner Management & Support-as-Supplier Proxy Context (Priority: P2)

As an approved **Supplier**, I want to invite/register, view, update, and disassociate my network's **Drivers** and **Merchants** (scoped strictly to my own supplier organization, while allowing those partners to work with multiple Suppliers); and as **Support**, I want to act inside a specific Supplier's workspace using an explicit proxy context while remaining blocked from unauthorized financial mutations.

**Why this priority**: Suppliers manage rural fleets and partner shops directly, and Support needs safe, audited cross-workspace assistance without leaking data between Suppliers.

**Independent Test**: As Supplier A, list and create a partner (`vehicle` or `merchant`), verify Supplier B can invite the same partner via SMS OTP acceptance without seeing Supplier A's link, and confirm Supplier A disassociating removes only Supplier A's link while preserving Supplier B's link (and when the last link is removed, status remains `approved`). As Support, select a Supplier proxy context, confirm non-financial workspace actions carry the proxy context and audit metadata (`onBehalfOfId`), and confirm payout/beneficiary mutation endpoints remain blocked (`403`).

**Acceptance Scenarios**:

1. **Given** an approved **Supplier** managing partners, **When** they list, invite/create, update, or disassociate a **Driver** or **Merchant** partner, **Then** the operation is strictly scoped to their own `supplierId` (cross-supplier reads, writes, or visibility into a partner's other Supplier affiliations are rejected).
2. **Given** a **Supplier** adding a partner, **When** the phone is brand-new, **Then** the partner is created with initial status `pending` (for Supplier-created) or `approved` (when created by Support), and Suppliers cannot alter a partner's `role` or `status` directly. **When** the phone already belongs to an existing **Buyer**, an **unassociated Driver (`vehicle`) or Merchant**, or a **Driver/Merchant already linked to another Supplier**, the system sends an in-app/SMS invite requiring explicit acceptance with **SMS OTP validation** before converting (for Buyers) or adding the new Supplier association (allowing **multi-supplier** affiliation for Drivers and Merchants). Phones belonging to `supplier` or `support` accounts are rejected (`409`).
3. **Given** a **Supplier** disassociating a **Merchant** or **Driver**, **When** confirmed, **Then** only that Supplier's association is removed without deleting the user's account, historical records, or associations with other Suppliers. If that was the partner's **last** remaining Supplier association, their account `status` remains `approved` so they can still sign in, view history, and accept new Supplier invites (while Supplier-scoped operations remain unavailable until re-linked).
4. **Given** an authorized **Support** agent working in a Supplier's proxy context, **When** they perform allowed operational actions, **Then** every action logs the Support operator alongside the target `supplierId` (`onBehalfOfId`); **When** they attempt restricted financial mutations (payout initiation, beneficiary/banking edits outside explicit review/verify routes), **Then** the request is rejected (`403`).

---

### Edge Cases

- **Rejected Supplier Resubmission**: Only the authenticated owner of a `rejected` Supplier account may edit and resubmit that application back to `pending` (clearing the active rejection banner once resubmitted, while keeping the prior rejection record immutable in `AuditLogEntry`). A separate unauthenticated or different-account attempt using the same phone remains blocked with `409`.
- **Deactivated Account Sign-In / Re-Signup**: Attempting to sign in or register a new account using a phone number bound to a `deactivated` account MUST be blocked with a restricted-access message directing the user to **Support**; only **Support** may manually reactivate the account or release the phone number for re-use (with an immutable audit record and reason).
- **Live Status Re-Read vs Stale Token**: If an account is suspended, rejected, or deactivated 1 minute after issuing a 1-hour session token, every protected mutating request MUST be rejected immediately by re-reading live profile status rather than trusting the stale token.
- **Phone Number Change**: Changing a user's phone number (Support-only) MUST validate E.164 format, reject numbers already bound to another user (`409`), update the private contact record (`UserPii`), update the auth identity, and revoke existing refresh tokens so old sessions cannot persist.
- **Raw Phone Exposure Prevention**: Broad directory queries, Supplier partner lists, and `UserProfiles` documents MUST expose only masked phone numbers (or null + hash) where appropriate; raw E.164 phone numbers live strictly in `UserPii` (backend-only access, never client-readable).
- **App Check Enforcement**: Client-reachable pre-login OTP checks and protected identity endpoints MUST enforce Web App Check (fail-closed in staging/production).
- **Offline Behavior**: Previously loaded profile info may remain viewable from local read cache with an offline indicator, while sign-in, OTP checks, onboarding, profile edits, approvals, suspensions, and partner mutations MUST require live connectivity with zero background mutation outbox.
- **Privilege Escalation via Partial Payload**: Any unknown or forbidden field sent in profile/partner/signup payloads (including `snake_case` or `camelCase` aliases such as `supplier_id`, `supplierId`, `isAdmin`, `role`, `status`) MUST be rejected or strictly ignored based on an explicit allow-list.
- **Suspension Impact on In-Flight Operations**: Suspending a Driver or Supplier blocks future gig starts, assignments, and new mutations; whether already-departed `running` gigs finish cleanly is coordinated with `007-gig-lifecycle`.
- **Single Language Selector & Localization**: Auth and onboarding screens display a single non-duplicated language selector (no duplicate header + card pickers) with clean English fallback for missing translations.

---

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 (Phone OTP Authentication & Lockout)**: System MUST authenticate users solely via phone OTP (default `+91`, 6-digit code) with a server-enforced **60-second resend cooldown** and **lockout after 3 consecutive failed attempts** (auto-expiring after **24 hours**, or cleared earlier by **Support** unlocking **by phone number** for both registered and unregistered callers with a mandatory audit reason), persisted centrally (never relying solely on ephemeral container-local memory) and failing closed if the throttle store is unavailable.
- **FR-002 (New Buyer Onboarding)**: System MUST require brand-new OTP-verified users to complete a 1-step Buyer setup capturing display name and a valid active village (from `002-platform-config`) before granting `buyer` workspace access.
- **FR-003 (Supplier Self-Signup Protection)**: System MUST provide a dedicated `/signup/supplier` flow requiring company name (max 120 characters) and an OTP-verified phone matching the authenticated identity's phone number (optional business metadata and selected plan). System MUST create the account as `supplier` / `pending`, reject duplicate phones (`409`), and never overwrite an existing account's role or status. A `rejected` Supplier owner signing back in MUST be able to view the rejection reason, edit their application metadata, and resubmit to transition `rejected -> pending` for **Support** review (with prior rejection history preserved in immutable audit logs).
- **FR-004 (Authoritative Role & Status Lifecycle)**: Identity claims MUST carry `{ role, status }`, using the strict canonical status set **`pending | approved | suspended | rejected | deactivated`** (all existing `active` values migrated to `approved`, with no permanent alias). Every mutating backend handler MUST re-read the caller's live profile and reject non-`approved` callers (rather than trusting stale tokens).
- **FR-005 (Canonical Role Values & Provisioning)**: System MUST recognize five platform roles using machine identifiers `buyer`, `merchant`, `vehicle` (displayed as **Driver** in UI copy), `supplier`, and `support`—with `support` provisioned strictly out-of-band (never self-assigned or created via public/UI endpoints). Buyer-initiated self-service `RoleRequests` are excluded; non-buyer role onboarding and conversions are performed exclusively through Supplier signup (`FR-003`), Supplier partner management (`FR-011`), or Support provisioning (`FR-006`).
- **FR-006 (Support User Directory & Provisioning)**: Authorized **Support** agents MUST be able to search/filter all accounts (including `pending` queue, role, status, village, keyword), provision `buyer`/`merchant`/`driver`/`supplier` accounts without passwords (default `approved` with optional `pending` toggle), and unlock OTP-locked phone numbers (including unregistered callers without a `uid`) with a mandatory audit reason. Other `support` accounts MUST be strictly view-only, and self-suspension MUST be blocked.
- **FR-007 (Approval, Rejection, Suspension & Restoration)**: **Support** MUST be able to approve or reject (mandatory reason) `pending` Suppliers, and suspend or restore (mandatory reason) non-Support accounts. Suspension MUST immediately revoke active refresh tokens and emit an immutable audit record (`003-audit-governance`). Approval/rejection/suspension MUST trigger recipient alerts via `004-notifications`.
- **FR-008 (Self-Service Profile Allow-List & Thin Client)**: Profile updates MUST route through the backend contract (no direct client writes to `UserProfiles`) and strictly enforce an allow-list of non-privileged fields. Attempting to set privileged fields (`role`, `status`, `supplierId`, supplier associations, `activeSubscriptionId`, OTP lockout flags, device tokens, financial/payout identifiers) MUST be rejected (`403`).
- **FR-009 (PII Separation & Phone Privacy)**: Raw E.164 phone numbers MUST be stored exclusively in `UserPii/{uid}` (never readable directly by any client, including the owner). `UserProfiles/{uid}` MUST contain only masked phone representations and/or salted hashes where needed for lookup/display. Support-triggered phone changes MUST validate E.164 format, enforce uniqueness, update `UserPii` + Auth identity, and revoke refresh tokens.
- **FR-010 (Buyer-Only Self-Service Deactivation)**: Only **Buyers** may request self-service account deactivation. System MUST block deactivation (`409`) when active orders, returns, or disputes exist; otherwise it transitions status to `deactivated`, revokes sessions, scrubs PII in `UserPii`, retains the phone binding on the `deactivated` auth identity to block self-service sign-in/re-signup until **Support** manually reactivates or frees the number (audited with mandatory reason), and retains historical financial/audit records.
- **FR-011 (Multi-Supplier Partner Associations, Scoping & Support Proxy Context)**: **Drivers (`vehicle`)** and **Merchants** MAY hold concurrent associations with **multiple Suppliers** (strictly isolated so each Supplier sees and manages only its own association). Suppliers MUST only list, invite/create, update, or disassociate their own `supplierId`'s `merchant` and `vehicle` partner associations (without modifying partner `role`/`status` or seeing/affecting other Suppliers' links). Removing a partner's last remaining Supplier association leaves their account `status` as `approved` (able to sign in, view history, and accept new Supplier invites), while Supplier-scoped operations remain unavailable until re-linked. If a Supplier attempts to add a phone belonging to an existing **Buyer**, an **unassociated Driver/Merchant**, or a **Driver/Merchant already linked to another Supplier**, the system MUST send an in-app/SMS invite requiring explicit acceptance with **SMS OTP validation** before converting the role (for Buyers) or adding the new Supplier association; existing `supplier` and `support` phones MUST be rejected (`409`). Approved **Support** agents retain unconditional, audited proxy access into a Supplier's workspace using an explicit proxy context (`X-Supplier-Context`) with `onBehalfOfId` and mandatory reason (no `DelegatedAccessGrant` required), while remaining blocked (`403`) from restricted financial mutations (payouts/beneficiaries/banking outside explicit review/verify actions).
- **FR-012 (Direct Firebase Persistence & Support Online-Only)**: Per Constitution v2.2.0 Principle V, Cloud Firestore (Firebase) MUST be the sole system of record for `UserProfiles`, `UserPii`, and OTP throttle state—with zero interim local SQLite tables for Support or identity/OTP state. All mutating identity and Support operations MUST be strictly online-only with zero background mutation outbox.
- **FR-013 (App Check & Zero Password Exposure)**: All client-reachable endpoints (including pre-login OTP checks) MUST enforce Web App Check (fail-closed in test/prod). No UI screen or `/v1` user-creation endpoint may accept, store, log, or display raw passwords.
- **FR-014 (Mobile-Centric UI, Web PWA Scope & Canonical Copy)**: All sign-in, signup, onboarding, profile, restricted-access, and Support account-management screens MUST be designed mobile-first (`360–430 px` baseline, `>= 44×44 px` touch targets, zero horizontal overflow, stacked cards/sheets) for the **Web PWA only**, using canonical terminology (**Supplier**, **Merchant**, **Driver**, **Buyer**, **Support**) and a single non-duplicated language selector per screen.

### Key Entities

- **UserProfile** (`UserProfiles/{uid}`): **Personal profile only** — non-secret account profile storing `uid`, `role`, `status`, `supplierId` (for `supplier` organization owners), multi-supplier associations (for `merchant`/`vehicle` partners linked to one or more Suppliers), `firstName`, `lastName`, `name`/`displayName`, `photoUrl`, `address`, `villageId`, `locale`, masked phone/hash, `activeSubscriptionId` (owned by `014-subscriptions-billing`), approval/rejection/suspension metadata & reasons, and timestamps.
- **Shop** (`Shops/{shopId}` — **1:N per Merchant**): `shopId`, `ownerUid`, `supplierId?`, `shopName`, `address`, `landmark?`, `villageId`, `pincode?`, `gstin?`, `openingHours?`, `isPrimary`, `isActive`, and timestamps.
- **Vehicle** (`Vehicles/{vehicleId}` — **1:N per Driver**): `vehicleId`, `ownerUid`, `supplierId?`, `vehicleNumber`, `vehicleType`, `capacityKg?`, `capacityVolumeL?`, `refrigerated?`, `rcNumber?`, `insuranceValidTill?`, `isPrimary`, `isActive`, and timestamps.
- **SupplierProfile** (`SupplierProfiles/{supplierId}` — **Company profile**): `supplierId`, `ownerUid`, `companyName`, `legalName?`, `gstNumber?`, `fssaiNumber?`, `depotAddress?`, `villageId?`, `regionServed?`, `productCategories?`, `contactEmail?`, `vehicleCount?`, `kycStatus`, `isActive`, and timestamps.
- **SupplierPartnerInvite / Association** *(Firestore-backed)*: Tracks each `(supplierId, partnerUid/phoneHash)` affiliation (`invited` pending SMS OTP acceptance, `active`, `disassociated`), invite expiry/OTP verification state, and audit metadata so multi-supplier partners stay strictly isolated per Supplier.
- **UserPii** (`UserPii/{uid}`): Backend-only restricted document storing sensitive personal contact data (`phoneNumber` in E.164 format, contact email where private, updated timestamp). Never directly readable or writable by clients.
- **OtpThrottle** *(Firestore-backed central state)*: Per-phone-hash record tracking `lastSentAt`, `failedAttempts`, `locked`, `lockedAt`, `lockExpiresAt` (24-hour auto-expiry), `unlockedBy`, `unlockedReason`, and `updatedAt`.

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: New **Buyers** complete OTP verification and 1-step onboarding in under 2 minutes on a `360–430 px` mobile viewport.
- **SC-002**: 100% of brute-force OTP attempts beyond 3 consecutive failures (until 24-hour auto-expiry or Support phone-number unlock) or within the 60-second cooldown are blocked server-side—including across page reloads, multiple tabs, and service restarts.
- **SC-003**: 0% of self-service profile update requests can modify `role`, `status`, `supplierId`, supplier associations, `activeSubscriptionId`, or OTP lockout state.
- **SC-004**: 100% of suspended/deactivated users have their subsequent mutating requests rejected immediately (within seconds of status change, without waiting for token expiration).
- **SC-005**: 0 raw E.164 phone numbers appear in `UserProfiles` or broad Support/Supplier list responses; 100% of raw phone storage resides exclusively in restricted `UserPii`.
- **SC-006**: 100% of Support account-management actions (provision, approve, reject, suspend, restore, OTP unlock, phone change) occur strictly online against Cloud Firestore with an immutable audit entry.
- **SC-007**: 100% of Auth, Onboarding, Profile, and Support Users screens render with zero unintended horizontal overflow and `>= 44×44 px` touch targets on `360–430 px` viewports.

---

## Out of Scope

- **Native Android/iOS apps**, Play Integrity/DeviceCheck, and multi-client handoff (`officialClient: "android" | "ios"`) — **Web PWA only** per Constitution v2.2.0.
- **Self-service Buyer-initiated `RoleRequests`** and **subscription-gated `DelegatedAccessGrant` prerequisites** (explicitly excluded per Q2/Q3 decisions on 2026-12-28).
- Geographic master data & village requests (`002-platform-config`).
- Audit log storage/viewer, AML velocity checks, and policy consent storage (`003-audit-governance`).
- Multi-channel notifications, FCM device token registration/delivery, and Pickup OTP resend (`004-notifications`).
- Merchant shop calendars & routes/schedules (`006-routes-schedules`) and Supplier/Merchant `Shops` master entity boundary (to be confirmed in `006`/`005`).
- Subscription plans, tariffs, and entitlements (`014-subscriptions-billing`).

---

## Assumptions

- **Sole Auth Provider**: Firebase Authentication (phone OTP) with custom claims `{ role, status }` is the sole identity provider.
- **Support Provisioning**: Support accounts are provisioned exclusively via out-of-band operator scripts (`docs/runbooks/create_support_user_runbook.md`), never through public signup or UI creation forms.
- **Session Recovery**: `returnTo` navigation state uses ephemeral browser session storage and validates that the target route is authorized for the signed-in role before redirecting.
- **Upstream Alignment Notes *(Non-Normative Review Context)***: Current codebase inspection identified critical gaps to resolve during `/speckit-plan` & implementation:
  1. `PATCH /v1/users/:uid` currently forwards arbitrary JSON to `firebase-bridge`, allowing `role`/`status` mutation (privilege-escalation defect).
  2. `POST /v1/suppliers/signup` does not verify body phone matches Auth token phone or reject duplicate phones (`409`).
  3. Several frontend/Bruno calls target unimplemented endpoints (`POST /v1/suppliers`, `POST /v1/auth/onboarding/buyer`, `DELETE /v1/auth/account`, `POST /v1/support/users/:uid/unlock-otp`, `POST /v1/buyers/:id/role`, `POST /v1/merchants/:id:disassociate`, `POST/PATCH /v1/users/role-requests`, `POST /v1/me/data-export`, `POST /v1/me/deletion`).
  4. `ProfilePage` currently writes directly to Firestore instead of calling `/v1`.
  5. `identity-service` currently uses local SQLite for `user_profiles` and `otp_throttle`, writes raw phone numbers on non-bootstrap paths, fails open on App Check when unset, lacks `refreshToken` revocation on suspend, and omits `ensure_supplier_scope` on partner list/create.
  6. `identity-service` currently hosts out-of-domain routes (`/v1/shops`, `/v1/merchant/calendar`, `/v1/notifications/:id/read`) that should be relocated or cleanly decoupled.
  7. Additional verified drift (2026-12-30): `app/src/shared/guard.tsx` blocks only `unauthorized` and `suspended` (not `pending` or `rejected`); `firebase-bridge/src/bridge.ts` defaults missing status to `'active'` (not `'approved'`) and village to `'vil_ongole_01'`, writes raw `phone_number`/`phone` onto `UserProfiles` inside `updateIdentityUser`, and allows `updateIdentityUser` to mutate `role`/`status` without caller auth beyond internal ingress; `app/src/state/session.tsx` falls back directly to Firestore `UserProfiles/{uid}` on bootstrap error and overlays Firestore fields over backend responses; `@logikchain/common/src/types.ts` uses `'driver'`/`'admin'` instead of `'vehicle'`.
