export interface MerchantScheduledGig {
  id: string;
  gigId: string;
  title: string;
  routeId?: string;
  routeName?: string;
  supplierId?: string;
  supplierName?: string;
  pamphletId?: string;
  status: "draft" | "scheduled" | "created" | "started" | "completed" | "suspended";
  scheduledStartAt?: string;
  wholesaleOrderCutoffAt?: string;
  shopArrivalEta?: string;
  arrivingTimes?: Record<string, string>;
  currentVillageIndex?: number;
  currentVillageStatus?: string;
  villageIds?: string[];
}

export interface WholesaleOrderItem {
  productId: string;
  name: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface MerchantWholesaleOrder {
  id: string;
  gigId: string;
  pamphletId?: string;
  supplierId?: string;
  merchantId: string;
  villageId?: string;
  items: WholesaleOrderItem[];
  totalAmount: number;
  paymentMethod: "credit" | "cod" | "online";
  paymentStatus: "pending" | "paid" | "credit_debited";
  status: "placed" | "edited" | "delivered" | "cancelled";
  returnedQtyByProduct?: Record<string, number>;
  createdAt: string;
  updatedAt?: string;
  deliveredAt?: string;
}

export interface MerchantRetailOrder {
  id: string;
  orderId: string;
  fulfillmentType: "shop_pickup";
  merchantId: string;
  villageId?: string;
  supplierId?: string;
  buyerName?: string;
  buyerPhone?: string;
  items: Array<{ productId: string; name: string; quantity: number; unitPrice: number; lineTotal: number }>;
  totalAmount: number;
  paymentStatus: "paid" | "unpaid";
  deliveryToShopStatus: "pending" | "delivered_to_shop";
  pickupStatus: "awaiting_arrival" | "ready_for_pickup" | "completed";
  cashCollectedAt?: string | null;
  completedAt?: string | null;
}

export interface ShopWeekdayHours {
  isOpen: boolean;
  openTime: string;
  closeTime: string;
}

export interface ShopCalendar {
  merchantId: string;
  villageId?: string;
  weekdayHours: Record<"mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun", ShopWeekdayHours>;
  dateOverrides: Record<string, { isOpen: boolean; openTime?: string; closeTime?: string; reason?: string }>;
  updatedAt?: string;
}
