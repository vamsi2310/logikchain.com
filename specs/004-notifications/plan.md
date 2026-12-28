# Implementation Plan: Multi-Channel Notifications, Channel Controls & Mass Campaigns

**Branch**: `008-notifications` | **Date**: 2026-12-23 | **Spec**: [spec.md](./spec.md)

## Summary

Replace placeholder chat/notification stubs with a complete, Firebase-native multi-channel notification platform across `app/` and `social-connect-service` (`:4012`) + `firebase-bridge`. Per Constitution Principle V and `008-notifications` FR-002, **Cloud Firestore (Firebase) is the sole system of record**—with **no interim local SQLite tables**—for user preferences, global **Support** channel switches (**WhatsApp**, **SMS**, **Web Push**, **In-App**), **Support** mass notification campaigns (bilingual **English / తెలుగు**, filtered audience preview, direct send/schedule, paused state when a targeted channel is disabled globally, indefinite aggregate metric retention), and per-notification lifecycle/engagement tracking (`queued`, `sent`, `delivered`, `viewed`, `clicked`, `skipped`, `failed`, 30-day user inbox window). Enforce strict dispute privacy (`004`): **Merchant** delivery disputes notify **Supplier** and **Support** only, never **Driver**.

## Technical Context

**Language/Version**: TypeScript 5.7 (React 19, Vite 6), Rust 2021 (Axum, Tokio), Node.js `>=22` (`firebase-bridge`)

**Primary Dependencies**: Firebase Cloud Firestore (`persistentLocalCache` read cache on client), Firebase Cloud Messaging (Web Push / `app/src/firebase/messaging.ts`), `firebase-admin` SDK (`firebase-bridge`), SMS & WhatsApp provider adapters (via Secret Manager), `react-router-dom`, `@phosphor-icons/react`

**Storage**: **Cloud Firestore exclusively** for `NotificationPreferences`, `NotificationChannelConfig`, `NotificationRecords`, and `NotificationCampaigns` (no interim SQLite tables for notifications/config/preferences/campaigns)

**Testing**: `tsc -b`, `vite build`, `cargo check`/`cargo test` in `social-connect-service`, Firestore security rules tests, Playwright mobile E2E (`360–430 px` viewport), Bruno `/v1/notifications` API tests

**Target Platform**: Web PWA (`app/`) — mobile-first (`360–430 px` baseline) + Cloud Run (`social-connect-service`, `firebase-bridge`)

**Project Type**: Full-stack web application (`app/` + `microservices/` + `firestore.rules`)

**Performance Goals**: Channel ON/OFF toggle stops outbound dispatch immediately; unread badge updates cleanly across roles; 30-day inbox query stays fast on mobile; zero horizontal overflow at `360–430 px`

**Constraints**: Web PWA only (no native Android/iOS); no interim local SQLite tables for Support/config/preferences/engagement; **Pickup OTP** masked from broad campaign/audit logs; no offline mutation outbox; `>= 44×44 px` touch targets

**Scale/Scope**: Shared Notification Bell + Center (all 5 roles), User Preferences screen, Support Channel Controls (online-only), Support Mass Campaigns composer & analytics, `social-connect-service` Firestore-backed dispatcher & scheduler, `firestore.rules` updates

## Constitution Check

| Principle | Status | Notes |
| :--- | :---: | :--- |
| I. Contract-First & Single Source of Truth | PASS | Documented in [contracts/notifications-api.md](./contracts/notifications-api.md) |
| II. Thin Clients & Official-Client Boundary | PASS | Client reads own inbox/preferences via Firestore read cache; global toggles, campaign sends, and outbound dispatch go through `/v1` API |
| III. Server-Authoritative Security & App Check | PASS | Support-only guards on channel switches/campaigns; user can access only own records/preferences; provider secrets in Secret Manager |
| IV. Financial Integrity & Audit Immutability | PASS | Global channel switches & campaigns write immutable `AuditLogEntry` records atomically |
| V. Service Isolation & Direct Firebase Persistence | PASS | **Cloud Firestore is the sole system of record** — explicitly eliminates SQLite `socialConnect.db` for notification preferences, channel config, campaigns, and engagement logs |
| VI. Verification, Type Safety & Env Isolation | PASS | `tsc -b`, `cargo check`, rules tests, mobile E2E, and Bruno tests |
| VII. Mobile-Centric UI for All Roles | PASS | `360–430 px` primary layout, `>= 44×44 px` touch targets, stacked cards |

## Project Structure

### Documentation (this feature)

```text
specs/008-notifications/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/
│   └── requirements.md
└── contracts/
    └── notifications-api.md
```

### Source Code (repository root)

```text
app/src/
├── firebase/messaging.ts             # FCM Web Push registration & foreground listener
├── pages/auth/AuthPages.tsx          # Reuse/upgrade NotificationsPage (30-day inbox, mark read/all, deep links, viewed/clicked tracking)
├── pages/notifications/
│   ├── NotificationPreferences.tsx   # Per-user non-critical channel toggles (transactional locked ON)
│   └── SupportNotifications.tsx      # Support Channel Controls (global ON/OFF + audit reason) & Mass Campaign composer/analytics
├── ui/Layout.tsx                     # Consistent notification bell + unread badge across all 5 roles
└── i18n/strings.ts                   # EN/TE notification UI copy & fallback

firestore.rules                       # Rules for NotificationPreferences, NotificationChannelConfig, NotificationRecords, NotificationCampaigns (delegate edits to firestore-rules-author)

microservices/rust-services/services/social-connect-service/src/
└── main.rs                           # Firestore-backed dispatcher via firebase-bridge (no SQLite tables for prefs/config/campaigns/logs), dedupe, event routing, campaign scheduler
```

## Complexity Tracking

No constitution violations requiring justification. Removing SQLite from `social-connect-service` notification state directly resolves the Constitution Principle V guardrail.
