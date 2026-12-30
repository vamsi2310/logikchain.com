# Feature Specification: Multi-Channel Notifications, Channel Controls & Mass Campaigns

**Feature Directory**: `004-notifications`
**Created**: 2026-12-23
**Last Refreshed**: 2026-12-30
**Status**: Draft — Clarified (Ready for Plan)
**Layer**: Layer 1 — Foundation
**Constitution Baseline**: v2.2.0 (Web PWA Only, Mobile-Centric, Direct Firebase Persistence)

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, channel controls, or engagement tracking rules.

## Ownership & Boundaries

- **Owns**: In-app Notification Center (`NotificationRecords`), user channel preferences (`NotificationPreferences`), Support-controlled global channel switches (`NotificationChannelConfig`), mass notification campaigns & engagement analytics (`NotificationCampaigns`), delivery idempotency/deduplication, Web Push/FCM token registration, and cross-spec transactional alert dispatch (excluding login auth OTP)
- **Backend Service**: `social-connect-service` (`:4012`)
- **Affected Portals**: All authenticated portals (Buyer, Merchant, Driver, Supplier, Support) — Notification Center, preferences, and Support channel/campaign console
- **Dependencies**: `001-identity-access` (recipient profiles, roles, status, Support auth), `002-platform-config` (geography filters), `003-audit-governance` (immutable audit entries), `007-gig-lifecycle`, `008-wholesale-orders`, `009-retail-orders`, `013-payouts-beneficiaries`, `014-subscriptions-billing` (event triggers & plan filter)
- **Migrates From / Legacy Context**: Formerly `008-notifications` (renamed to align with domain-capability taxonomy), notification parts of `specs/_archive/002-support-agent-portal` through `007-shared-authentication`, `_archive/work-management/EPIC-13-SOCIAL-CONNECT.md`

---

## Clarifications

### Resolved — Session 2026-12-23

- **Q**: Can a single Support agent send a mass notification campaign directly, or should campaigns require a second Support agent's approval? (FR-006) → **A**: Option A — Any single Support agent can send or schedule any campaign directly after confirming the estimated audience count (with full audit logging).
- **Q**: If a Support agent schedules a campaign using a channel and that channel is later turned OFF globally before send time, what should happen? (FR-005, FR-006) → **A**: Option B — Pause the entire scheduled campaign and wait for Support to manually edit or re-confirm it before sending.
- **Q**: How long should individual notifications remain visible in a user's in-app Notification Center? (FR-001, FR-002) → **A**: Last **30 days** in the user's in-app inbox; aggregate campaign metrics are retained in Cloud Firestore indefinitely.

### Resolved — Session 2026-12-28

- **Q4 (Localization Scope — 2 vs 6 Languages)** → **Option B**: Support **all 6 app locales** (`en`, `te`, `hi`, `kn`, `ta`, `mr`) matching `app/src/i18n/strings.ts`, with clean English fallback for any missing translation.
- **Q5 (Corridor Chat & WhatsApp PDF Bills)** → **Option A**: Explicitly **exclude** the stubbed "Corridor Conversations" chat panel (`/alerts`) and `EPIC-13`'s WhatsApp PDF invoice/bill delivery as out of scope for `004-notifications`.
- **Q6 (`inApp` Global Switch Semantics)** → **Option A**: Turning off the global `inApp` switch suppresses **promotional/non-critical in-app alerts only**; critical transactional alerts (Pickup OTP notices, account suspension, Gig reassignment/suspension) always remain visible in the Notification Center as the universal fallback.

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Unified In-App Notification Center & Engagement Tracking (Priority: P1)

As any authenticated user (**Buyer**, **Merchant**, **Driver**, **Supplier**, or **Support**), I want a consistent notification bell with an unread count badge that opens a chronological list of my alerts (last 30 days), marks items as viewed/read when opened, and takes me directly to the relevant screen when tapped, so I never miss time-sensitive **Gig**, order, account, or financial updates.

**Why this priority**: The in-app notification center is the universal fallback channel across all roles (even when push permission is denied or WhatsApp/SMS is turned off) and anchors all deep-link and engagement tracking.

**Independent Test**: On a `360–430 px` mobile viewport across any authenticated role, confirm the unread badge updates when a new notification arrives, open the Notification Center to see title/summary/timestamp/category/read state, tap a notification to deep-link to its target screen, mark one item read and all items read, and verify `delivered`, `viewed`, and `clicked` timestamps are recorded in Cloud Firestore (and aggregated into parent campaign metrics when applicable).

**Acceptance Scenarios**:

1. **Given** an authenticated user with unread notifications, **When** any workspace screen renders, **Then** a reachable notification bell displays the accurate unread count badge.
2. **Given** a user opening the Notification Center, **When** notifications render, **Then** each item displays its title, plain-language summary, category/priority indicator, timestamp, and read/unread visual state (ordered newest first, last 30 days), and records a `viewed` engagement timestamp in Cloud Firestore.
3. **Given** a user tapping a notification item, **When** the tap occurs, **Then** the item is marked read, a `clicked` engagement timestamp is recorded in Cloud Firestore, and the user navigates directly to the linked screen (e.g., **Gig**, **Order**, **Pamphlet**, account status, or financial review).
4. **Given** a user tapping **Mark All Read**, **When** completed, **Then** all unread notifications for that user transition to read and the badge clears immediately.

---

### User Story 2 - Multi-Channel Cross-Spec Operational Alerts (Priority: P1)

As a **Buyer**, **Merchant**, **Driver**, **Supplier**, or **Support** agent, I want timely alerts delivered across enabled channels (in-app, Web Push, SMS, and WhatsApp) in my preferred language (with English fallback) whenever key events happen across the platform—while enforcing strict privacy boundaries (such as hiding **Merchant** delivery disputes from **Drivers**).

**Why this priority**: Operational coordination between **Suppliers**, **Drivers**, **Merchants**, and **Buyers** depends on reliable real-time notifications for **Gig** schedules, arrivals, orders, pickup expiry reminders, and **Pickup OTP** resends.

**Independent Test**: Trigger key cross-spec events (**Gig** scheduled 24h+, assigned, breakdown, village arrival/departure, retail/wholesale order lifecycle, 24h/12h/6h unclaimed pickup reminders, 7-day `pending_dispatch` reminder, **Pickup OTP** resend, **Supplier** approval/rejection, **Merchant** delivery dispute) and verify exact recipients receive localized alerts on enabled channels while disallowed recipients (**Driver** on a **Merchant** dispute) receive zero alerts.

**Acceptance Scenarios**:

1. **Given** a **Gig** scheduled at least 24 hours in advance, assigned, acknowledged, reassigned, Support-locked/held, suspended, resumed, cancelled, or experiencing a **Driver** breakdown/problem (`007-gig-lifecycle`), **When** the event occurs, **Then** the relevant recipients (**Driver**, **Supplier**, **Support**, and route **Merchants**/**Buyers**) receive localized notifications on enabled channels.
2. **Given** a **Gig** reaching or leaving a village stop (`007-gig-lifecycle`), **When** arrival is recorded, **Then** **Merchants** and **Buyers** in that village receive a village-arrival notification; **When** departure (`left`) is recorded, **Then** pending arrival alerts are closed/superseded.
3. **Given** a retail or wholesale order placed, updated, reduced/cancelled during `loading`/`running`, delivered to the **Merchant** shop, ready for pickup, or completed (`008-wholesale-orders`, `009-retail-orders`), **When** the event occurs, **Then** the affected **Supplier**, **Merchant**, **Buyer** (and **Driver** for load changes during `loading`/`running`) receive the appropriate localized alert.
4. **Given** an unclaimed retail pickup approaching its 48-hour auto-cancellation (`009-retail-orders`), **When** **24h, 12h, and 6h** remain, **Then** reminder alerts are sent to the **Buyer** (and stop immediately once picked up or cancelled).
5. **Given** a wholesale order remaining in `pending_dispatch` for 7 days (`008-wholesale-orders`), **When** reached, **Then** a reminder alert is sent to the **Supplier**.
6. **Given** a **Merchant** triggering a **Pickup OTP** resend for a **Buyer**'s retail order (`009-retail-orders`), **When** requested, **Then** the **Buyer**'s 6-digit **Pickup OTP** is dispatched immediately via an enabled transactional channel (SMS and/or WhatsApp) without exposing the OTP value in campaign/audit logs.
7. **Given** a pending **Supplier** approved/rejected (with reason), an account suspended/restored (`001-identity-access`), or a beneficiary payment method verified/blocked / payout reviewed (`013-payouts-beneficiaries`), **When** saved, **Then** the affected user receives an immediate notification.
8. **Given** a **Merchant** disputing a **Driver**'s delivery submission (`008-wholesale-orders`), **When** logged, **Then** **Supplier** and **Support** are notified immediately while the **Driver** receives **zero** notifications and sees no dispute entry in the Driver Portal.

---

### User Story 3 - Support-Controlled Global Channel Switches (Priority: P1)

As a **Support** agent, I want to turn individual notification delivery channels (**WhatsApp**, **SMS**, **Web Push**, or **In-App**) ON or OFF platform-wide directly against Cloud Firestore (online-only) with a mandatory audit reason, so I can immediately halt a failing, costly, or misconfigured provider channel without redeploying the app.

**Why this priority**: Operational control over external messaging channels prevents runaway messaging costs and broken user experiences during provider outages.

**Independent Test**: In the **Support** Portal (reachable through normal Support navigation), toggle **WhatsApp** OFF with a mandatory audit reason, confirm the change persists in Cloud Firestore with an immutable audit entry, confirm any `scheduled` campaign using WhatsApp is automatically paused, trigger a notification event, and verify WhatsApp delivery is skipped immediately while other enabled channels continue delivering.

**Acceptance Scenarios**:

1. **Given** an authenticated **Support** agent in the Notification Channel Controls screen (strictly online-only), **When** viewing platform channels (**WhatsApp**, **SMS**, **Web Push**, **In-App**), **Then** each displays its current ON/OFF status, last updated timestamp, actor, and whether disabling it impacts transactional alerts (such as **Pickup OTP** resend).
2. **Given** a **Support** agent turning a channel OFF with a mandatory audit reason, **When** confirmed, **Then** the setting updates immediately in Cloud Firestore, an immutable audit record (`003-audit-governance`) is written, all subsequent outbound messages skip that channel with a logged skipped reason, and any `scheduled` campaign targeting that channel is automatically transitioned to `paused`.
3. **Given** a **Support** agent attempting to disable a transactional-capable channel (e.g., **SMS** when **WhatsApp** is already OFF for **Pickup OTP** resend), **When** toggling it OFF, **Then** the portal displays a clear warning identifying affected transactional flows and any configured fallback channel before confirming.

---

### User Story 4 - Support Mass Notifications & Targeted Campaigns (Priority: P2)

As a **Support** agent, I want to compose, filter, preview the audience for, send immediately or schedule, and resume/edit paused targeted mass notifications—tracking per-campaign delivery, view, and click metrics directly in Cloud Firestore.

**Why this priority**: **Support** teams need a controlled, auditable way to communicate outages, festive schedules, policy updates, and onboarding nudges to specific segments without external manual messaging.

**Independent Test**: In the **Support** Portal, compose a localized campaign, apply filters (`role`, `geography`: district/village/route, `accountStatus`, `supplierPlan`, `locale`), preview the matching audience count (confirm `0` blocks sending), confirm send (direct single-agent send with immutable audit log), verify recipients receive the alert respecting global switches and non-critical opt-outs, verify paused campaigns expose Edit & Resume controls that re-check global switches, and inspect aggregated `sent`/`delivered`/`viewed`/`clicked`/`skipped`/`failed` counts.

**Acceptance Scenarios**:

1. **Given** an authenticated **Support** agent composing a campaign, **When** configuring it, **Then** they specify localized title and message (with English fallback), optional deep-link target, delivery channels (flagging globally disabled channels), and send timing (**Send Now** or **Schedule**).
2. **Given** a **Support** agent applying audience targeting filters—**role** (`buyer`, `merchant`, `driver`/`vehicle`, `supplier`), **geography** (district, village, or route), **account status** (`pending` / `approved`), **Supplier subscription plan** (`014-subscriptions-billing`), and **preferred language**—**When** previewing, **Then** the estimated matching recipient count is shown before sending and explicit confirmation is required (`0` matches blocks send).
3. **Given** a Support agent sending or scheduling a campaign, **When** confirmed, **Then** a single agent may send directly (no second-agent approval required), an immutable `AuditLogEntries` record is written, and the campaign is executed immediately or at its scheduled time.
4. **Given** a `paused` scheduled campaign (paused because a targeted channel was turned OFF globally), **When** Support opens it, **Then** they can edit channels or re-confirm to resume—and resuming re-validates that all selected channels are currently enabled globally.
5. **Given** a sent campaign, **When** recipients receive, view, and click notifications, **Then** per-campaign `sent`, `delivered`, `viewed`, `clicked`, `skipped`, and `failed` counters broken down by channel increment accurately and are retained indefinitely.

---

### User Story 5 - User Notification Preferences, Web Push Registration & Reliability (Priority: P2)

As any authenticated user, I want to manage my personal notification preferences (reachable from my Profile/settings menu) and register for Web Push notifications while remaining assured that critical transactional/security alerts always deliver on enabled channels and retries never produce duplicates.

**Why this priority**: Respects user attention and reduces messaging cost while preserving reliable delivery of urgent operational alerts.

**Independent Test**: Navigate to Notification Preferences from the Profile menu, toggle a non-critical channel OFF (verify persistence across reload), trigger a non-critical campaign (skipped on that channel) and a critical alert (still delivered), register/revoke a Web Push token cleanly, and verify retrying an event with the same `dedupeKey` delivers only once.

**Acceptance Scenarios**:

1. **Given** an authenticated user navigating to Notification Preferences, **When** toggling non-critical preferences (**Web Push**, **SMS**, **WhatsApp**), **Then** changes save directly to Cloud Firestore with live connectivity and take effect immediately across sessions.
2. **Given** critical transactional/security categories (**Pickup OTP** resend, account suspension, **Gig** suspension/reassignment), **When** viewing preferences, **Then** those categories are clearly marked always required and cannot be opted out.
3. **Given** an event retried by a backend trigger with the same `dedupeKey`, **When** processed, **Then** only one notification record and outbound dispatch occur per user/channel/event.
4. **Given** a user granting browser notification permission on the Web PWA, **When** registered, **Then** their push token persists via a single unified backend contract so foreground and background Web Push alerts arrive cleanly (and expired tokens fail without blocking other channels).
5. **Given** a user offline or denying browser push permission, **When** opening the Notification Center, **Then** previously synced alerts remain readable from local read cache with an offline indicator, while preference edits, channel toggles, and campaign sends show an online-required notice with zero background mutation outbox.

---

### Edge Cases

- **Scheduled Campaign With Disabled Channel**: Automatically pause the entire scheduled campaign (`paused`) and require Support to manually edit channels or re-confirm before dispatching; resume MUST re-check that targeted channels are enabled globally.
- **Global Switch Overrides User Opt-In**: Turning a channel OFF globally immediately overrides every user's personal opt-in for that channel.
- **No Enabled Fallback for Pickup OTP**: If both **SMS** and **WhatsApp** are globally disabled when a **Merchant** requests a **Pickup OTP** resend, report clearly that external OTP delivery is temporarily paused and direct the **Buyer** to view their **Pickup OTP** inside the Buyer Portal (`009-retail-orders`).
- **Missing Translation Fallback**: Automatically fall back to **English** text without raw i18n keys or blank messages.
- **Zero Matching Audience**: Block sending a campaign when audience filters match `0` recipients.
- **Cross-User & OTP Privacy**: Users can read, view, or click **only** their own notifications and preferences. Active **Pickup OTP** values are masked or omitted from campaign/audit logs.
- **Driver Dispute Privacy**: Zero dispute notifications are ever stored as readable by, dispatched to, or shown inside the Driver Portal (`role == "vehicle"`).
- **Consistent Collection & Timestamp Types**: Avoid split legacy `Notifications` (`recipientUid` vs `userId`) vs `NotificationRecords` (`recipientId`) collections and ensure timestamp types match Firestore security rules.

---

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 (Unified In-App Notification Center)**: Every authenticated role MUST have a reachable notification bell with unread count badge, chronological inbox showing the last **30 days** of `NotificationRecords` (title, summary, category/priority, timestamp, read/unread state), one-tap deep links, individual `viewed`/`clicked` tracking, and **Mark All Read**. Notification screens MUST be linked cleanly from standard portal/profile navigation.
- **FR-002 (Single Canonical Firebase Persistence)**: Per Constitution v2.2.0 Principle V, Cloud Firestore (Firebase) MUST be the sole system of record—with zero interim local SQLite tables—for `NotificationPreferences`, `NotificationChannelConfig`, `NotificationRecords`, and `NotificationCampaigns` (consolidating legacy `Notifications` writes onto the canonical schema with consistent `recipientId` and timestamp types).
- **FR-003 (Multi-Channel Delivery & 6-Language Localization)**: System MUST support **In-App**, **Web Push**, **SMS**, and **WhatsApp** channels with localized templates and campaign content across **all 6 app locales** (`en`, `te`, `hi`, `kn`, `ta`, `mr`) matching `app/src/i18n/strings.ts`, with clean **English** fallback for any missing translation.
- **FR-004 (Cross-Spec Event Coverage & Dispute Privacy)**: System MUST dispatch notifications for all cross-spec operational events: **Gig** scheduled 24h+, assigned/acknowledged/reassigned/Support-locked/suspended/resumed/cancelled, **Driver** breakdown, village arrival (and close on departure), wholesale/retail order lifecycle (incl. load edits during `loading`/`running`), **7-day `pending_dispatch`** wholesale reminder, **24h/12h/6h** unclaimed retail pickup reminders (stopping on pickup/cancel), **Pickup OTP** resend, **Supplier** approval/rejection, account suspend/restore, and beneficiary verify/block / payout review. **Merchant** delivery-submission disputes MUST notify **Supplier** and **Support** ONLY (never **Driver**).
- **FR-005 (Support Global Channel Controls)**: **Support** agents MUST be able to toggle global channels (**WhatsApp**, **SMS**, **Web Push**, **In-App**) ON or OFF strictly online against Cloud Firestore with mandatory audit reason, immutable audit entry (`003-audit-governance`), idempotency key, immediate dispatch effect, auto-pause of affected `scheduled` campaigns, and transactional-impact warning before disabling OTP-capable channels. Turning off the global **`inApp`** switch MUST suppress **promotional/non-critical in-app alerts only**—critical transactional alerts always remain visible in the Notification Center as the universal fallback.
- **FR-006 (Support Mass Notifications & Targeting)**: Any single authenticated **Support** agent MUST be able to create, preview audience count (blocking `0` matches), confirm, send immediately or schedule (with immutable `AuditLogEntries` record and idempotency key), and edit/resume paused campaigns (re-checking global switches). Filters MUST cover **role**, **geography** (district/village/route), **account status** (`pending`/`approved`), **Supplier subscription plan**, and **preferred language**.
- **FR-007 (Campaign Engagement Reporting & Retention)**: Cloud Firestore MUST accurately increment and retain **indefinitely** per-campaign `sent`, `delivered`, `viewed`, `clicked`, `skipped`, and `failed` counters broken down by channel (including updating `viewed`/`clicked` when recipients interact with campaign notifications).
- **FR-008 (User Preferences & Unified Web Push Tokens)**: Users MUST manage non-critical preferences (**Web Push**, **SMS**, **WhatsApp**) via a Preferences screen reachable from standard navigation, while critical transactional/security alerts remain mandatory. Web Push registration MUST use one unified backend token endpoint, store tokens consistently, and support foreground and background Web Push service-worker delivery.
- **FR-009 (Idempotency, Deduplication & Offline Read Cache)**: Notification dispatch MUST enforce idempotent `dedupeKey` deduplication. Previously synced in-app notifications remain readable offline with an offline indicator, while preference edits, channel toggles, and campaign sends MUST require live connectivity with zero background mutation outbox.
- **FR-010 (Mobile-Centric UI, Web PWA Scope & Canonical Terminology)**: All notification center, preference, channel control, and campaign screens MUST be mobile-first (`360–430 px` baseline, `>= 44×44 px` touch targets, zero horizontal overflow, high-contrast legibility) for the **Web PWA only**, using canonical terminology (**Supplier**, **Merchant**, **Driver**, **Buyer**, **Support**, **Pamphlet**, **Route**, **Gig**) and localized UI copy across all 6 app locales.

### Key Entities

- **NotificationPreference** (`NotificationPreferences/{uid}`): Per-user non-critical opt-in/opt-out flags (`push`, `sms`, `whatsapp`), `locale`, Web Push token references, and `updatedAt` timestamp.
- **NotificationChannelConfig** (`NotificationChannelConfig/{channelId}`): Global channel toggle (`whatsapp`, `sms`, `webPush`, `inApp`), `enabled`, `isTransactionalCapable`, fallback priority, `updatedBy`, `updatedAt`, and `reason`.
- **NotificationRecord** (`NotificationRecords/{id}`): Per-recipient notification document capturing `eventId`/`campaignId`, `recipientId`, `recipientRole`, `channel`, `category` (incl. `dispute`), localized title/body, `deepLink`, `dedupeKey`, `status` (`queued | sent | delivered | viewed | clicked | skipped | failed`), lifecycle timestamps (`createdAt`, `sentAt`, `deliveredAt`, `viewedAt`, `clickedAt`), and optional failure/skip reason.
- **NotificationCampaign** (`NotificationCampaigns/{id}`): Support-authored campaign capturing localized content, target filters (`roles`, `districtIds`, `villageIds`, `routeIds`, `accountStatus`, `subscriptionPlanIds`, `locales`), selected channels, `scheduledFor`, `estimatedCount`, `status` (`draft | scheduled | paused | sending | sent | cancelled`), `pausedReason`, creator/audit metadata, and aggregated channel metrics (`sent`, `delivered`, `viewed`, `clicked`, `skipped`, `failed`).

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of preference changes, global channel toggles, campaigns, and per-notification `delivered` / `viewed` / `clicked` events persist directly in Cloud Firestore with zero interim local SQLite tables.
- **SC-002**: Turning a channel OFF in the Support Portal immediately stops new outbound dispatches on that channel, pauses affected `scheduled` campaigns, and writes an immutable audit entry.
- **SC-003**: Support agents can compose a filtered mass notification, verify audience count, and send or schedule it in under 3 minutes on desktop or `360–430 px` mobile viewports.
- **SC-004**: 0 duplicate notifications are delivered when an event is retried with the same `dedupeKey`.
- **SC-005**: 0 **Merchant** delivery-submission dispute notifications are ever delivered to or visible in the Driver Portal.
- **SC-006**: 100% of notification center, preferences, channel control, and campaign screens are reachable via normal navigation and render with zero unintended horizontal overflow and `>= 44×44 px` touch targets on `360–430 px` viewports.

---

## Out of Scope

- Login/sign-in authentication OTP & lockout — owned by `001-identity-access` (only **Pickup OTP** resend for retail orders is dispatched by `004-notifications`).
- Native Android/iOS apps — **Web PWA only** per Constitution v2.2.0.
- **Corridor Conversations / in-app chat** (`/alerts` stubbed chat panel) and **WhatsApp PDF invoice/bill delivery** (legacy `EPIC-13`) — explicitly excluded per Q5 decision on 2026-12-28 (if needed later, track as a separate feature spec).

---

## Assumptions

- **Single Client Platform**: Web PWA (`app/`) only per Constitution v2.2.0.
- **OTP Privacy**: Active **Pickup OTP** codes are never stored in broad campaign/audit logs.
- **Upstream Alignment Notes *(Non-Normative Review Context)***: Current codebase inspection identified critical gaps to resolve during `/speckit-plan` & implementation:
  1. **Gateway routing blocker**: `/v1/support/notifications/**` is not currently proxied to `social-connect-service` in `gateway`, causing Support channel/campaign screens to 404.
  2. **Collection & field mismatch**: Legacy writers (`identity-service`, `orders-service`, `gigs-service`, `firebase-bridge`) write to `Notifications` with `recipientUid`, while `firestore.rules` and UI check `userId`; `social-connect-service` uses `NotificationRecords` with `recipientId`.
  3. **Missing dispatch engine**: `POST /internal/notifications/dispatch`, `dedupeKey` checks, provider adapters (SMS/WhatsApp/FCM), campaign execution/scheduler, `metrics.viewed`/`metrics.clicked` increments, campaign audit logging, zero-audience guard, geo/plan audience filters, and 24h/12h/6h + 7-day reminder schedulers are not yet implemented.
  4. **Broken Web Push pipeline**: `registerWebPushToken` / `subscribeForegroundMessages` are unused, `firebase-messaging-sw.js` is absent, and `POST /v1/devices/token` vs `POST /v1/notifications/fcm-token` are unimplemented.
  5. **Navigation & i18n gaps**: `NotificationPreferences` and `SupportNotifications` have empty nav items and no menu links; notification pages do not use `useI18n()`. `NotificationsPage` (`/alerts`) does not call `/viewed` or `/clicked` or deep-link on tap.
  6. **Minor hygiene**: `social-connect-service/Cargo.toml` still declares unused `rusqlite`, `gateway` health reports `social_db`, and `tasks.md` T017 is inaccurately marked complete. `SupportNotifications` uses `rustApi` instead of `supportApi` (missing automatic `idempotencyKey`). `NotificationPreferences.updatedAt` writes RFC3339 string while `firestore.rules` expects `timestamp`.
  7. **Additional verified drift (2026-12-30)**: `social-connect-service` uses `CorsLayer::permissive()`; `handle_list_notifications`/`handle_read_all`/`handle_preview_campaign`/`handle_toggle_channel` fetch via default bridge limit `100` and filter in memory (silent truncation beyond 100 docs); dispute privacy check in `social-connect-service` checks only `category == "dispute"` whereas `firestore.rules` checks `["dispute", "delivery_disputed"]`; `handle_update_preferences` defaults omitted booleans to `true` and omits locale validation; `handle_toggle_channel` accepts arbitrary `channel_id`, defaults `enabled` to `true`, and swallows audit errors (`let _ =`); `docker-compose.yml` still mounts `social-connect-service-sqlitedata:/data` despite Firestore-direct runtime; `handle_list_conversations` returns an empty stub (`[]`) and `POST /v1/social/conversations/:convId/messages` is unimplemented.
