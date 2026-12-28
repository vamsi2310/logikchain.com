# Research: Multi-Channel Notifications (`004-notifications`)

## Decision 1: Cloud Firestore as Sole System of Record (No SQLite)
- **Decision**: Persist `NotificationPreferences`, `NotificationChannelConfig`, `NotificationRecords`, and `NotificationCampaigns` directly in Cloud Firestore via `firebase-bridge` / Firebase Admin SDK, removing interim SQLite storage for notification state in `social-connect-service`.
- **Rationale**: Explicit user requirement + Constitution Principle V guardrail ("Support and platform configuration endpoints MUST read and write directly against Firebase with no interim local SQLite tables").
- **Alternatives considered**: Keeping `socialConnect.db` outbox tables (rejected — violates Principle V and `008` FR-002).

## Decision 2: Direct Send/Schedule for Support Campaigns (No Maker-Checker)
- **Decision**: Any authenticated **Support** agent can directly send or schedule a mass notification campaign after previewing the estimated recipient count and confirming. Every campaign writes an immutable `AuditLogEntry`.
- **Rationale**: User clarification Q1 in `004-notifications`.
- **Alternatives considered**: Two-step approval queue above 500 recipients (rejected by user).

## Decision 3: Pause Scheduled Campaigns When a Targeted Channel Turns OFF
- **Decision**: Before dispatching a `scheduled` campaign, check `NotificationChannelConfig` in Cloud Firestore. If any selected channel is OFF globally, transition the campaign to `paused` and alert **Support** to edit channels or re-confirm before dispatching.
- **Rationale**: User clarification Q2 in `004-notifications`.
- **Alternatives considered**: Silently skipping disabled channels at send time (rejected by user).

## Decision 4: 30-Day User Inbox + Indefinite Campaign Aggregates
- **Decision**: Query the user's in-app Notification Center for the last **30 days** (`createdAt >= now - 30d`). Retain `NotificationCampaigns` documents and their aggregated `sent` / `delivered` / `viewed` / `clicked` / `skipped` / `failed` counters in Cloud Firestore **indefinitely**.
- **Rationale**: User clarification Q3 in `004-notifications`.
- **Alternatives considered**: 90-day inbox or indefinite inbox pagination (rejected by user).

## Decision 5: Dispute Privacy & OTP Masking
- **Decision**: Enforce a hard server-side routing filter preventing `merchant.delivery_dispute` events from ever generating a `NotificationRecord` for `role: "vehicle"` (**Driver**). Mask or omit literal **Pickup OTP** codes from `NotificationCampaigns` and audit log summaries.
- **Rationale**: Aligns with `_archive/004-driver-portal` (disputes hidden from Drivers) and `004-notifications` security assumptions.
