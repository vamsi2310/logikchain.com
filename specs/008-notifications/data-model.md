# Data Model: Multi-Channel Notifications (`008-notifications`)

All collections live directly in **Cloud Firestore** (sole system of record — zero interim SQLite tables).

### `NotificationPreferences/{userId}`
- `userId: string`
- `push: boolean` *(non-critical opt-in; transactional locked ON)*
- `sms: boolean`
- `whatsapp: boolean`
- `locale: "en" | "te"`
- `fcmTokens: string[]` *(managed server-side / token endpoint)*
- `updatedAt: Timestamp`

### `NotificationChannelConfig/{channelId}`
*(IDs: `"whatsapp"`, `"sms"`, `"webPush"`, `"inApp"`)*
- `channelId: "whatsapp" | "sms" | "webPush" | "inApp"`
- `enabled: boolean`
- `isTransactionalCapable: boolean`
- `fallbackChannelId?: "sms" | "whatsapp" | "inApp"`
- `updatedBy: string`, `updatedAt: Timestamp`, `reason: string`

### `NotificationRecords/{notificationId}`
- `notificationId: string`
- `dedupeKey: string` *(unique per user + channel + event/campaign)*
- `recipientId: string`, `recipientRole: "buyer" | "merchant" | "vehicle" | "supplier" | "support"`
- `sourceType: "event" | "campaign"`, `sourceId: string`
- `category: "gig" | "order" | "otp" | "account" | "finance" | "campaign"`
- `isTransactional: boolean`
- `channel: "inApp" | "webPush" | "sms" | "whatsapp"`
- `title: string`, `body: string`, `locale: "en" | "te"` *(OTP codes masked in logs)*
- `deepLink: string`
- `status: "queued" | "sent" | "delivered" | "viewed" | "clicked" | "skipped" | "failed"`
- `statusReason?: string`
- `createdAt: Timestamp`, `sentAt?: Timestamp`, `deliveredAt?: Timestamp`, `viewedAt?: Timestamp`, `clickedAt?: Timestamp`
- **Inbox Query Window**: `createdAt >= now - 30d`

### `NotificationCampaigns/{campaignId}`
*(Aggregate metrics retained **indefinitely** in Cloud Firestore)*
- `campaignId: string`
- `titleEn: string`, `bodyEn: string`, `titleTe?: string`, `bodyTe?: string`
- `deepLink?: string`
- `channels: Array<"inApp" | "webPush" | "sms" | "whatsapp">`
- `filters: { roles?: string[], districtIds?: string[], villageIds?: string[], routeIds?: string[], accountStatus?: "pending" | "approved", subscriptionPlanIds?: string[], locales?: string[] }`
- `estimatedCount: number`, `finalRecipientCount: number`
- `scheduledFor?: Timestamp`
- `status: "draft" | "scheduled" | "paused" | "sending" | "sent" | "cancelled"`
- `pausedReason?: string`
- `metrics: { sent: number, delivered: number, viewed: number, clicked: number, skipped: number, failed: number, byChannel: Record<string, { sent, delivered, viewed, clicked, skipped, failed }> }`
- `createdBy: string`, `createdAt: Timestamp`, `sentAt?: Timestamp`
