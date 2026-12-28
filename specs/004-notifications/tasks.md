# Tasks: Multi-Channel Notifications, Channel Controls & Mass Campaigns

**Input**: Design documents from `/specs/008-notifications/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/notifications-api.md](./contracts/notifications-api.md)

**Organization**: Tasks are grouped by user story (`US1`–`US5`), starting with **Cloud Firestore schema/rules setup** (no interim SQLite tables for notifications/preferences/channel config/campaigns per Constitution Principle V).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (`US1`, `US2`, `US3`, `US4`, `US5`)

---

## Phase 1: Setup & Cloud Firestore Foundation

- [X] T001 [P] Delegate `firestore.rules` rules authoring to `firestore-rules-author` subagent for `NotificationPreferences`, `NotificationChannelConfig`, `NotificationRecords`, and `NotificationCampaigns` (owner-only read/prefs, Support-only channels/campaigns, block `vehicle` role from dispute records)
- [X] T002 [P] Add shared TypeScript interfaces (`NotificationPreference`, `NotificationChannelConfig`, `NotificationRecord`, `NotificationCampaign`) in `app/src/types/notifications.ts` per `data-model.md`
- [ ] T003 [P] Add EN/TE notification UI strings (center, preferences, channel controls, campaigns, transactional warnings, paused campaign notice) in `app/src/i18n/strings.ts`
- [X] T004 [P] Add typed `/v1/notifications/*` and `/v1/support/notifications/*` API client methods in `app/src/api/microservices.ts`

---

## Phase 2: Foundational (Firestore-Backed Dispatcher — No SQLite State)

- [X] T005 Refactor `microservices/rust-services/services/social-connect-service/src/main.rs` to read/write `NotificationPreferences`, `NotificationChannelConfig`, `NotificationRecords`, and `NotificationCampaigns` directly via `firebase-bridge` (Cloud Firestore as sole system of record — remove interim SQLite storage for notification state)
- [ ] T006 Implement `POST /internal/notifications/dispatch` with `NotificationRecord.dedupeKey` deduplication, global channel switch enforcement, non-critical preference check, EN/TE localization fallback, **Pickup OTP** masking in logs, and hard **Driver** (`vehicle`) exclusion on `merchant.delivery_dispute` in `microservices/rust-services/services/social-connect-service/src/main.rs`

**Checkpoint**: Cloud Firestore persistence, deduplication, and privacy guards are active before UI work begins.

---

## Phase 3: User Story 1 - Unified In-App Notification Center & Engagement Tracking (Priority: P1) 🎯 MVP

**Goal**: All 5 roles share a notification bell with unread badge, 30-day inbox, deep links, mark read/all, and Firestore `viewed`/`clicked` tracking.

- [X] T007 [US1] Implement `GET /v1/notifications` (`NotificationRecord.createdAt >= now - 30d`), `POST /v1/notifications/:id/viewed`, `POST /v1/notifications/:id/clicked`, and `POST /v1/notifications/read-all` in `microservices/rust-services/services/social-connect-service/src/main.rs`
- [X] T008 [US1] Add consistent notification bell + live unread badge across all 5 authenticated role headers in `app/src/ui/Layout.tsx`
- [ ] T009 [US1] Upgrade `NotificationsPage` in `app/src/pages/auth/AuthPages.tsx` to render the 30-day inbox, call `/viewed` on display, call `/clicked` + deep-link on tap, support **Mark All Read**, and keep cached alerts readable offline with no mutation outbox

---

## Phase 4: User Story 2 - Multi-Channel Cross-Spec Operational Alerts (Priority: P1)

**Goal**: Wire cross-spec events (Gigs, Orders, Pickup OTP resend, Supplier approval, account/payment events, dispute privacy) to `POST /internal/notifications/dispatch`.

- [ ] T010 [P] [US2] Wire **Gig** lifecycle events (24h+ scheduled, assigned, reassigned, suspended, cancelled, breakdown, village arrival) from `microservices/rust-services/services/gigs-service/src/main.rs` to `/internal/notifications/dispatch`
- [ ] T011 [P] [US2] Wire **Order** & **Pickup OTP** resend events (placed, updated, cancelled/declined, ready for pickup, completed, 48h expiry reminder, OTP resend) from `microservices/rust-services/services/orders-service/src/main.rs` to `/internal/notifications/dispatch`
- [ ] T012 [P] [US2] Wire **Account** & **Dispute** events (pending Supplier approve/reject, suspend/restore, beneficiary verify/block, and Supplier/Support-only `merchant.delivery_dispute`) from `identity-service`, `payouts-service`, and `governance-service` to `/internal/notifications/dispatch`

---

## Phase 5: User Story 3 - Support-Controlled Global Channel Switches (Priority: P1)

**Goal**: Support agents toggle WhatsApp, SMS, Web Push, and In-App ON/OFF globally in Cloud Firestore with mandatory audit reason and transactional warnings.

- [X] T013 [US3] Implement `GET /v1/support/notifications/channels` and `PATCH /v1/support/notifications/channels/:channelId` (mandatory `NotificationChannelConfig.reason`, immutable `AuditLogEntry`, transactional-impact check, and auto-pause of conflicting `scheduled` campaigns) in `microservices/rust-services/services/social-connect-service/src/main.rs`
- [X] T014 [US3] Build online-only **Support Channel Controls** screen (global ON/OFF toggles, audit reason input, OTP-impact warning dialog) in `app/src/pages/notifications/SupportNotifications.tsx` and wire route in `app/src/App.tsx`

---

## Phase 6: User Story 4 - Support Mass Notifications & Targeted Campaigns (Priority: P2)

**Goal**: Any single Support agent can compose bilingual campaigns, preview filtered audience count, send/schedule directly, handle `paused` campaigns, and view indefinite aggregate metrics.

- [X] T015 [US4] Implement `POST /v1/support/notifications/campaigns/preview`, `POST /v1/support/notifications/campaigns`, `GET /v1/support/notifications/campaigns` (indefinite retention), and `POST /v1/support/notifications/campaigns/:id/resume` (checking global channel switches before sending, pausing if any selected channel is OFF) in `microservices/rust-services/services/social-connect-service/src/main.rs`
- [X] T016 [US4] Build **Support Mass Campaigns** composer (EN/TE fields, filters, audience preview, direct send/schedule, paused-campaign banner & resume, aggregate `sent`/`delivered`/`viewed`/`clicked`/`skipped`/`failed` breakdown by channel) in `app/src/pages/notifications/SupportNotifications.tsx`

---

## Phase 7: User Story 5 - User Notification Preferences & Push Token Management (Priority: P2)

**Goal**: Users manage non-critical channel preferences stored in Cloud Firestore while transactional alerts remain locked ON.

- [X] T017 [US5] Implement `GET/PUT /v1/notifications/preferences` and `POST /v1/notifications/fcm-token` persisting directly to `NotificationPreferences/{userId}` in `microservices/rust-services/services/social-connect-service/src/main.rs`
- [X] T018 [US5] Build mobile-first **Notification Preferences** screen (`NotificationPreference.push`, `sms`, `whatsapp` toggles with transactional alerts locked ON) in `app/src/pages/notifications/NotificationPreferences.tsx` and wire FCM registration in `app/src/firebase/messaging.ts`

---

## Phase 8: Polish & Verification

- [ ] T019 [P] Add mobile-viewport (`360–430 px`) Playwright E2E suite covering bell/30-day inbox, `viewed`/`clicked` tracking, Support WhatsApp OFF switch, direct campaign send + paused campaign behavior, and Driver dispute exclusion in `app/tests/e2e/pwa/technical/notifications.spec.ts`
- [ ] T020 Run `npm --prefix app run build`, `cargo check` in `microservices/rust-services/services/social-connect-service`, Firestore rules tests, and Bruno `/v1/notifications` tests

## Dependencies & Execution Order

- **Phase 1–2** (`T001`–`T006`) block all UI and cross-service wiring stories.
- **MVP Scope**: Phases 1–3 (`T001`–`T009`) for the unified 30-day in-app Notification Center + Cloud Firestore engagement tracking.
- **Parallel Opportunities**: `T001`–`T004` run in parallel; `T010`, `T011`, `T012` run in parallel once `T006` is done.
- **Note**: `T001` (`firestore.rules`) MUST be executed by the `firestore-rules-author` subagent.
