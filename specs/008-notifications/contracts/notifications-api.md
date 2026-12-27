# API Contract: Multi-Channel Notifications (`008-notifications`)

All client endpoints route through `/v1/**` with Firebase Auth Bearer token + Web App Check. All reads/writes target **Cloud Firestore** directly via `firebase-bridge` / Admin SDK (no interim SQLite tables).

## User Endpoints (any approved/pending authenticated role, self-scoped)

| Method | Path | Purpose | Key Rules |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/notifications` | List caller's in-app notifications (**last 30 days**) | Ordered newest first; excludes disallowed dispute events for `vehicle` role |
| `POST` | `/v1/notifications/{id}/viewed` | Record `viewed` engagement timestamp | Idempotent; increments campaign `metrics.viewed` if campaign-sourced |
| `POST` | `/v1/notifications/{id}/clicked` | Mark read & record `clicked` engagement timestamp | Idempotent; increments campaign `metrics.clicked` if campaign-sourced |
| `POST` | `/v1/notifications/read-all` | Mark all unread caller notifications read | Clears unread badge |
| `GET` | `/v1/notifications/preferences` | Fetch caller's `NotificationPreferences` | Stored in Cloud Firestore |
| `PUT` | `/v1/notifications/preferences` | Update non-critical opt-in/out (`push`, `sms`, `whatsapp`) | Transactional/security categories remain locked ON |
| `POST` | `/v1/notifications/fcm-token` | Register/revoke Web Push token | Persisted in Cloud Firestore |

## Support Endpoints (online-only, `role == "support"`)

| Method | Path | Purpose | Key Rules |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/support/notifications/channels` | List global channel ON/OFF configs | Reads Cloud Firestore directly |
| `PATCH` | `/v1/support/notifications/channels/{channelId}` | Turn channel ON/OFF globally | Mandatory `reason`; writes immutable `AuditLogEntry`; returns transactional impact warning if OTP-capable; pauses conflicting `scheduled` campaigns |
| `POST` | `/v1/support/notifications/campaigns/preview` | Estimate recipient count for filters | Multi-filter query against Cloud Firestore profiles |
| `POST` | `/v1/support/notifications/campaigns` | Create & directly send or schedule campaign | No second-agent approval required; blocks if `estimatedCount == 0`; writes audit entry |
| `GET` | `/v1/support/notifications/campaigns` | List campaigns & indefinite aggregate metrics | Returns `sent`, `delivered`, `viewed`, `clicked`, `skipped`, `failed` by channel |
| `POST` | `/v1/support/notifications/campaigns/{id}/resume` | Edit channels / re-confirm a `paused` campaign | Re-checks global channel switches before sending |

## Internal Dispatch Endpoint
- `POST /internal/notifications/dispatch` — Called by domain services (`orders`, `gigs`, `identity`, `payouts`, etc.) with `dedupeKey`, event type, recipients, and localized variables. Enforces global switches, user non-critical preferences, idempotent deduplication, **Pickup OTP** masking in logs, and hard **Driver** exclusion for `merchant.delivery_dispute`.
