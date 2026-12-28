# Implementation Plan: Multi-Channel Notifications, Channel Controls & Mass Campaigns

**Branch**: `004-notifications` | **Date**: 2026-12-23 *(Refreshed: 2026-12-28)* | **Spec**: [spec.md](./spec.md)

## Summary

Complete and harden the Firebase-native multi-channel notification platform across `app/`, `social-connect-service` (`:4012`), `firebase-bridge`, `gateway`, and `firestore.rules` (aligned with **Constitution v2.2.0** and resolved Q1–Q6 decisions). Key fixes over the current codebase: add the missing **`/v1/support/notifications/**`** gateway proxy route; consolidate legacy `Notifications` (`recipientUid`/`userId`) onto canonical **`NotificationRecords`** (`recipientId`); implement **`POST /internal/notifications/dispatch`** with `dedupeKey`, provider adapters (SMS/WhatsApp/FCM), Pickup OTP masking, and 24h/12h/6h pickup expiry + 7-day `pending_dispatch` schedulers; wire Web Push (`firebase-messaging-sw.js` + unified `POST /v1/notifications/fcm-token`); expand localization to **all 6 app locales** (`en`, `te`, `hi`, `kn`, `ta`, `mr`); enforce **`inApp` global switch suppressing promotional/non-critical only**; exclude Corridor Conversations chat & WhatsApp PDF bills as out of scope; implement campaign dispatch, geo/plan filters, zero-audience block, audit log write, resume channel re-check, and `metrics.viewed`/`metrics.clicked` increments; and link Notification Preferences & Support Notifications cleanly into app navigation using `useI18n()`.

## Technical Context

**Language/Version**: TypeScript 5.7 (React 19, Vite 6), Rust 2021 (Axum, Tokio in `social-connect-service`), Node.js `>=22` (`gateway`, `firebase-bridge`)

**Primary Dependencies**: Cloud Firestore (`persistentLocalCache` read cache on client), Firebase Cloud Messaging (`firebase-messaging-sw.js` + `app/src/firebase/messaging.ts`), `firebase-admin` SDK (`firebase-bridge`), SMS & WhatsApp provider adapters (secrets in Secret Manager), `react-router-dom`, `app/src/i18n/strings.ts` (6 locales)

**Storage**: **Cloud Firestore exclusively** for `NotificationPreferences`, `NotificationChannelConfig`, `NotificationRecords`, and `NotificationCampaigns` (zero SQLite runtime usage; remove unused `rusqlite` dependency from `social-connect-service/Cargo.toml`)

**Testing**: `tsc -b`, `vite build`, `cargo check`/`cargo test` in `social-connect-service`, Firestore security rules tests (6-locale validation, driver dispute block, owner-only read), Playwright mobile E2E (`360–430 px`), Bruno `/v1/notifications` + `/v1/support/notifications` suites

**Target Platform**: Web PWA (`app/`, `360–430 px` primary viewport) + Cloud Run (`asia-south1`: `social-connect-service`, `firebase-bridge`, `api-gateway`)

**Project Type**: Full-stack web application (`app/` + `microservices/` + `firestore.rules`)

**Performance Goals**: Channel ON/OFF toggle halts outbound dispatch immediately; unread badge updates cleanly across all 5 roles; 30-day inbox query stays fast on mobile; zero horizontal overflow at `360–430 px`

**Constraints**: Web PWA only (no native Android/iOS); zero interim local SQLite tables; **Pickup OTP** masked from broad campaign/audit logs; hard **Driver** exclusion on `merchant.delivery_dispute`; Corridor Chat & WhatsApp PDF bills excluded (Q5 = A); `inApp` global switch affects non-critical/promotional only (Q6 = A); `>= 44×44 px` touch targets

**Scale/Scope**: Notification Bell + Center (all 5 roles, 30-day window), Preferences (linked from Profile), Support Channel Controls & Campaigns (linked from Support nav), `social-connect-service` dispatcher/scheduler, `gateway` routing fix, `firebase-messaging-sw.js`, `firestore.rules`, legacy `Notifications` migration

## Constitution Check (Honest Baseline vs Planned State)

| Principle | Current Code | Planned State | Notes / Remediation |
| :--- | :---: | :---: | :--- |
| I. Contract-First & Single Source of Truth | **FAIL** | PASS | `/v1/support/notifications/**` missing from gateway (404); dual `Notifications`/`NotificationRecords` schemas (`recipientUid` vs `userId` vs `recipientId`); `updatedAt` string vs Timestamp mismatch; `tasks.md` T017 inaccurately checked. Fixed in this plan. |
| II. Thin Clients & Official-Client Boundary | **PASS** | PASS | Client reads own inbox/preferences; global toggles, campaigns, and outbound dispatch go through `/v1` API. |
| III. Server-Authoritative Security & App Check | **WARN** | PASS | Support endpoints require live `support`/`approved` session; add global channel re-check on campaign `resume`; mask Pickup OTPs. |
| IV. Financial Integrity & Audit Immutability | **FAIL** | PASS | `POST /v1/support/notifications/campaigns` omits `AuditLogEntries` write; `SupportNotifications.tsx` uses `rustApi` instead of `supportApi` (missing `idempotencyKey`). Fixed in this plan. |
| V. Service Isolation & Direct Firebase Persistence | **WARN** | PASS | Runtime already uses Cloud Firestore via `firebase-bridge` (no SQLite), **but** `Cargo.toml` still imports unused `rusqlite`, `gateway` health reports `social_db`, and `identity`/`orders`/`gigs` write legacy `Notifications` via SQLite outbox. Clean up unused dep + consolidate onto `NotificationRecords`. |
| VI. Verification, Type Safety & Env Isolation | **WARN** | PASS | Add unit tests for `dedupeKey`, 6-locale fallback, `inApp` non-critical semantics, and Bruno tests covering `/v1/support/notifications/**`. |
| VII. Mobile-Centric UI for All Roles | **FAIL** | PASS | `NotificationPreferences` & `SupportNotifications` pass `navItems={[]}` with zero menu links; notification screens bypass `useI18n()`; `/alerts` skips `/viewed`, `/clicked`, and deep links. All fixed in this plan. |

## Project Structure

### Documentation (this feature)

```text
specs/004-notifications/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── tasks.md                          # Re-audit T017 & align with new 004 tasks before implementing
├── checklists/requirements.md
└── contracts/notifications-api.md
```

### Target Source Files

```text
microservices/
├── services/gateway/src/index.ts                                  # ADD proxy for /v1/support/notifications/** -> :4012; fix health label (remove social_db)
├── services/firebase-bridge/src/bridge.ts                         # Consolidate push token lookup onto NotificationPreferences.fcmTokens & check channel/prefs
└── rust-services/services/social-connect-service/
    ├── Cargo.toml                                                 # Remove unused rusqlite dep
    └── src/main.rs                                                # Implement /internal/notifications/dispatch, /v1/notifications/fcm-token, campaign execution/scheduler, geo/plan filters, zero-audience guard, audit log, resume channel check, metrics.viewed/clicked increments, Timestamp writes, 6-locale fallback, inApp promo-only toggle
firestore.rules                                                    # Allow 6 locales (en,hi,te,kn,ta,mr); preserve vehicle dispute block (delegate edits to firestore-rules-author)
app/
├── public/firebase-messaging-sw.js                                # Add Web Push background service worker
└── src/
    ├── firebase/messaging.ts                                      # Wire registerWebPushToken -> POST /v1/notifications/fcm-token & subscribeForegroundMessages
    ├── data/collections.ts & types/notifications.ts               # Add canonical collections; expand locale union to 6 languages; remove Corridor Chat refs
    ├── ui/Layout.tsx                                              # Query NotificationRecords (recipientId) & expose nav links to Notification Center + Preferences + Support Notifications
    ├── pages/auth/AuthPages.tsx                                   # Upgrade NotificationsPage: drop Corridor Chat (Q5=A), wire /viewed, /clicked, deep links, offline banner, drop mock fallback
    ├── pages/notifications/NotificationPreferences.tsx            # Wire navItems, useI18n(), 6 locales, Web Push opt-in trigger
    └── pages/notifications/SupportNotifications.tsx               # Wire navItems, useI18n(), supportApi (idempotencyKey), 6-locale campaign fields, geo/plan filters, paused campaign Edit & Resume button
```

## Complexity Tracking

No unjustified Constitution exceptions. Fixing the gateway route, consolidating `Notifications` → `NotificationRecords`, removing unused `rusqlite`, and excluding Corridor Chat/PDF bills keep `004` clean and strictly aligned with Principles I, IV, V, and VII.
