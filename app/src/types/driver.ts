export type GigLifecycleStatus = "assigned" | "acknowledged" | "loading" | "in_transit" | "completed" | "suspended";

export type VillageStopStatus = "pending" | "arrived" | "completed" | "skipped";

export type OrderDeliveryStatus =
  | "pending"
  | "submitted"
  | "acknowledged"
  | "failed_undelivered"
  | "disputed"
  | "cancelled";

export type UndeliveredReasonCode =
  | "shop_closed"
  | "recipient_unavailable"
  | "order_refused"
  | "damaged_item"
  | "address_issue"
  | "other";

export type CollectionStatus = "collected_full" | "partial" | "deferred" | "not_applicable";

export type MerchantDeliverySubmissionStatus = "submitted" | "acknowledged" | "disputed";

export type DriverNotificationCategory =
  | "gig_assigned"
  | "gig_updated"
  | "gig_suspended"
  | "gig_reassigned";

export interface GeoJsonPolygon {
  type: "Polygon";
  coordinates: number[][][];
}

export interface VillageStop {
  villageId: string;
  villageName: string;
  sequenceIndex: number;
  location: { lat: number; lng: number };
  geofencePolygon?: GeoJsonPolygon;
  status: VillageStopStatus;
  arrivedAt?: string;
  completedAt?: string;
  totalOrders: number;
  pendingOrders: number;
}

export interface DriverGig {
  id: string;
  routeId: string;
  routeName: string;
  supplierId: string;
  vehicleId: string;
  hubId: string;
  status: GigLifecycleStatus;
  suspensionReason?: string;
  suspendedBy?: string;
  suspendedByRole?: "vehicle" | "supplier" | "support";
  scheduledDepartureAt: string;
  assignedAt: string;
  acknowledgedAt?: string;
  startedAt?: string;
  completedAt?: string;
  activeVillageIndex: number;
  stops: VillageStop[];
}

export interface DriverOrderItem {
  productId: string;
  name: string;
  quantity: number;
  unit: string;
}

export interface DriverOrder {
  id: string;
  gigId: string;
  villageId: string;
  merchantId: string;
  merchantName: string;
  recipientName: string;
  recipientPhone?: string;
  items: DriverOrderItem[];
  collectionAmount: number;
  currency: string;
  deliveryStatus: OrderDeliveryStatus;
  undeliveredReasonCode?: UndeliveredReasonCode;
  undeliveredReasonText?: string;
  submissionId?: string;
}

export interface MerchantDeliverySubmission {
  id: string;
  gigId: string;
  villageId: string;
  merchantId: string;
  driverUid: string;
  supplierId: string;
  orderIds: string[];
  collectionAmountDue: number;
  collectionStatus: CollectionStatus;
  collectedAmount: number;
  collectionNote?: string;
  idempotencyKey: string;
  status: MerchantDeliverySubmissionStatus;
  submittedAt: string;
  acknowledgedAt?: string;
  disputeReason?: string;
  disputedAt?: string;
  disputedByUid?: string;
}

export interface DriverLocationPing {
  gigId: string;
  driverUid?: string;
  lat: number;
  lng: number;
  accuracyMeters?: number;
  heading?: number;
  recordedAt: string;
}

export interface DriverNotification {
  id: string;
  recipientUid: string;
  category: DriverNotificationCategory;
  title: string;
  body: string;
  gigId?: string;
  submissionId?: string;
  read: boolean;
  createdAt: string;
}
