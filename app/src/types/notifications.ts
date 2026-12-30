/** Types for Multi-Channel Notifications, Channel Controls & Mass Campaigns (008-notifications). */

export type NotificationLocale = "en" | "hi" | "te" | "kn" | "ta" | "mr";

export type NotificationChannelId = "inApp" | "webPush" | "sms" | "whatsapp";

export type NotificationLifecycleStatus =
  | "queued"
  | "sent"
  | "delivered"
  | "viewed"
  | "clicked"
  | "skipped"
  | "failed";

export type NotificationEventCategory =
  | "gig"
  | "order"
  | "otp"
  | "account"
  | "finance"
  | "campaign"
  | "dispute";

export interface NotificationPreference {
  userId: string;
  push: boolean;
  sms: boolean;
  whatsapp: boolean;
  locale: NotificationLocale;
  fcmTokens?: string[];
  updatedAt?: string;
}

export interface NotificationChannelConfig {
  channelId: NotificationChannelId;
  enabled: boolean;
  isTransactionalCapable: boolean;
  fallbackChannelId?: "sms" | "whatsapp" | "inApp";
  updatedBy?: string;
  updatedAt?: string;
  reason?: string;
}

export interface NotificationRecord {
  notificationId: string;
  dedupeKey?: string;
  recipientId: string;
  recipientRole: "buyer" | "merchant" | "vehicle" | "supplier" | "support";
  sourceType: "event" | "campaign";
  sourceId: string;
  category: NotificationEventCategory;
  isTransactional: boolean;
  channel: NotificationChannelId;
  title: string;
  body: string;
  locale: NotificationLocale;
  deepLink?: string;
  status: NotificationLifecycleStatus;
  statusReason?: string;
  createdAt: string;
  sentAt?: string;
  deliveredAt?: string;
  viewedAt?: string;
  clickedAt?: string;
}

export interface NotificationCampaignFilters {
  roles?: string[];
  districtIds?: string[];
  villageIds?: string[];
  routeIds?: string[];
  accountStatus?: "pending" | "approved";
  subscriptionPlanIds?: string[];
  locales?: string[];
}

export interface NotificationChannelMetrics {
  sent: number;
  delivered: number;
  viewed: number;
  clicked: number;
  skipped: number;
  failed: number;
}

export interface NotificationCampaign {
  campaignId: string;
  titleEn: string;
  bodyEn: string;
  titleTe?: string;
  bodyTe?: string;
  deepLink?: string;
  channels: NotificationChannelId[];
  filters: NotificationCampaignFilters;
  estimatedCount: number;
  finalRecipientCount: number;
  scheduledFor?: string;
  status: "draft" | "scheduled" | "paused" | "sending" | "sent" | "cancelled";
  pausedReason?: string;
  metrics: NotificationChannelMetrics & {
    byChannel?: Record<string, NotificationChannelMetrics>;
  };
  createdBy: string;
  createdAt: string;
  sentAt?: string;
}
