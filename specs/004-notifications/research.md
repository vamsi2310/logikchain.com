# Research: Multi-Channel Notifications (`004-notifications`)

## Decision 1: Cloud Firestore as Sole System of Record (No SQLite)
- **Decision**: Persist `NotificationPreferences`, `NotificationChannelConfig`, `NotificationRecords`, and `NotificationCampaigns` directly in Cloud Firestore via `firebase-bridge` / Firebase Admin SDK. Remove unused `rusqlite` dependency from `social-connect-service/Cargo.toml` and consolidate legacy `Notifications` writes (`recipientUid` vs `userId`) onto `NotificationRecords` (`recipientId`).
- **Rationale**: Explicit user requirement + Constitution v2.2.0 Principle V.

## Decision 2: Direct Send/Schedule for Support Campaigns (No Maker-Checker)
- **Decision**: Any authenticated **Support** agent can directly send or schedule a mass notification campaign after previewing the estimated recipient count (`> 0`) and confirming. Every campaign writes an immutable `AuditLogEntries` record (`003-audit-governance`) with `idempotencyKey`.
- **Rationale**: User clarification Q1 (2026-12-23).

## Decision 3: Pause Scheduled Campaigns When a Targeted Channel Turns OFF
- **Decision**: Turning a channel OFF globally transitions conflicting `scheduled` campaigns to `paused`. Resuming a paused campaign re-validates that all selected channels are currently enabled globally before dispatching.
- **Rationale**: User clarification Q2 (2026-12-23).

## Decision 4: 30-Day User Inbox + Indefinite Campaign Aggregates
- **Decision**: Query the in-app Notification Center for the last **30 days** (`createdAt >= now - 30d`). Retain `NotificationCampaigns` and aggregated `sent` / `delivered` / `viewed` / `clicked` / `skipped` / `failed` counters indefinitely.
- **Rationale**: User clarification Q3 (2026-12-23).

## Decision 5: Support All 6 App Locales (`en`, `hi`, `te`, `kn`, `ta`, `mr`)
- **Decision**: Expand `NotificationPreferences.locale`, `NotificationRecord.locale`, `NotificationCampaign` localized title/body map, `firestore.rules`, and campaign composer UI to support all 6 locales matching `app/src/i18n/strings.ts`, with clean English fallback for missing translations.
- **Rationale**: User clarification Q4 = Option B (2026-12-28).
- **Alternatives considered**: EN + TE only (rejected — inconsistent with 6-language app shell).

## Decision 6: Exclude Corridor Chat & WhatsApp PDF Bills
- **Decision**: Remove/decouple the stubbed "Corridor Conversations" chat panel from `/alerts` and exclude legacy `EPIC-13` WhatsApp PDF invoice/bill delivery from `004-notifications`.
- **Rationale**: User clarification Q5 = Option A (2026-12-28).

## Decision 7: Global `inApp` Switch Affects Non-Critical / Promotional Only
- **Decision**: Turning off the global `inApp` channel suppresses **non-critical / promotional in-app alerts only**; critical transactional alerts (Pickup OTP notices, account suspension, Gig reassignment/suspension) always remain visible in the Notification Center as the universal fallback.
- **Rationale**: User clarification Q6 = Option A (2026-12-28).

## Decision 8: Dispute Privacy & OTP Masking
- **Decision**: Hard server-side routing filter + Firestore rule preventing `category: "dispute"` / `merchant.delivery_dispute` events from ever generating or exposing a `NotificationRecord` for `role: "vehicle"` (**Driver**). Mask or omit literal **Pickup OTP** codes from `NotificationCampaigns` and audit log summaries.
