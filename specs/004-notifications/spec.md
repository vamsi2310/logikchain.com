# Feature Specification: Multi-Channel Notifications, Channel Controls & Mass Campaigns

**Feature Branch**: `004-notifications`

**Created**: 2026-12-23

**Status**: Draft

**Input**: User description: "Multi-Channel Notifications, Channel Controls & Mass Campaigns (formerly `008-notifications`; renumbered to align with domain-capability taxonomy) for the Logikchain Web PWA (app/). Scope strictly to notifications, alerting, messaging channels, engagement tracking, user preferences, and Support-managed broadcast campaigns (authentication and profile editing live in 007-shared-authentication)."

## Clarifications

### Session 2026-12-23

- Q: Can a single Support agent send a mass notification campaign directly, or should campaigns require a second Support agent's approval? (FR-006) → A: Option A — Any single Support agent can send or schedule any campaign directly after confirming the estimated audience count (with full audit logging).
- Q: If a Support agent schedules a campaign using a channel and that channel is later turned OFF globally before send time, what should happen? (FR-005, FR-006) → A: Option B — Pause the entire scheduled campaign and wait for Support to manually edit or re-confirm it before sending.
- Q: How long should individual notifications remain visible in a user's in-app Notification Center? (FR-001, FR-002) → A: Last 30 days in the user's in-app inbox; aggregate campaign metrics are retained in Cloud Firestore indefinitely.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Unified In-App Notification Center & Engagement Tracking (Priority: P1)

As any authenticated user (**Buyer**, **Merchant**, **Driver**, **Supplier**, or **Support**), I want a consistent notification bell with an unread count badge that opens a chronological list of my alerts, marks items as viewed/read when opened, and takes me directly to the relevant screen when tapped, so I never miss time-sensitive **Gig**, order, account, or financial updates.

**Why this priority**: The in-app notification center is the universal fallback channel across all roles (even when push permission is denied or WhatsApp/SMS is turned off) and anchors all deep-link and engagement tracking.

**Independent Test**: Can be fully tested on a `360–430 px` mobile viewport across any authenticated role by confirming the unread badge updates when a new notification arrives, opening the Notification Center to see title/summary/timestamp/category/read state, tapping a notification to deep-link to its target screen, marking one item read and all items read, and verifying `delivered`, `viewed`, and `clicked` timestamps are recorded in Firebase (Cloud Firestore).

**Acceptance Scenarios**:

1. **Given** an authenticated user with unread notifications, **When** any workspace screen renders, **Then** a notification bell displays the accurate unread count badge.
2. **Given** a user opening the Notification Center, **When** notifications render, **Then** each item displays its title, plain-language summary, category/priority indicator, timestamp, and read/unread visual state, ordered newest first, and records a `viewed` engagement timestamp in Cloud Firestore for displayed notifications.
3. **Given** a user tapping a notification item, **When** the tap occurs, **Then** the item is marked read, a `clicked` engagement timestamp is recorded in Cloud Firestore, and the user navigates directly to the linked screen (e.g., **Gig**, **Order**, **Pamphlet**, account status, or financial review).
4. **Given** a user tapping **Mark All Read**, **When** the action completes, **Then** all unread notifications for that user transition to read and the badge clears immediately.

---

### User Story 2 - Multi-Channel Cross-Spec Operational Alerts (Priority: P1)

As a **Buyer**, **Merchant**, **Driver**, **Supplier**, or **Support** agent, I want timely alerts delivered across enabled channels (in-app, Web Push, SMS, and WhatsApp) in my preferred language (**English** or **తెలుగు**, with English fallback) whenever key events happen across the platform—while enforcing strict privacy boundaries (such as hiding **Merchant** delivery disputes from **Drivers**).

**Why this priority**: Operational coordination between **Suppliers**, **Drivers**, **Merchants**, and **Buyers** depends on reliable real-time notifications for **Gig** schedules, arrivals, orders, and **Pickup OTP** resends.

**Independent Test**: Can be fully tested by triggering key cross-spec events (**Gig** scheduled 24h+, **Gig** assigned, village arrival, retail order placed/ready for pickup, **Pickup OTP** resend, **Supplier** approval/rejection, **Merchant** delivery dispute) and confirming the exact intended recipients receive localized alerts on enabled channels while disallowed recipients (e.g., **Driver** on a **Merchant** dispute) receive nothing.

**Acceptance Scenarios**:

1. **Given** a **Gig** scheduled at least 24 hours in advance, assigned, acknowledged, reassigned, suspended, cancelled, or experiencing a **Driver** breakdown/problem, **When** the event occurs, **Then** the relevant recipients (**Driver**, **Supplier**, **Support**, and route **Merchants**/**Buyers** as defined in `002`–`006`) receive localized notifications on enabled channels.
2. **Given** a **Gig** reaching a village stop automatically via geofence, **When** arrival is recorded, **Then** **Merchants** and **Buyers** in that village receive a village-arrival notification.
3. **Given** a retail or wholesale order placed, updated, cancelled, delivered to the **Merchant** shop, ready for pickup, or completed, **When** the event occurs, **Then** the affected **Supplier**, **Merchant**, and **Buyer** receive the appropriate localized alert.
4. **Given** a **Merchant** triggering a **Pickup OTP** resend for a **Buyer**'s retail order (`005`/`006`), **When** requested, **Then** the **Buyer**'s 6-digit **Pickup OTP** is dispatched immediately via an enabled transactional channel (SMS and/or WhatsApp).
5. **Given** a pending **Supplier** approved/rejected (with reason), an account suspended/restored, or a beneficiary payment method verified/blocked (`002`/`003`/`007`), **When** the change is saved, **Then** the affected account owner receives an immediate notification.
6. **Given** a **Merchant** disputing a **Driver**'s delivery submission (`004`), **When** the dispute is logged, **Then** **Supplier** and **Support** are notified immediately while the **Driver** receives **zero** notifications and sees no dispute entry in the Driver Portal.

---

### User Story 3 - Support-Controlled Global Channel Switches (Priority: P1)

As a **Support** agent, I want to turn individual notification delivery channels (such as **WhatsApp**, **SMS**, **Web Push**, or **In-App Promotional**) completely ON or OFF platform-wide directly against Cloud Firestore with a mandatory audit reason, so I can immediately halt a failing, costly, or misconfigured provider channel without redeploying the app.

**Why this priority**: Operational control over external messaging channels (especially WhatsApp and SMS) prevents runaway messaging costs and broken user experiences during provider outages.

**Independent Test**: Can be fully tested in the **Support** Portal by toggling **WhatsApp** OFF with a mandatory audit reason, confirming the change persists directly in Cloud Firestore with an audit entry, triggering a notification event, and verifying **WhatsApp** delivery is skipped immediately while other enabled channels continue delivering.

**Acceptance Scenarios**:

1. **Given** an authenticated **Support** agent in the Notification Channel Controls screen (strictly online-only), **When** they view platform channels (**WhatsApp**, **SMS**, **Web Push**, **In-App**), **Then** each channel displays its current ON/OFF status, last updated timestamp, last updated by, and whether disabling it impacts transactional alerts (such as **Pickup OTP** resend).
2. **Given** a **Support** agent turning **WhatsApp** (or another channel) OFF and entering a mandatory audit reason, **When** they confirm, **Then** the setting updates immediately in Cloud Firestore, an immutable audit record is written, and all subsequent notifications skip that channel with a logged skipped reason.
3. **Given** a **Support** agent attempting to disable a channel used for transactional alerts (e.g., **SMS** when **WhatsApp** is already OFF for **Pickup OTP** resend), **When** they toggle it OFF, **Then** the portal displays a clear warning identifying the affected transactional flows and any configured fallback channel before confirming.

---

### User Story 4 - Support Mass Notifications & Targeted Campaigns (Priority: P2)

As a **Support** agent, I want to write, configure, preview the audience for, and send (immediately or on a schedule) targeted mass notifications filtered by role, geography, account status, subscription plan, and language—tracking per-campaign delivery, view, and click metrics directly in Cloud Firestore.

**Why this priority**: **Support** teams need a controlled way to communicate outages, festive schedules, policy updates, and onboarding nudges to specific village or role segments without manual messaging outside the platform.

**Independent Test**: Can be fully tested in the **Support** Portal by composing a bilingual (**English** + **తెలుగు**) campaign, selecting filters (e.g., role = **Merchant**, district/village, status = `approved`), checking the estimated recipient count, confirming send, verifying recipients receive the notification respecting global channel switches and non-critical opt-outs, and inspecting campaign `sent` / `delivered` / `viewed` / `clicked` counts in Cloud Firestore.

**Acceptance Scenarios**:

1. **Given** an authenticated **Support** agent on the Mass Notifications / Campaigns screen, **When** they compose a campaign, **Then** they can specify title and message in **English** and **తెలుగు** (with English fallback), optional deep-link target, delivery channels (only showing active or clearly flagging globally disabled channels), and send timing (**Send Now** or **Schedule**).
2. **Given** a **Support** agent applying audience targeting filters—**role** (`buyer`, `merchant`, `driver`, `supplier`), **geography** (district, village, or route), **account status** (`pending` / `approved`), **Supplier subscription plan**, and **preferred language**—**When** they preview the audience, **Then** the portal shows the estimated matching recipient count before sending and requires explicit confirmation.
3. **Given** a sent or scheduled campaign, **When** recipients receive, view, and tap the notification, **Then** Cloud Firestore stores and aggregates per-campaign `sent`, `delivered`, `viewed`, and `clicked` counts (plus `failed` / `skipped` counts by channel) so **Support** can review campaign effectiveness.
4. **Given** a user who opted out of non-critical alerts on a channel (or a channel globally disabled by **Support**), **When** a mass campaign runs, **Then** that user is cleanly skipped on the opted-out/disabled channel and counted under `skipped` rather than `failed`.

---

### User Story 5 - User Notification Preferences & Delivery Reliability (Priority: P2)

As any authenticated user, I want to manage my personal notification channel preferences (saved directly in Cloud Firestore) so I can opt in or out of non-critical **Web Push**, **SMS**, or **WhatsApp** alerts while still always receiving critical transactional/security alerts on enabled platform channels.

**Why this priority**: Respecting user preferences reduces alert fatigue and messaging costs while keeping essential operational and security notices dependable.

**Independent Test**: Can be fully tested by toggling a non-critical channel preference (e.g., **WhatsApp** promos/updates OFF), confirming the preference persists in Cloud Firestore across reload, triggering a non-critical campaign (skipped on **WhatsApp**), and triggering a critical transactional event (e.g., **Pickup OTP** resend or account suspension) to confirm it still delivers on enabled transactional channels.

**Acceptance Scenarios**:

1. **Given** an authenticated user opening Notification Preferences, **When** they toggle non-critical preferences for **Web Push**, **SMS**, or **WhatsApp**, **Then** the preference saves directly to Cloud Firestore and takes effect immediately across devices.
2. **Given** a user attempting to turn off critical transactional/security alerts (**Pickup OTP** resend, account suspension, **Gig** suspension/reassignment), **When** they view preferences, **Then** those categories are clearly marked as always required and cannot be opted out.
3. **Given** a user who denies browser push permission or is temporarily offline, **When** they open the Notification Center, **Then** previously synced notifications remain readable from local read cache with a clear offline indicator, and mutating actions (saving preferences, sending campaigns, toggling global channels) show an online-required notice with no background mutation outbox.
4. **Given** an event retried by a backend trigger, **When** the notification dispatcher processes the same deduplication key, **Then** only one notification is recorded and delivered per user/channel/event.

---

### Edge Cases

- **Scheduled Campaign With Disabled Channel**: If a scheduled campaign targets a channel (e.g., **WhatsApp**) that **Support** turns OFF globally before send time, the system MUST pause the entire scheduled campaign (`paused`) and require **Support** to manually edit channels or re-confirm before dispatching.
- **Globally Disabled Channel vs User Opt-In**: Global **Support** channel switches always override individual user opt-ins; if **Support** disables **WhatsApp** globally, no **WhatsApp** messages are sent even if a user opted in.
- **No Enabled Fallback for Transactional OTP**: If a **Merchant** requests a **Pickup OTP** resend while both **SMS** and **WhatsApp** are globally disabled, clearly report that external OTP delivery is temporarily paused and advise the **Buyer** to view their **Pickup OTP** directly in the Buyer Portal (`006`).
- **Missing Telugu Translation on Campaign or Template**: Automatically fall back to **English** text without showing raw keys or blank messages.
- **Zero Matching Audience on Mass Campaign**: Block sending a campaign when the selected filters match `0` recipients and show a clear message to broaden filters.
- **Cross-User Notification Privacy**: Users can read, mark read, view, or click **only** their own notifications and preferences; **Support** can view campaign aggregates and delivery metadata without exposing private OTP values in campaign logs.
- **Stale Browser Push Subscription**: If a user's push token expires or fails, mark that push delivery `failed` with reason without blocking in-app, SMS, or WhatsApp delivery.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 (Unified In-App Notification Center)**: Every authenticated role (**Buyer**, **Merchant**, **Driver**, **Supplier**, **Support**) MUST have a consistent notification bell with unread count badge, chronological notification list showing the last **30 days** of alerts (title, summary, category/priority, timestamp, read/unread state), one-tap deep links, individual mark-read, and mark-all-read actions.
- **FR-002 (Firebase Persistence as Sole System of Record)**: Per Constitution Principle V, Cloud Firestore (Firebase) MUST be the sole system of record—with no interim local SQLite tables—for all user notification preferences, global channel switch settings, mass notification campaigns, and individual notification lifecycle/engagement records (`queued`, `sent`, `delivered`, `viewed`, `clicked`, `skipped`, `failed`, with timestamps, channel, recipient, event/campaign ID, and failure/skip reason).
- **FR-003 (Multi-Channel Delivery & Localization)**: System MUST support **In-App**, **Web Push**, **SMS**, and **WhatsApp** delivery channels with localized templates in **English** and **తెలుగు** (clean English fallback).
- **FR-004 (Cross-Spec Event Coverage & Dispute Privacy)**: System MUST dispatch notifications for all cross-spec operational events (**Gig** scheduled 24h+, assigned/acknowledged/reassigned/suspended/cancelled, **Driver** breakdown, village arrival, retail/wholesale order lifecycle, **Pickup OTP** resend, pending **Supplier** approval/rejection, account suspend/restore, beneficiary payment method verified/blocked) and MUST strictly notify **Supplier** and **Support** ONLY for **Merchant** delivery-submission disputes (never sent to or shown in the Driver Portal per `004`).
- **FR-005 (Support Global Channel Controls)**: **Support** agents MUST be able to turn individual delivery channels (**WhatsApp**, **SMS**, **Web Push**, **In-App**) completely ON or OFF platform-wide directly against Cloud Firestore (online-only) with a mandatory audit reason, immediate effect on dispatch, immutable audit logging, and transactional-impact warnings before disabling OTP-capable channels.
- **FR-006 (Support Mass Notifications & Targeting)**: Any authenticated **Support** agent MUST be able to create, configure (bilingual **English**/**తెలుగు** title and body, deep link, channels, send now or schedule), preview audience count, confirm, and directly send or schedule mass notifications (no second-agent approval required, with full audit logging) filtered by **role**, **geography** (district/village/route), **account status** (`pending`/`approved`), **Supplier subscription plan**, and **preferred language**.
- **FR-007 (Campaign Engagement Reporting & Retention)**: For every mass notification campaign, Cloud Firestore MUST track, surface, and retain **indefinitely** aggregate `sent`, `delivered`, `viewed`, `clicked`, `skipped`, and `failed` counts broken down by channel so **Support** can inspect historical delivery performance.
- **FR-008 (User Notification Preferences)**: Users MUST be able to view and update non-critical channel preferences (**Web Push**, **SMS**, **WhatsApp**) stored directly in Cloud Firestore, while critical transactional/security categories (**Pickup OTP** resend, account suspension, **Gig** suspension/reassignment) remain mandatory and non-disableable.
- **FR-009 (Idempotency, Deduplication & Offline Read Cache)**: Notification dispatch MUST enforce idempotent deduplication so retries never send duplicate alerts; previously synced in-app notifications MUST remain readable offline with a clear offline indicator, while preference edits, channel toggles, and campaign sends MUST require live connectivity with no background mutation outbox.
- **FR-010 (Mobile-Centric UI, Web PWA Scope & Canonical Terminology)**: All notification center, preference, channel control, and campaign screens MUST be designed mobile-first (`360–430 px` baseline, `>= 44×44 px` touch targets, zero unintended horizontal overflow, high-contrast legibility) for the Web PWA only (native Android and iOS apps are out of scope), using canonical terminology matching `001` (**Supplier**, **Merchant**, **Driver**, **Buyer**, **Support**, **Pamphlet**, **Route**, **Gig**).

### Key Entities

- **NotificationPreference**: Per-user record stored in Cloud Firestore defining non-critical opt-in/opt-out flags per channel (`push`, `sms`, `whatsapp`), updated timestamp, and preferred language.
- **NotificationChannelConfig**: Platform-level record in Cloud Firestore holding global ON/OFF switches for each channel (`whatsapp`, `sms`, `webPush`, `inApp`), transactional fallback priority, last updated actor, timestamp, and audit reason.
- **NotificationRecord**: Individual per-recipient notification document in Cloud Firestore capturing event or campaign reference, recipient ID/role, channel, localized content, deep-link target, deduplication key, status (`queued`, `sent`, `delivered`, `viewed`, `clicked`, `skipped`, `failed`), lifecycle timestamps (`createdAt`, `sentAt`, `deliveredAt`, `viewedAt`, `clickedAt`), and optional failure/skip reason.
- **NotificationCampaign**: **Support**-authored mass notification campaign stored in Cloud Firestore containing bilingual content, target filter criteria, selected channels, schedule time, estimated vs final recipient count, status (`draft`, `scheduled`, `paused`, `sending`, `sent`, `cancelled`), creator/audit metadata, and aggregated engagement counters (`sent`, `delivered`, `viewed`, `clicked`, `skipped`, `failed`).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of user preference changes, global channel toggles, campaigns, and per-notification `delivered` / `viewed` / `clicked` events persist directly in Cloud Firestore with zero reliance on interim local SQLite tables.
- **SC-002**: Turning a channel (e.g., **WhatsApp**) OFF in the **Support** Portal stops new outbound messages on that channel immediately (within seconds of confirmation) with an immutable audit entry.
- **SC-003**: **Support** agents can compose a filtered mass notification, verify the estimated recipient count, and send or schedule it in under 3 minutes on desktop or mobile viewports.
- **SC-004**: 0 duplicate notifications are delivered to a user when the same event is retried with the same deduplication key.
- **SC-005**: 0 **Merchant** delivery-submission dispute notifications are ever delivered to or displayed inside the Driver Portal.
- **SC-006**: 100% of notification screens render with zero horizontal overflow and `>= 44×44 px` touch targets on `360–430 px` viewports.

## Assumptions

- **Single Client Platform**: Web PWA (`app/`) only; native Android and iOS apps are out of scope per `.specify/memory/constitution.md` v2.1.0.
- **Auth & Profile Separation**: Authentication, session management, role/status lifecycle, and self-service profile editing are governed by `001-identity-access` (archived baseline: `_archive/007-shared-authentication`).
- **OTP Privacy**: Sensitive one-time codes (like **Pickup OTP**) are masked or omitted from broad campaign/audit log displays so **Support** cannot harvest active pickup codes from notification histories.
- **Existing Dependencies**: Consumes events and user/geography metadata from `001-identity-access`, `002-platform-config`, `007-gig-lifecycle`, `008-wholesale-orders`, and `009-retail-orders` (archived baselines: `_archive/002-support-agent-portal`, `_archive/003-supplier-portal`, `_archive/004-driver-portal`, `_archive/005-merchant-portal`, `_archive/006-buyer-portal`, `_archive/007-shared-authentication`).
