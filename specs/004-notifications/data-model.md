# Data Model: Multi-Channel Notifications (`004-notifications`)

All collections live directly in **Cloud Firestore** (sole system of record — zero interim SQLite tables). All date fields are stored as **Firestore `Timestamp`** (fixing prior RFC3339 string vs rule mismatch).

## `NotificationPreferences/{userId}`
- `userId: string`
- `push: boolean` *(non-critical opt-in; transactional locked ON)*
- `sms: boolean`
- `whatsapp: boolean`
- `locale: "en" | "hi" | "te" | "kn" | "ta" | "mr"` *(expanded from `en | te` per Q4 = B)*
- `fcmTokens: string[]` *(managed via `POST /v1/notifications/fcm-token`)*
- `updatedAt: Timestamp`

## `NotificationChannelConfig/{channelId}`
*(IDs: `"whatsapp"`, `"sms"`, `"webPush"`, `"inApp"`)*
- `channelId: "whatsapp" | "sms" | "webPush" | "inApp"`
- `enabled: boolean`
- `isTransactionalCapable: boolean`
- `fallbackChannelId?: "sms" | "whatsapp" | "inApp"`
- `inAppScopeNote?: "non_critical_only"` *(per Q6 = A: disabling `inApp` suppresses non-critical/promotional only; critical alerts always stay visible)*
- `updatedBy: string`, `updatedAt: Timestamp`, `reason: string`

## `NotificationRecords/{notificationId}` *(Replaces Legacy `Notifications`)*
- `notificationId: string`
- `dedupeKey: string` *(unique per recipient + channel + event/campaign)*
- `recipientId: string`, `recipientRole: "buyer" | "merchant" | "vehicle" | "supplier" | "support"`
- `sourceType: "event" | "campaign"`, `sourceId: string`
- `category: "gig" | "order" | "otp" | "account" | "finance" | "campaign" | "dispute"`
- `isTransactional: boolean`
- `channel: "inApp" | "webPush" | "sms" | "whatsapp"`
- `title: string`, `body: string`, `locale: "en" | "hi" | "te" | "kn" | "ta" | "mr"` *(OTP codes masked in logs)*
- `deepLink: string`
- `status: "queued" | "sent" | "delivered" | "viewed" | "clicked" | "skipped" | "failed"`
- `statusReason?: string`
- `createdAt: Timestamp`, `sentAt?: Timestamp`, `deliveredAt?: Timestamp`, `viewedAt?: Timestamp`, `clickedAt?: Timestamp`
- **Inbox Query Window**: `createdAt >= now - 30d`
- **Rules**: `recipientId == uid()` (blocking `role() == "vehicle"` when `category == "dispute"` or `sourceType == "merchant.delivery_dispute"`) or `isSupport()`; `allow write: if false;`

## `NotificationCampaigns/{campaignId}`
*(Aggregate metrics retained **indefinitely** in Cloud Firestore)*
- `campaignId: string`
- `content: Record<"en" | "hi" | "te" | "kn" | "ta" | "mr", { title?: string, body?: string }>` *(`en` required; missing locales fall back to `en`)*
- `deepLink?: string`
- `channels: Array<"inApp" | "webPush" | "sms" | "whatsapp">`
- `filters: { roles?: string[], districtIds?: string[], villageIds?: string[], routeIds?: string[], accountStatus?: "pending" | "approved", subscriptionPlanIds?: string[], locales?: string[] }`
- `estimatedCount: number`, `finalRecipientCount: number`
- `scheduledFor?: Timestamp`
- `status: "draft" | "scheduled" | "paused" | "sending" | "sent" | "cancelled"`
- `pausedReason?: string`
- `metrics: { sent: number, delivered: number, viewed: number, clicked: number, skipped: number, failed: number, byChannel: Record<string, { sent, delivered, viewed, clicked, skipped, failed }> }`
- `createdBy: string`, `createdAt: Timestamp`, `sentAt?: Timestamp`
