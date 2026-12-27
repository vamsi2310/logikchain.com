# Feature Specification: Shared Authentication, Role Lifecycle & User Profile

**Feature Branch**: `007-shared-authentication`

**Created**: 2026-12-23

**Status**: Draft

**Input**: User description: "Shared Authentication, Role Lifecycle & User Profile (007-shared-authentication) for the Logikchain Web PWA (app/). Scope strictly to authentication, session/role lifecycle, and profile basics (notifications are deferred to a separate feature spec): 1. Phone OTP Sign-In & Onboarding; 2. Session, Role Routing & Approval Status Gates; 3. Self-Service Profile & Single-Place Language Selection; 4. Security & Platform Constraints."

## Clarifications

### Session 2026-12-23

- Q: When a brand-new phone number completes OTP verification on the main Sign In screen, what should happen next? (FR-001) → A: Option B — Show a required 1-step Buyer setup form (name and village) before creating the approved Buyer profile and entering the Buyer Portal, since village selection is required to view Gigs.
- Q: What cooldown and retry limits should apply to Phone OTP resend requests and wrong code attempts? (FR-001) → A: Option C — 60-second resend cooldown, max 3 wrong OTP attempts, requiring Support unlock after lockout.
- Q: Should users be able to delete or deactivate their own account from their Profile screen? (FR-009) → A: Option C — Allow self-service account deletion/deactivation for Buyers only (when no active orders or open disputes remain, preserving immutable financial/audit records); Merchant, Driver, and Supplier accounts require Support review.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Phone OTP Sign-In for Buyers & Returning Users (Priority: P1)

As a **Buyer** (or any returning **Merchant**, **Driver**, **Supplier**, or **Support** user), I want to sign in quickly using my mobile phone number and a 6-digit one-time verification code (OTP), so I can access my role workspace securely without remembering passwords.

**Why this priority**: Phone OTP sign-in is the universal front door to every portal on Logikchain, especially for mass **Buyer** traffic and rural field users.

**Independent Test**: Can be fully tested on a `360–430 px` mobile viewport by opening Sign In, entering a valid country code and mobile number, requesting and entering the 6-digit OTP, and confirming automatic redirection to the user's assigned role workspace.

**Acceptance Scenarios**:

1. **Given** a signed-out visitor on the main Sign In screen, **When** they select a country code (defaulting to `+91`), enter a valid mobile number, and tap **Send OTP**, **Then** a 6-digit verification code is dispatched and the OTP entry step is shown with a clear option to edit the phone number or resend the code.
2. **Given** a user entering an invalid mobile number or malformed OTP (not 6 digits), **When** they submit, **Then** inline validation feedback explains the exact fix needed without leaving the screen or exposing raw error codes.
3. **Given** a user entering a valid 6-digit OTP, **When** verification succeeds, **Then** the user's current role and approval status are read from the server and the user is routed immediately to their assigned workspace (**Buyer**, **Merchant**, **Driver**, **Supplier**, or **Support**).
4. **Given** a signed-out **Support** team member visiting the public home page, **When** they use the subtle **Support Sign In** link, **Then** they can authenticate through the same secure sign-in flow without distracting prospective **Suppliers** or **Buyers**.

---

### User Story 2 - Supplier Self-Signup & Support-Provisioned Onboarding (Priority: P1)

As a prospective **Supplier**, I want to create my **Supplier** account through the dedicated `/signup/supplier` flow with OTP phone verification (entering only mandatory company name and phone number, plus optional business details), and as a user created by **Support** (such as a **Driver**, **Merchant**, **Supplier**, or **Buyer**), I want to activate and sign in via phone OTP or an invite/password-reset link with no raw password ever set in the UI.

**Why this priority**: Clean onboarding enables paying **Suppliers** to self-register into a controlled `pending` state while ensuring **Support**-created partner accounts stay secure and password-free.

**Independent Test**: Can be fully tested by completing `/signup/supplier` with company name, OTP-verified phone, and optional fields, verifying the account starts in `pending` status and lands in the **Supplier** workspace preview, and verifying a **Support**-created account can sign in using phone OTP or its invite/reset link.

**Acceptance Scenarios**:

1. **Given** a prospective **Supplier** on `/signup/supplier` (optionally carrying a selected plan from `001`), **When** they provide **Company / Supplier Name** (mandatory), verify their **Phone Number** (mandatory) via OTP, and submit optional fields (**GST Number**, **Email ID**, **Number of Vehicles**, **Region Served**, **Product Categories**), **Then** the account is created in `pending` status with all provided details saved on the profile and navigates to the **Supplier** workspace.
2. **Given** a **Supplier** attempting to submit `/signup/supplier` before verifying their phone number via OTP or with a blank company name, **When** they tap submit, **Then** submission is blocked and the missing requirement is highlighted clearly.
3. **Given** a user account provisioned by **Support** (per `002-support-agent-portal`), **When** that user signs in for the first time via phone OTP or a generated invite/password-reset link, **Then** they authenticate cleanly with no raw password ever entered or displayed in the **Support** UI.

---

### User Story 3 - Role Routing, Approval Status Gates & Session Recovery (Priority: P1)

As an authenticated user, I want the platform to enforce my latest server-verified role and approval status on every protected action, clearly explain my access state if my account is `pending` or `suspended`, and handle sign-out or session expiry smoothly by returning me to where I left off after I sign back in.

**Why this priority**: Stale client tokens or unclear account-block states create serious security and usability defects across operational and financial roles.

**Independent Test**: Can be fully tested by signing in as (a) an `approved` user (full workspace access), (b) a `pending` **Supplier** (read-only portal preview plus drafting **Inventory** and **Routes**, with active **Gig** publishing blocked), (c) a `suspended` user (protected actions blocked with clear reason and support contact), and (d) signing out or expiring the session and verifying return-to-destination after re-authentication.

**Acceptance Scenarios**:

1. **Given** an authenticated user whose status is `pending` (such as a newly self-registered **Supplier**), **When** they enter the **Supplier** workspace, **Then** they see a clear `pending` status banner allowing read-only portal preview plus drafting **Inventory** and **Routes**, while active **Gig** publishing and protected operational mutations are blocked server-side.
2. **Given** an authenticated user whose account is `suspended`, **When** they sign in or attempt any protected action, **Then** the system blocks access, displays a clear account-suspended screen showing the suspension reason (if recorded) and onboarding/support contact details, and prevents bypassing the block via stale cached tokens.
3. **Given** an authenticated user whose role or approval status is updated by **Support** while the user is already signed in, **When** the user performs their next protected action, **Then** the server checks the caller's latest profile status and enforces the updated state immediately rather than trusting an older session token.
4. **Given** an authenticated user whose session expires while viewing a deep-linked page (e.g., an order or gig detail screen), **When** they sign back in, **Then** they are redirected back to their intended destination once authenticated (if authorized for that route).
5. **Given** an authenticated user tapping **Sign Out**, **When** sign-out completes, **Then** their active session is cleared cleanly and they are returned to the public home or sign-in screen without exposing previous account data.

---

### User Story 4 - Self-Service Profile & Single-Place Language Selection (Priority: P2)

As any signed-in user (**Buyer**, **Merchant**, **Driver**, **Supplier**, or **Support**), I want to open my profile from the consistent top-right avatar/menu to view my role and approval status, update my allowed personal details (without being able to change privileged account fields), and switch language from a single consistent selector.

**Why this priority**: Giving every role a predictable, safe profile and language control reduces confusion and closes self-privilege-escalation risks.

**Independent Test**: Can be fully tested across roles on a `360–430 px` viewport by opening Profile from the top-right header, updating a non-privileged field (e.g., display name or profile photo), confirming privileged fields (`role`, `status`, `supplierId`, `activeSubscriptionId`) are read-only and rejected server-side if tampered with, and switching language between **English** and **తెలుగు** from the single selector.

**Acceptance Scenarios**:

1. **Given** any signed-in user, **When** they tap the top-right profile avatar/menu, **Then** they see their current display name, phone number, assigned role, approval status (`pending` / `approved` / `suspended`), and editable non-privileged profile fields (e.g., display name, email, profile photo).
2. **Given** a user viewing or submitting profile changes, **When** they inspect or attempt to modify privileged fields (`role`, `status`, `supplierId`, `activeSubscriptionId`), **Then** those fields are displayed as read-only in the interface and any tampered update request attempting to alter them is rejected server-side.
3. **Given** a user on any sign-in or profile screen, **When** they switch language using the single language selector, **Then** **English** and **తెలుగు** render fully translated copy, other locales fall back cleanly to English without showing raw translation keys, and the language selector appears in **one single location only** (never duplicated across both header and card/hero).

---

### Edge Cases

- **Unverified or Missing Profile After OTP**: If OTP succeeds but no profile record can be loaded (or profile creation was interrupted), display a clear recovery banner with a **Retry** action and support contact—never a blank screen or infinite spinner.
- **Role Mismatch on Deep Link**: If an authenticated user navigates directly to a route owned by a different role (e.g., a **Buyer** opening a **Supplier** or **Support** URL), redirect safely to their own role workspace or show a clear access-denied screen without leaking data.
- **Duplicate Phone Number on Supplier Signup**: If a phone number already belongs to an existing account during `/signup/supplier`, prevent overwriting the existing role/status and guide the user clearly to sign in or contact support.
- **Offline Sign-In or Profile Edit Attempt**: If connectivity drops during sign-in, OTP verification, or profile updates, display a clear message that an active internet connection is required and allow retry when back online—never queue authentication or profile mutations in a background outbox.
- **Repeated Wrong OTP Attempts (Lockout)**: After **3** failed OTP verification attempts, lock further OTP sign-in attempts for that phone/account and display a clear message with **Support** contact details to request an unlock.
- **Mobile Bot / Abuse Protection**: When automated abuse protection flags repeated OTP requests, show a friendly retry-later prompt without crashing or losing the user's entered phone number.
- **Already Signed-In User Visiting `/login`**: Automatically redirect an already authenticated user to their assigned role workspace (or appropriate status gate screen).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 (Universal Phone OTP Sign-In & First-Time Buyer Setup)**: System MUST provide a mobile-first Phone OTP sign-in flow supporting **Buyers** (primary mass audience) and returning **Merchants**, **Drivers**, **Suppliers**, and **Support** users, with country code selection (defaulting to `+91`), 6-digit OTP verification, inline validation, a **60-second** resend cooldown, and a maximum of **3** wrong OTP attempts before locking sign-in until **Support** unlocks the account. When a brand-new phone number completes OTP verification on the main Sign In screen, the system MUST present a required 1-step **Buyer** setup form collecting **Name** and **Village** (required to view village **Gigs**) before creating the `approved` **Buyer** profile and routing to the Buyer Portal.
- **FR-002 (Supplier Self-Signup)**: System MUST provide the dedicated `/signup/supplier` onboarding flow requiring **Company / Supplier Name** and OTP-verified **Phone Number** (with optional **GST Number**, **Email ID**, **Number of Vehicles**, **Region Served**, **Product Categories**, and selected plan ID carried from `001`), creating new **Supplier** accounts in `pending` status without allowing duplicate overwriting of existing accounts.
- **FR-003 (Support-Provisioned Onboarding)**: System MUST allow **Support**-provisioned accounts (per `002-support-agent-portal`) to authenticate via phone OTP or generated invite/password-reset links with no raw password entered, displayed, or stored in the UI.
- **FR-004 (Subtle Support Sign-In Access)**: Public navigation MUST expose a subtle **Support Sign In** link that uses the shared authentication flow without distracting prospective **Suppliers** or **Buyers**.
- **FR-005 (Server-Authoritative Role & Status Enforcement)**: Every protected backend action MUST re-read the caller's latest server-side profile record to verify role and approval status rather than trusting a potentially stale session token; non-`"approved"` callers MUST be rejected from protected mutations.
- **FR-006 (Automatic Role Workspace Routing)**: Upon successful sign-in (or when an already signed-in user visits the sign-in screen), the system MUST route users to their assigned role workspace (**Buyer**, **Merchant**, **Driver**, **Supplier**, or **Support**) or honor a valid authorized return-to-destination after re-authentication.
- **FR-007 (Account-State Gates)**: System MUST render clear, dedicated screens/banners for `pending` (allowing `pending` **Suppliers** read-only portal preview plus drafting **Inventory** and **Routes** while blocking active **Gig** publishing per `001`), `approved` (full role workspace access), and `suspended` (blocking protected actions with reason and support contact info).
- **FR-008 (Safe Sign-Out & Session Expiry)**: Users MUST be able to sign out cleanly from their profile/workspace menu, clearing session state immediately; expired sessions MUST prompt re-authentication and return the user to their prior authorized route when signed back in.
- **FR-009 (Self-Service Profile Restrictions & Account Deletion)**: Every role MUST have top-right profile access showing role, approval status, and editable non-privileged fields (e.g., display name, email, profile photo); privileged fields (`role`, `status`, `supplierId`, `activeSubscriptionId`) MUST be read-only in the UI and rejected server-side on any self-service modification attempt. Self-service account deletion/deactivation MUST be available for **Buyers** only (blocked if the **Buyer** has active non-terminal orders or open disputes, while retaining immutable financial and audit records); **Merchant**, **Driver**, and **Supplier** account deactivation requests MUST be handled by **Support**.
- **FR-010 (Single-Place Language Selection & Localization)**: The language selector MUST appear in **one single location only** per screen (never duplicated in header and hero/card), with full **English** and **తెలుగు** translations for all auth, status-gate, and profile screens and clean English fallback for other locales.
- **FR-011 (Mobile-Centric UI, Web PWA Scope & App Check)**: All auth, status-gate, and profile screens MUST be designed mobile-first (`360–430 px` baseline, `>= 44×44 px` touch targets, zero unintended horizontal overflow, high-contrast legibility) for the Web PWA only (native Android and iOS apps are out of scope), protected by Web App Check / abuse prevention on client-reachable auth endpoints, with no offline authentication or profile mutation outbox.
- **FR-012 (Canonical Terminology & Explicit Out-of-Scope)**: All copy MUST use canonical terms matching `001-website-home-page` (**Supplier**, **Merchant**, **Driver**, **Buyer**, **Support**). Notifications, FCM push, SMS/WhatsApp operational alerts, OTP resend orchestration for retail pickups, and notification preference management are explicitly **out of scope** for this spec (covered in a separate notifications feature spec).

### Key Entities

- **UserAccount / Identity**: Authenticated user identity holding unique user identifier, verified phone number, session state, and authentication provider linkage.
- **UserProfile**: Authoritative profile record containing privileged server-managed fields (`role`, `status`, `supplierId`, `activeSubscriptionId`, optional `suspensionReason`) and user-editable non-privileged fields (`displayName`, `email`, `photoUrl`, preferred `locale`, and optional **Supplier** onboarding metadata such as `companyName`, `gstNumber`, `vehicleCount`, `regionServed`, `productCategories`).
- **SessionContext**: Current authenticated state, latest server-refreshed role/status snapshot, and optional return-to-destination route for post-login redirect.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Returning **Buyers** and operational users can complete phone OTP sign-in and land in their role workspace in under 45 seconds on a `360–430 px` mobile screen.
- **SC-002**: 100% of self-service profile modification attempts targeting privileged fields (`role`, `status`, `supplierId`, `activeSubscriptionId`) are rejected server-side without changing the stored record.
- **SC-003**: 100% of protected actions performed by a newly `suspended` user are rejected immediately on the next request—even if the user still holds a previously issued session token.
- **SC-004**: 100% of newly self-registered **Suppliers** start in `pending` status, can draft **Inventory** and **Routes**, and are blocked from publishing active **Gigs** until approved by **Support**.
- **SC-005**: 100% of authentication, status-gate, and profile screens render with zero horizontal overflow, `>= 44×44 px` touch targets, and a single non-duplicated language selector on `360–430 px` viewports.
- **SC-006**: 0 raw passwords are entered, displayed, or required in the UI during **Support**-provisioned onboarding or sign-in.

## Assumptions

- **Notifications Separated**: Per user direction, all notification features (in-app notification center, FCM push, SMS/WhatsApp operational alerts, Buyer pickup OTP resend orchestration, and notification preferences) are intentionally excluded from `007-shared-authentication` and will be specified separately.
- **Buyer Default Status**: Self-registered **Buyers** signing in via phone OTP complete a required 1-step setup (**Name** and **Village**) and receive `approved` status for retail browsing/ordering immediately (consistent with `001` and `006`), while **Support** can suspend any account if needed.
- **Single Client Platform**: Web PWA (`app/`) only; native Android and iOS apps are out of scope per `.specify/memory/constitution.md` v2.1.0.
- **Existing Dependencies**: Integrates with `001-website-home-page` (entry links, `/signup/supplier`, canonical terminology, single language selector), `002-support-agent-portal` (account provisioning, pending **Supplier** approval/rejection, suspension), and `003`–`006` (role workspace routing).
