# API Contract: Multi-Channel Notifications (`004-notifications`)

All client endpoints route through API Gateway (`/v1/**` — **including `/v1/support/notifications/**`**, fixing current missing proxy route) with Firebase Auth Bearer token + Web App Check. All reads/writes target **Cloud Firestore** directly via `firebase-bridge` (no interim SQLite tables).

## User Endpoints (Self-Scoped, Any Authenticated Role)

| Method | Path | Purpose | Key Rules |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/notifications` | List caller's `NotificationRecords` (**last 30 days**) | Ordered newest first; excludes `dispute` events for `vehicle` role |
| `POST` | `/v1/notifications/{id}/viewed` | Record `viewed` timestamp | Idempotent; increments parent campaign `metrics.viewed` |
| `POST` | `/v1/notifications/{id}/clicked` | Mark read & record `clicked` timestamp | Idempotent; increments parent campaign `metrics.clicked` |
| `POST` | `/v1/notifications/read-all` | Mark all unread caller notifications read | Clears unread badge |
| `GET` | `/v1/notifications/preferences` | Fetch caller's `NotificationPreferences` | Stored in Cloud Firestore |
| `PUT` | `/v1/notifications/preferences` | Update non-critical opt-in/out (`push`, `sms`, `whatsapp`, `locale` in 6 locales) | Critical transactional/security alerts remain locked ON; writes `Timestamp` |
| `POST` | `/v1/notifications/fcm-token` | Register or revoke Web Push token | Unified endpoint replacing dead `/v1/devices/token`; persists in `NotificationPreferences.fcmTokens` |

## Support Endpoints (Online-Only, `role == "support"`, `status == "approved"`, `idempotencyKey`)

| Method | Path | Purpose | Key Rules |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/support/notifications/channels` | List global channel ON/OFF configs | Reads Cloud Firestore directly |
| `PATCH` | `/v1/support/notifications/channels/{channelId}` | Turn channel ON/OFF globally | Mandatory `reason`; writes immutable `AuditLogEntries` (`003`); `inApp` OFF suppresses non-critical/promotional only (Q6 = A); auto-pauses conflicting `scheduled` campaigns |
| `POST` | `/v1/support/notifications/campaigns/preview` | Estimate recipient count for filters | Evaluates `roles`, `districtIds`, `villageIds`, `routeIds`, `accountStatus`, `subscriptionPlanIds`, `locales` |
| `POST` | `/v1/support/notifications/campaigns` | Create & directly send or schedule campaign | Single Support agent direct send; blocks `estimatedCount == 0`; writes immutable `AuditLogEntries`; supports 6-locale content map (`en` required fallback) |
| `GET` | `/v1/support/notifications/campaigns` | List campaigns & indefinite aggregate metrics | Returns `sent`, `delivered`, `viewed`, `clicked`, `skipped`, `failed` by channel |
| `POST` | `/v1/support/notifications/campaigns/{id}/resume` | Edit channels / re-confirm a `paused` campaign | **Re-validates** all selected channels are globally enabled before resuming |

## Internal Dispatch Endpoint
- `POST /internal/notifications/dispatch` — Called by domain services (`001`, `007`, `008`, `009`, `013`, plus 24h/12h/6h pickup expiry & 7-day `pending_dispatch` schedulers) with `dedupeKey`, event type, recipients, and template variables. Enforces global switches (`inApp` critical fallback preserved), user non-critical preferences, idempotent deduplication, 6-locale English fallback, **Pickup OTP** masking in logs, and hard **Driver** exclusion for `merchant.delivery_dispute`.

## Excluded / Removed Routes
- **Excluded (Q5 = A)**: `/v1/social/conversations/**` (Corridor Chat) and WhatsApp PDF invoice delivery.
