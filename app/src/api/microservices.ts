import { api } from "./client";
import { supportApi } from "./support";
import type { NotificationLocale } from "@/types/notifications";

export interface MicroserviceHealth {
  id: string;
  epic: string;
  name: string;
  port: number;
  status: "healthy" | "degraded" | "offline" | "unreachable";
  runtime: string;
  httpStatus: number | null;
  latencyMs: number;
  lastChecked: string;
  error?: string;
  database: {
    name: string;
    type: string;
    engine: string;
    status: string;
    latencyMs: number | null;
    error?: string;
  };
  firebase: {
    target: string;
    collection: string;
    status: string;
    isListening: boolean;
    contractVersion?: string;
    capabilities?: {
      inboundUpsert: boolean;
      inboundDelete: boolean;
      startupHydration: boolean;
      reconcileEndpoint: boolean;
    };
    pendingOutbox?: number;
    outboxSynced: number;
    storageSynced: number;
    inboundSynced: number;
    inboundDeletes?: number;
    reconcileRuns?: number;
    errorsCount: number;
    lastReconcileAt?: string | null;
    lastSyncAt: string | null;
  };
}

export interface ServicesHealthResponse {
  gateway: {
    status: string;
    timestamp: string;
    platform: string;
  };
  services: MicroserviceHealth[];
}

export interface RustCatalogService {
  id: string;
  epic: string;
  name: string;
  port: number;
  db: string;
  role: string;
  routes: string[];
}

export interface ApiGig {
  id: string;
  title: string;
  vehicle_number?: string;
  vehicleNumber?: string;
  driverAcknowledgedAt?: string | null;
  scheduledStartAt?: string | null;
  wholesaleOrderCutoffAt?: string | null;
  scheduledAt?: string | null;
  supportHoldLocked?: boolean;
  currentVillageIndex?: number;
  currentVillageStatus?: string;
  arrivingTimes?: Record<string, string>;
  suspensionReason?: string | null;
  pickup_location: string;
  dropoff_location: string;
  status: string;
  price: number;
  route_id?: string;
  supplier_id?: string;
  driver_id?: string;
  driver_name?: string;
  driver_phone?: string;
  pamphletId?: string;
  pamphlet_id?: string;
  stops: string[];
  village_ids: string[];
  current_stop_index: number;
  current_stop_status: string;
  load_percent: number;
  orders_count: number;
  cod_collected_inr: number;
  manifest_checked: boolean;
  temperature_check: boolean;
  waybill_signed: boolean;
  ready_merchants: string[];
  suspension_reason?: string | null;
  created_at?: string;
}

export interface ApiSku {
  skuId: string;
  supplierId: string;
  name: string;
  category: string;
  unit: string;
  hsnCode: string;
  gstRate: number;
  mrpInr: number;
  priceInr: number;
  wholesaleInr: number;
  warehouseStock: number;
  availableQty: number;
  reservedQty: number;
  gigId: string;
  villageIds: string[];
}

export interface ApiOrderItem {
  skuId: string;
  name?: string;
  qty: number;
  unitPrice: number;
  hsnCode?: string;
  gstRate?: number;
}

export interface ApiOrder {
  order_id: string;
  buyer_id: string;
  buyer_name?: string;
  merchant_id: string;
  merchant_name?: string;
  village_id?: string;
  village_name?: string;
  gig_id: string;
  status: string;
  payment_type: string;
  payment_status?: string;
  escrow_status?: string;
  fulfillment_mode?: string;
  delivery_fee?: number;
  sub_total?: number;
  gst_amount?: number;
  cgst_amount?: number;
  sgst_amount?: number;
  total_amount: number;
  items: ApiOrderItem[];
  handover_otp: string;
  payment_intent_id?: string | null;
  invoice_number?: string;
  credit_note_number?: string | null;
  manifest_checked?: boolean;
  created_at: string;
}

/** Canonical registry of the 12 domain microservices + Express Gateway + Firebase Bridge. */
export const RUST_SERVICES_CATALOG: RustCatalogService[] = [
  {
    id: "identity",
    epic: "EPIC-01",
    name: "Identity Service",
    port: 4001,
    db: "identity.db (SQLite WAL)",
    role: "OTP auth, role conversion, onboarding, suspension & delegated support grants",
    routes: ["POST /v1/auth/otp/send", "POST /v1/auth/otp/verify", "GET /v1/users", "POST /v1/buyers/:id/role"],
  },
  {
    id: "orders",
    epic: "EPIC-02",
    name: "Orders Service",
    port: 4002,
    db: "orders.db (SQLite WAL)",
    role: "Buyer pickup/home-delivery orders, merchant B2B orders, departure gate, returns & RTO",
    routes: ["GET /v1/orders", "POST /v1/orders", "POST /v1/orders/:id/pay-online", "POST /v1/merchant-orders"],
  },
  {
    id: "gigs",
    epic: "EPIC-03",
    name: "Gigs Service",
    port: 4003,
    db: "gigs.db (SQLite WAL)",
    role: "Vehicle-keyed delivery runs, departure gate checklist, route stops & driver pay rates",
    routes: ["GET /v1/gigs", "POST /v1/gigs", "POST /v1/gigs/:id:start", "GET /v1/routes"],
  },
  {
    id: "pamphlet",
    epic: "EPIC-04",
    name: "Pamphlet Service",
    port: 4004,
    db: "pamphlet.db (SQLite WAL)",
    role: "Live truck manifest SKUs, atomic reservation/release & supplier stock adjustments",
    routes: ["GET /v1/pamphlets/feed", "POST /v1/pamphlets", "GET /v1/products", "POST /v1/products/:id/stock"],
  },
  {
    id: "payments",
    epic: "EPIC-05",
    name: "Payments Service",
    port: 4005,
    db: "payments.db (SQLite WAL)",
    role: "Dynamic UPI QR intents, escrow lock/release, webhooks & GST credit note refunds",
    routes: ["POST /v1/payments/intent", "POST /v1/payment-intents/:id:capture", "POST /v1/payments/:id/refund"],
  },
  {
    id: "payouts",
    epic: "EPIC-06",
    name: "Payouts Service",
    port: 4006,
    db: "payouts.db (SQLite WAL)",
    role: "KMS-masked beneficiaries, custody-gated driver payout requests & IMPS UTR batches",
    routes: ["GET /v1/beneficiaries", "POST /v1/beneficiaries", "POST /v1/payout-requests", "POST /v1/payouts/batch"],
  },
  {
    id: "cash",
    epic: "EPIC-07",
    name: "Cash Service",
    port: 4007,
    db: "cash.db (SQLite WAL)",
    role: "Physical CoD custody, ₹50k limit guard, 6-digit OTP handovers & shortage discrepancies",
    routes: ["GET /v1/cash/custody", "POST /v1/cash/collections", "POST /v1/cash/handover/declare", "POST /v1/cash-discrepancies"],
  },
  {
    id: "credit",
    epic: "EPIC-08",
    name: "Credit Service",
    port: 4008,
    db: "credit.db (SQLite WAL)",
    role: "2-phase credit holds, headroom gate (402), repayments, harvest relief & terms",
    routes: ["GET /v1/credit/merchants/:id/statement", "POST /v1/credit/holds", "POST /v1/credit/repayments/confirm"],
  },
  {
    id: "finance",
    epic: "EPIC-09",
    name: "Finance Service",
    port: 4009,
    db: "finance.db (SQLite WAL)",
    role: "Zero-sum double-entry ledger, Section 194C/194O TDS challans, 3-way reconciliation",
    routes: ["GET /v1/finance/journal-entries", "GET /v1/tds/register", "POST /v1/reconciliation-runs"],
  },
  {
    id: "config",
    epic: "EPIC-10",
    name: "Config Service",
    port: 4010,
    db: "config.db (SQLite WAL)",
    role: "4-tier geo-hierarchy, village requests, SaaS plans/tariffs & GST/TDS tax profiles",
    routes: ["GET /v1/config/hierarchy", "GET /v1/config/catalog", "POST /v1/subscriptions:self"],
  },
  {
    id: "governance",
    epic: "EPIC-11",
    name: "Governance Service",
    port: 4011,
    db: "governance.db (SQLite WAL)",
    role: "TPAP VPA validation, AML velocity scanner, 24h dispute SLAs & immutable audit log",
    routes: ["GET /v1/governance/disputes", "POST /v1/governance/vpa/register", "POST /v1/governance/aml/check"],
  },
  {
    id: "socialConnect",
    epic: "EPIC-13",
    name: "Social Connect Service",
    port: 4012,
    db: "socialConnect.db (SQLite WAL)",
    role: "Buyer-Merchant-Supplier conversations, gig alerts & order notifications",
    routes: ["GET /v1/social/conversations", "GET /v1/notifications", "POST /v1/notifications/read-all"],
  },
];

function normalizeApiOrder(raw: ApiOrder | Record<string, unknown>): ApiOrder {
  const r = raw as Record<string, unknown>;
  const addr = (r.delivery_address || r.deliveryAddress || {}) as Record<string, unknown>;
  return {
    ...(r as unknown as ApiOrder),
    order_id: String(r.order_id ?? r.orderId ?? r.id ?? ""),
    buyer_id: String(r.buyer_id ?? r.buyerId ?? ""),
    buyer_name: (r.buyer_name ?? r.buyerName ?? addr.recipientName) as string | undefined,
    merchant_id: String(r.merchant_id ?? r.merchantId ?? ""),
    merchant_name: (r.merchant_name ?? r.merchantName ?? addr.merchantName) as string | undefined,
    village_id: (r.village_id ?? r.villageId ?? addr.villageId) as string | undefined,
    gig_id: String(r.gig_id ?? r.gigId ?? ""),
    status: String(r.status ?? "placed"),
    payment_type: String(r.payment_type ?? r.paymentType ?? "online"),
    total_amount: Number(r.total_amount ?? r.totalAmount ?? 0),
    items: Array.isArray(r.items) ? (r.items as ApiOrderItem[]) : [],
  };
}

export const rustApi = {
  // Cluster & Sync
  healthServices: () => api.get<ServicesHealthResponse>("/health/services"),
  triggerServiceSync: (id: string) =>
    api.post<{ triggered: boolean; syncedCount?: number; syncedOutbox?: number }>(`/health/services/${encodeURIComponent(id)}/sync`),
  reconcileService: (id: string) =>
    api.post<{
      reconciled: boolean;
      service: string;
      collection?: string;
      remoteCount?: number;
      upserted?: number;
      deleted?: number;
      timestamp?: string;
    }>(`/health/services/${encodeURIComponent(id)}/reconcile`),

  // Identity (EPIC-01)
  bootstrapAuth: (body: Record<string, unknown>) => api.post("/v1/auth/bootstrap", body),
  listUsers: (query?: Record<string, string>) => supportApi.get<{ users: Record<string, unknown>[] }>("/v1/users", query),
  createUser: (body: Record<string, unknown>) =>
    supportApi.post<{ success: boolean; userId: string; user: Record<string, unknown>; status: string }>("/v1/users", body),
  getUser: (uid: string) => supportApi.get<{ user: Record<string, unknown> }>(`/v1/users/${encodeURIComponent(uid)}`),
  updateUser: (uid: string, body: Record<string, unknown>) =>
    supportApi.patch<{ success: boolean; user: Record<string, unknown> }>(`/v1/users/${encodeURIComponent(uid)}`, body),
  convertRole: (buyerId: string, body: Record<string, unknown>) =>
    api.post<{ success: boolean; user: Record<string, unknown>; updatedRole: string }>(`/v1/buyers/${encodeURIComponent(buyerId)}/role`, body),
  listRoleRequests: () => api.get<{ requests: Record<string, unknown>[] }>("/v1/users/role-requests"),
  submitRoleRequest: (body: Record<string, unknown>) => api.post<{ success: boolean; request: Record<string, unknown> }>("/v1/users/role-requests", body),
  reviewRoleRequest: (id: string, body: Record<string, unknown>) =>
    api.patch<{ success: boolean; request: Record<string, unknown> }>(`/v1/users/role-requests/${encodeURIComponent(id)}`, body),
  suspendUser: (uid: string, body: Record<string, unknown>) =>
    supportApi.post(`/v1/users/${encodeURIComponent(uid)}/suspend`, body),
  restoreUser: (uid: string, body?: Record<string, unknown>) =>
    supportApi.post(`/v1/users/${encodeURIComponent(uid)}/restore`, body),
  approveUser: (uid: string, body?: Record<string, unknown>) =>
    supportApi.post<{ success?: boolean; user?: Record<string, unknown> }>(
      `/v1/users/${encodeURIComponent(uid)}/approve`,
      body,
    ),
  rejectUser: (uid: string, body: { reason: string } & Record<string, unknown>) =>
    supportApi.post<{ success?: boolean; user?: Record<string, unknown> }>(
      `/v1/users/${encodeURIComponent(uid)}/reject`,
      body,
    ),
  listSuppliers: () => api.get<{ suppliers: Record<string, unknown>[] }>("/v1/suppliers"),
  createSupplier: (body: Record<string, unknown>) =>
    api.post<{ success: boolean; supplierId: string; supplier: Record<string, unknown>; user?: Record<string, unknown> }>(
      "/v1/suppliers",
      body,
    ),
  listSupplierPartners: (supplierId: string) =>
    api.get<{
      supplierId: string;
      drivers: Record<string, unknown>[];
      merchants: Record<string, unknown>[];
      partners: Record<string, unknown>[];
    }>(`/v1/suppliers/${encodeURIComponent(supplierId)}/partners`),
  createSupplierPartner: (supplierId: string, body: Record<string, unknown>) =>
    api.post<{ success: boolean; supplierId: string; partner: Record<string, unknown> }>(
      `/v1/suppliers/${encodeURIComponent(supplierId)}/partners`,
      body,
    ),
  updateSupplierPartner: (supplierId: string, partnerId: string, body: Record<string, unknown>) =>
    api.patch<{ success: boolean; supplierId: string; partner: Record<string, unknown> }>(
      `/v1/suppliers/${encodeURIComponent(supplierId)}/partners/${encodeURIComponent(partnerId)}`,
      body,
    ),
  requestDataExport: () => api.post<{ success: boolean; requestId: string; status: string; snapshot?: unknown }>("/v1/me/data-export", {}),
  requestDeletion: (body: Record<string, unknown>) => api.post<{ success: boolean; requestId: string; status: string }>("/v1/me/deletion", body),
  getDelegatedAccess: (supplierId: string) => api.get<{ grants: Record<string, unknown>[] }>(`/v1/suppliers/${encodeURIComponent(supplierId)}/delegated-access`),
  grantDelegatedAccess: (supplierId: string, body: Record<string, unknown>) =>
    api.post<{ success: boolean; grant: Record<string, unknown> }>(`/v1/suppliers/${encodeURIComponent(supplierId)}/delegated-access`, body),
  revokeDelegatedAccess: (supplierId: string) => api.delete(`/v1/suppliers/${encodeURIComponent(supplierId)}/delegated-access`),

  // Gigs & Routes (EPIC-03)
  listRoutes: (query?: { supplierId?: string }) =>
    api.get<{ routes: Record<string, unknown>[] }>("/v1/routes", query),
  createRoute: (body: Record<string, unknown>) => api.post<{ success: boolean; route: Record<string, unknown> }>("/v1/routes", body),
  upsertRoute: (routeId: string, body: Record<string, unknown>) => api.put(`/v1/routes/${encodeURIComponent(routeId)}`, body),
  patchRoute: (routeId: string, body: Record<string, unknown>) => api.patch(`/v1/routes/${encodeURIComponent(routeId)}`, body),
  deleteRoute: (routeId: string) =>
    api.delete<{ success: boolean; routeId: string; deleted?: boolean }>(`/v1/routes/${encodeURIComponent(routeId)}`),
  listDispatchSchedules: (supplierId: string) =>
    api.get<{ success: boolean; schedules: Array<Record<string, unknown>> }>("/v1/gigs/schedules", { supplierId }),
  createDispatchSchedule: (body: Record<string, unknown>) =>
    api.post<{ success: boolean; schedule: Record<string, unknown> }>("/v1/gigs/schedules", body),
  generateScheduleGigs: (scheduleId: string, body?: { targetDate?: string }) =>
    api.post<{ success: boolean; gig: ApiGig }>(`/v1/gigs/schedules/${encodeURIComponent(scheduleId)}/generate`, body || {}),
  listGigs: (query?: Record<string, string>) => api.get<{ gigs: ApiGig[] }>("/v1/gigs", query),
  createGig: (body: Record<string, unknown>) => api.post<{ success: boolean; gigId: string; gig: ApiGig }>("/v1/gigs", body),
  updateGig: (gigId: string, body: Record<string, unknown>) =>
    api.patch<{ success: boolean; gig: ApiGig }>(`/v1/gigs/${encodeURIComponent(gigId)}`, body),
  deleteGig: (gigId: string) =>
    api.delete<{ success: boolean; gigId: string }>(`/v1/gigs/${encodeURIComponent(gigId)}`),
  scheduleGig: (gigId: string, body: { scheduledStartAt: string; wholesaleOrderCutoffAt: string; villageIds?: string[] }) =>
    api.post<{ success: boolean; gig: ApiGig }>(`/v1/gigs/${encodeURIComponent(gigId)}/schedule`, body),
  acknowledgeGig: (gigId: string, body?: Record<string, unknown>) =>
    api.post<{ success: boolean; gig: ApiGig }>(`/v1/gigs/${encodeURIComponent(gigId)}:acknowledge`, body || {}),
  startGig: (gigId: string, body: Record<string, unknown>) =>
    api.post<{ success: boolean; departureCleared: boolean; gig: ApiGig }>(`/v1/gigs/${encodeURIComponent(gigId)}:start`, body),
  advanceGigStop: (gigId: string, body: Record<string, unknown>) =>
    api.patch<{ success: boolean; gig: ApiGig }>(`/v1/gigs/${encodeURIComponent(gigId)}/stop-progress`, body),
  completeGig: (gigId: string, body?: Record<string, unknown>) =>
    api.post<{ success: boolean; gig: ApiGig }>(`/v1/gigs/${encodeURIComponent(gigId)}:complete`, body || {}),
  suspendGig: (gigId: string, body: Record<string, unknown>) =>
    api.post<{ success: boolean; gig: ApiGig }>(`/v1/gigs/${encodeURIComponent(gigId)}:suspend`, body),
  resumeGig: (gigId: string, body?: Record<string, unknown>) =>
    api.post<{ success: boolean; gig: ApiGig }>(`/v1/gigs/${encodeURIComponent(gigId)}:resume`, body || {}),
  assignGig: (gigId: string, body: Record<string, unknown>) =>
    api.patch<{ success: boolean; driverChanged?: boolean; gig: ApiGig }>(`/v1/gigs/${encodeURIComponent(gigId)}/assignment`, body),
  reportGigProblem: (gigId: string, body: Record<string, unknown>) =>
    api.post<{ success: boolean; notified?: string[]; gig: ApiGig }>(`/v1/gigs/${encodeURIComponent(gigId)}/report-problem`, body),
  geofenceGigEvent: (gigId: string, body: Record<string, unknown>) =>
    api.post<{ success: boolean; gig: ApiGig }>(`/v1/gigs/${encodeURIComponent(gigId)}/geofence-event`, body),
  reassignGigDriver: (gigId: string, body: Record<string, unknown>) =>
    api.patch<{ success: boolean; gig: ApiGig }>(`/v1/gigs/${encodeURIComponent(gigId)}/driver`, body),

  // Pamphlets & Products (EPIC-04)
  listPamphlets: (query?: Record<string, string>) =>
    api.get<{ pamphlets: Record<string, unknown>[]; items: ApiSku[]; skus: ApiSku[] }>("/v1/pamphlets", query),
  pamphletFeed: (query?: Record<string, string>) =>
    api.get<{ pamphlets: Record<string, unknown>[]; items: ApiSku[]; skus: ApiSku[] }>("/v1/pamphlets/feed", query),
  publishPamphlet: (body: Record<string, unknown>) => api.post("/v1/pamphlets", body),
  updatePamphlet: (pamphletId: string, body: Record<string, unknown>) =>
    api.patch(`/v1/pamphlets/${encodeURIComponent(pamphletId)}`, body),
  listProducts: (query?: Record<string, string>) => api.get<{ products: ApiSku[] }>("/v1/products", query),
  createProduct: (body: Record<string, unknown>) => api.post<{ success: boolean; product: ApiSku }>("/v1/products", body),
  updateProduct: (skuId: string, body: Record<string, unknown>) =>
    api.patch<{ success: boolean; product: ApiSku }>(`/v1/products/${encodeURIComponent(skuId)}`, body),
  adjustProductStock: (skuId: string, body: Record<string, unknown>) =>
    api.post<{ success: boolean; product: ApiSku }>(`/v1/products/${encodeURIComponent(skuId)}/stock`, body),
  bulkUpsertSupplierInventory: (supplierId: string, items: Array<Record<string, unknown>>) =>
    api.post<{
      success: boolean;
      batchId: string;
      totalRows: number;
      validRows: number;
      failedRows: number;
      errors: Array<{ rowNumber: number; skuCode: string; field: string; message: string }>;
    }>(`/v1/suppliers/${encodeURIComponent(supplierId)}/inventory/bulk`, { items }),

  // Orders & Merchant Bulk Orders (EPIC-02)
  checkVillageServiceability: (villageId: string) =>
    api.get<{ serviceable: boolean; merchantCount: number; merchants: Record<string, unknown>[]; message: string }>(
      `/v1/orders/serviceability/${encodeURIComponent(villageId)}`,
    ),
  getGigStockSummary: (gigId: string) =>
    api.get<{ success: boolean; gigId: string; orderedBySku: Record<string, number>; totalOrderedQty: number }>(
      `/v1/orders/gigs/${encodeURIComponent(gigId)}/stock-summary`,
    ),
  listOrders: async (query?: Record<string, string>): Promise<{ orders: ApiOrder[] }> => {
    const res = await api.get<{ orders?: ApiOrder[] } | ApiOrder[]>("/v1/orders", query);
    const rows = Array.isArray(res) ? res : res?.orders || [];
    return { orders: rows.map(normalizeApiOrder) };
  },
  createOrder: (body: Record<string, unknown>, idempotencyKey?: string) =>
    api.post<{ success: boolean; orderId: string; handoverOtp: string; order: ApiOrder; paymentIntent?: Record<string, unknown> }>(
      "/v1/orders",
      body,
      { idempotencyKey },
    ),
  getOrder: async (
    id: string,
  ): Promise<{
    order: ApiOrder;
    handovers: Record<string, unknown>[];
    returns: Record<string, unknown>[];
    rtos: Record<string, unknown>[];
  }> => {
    const res = await api.get<Record<string, unknown>>(`/v1/orders/${encodeURIComponent(id)}`);
    const rawOrder =
      res && typeof res.order === "object" && res.order !== null
        ? (res.order as Record<string, unknown>)
        : res;
    return {
      order: normalizeApiOrder(rawOrder),
      handovers: Array.isArray(res.handovers) ? (res.handovers as Record<string, unknown>[]) : [],
      returns: Array.isArray(res.returns) ? (res.returns as Record<string, unknown>[]) : [],
      rtos: Array.isArray(res.rtos) ? (res.rtos as Record<string, unknown>[]) : [],
    };
  },
  payOrderOnline: (id: string) => api.post<{ success: boolean; order: ApiOrder }>(`/v1/orders/${encodeURIComponent(id)}/pay-online`, {}),
  deliverOrderOtp: (id: string, body: Record<string, unknown>) =>
    api.post<{ success: boolean; handoverVerified: boolean; order: ApiOrder }>(`/v1/orders/${encodeURIComponent(id)}:deliver`, body),
  cancelOrder: (id: string, body?: Record<string, unknown>) =>
    api.post<{ success: boolean; order: ApiOrder; creditNoteNumber?: string | null }>(`/v1/orders/${encodeURIComponent(id)}/cancel`, body || {}),
  initiateReturn: (id: string, body: Record<string, unknown>) =>
    api.post<{ success: boolean; returnRequest: Record<string, unknown> }>(`/v1/orders/${encodeURIComponent(id)}/returns`, body),
  triggerRto: (id: string, body: Record<string, unknown>) =>
    api.post<{ success: boolean; rto: Record<string, unknown> }>(`/v1/orders/${encodeURIComponent(id)}/rto/trigger`, body),
  reassignOrderMerchant: (id: string, body: Record<string, unknown>) =>
    api.patch<{ success: boolean; order: ApiOrder }>(`/v1/orders/${encodeURIComponent(id)}/merchant`, body),
  resumeOrderOnGig: (id: string, body: Record<string, unknown>) =>
    api.patch<{ success: boolean; order: ApiOrder }>(`/v1/orders/${encodeURIComponent(id)}/gig`, body),

  listMerchantOrders: (query?: Record<string, string>) =>
    api.get<{ merchantOrders: Record<string, unknown>[] }>("/v1/merchant-orders", query),
  placeMerchantOrder: (body: Record<string, unknown>) =>
    api.post<{ success: boolean; merchantOrderId: string; handoverOtp: string; merchantOrder: Record<string, unknown> }>("/v1/merchant-orders", body),
  updateMerchantOrderStatus: (id: string, body: Record<string, unknown>) =>
    api.patch<{ success: boolean; merchantOrder: Record<string, unknown> }>(`/v1/merchant-orders/${encodeURIComponent(id)}/status`, body),
  cancelMerchantOrder: (id: string) => api.post(`/v1/merchant-orders/${encodeURIComponent(id)}:cancel`, {}),

  // Payments & Refunds (EPIC-05)
  listPayments: () => api.get<{ payments: Record<string, unknown>[]; refunds: Record<string, unknown>[] }>("/v1/payments"),
  createPaymentIntent: (body: Record<string, unknown>) =>
    api.post<{ success: boolean; intentId: string; upiLink: string; qrString: string; paymentIntent: Record<string, unknown> }>(
      "/v1/payments/intent",
      body,
    ),
  capturePaymentIntent: (intentId: string, body?: Record<string, unknown>) =>
    api.post(`/v1/payment-intents/${encodeURIComponent(intentId)}:capture`, body || {}),
  lockEscrow: (body: Record<string, unknown>) => api.post("/v1/payments/escrow/lock", body),
  releaseEscrow: (body: Record<string, unknown>) => api.post("/v1/payments/escrow/release", body),
  refundPayment: (paymentId: string, body: Record<string, unknown>) =>
    api.post<{ success: boolean; refund: Record<string, unknown> }>(`/v1/payments/${encodeURIComponent(paymentId)}/refund`, body),

  // Cash Custody (EPIC-07)
  getCashCustody: (actorId?: string) =>
    api.get<{
      summary: Record<string, unknown>;
      accounts: Record<string, unknown>[];
      entries: Record<string, unknown>[];
      handovers: Record<string, unknown>[];
      discrepancies: Record<string, unknown>[];
    }>("/v1/cash/custody", actorId ? { actorId } : undefined),
  getDriverCashSummary: (driverId: string) =>
    api.get<{ driverId: string; activeBalance: number; totalCollected: number; totalTurnedIn: number; dailyLimit: number; remainingHeadroom: number; unresolvedDiscrepancyCount: number; isLocked: boolean }>(
      `/v1/cash/summary/${encodeURIComponent(driverId)}`,
    ),
  collectCash: (body: Record<string, unknown>) => api.post("/v1/cash/collections", body),
  declareCashHandover: (body: Record<string, unknown>) =>
    api.post<{ success: boolean; handoverId: string; verificationCode: string; handover: Record<string, unknown> }>("/v1/cash/handover/declare", body),
  confirmCashHandover: (body: Record<string, unknown>) =>
    api.post<{ success: boolean; handover: Record<string, unknown>; remainingCustodyBalance: number }>("/v1/cash/handover/confirm", body),
  raiseCashDiscrepancy: (body: Record<string, unknown>) =>
    api.post<{ success: boolean; discrepancy: Record<string, unknown> }>("/v1/cash-discrepancies", body),
  resolveCashDiscrepancy: (discrepancyId: string, body: Record<string, unknown>) =>
    api.patch<{ success: boolean; discrepancy: Record<string, unknown> }>(`/v1/cash-discrepancies/${encodeURIComponent(discrepancyId)}`, body),

  // Payouts & Beneficiaries (EPIC-06)
  listBeneficiaries: (ownerId?: string) =>
    api.get<{ beneficiaries: Record<string, unknown>[] }>("/v1/beneficiaries", ownerId ? { ownerId } : undefined),
  registerBeneficiary: (body: Record<string, unknown>) =>
    api.post<{ success: boolean; beneficiary: Record<string, unknown> }>("/v1/beneficiaries", body),
  listPayouts: (driverId?: string) =>
    api.get<{ requests: Record<string, unknown>[]; batches: Record<string, unknown>[] }>(
      "/v1/payout-requests",
      driverId ? { driverId } : undefined,
    ),
  requestPayout: (body: Record<string, unknown>) =>
    api.post<{ success: boolean; request: Record<string, unknown> }>("/v1/payout-requests", body),
  reviewPayoutRequest: (id: string, body: Record<string, unknown>) =>
    api.patch<{ success: boolean; request: Record<string, unknown> }>(`/v1/payout-requests/${encodeURIComponent(id)}`, body),
  batchPayout: (body: Record<string, unknown>) => api.post("/v1/payouts/batch", body),

  // Credit (EPIC-08)
  listCreditProfiles: () =>
    api.get<{ profiles: Record<string, unknown>[]; increaseRequests: Record<string, unknown>[] }>("/v1/credit/profiles"),
  scoreCredit: (body: Record<string, unknown>) => api.post("/v1/credit/score", body),
  getCreditStatement: (merchantId: string) =>
    api.get<{
      merchantId: string;
      profile: Record<string, unknown>;
      summary: Record<string, unknown>;
      agingBuckets: Record<string, number>;
      holds: Record<string, unknown>[];
      recentRepayments: Record<string, unknown>[];
      agreements: Record<string, unknown>[];
      increaseRequests: Record<string, unknown>[];
      reliefPlans: Record<string, unknown>[];
    }>(`/v1/credit/merchants/${encodeURIComponent(merchantId)}/statement`),
  setCreditLimit: (merchantId: string, body: Record<string, unknown>) =>
    api.put(`/v1/credit-profiles/${encodeURIComponent(merchantId)}/limit`, body),
  repayCredit: (body: Record<string, unknown>) => api.post("/v1/credit/repayments/confirm", body),
  requestCreditIncrease: (merchantId: string, body: Record<string, unknown>) =>
    api.post(`/v1/credit-profiles/${encodeURIComponent(merchantId)}/increase-requests`, body),
  reviewCreditIncrease: (requestId: string, body: Record<string, unknown>) =>
    api.patch(`/v1/credit-increase-requests/${encodeURIComponent(requestId)}`, body),
  grantCreditRelief: (merchantId: string, body: Record<string, unknown>) =>
    api.post(`/v1/credit/merchants/${encodeURIComponent(merchantId)}/relief`, body),
  acceptCreditTerms: (merchantId: string, supplierId: string, body: Record<string, unknown>) =>
    api.post(`/v1/credit/merchants/${encodeURIComponent(merchantId)}/suppliers/${encodeURIComponent(supplierId)}/terms/accept`, body),
  toggleCreditLockdown: (merchantId: string, unlock: boolean) =>
    api.post(`/v1/credit/merchants/${encodeURIComponent(merchantId)}/lockdown`, { unlock }),

  // Finance, TDS & Reconciliation (EPIC-09)
  listJournalEntries: () =>
    api.get<{ entries: Record<string, unknown>[]; zeroSumBalanced: boolean; totalDebit: number; totalCredit: number }>(
      "/v1/finance/journal-entries",
    ),
  createJournalEntry: (body: Record<string, unknown>) => api.post("/v1/finance/journal-entries", body),
  getTdsRegister: () =>
    api.get<{ deductions: Record<string, unknown>[]; challans: Record<string, unknown>[]; certificates: Record<string, unknown>[]; summary: Record<string, unknown> }>(
      "/v1/tds/register",
    ),
  recordTdsChallan: (body: Record<string, unknown>) => api.post("/v1/tds/challans", body),
  issueTdsCertificate: (body: Record<string, unknown>) => api.post("/v1/tds/certificates", body),
  listReconciliations: () =>
    api.get<{ runs: Record<string, unknown>[]; exceptions: Record<string, unknown>[]; periods: Record<string, unknown>[] }>(
      "/v1/reconciliation-runs",
    ),
  runReconciliation: (body?: Record<string, unknown>) => api.post("/v1/reconciliation-runs", body || {}),
  closeAccountingPeriod: (periodId: string) => api.post(`/v1/accounting-periods/${encodeURIComponent(periodId)}:close`, {}),
  reopenAccountingPeriod: (periodId: string, reason: string) =>
    api.post(`/v1/accounting-periods/${encodeURIComponent(periodId)}:reopen`, { reason }),
  getFinancialReport: () => api.get<{ summary: Record<string, number> }>("/v1/reports/financial"),
  getSupplierLedger: (supplierId: string) =>
    api.get<{ success: boolean; entries: Array<Record<string, unknown>> }>("/v1/finance/ledger", { supplierId }),

  // Config & Subscriptions (EPIC-10)
  getHierarchy: () => api.get<{ countries: Record<string, unknown>[]; states: Record<string, unknown>[]; districts: Record<string, unknown>[]; villages: Record<string, unknown>[] }>("/v1/config/hierarchy"),
  getCatalog: () => api.get<{
    villages: Record<string, unknown>[];
    villageRequests: Record<string, unknown>[];
    subscriptionPlans: Record<string, unknown>[];
    planTariffs: Record<string, unknown>[];
    taxProfiles: Record<string, unknown>[];
    tdsConfigurations: Record<string, unknown>[];
  }>("/v1/config/catalog"),
  upsertVillage: (id: string, body: Record<string, unknown>) =>
    api.put(`/v1/config/geo/${encodeURIComponent(id)}`, body),
  deactivateVillage: (id: string, reason: string) =>
    api.post<{ success: boolean; villageId: string; isActive: boolean }>(
      `/v1/villages/${encodeURIComponent(id)}/deactivate`,
      { reason },
    ),
  deleteVillage: (id: string, reason?: string) =>
    api.delete<{ success: boolean; villageId: string; deleted: boolean }>(
      `/v1/villages/${encodeURIComponent(id)}`,
      reason ? { reason } : undefined,
    ),
  requestVillage: (body: Record<string, unknown>) => api.post("/v1/config/village-requests", body),
  approveVillageRequest: (id: string) => api.post(`/v1/config/village-requests/${encodeURIComponent(id)}:approve`, {}),
  rejectVillageRequest: (id: string, body: Record<string, unknown>) =>
    api.post(`/v1/config/village-requests/${encodeURIComponent(id)}:reject`, body),
  getEntitlements: () => api.get<{ subscription: Record<string, unknown>; plan: Record<string, unknown> }>("/v1/entitlements"),
  subscribeSelf: (body: Record<string, unknown>) => api.post("/v1/subscriptions:self", body),
  getSupplierDashboard: (supplierId: string) =>
    api.get<{
      success: boolean;
      supplierId: string;
      summary: Record<string, number>;
      activeSubscription: Record<string, unknown>;
    }>(`/v1/suppliers/${encodeURIComponent(supplierId)}/dashboard`),
  listSupplierPlans: () =>
    api.get<{ success: boolean; plans: Array<Record<string, unknown>> }>("/v1/config/plans", {
      targetRole: "supplier",
    }),
  listProductCategories: (activeOnly = true) =>
    api.get<{ success: boolean; categories: Array<{ categoryId: string; name: string; defaultGstRate: number; active: boolean }> }>(
      "/v1/config/categories",
      { activeOnly },
    ),
  listProductUnits: (activeOnly = true, unitType?: "weight" | "volume" | "length") =>
    api.get<{
      success: boolean;
      units: Array<{
        unitId: string;
        label: string;
        symbol: string;
        unitType: "weight" | "volume" | "length";
        conversionToBase: number;
        weightKg: number;
        active: boolean;
      }>;
    }>("/v1/config/units", unitType ? { activeOnly, unitType } : { activeOnly }),
  requestSubscriptionUpgrade: (body: { currentPlanId?: string; targetPlanId: string; reason?: string }) =>
    api.post<{ success: boolean; upgradeRequest: Record<string, unknown> }>(
      "/v1/subscriptions/upgrade-requests",
      body,
    ),
  upsertTaxProfile: (id: string, body: Record<string, unknown>) => api.put(`/v1/config/tax-profiles/${encodeURIComponent(id)}`, body),

  // Governance & Compliance (EPIC-11)
  listGovernance: () =>
    api.get<{ logs: Record<string, unknown>[]; vpas: Record<string, unknown>[]; amlEvents: Record<string, unknown>[] }>(
      "/v1/governance/audit-logs",
    ),
  logAuditAction: (body: Record<string, unknown>) => api.post("/v1/governance/audit-logs", body),
  registerVpa: (body: Record<string, unknown>) => api.post("/v1/governance/vpa/register", body),
  runAmlCheck: (body: Record<string, unknown>) =>
    api.post<{ allowed: boolean; decision: string; riskScore: number; freezeTriggered: boolean }>("/v1/governance/aml/check", body),
  listDisputes: () => api.get<{ disputes: Record<string, unknown>[] }>("/v1/governance/disputes"),
  createDispute: (body: Record<string, unknown>) => api.post("/v1/governance/disputes", body),
  resolveDispute: (disputeId: string, body: Record<string, unknown>) =>
    api.post(`/v1/governance/disputes/${encodeURIComponent(disputeId)}/resolve`, body),
  generateNpciReport: () => api.post<{ report: Record<string, unknown> }>("/v1/governance/reporting/npci", {}),
  getConsentStatus: (uid: string) => api.get<{ latestConsent: Record<string, unknown> | null; requiredVersion: string }>(`/v1/governance/consents/${encodeURIComponent(uid)}`),
  acceptConsent: (body: Record<string, unknown>) => api.post("/v1/governance/consents/accept", body),

  // Social Connect & Notifications (EPIC-13)
  listConversations: () => api.get<{ conversations: Record<string, unknown>[]; messages: Record<string, unknown>[] }>("/v1/social/conversations"),
  sendMessage: (convId: string, body: Record<string, unknown>) =>
    api.post(`/v1/social/conversations/${encodeURIComponent(convId)}/messages`, body),
  listNotifications: (userId?: string) =>
    api.get<{ notifications: Record<string, unknown>[]; unreadCount: number }>("/v1/notifications", userId ? { userId } : undefined),
  markNotificationRead: (id: string) => api.patch(`/v1/notifications/${encodeURIComponent(id)}/read`, {}),
  markAllNotificationsRead: () => api.post("/v1/notifications/read-all", {}),

  // Driver Portal (004-driver-portal)
  registerDeviceToken: (body: { token: string; platform: "web" }) => api.post("/v1/devices/token", body),
  postGigAction: (
    gigId: string,
    body: {
      action: "acknowledge" | "start_loading" | "start_journey" | "suspend" | "resume" | "complete";
      idempotencyKey: string;
      pendingOrdersCount?: number;
      reason?: string;
      suspensionReason?: string;
    },
  ) => api.post(`/v1/gigs/${encodeURIComponent(gigId)}`, body),
  patchStopProgress: (
    gigId: string,
    body: {
      villageId: string;
      action: "arrive" | "complete" | "skip" | "select_target";
      activeVillageIndex?: number;
      driverLocation?: { lat: number; lng: number };
      idempotencyKey: string;
    },
  ) => api.patch(`/v1/gigs/${encodeURIComponent(gigId)}/stop-progress`, body),
  postGeofenceEvent: (
    gigId: string,
    body: {
      villageId: string;
      eventType: "enter" | "exit";
      driverLocation: { lat: number; lng: number };
      idempotencyKey: string;
    },
  ) => api.post(`/v1/gigs/${encodeURIComponent(gigId)}/geofence-event`, body),
  postGigLocation: (
    gigId: string,
    body: {
      lat: number;
      lng: number;
      accuracyMeters?: number;
      heading?: number;
      recordedAt: string;
    },
  ) => api.post(`/v1/gigs/${encodeURIComponent(gigId)}/location`, body),
  listGigOrders: (gigId: string, params?: { villageId?: string; merchantId?: string }) =>
    api.get<{ orders: Record<string, unknown>[] }>(`/v1/gigs/${encodeURIComponent(gigId)}/orders`, params),
  createDeliverySubmission: (
    gigId: string,
    body: {
      villageId: string;
      merchantId: string;
      orderIds: string[];
      collectionStatus: "collected_full" | "partial" | "deferred" | "not_applicable";
      collectedAmount: number;
      collectionNote?: string | null;
      idempotencyKey: string;
    },
  ) => api.post(`/v1/gigs/${encodeURIComponent(gigId)}/delivery-submissions`, body),
  submitOrderDisposition: (
    gigId: string,
    body: {
      villageId: string;
      merchantId: string;
      orderIds: string[];
      status: "failed_undelivered";
      reasonCode: "shop_closed" | "recipient_unavailable" | "order_refused" | "damaged_item" | "address_issue" | "other";
      reasonText?: string;
      idempotencyKey: string;
    },
  ) => api.post(`/v1/gigs/${encodeURIComponent(gigId)}/orders/disposition`, body),
  acknowledgeDeliverySubmission: (submissionId: string, body: { idempotencyKey: string }) =>
    api.post(`/v1/delivery-submissions/${encodeURIComponent(submissionId)}/acknowledge`, body),
  disputeDeliverySubmission: (submissionId: string, body: { reason: string; idempotencyKey: string }) =>
    api.post(`/v1/delivery-submissions/${encodeURIComponent(submissionId)}/dispute`, body),

  // Merchant Portal (005-merchant-portal)
  listMerchantUpcomingGigs: (query?: { villageId?: string }) =>
    api.get<{ gigs: Record<string, unknown>[] }>("/v1/merchant/gigs/upcoming", query),
  getMerchantGigPamphlet: (gigId: string) =>
    api.get<{ pamphlet: Record<string, unknown>; items: Record<string, unknown>[] }>(
      `/v1/merchant/gigs/${encodeURIComponent(gigId)}/pamphlet`,
    ),
  listMerchantWholesaleOrders: () =>
    api.get<{ orders: Record<string, unknown>[] }>("/v1/merchant/wholesale-orders"),
  createWholesaleOrder: (body: {
    idempotencyKey: string;
    gigId: string;
    paymentMethod: "credit" | "cod" | "online";
    items: Array<{ productId: string; quantity: number }>;
  }) => api.post<{ success: boolean; order: Record<string, unknown> }>("/v1/merchant/wholesale-orders", body),
  editWholesaleOrder: (
    merchantOrderId: string,
    body: { idempotencyKey: string; items: Array<{ productId: string; quantity: number }> },
  ) =>
    api.patch<{ success: boolean; order: Record<string, unknown> }>(
      `/v1/merchant/wholesale-orders/${encodeURIComponent(merchantOrderId)}`,
      body,
    ),
  listMerchantRetailOrders: () =>
    api.get<{ orders: Record<string, unknown>[] }>("/v1/merchant/retail-orders"),
  collectRetailOrderCash: (orderId: string, body: { idempotencyKey: string; collectedAmount: number }) =>
    api.post<{ success: boolean; order: Record<string, unknown> }>(
      `/v1/merchant/retail-orders/${encodeURIComponent(orderId)}/collect-cash`,
      body,
    ),
  resendRetailOrderOtp: (orderId: string, body: { idempotencyKey: string; channel: "sms" | "whatsapp" }) =>
    api.post<{ success: boolean }>(`/v1/merchant/retail-orders/${encodeURIComponent(orderId)}/resend-otp`, body),
  completeRetailOrderPickup: (orderId: string, body: { idempotencyKey: string; otp: string }) =>
    api.post<{ success: boolean; order: Record<string, unknown> }>(
      `/v1/merchant/retail-orders/${encodeURIComponent(orderId)}/complete-pickup`,
      body,
    ),
  getMerchantCalendar: () =>
    api.get<{ calendar: Record<string, unknown> }>("/v1/merchant/calendar"),
  updateMerchantCalendar: (body: {
    idempotencyKey: string;
    weekdayHours: Record<string, { isOpen: boolean; openTime: string; closeTime: string }>;
    dateOverrides: Record<string, { isOpen: boolean; openTime?: string; closeTime?: string; reason?: string }>;
  }) => api.put<{ success: boolean; calendar: Record<string, unknown>; warnings?: string[] }>("/v1/merchant/calendar", body),

  // Public Home Page & Supplier Self-Signup (001-website-home-page)
  getPublicStats: () =>
    api.get<{
      suppliersCount: number;
      districtsServedCount: number;
      merchantsCount: number;
      ordersServedCount: number;
      updatedAt: string;
    }>("/v1/public/stats"),
  supplierSignup: (body: {
    companyName: string;
    phone: string;
    gstNumber?: string;
    email?: string;
    vehicleCount?: number;
    regionServed?: string;
    productCategories?: string[];
    selectedPlanId?: string;
    idempotencyKey?: string;
  }) =>
    api.post<{ success: boolean; profile: Record<string, unknown> }>("/v1/suppliers/signup", body),

  // Shared Authentication & Profile Lifecycle (007-shared-authentication)
  otpCheck: (body: { phone: string }) =>
    api.post<{ allowed: boolean; cooldownRemainingSec?: number; locked?: boolean; reason?: string }>(
      "/v1/auth/otp/check",
      body,
    ),
  otpFailedAttempt: (body: { phone: string }) =>
    api.post<{ failedAttempts: number; locked: boolean }>("/v1/auth/otp/attempt", body),
  completeBuyerOnboarding: (body: { name: string; villageId: string }) =>
    api.post<{ success: boolean; profile: Record<string, unknown> }>("/v1/auth/onboarding/buyer", body),
  deleteBuyerAccount: (body?: { reason?: string }) =>
    api.delete<{ success: boolean; status: string }>("/v1/auth/account", body),
  supportUnlockOtp: (uid: string, body: { reason: string }) =>
    api.post<{ success: boolean }>(`/v1/support/users/${encodeURIComponent(uid)}/unlock-otp`, body),

  // Multi-Channel Notifications, Channel Controls & Mass Campaigns (008-notifications)
  listMyNotifications: () =>
    api.get<{ notifications: Record<string, unknown>[]; unreadCount: number }>("/v1/notifications"),
  markNotificationViewed: (notificationId: string) =>
    api.post<{ success: boolean }>(`/v1/notifications/${encodeURIComponent(notificationId)}/viewed`, {}),
  markNotificationClicked: (notificationId: string) =>
    api.post<{ success: boolean }>(`/v1/notifications/${encodeURIComponent(notificationId)}/clicked`, {}),
  getNotificationPreferences: () =>
    api.get<{ preferences: Record<string, unknown> }>("/v1/notifications/preferences"),
  updateNotificationPreferences: (body: {
    push: boolean;
    sms: boolean;
    whatsapp: boolean;
    locale?: NotificationLocale;
  }) => api.put<{ success: boolean; preferences: Record<string, unknown> }>("/v1/notifications/preferences", body),
  listSupportNotificationChannels: () =>
    api.get<{ channels: Record<string, unknown>[] }>("/v1/support/notifications/channels"),
  toggleSupportNotificationChannel: (
    channelId: "inApp" | "webPush" | "sms" | "whatsapp",
    body: { enabled: boolean; reason: string },
  ) =>
    api.patch<{ success: boolean; channel: Record<string, unknown>; pausedCampaigns?: number; warning?: string }>(
      `/v1/support/notifications/channels/${encodeURIComponent(channelId)}`,
      body,
    ),
  previewNotificationCampaign: (body: {
    filters: Record<string, unknown>;
    channels: string[];
  }) =>
    api.post<{ estimatedCount: number }>("/v1/support/notifications/campaigns/preview", body),
  createNotificationCampaign: (body: {
    titleEn: string;
    bodyEn: string;
    titleTe?: string;
    bodyTe?: string;
    deepLink?: string;
    channels: string[];
    filters: Record<string, unknown>;
    scheduledFor?: string;
  }) =>
    api.post<{ success: boolean; campaign: Record<string, unknown> }>("/v1/support/notifications/campaigns", body),
  listNotificationCampaigns: () =>
    api.get<{ campaigns: Record<string, unknown>[] }>("/v1/support/notifications/campaigns"),
  resumeNotificationCampaign: (campaignId: string, body: { channels: string[] }) =>
    api.post<{ success: boolean; campaign: Record<string, unknown> }>(
      `/v1/support/notifications/campaigns/${encodeURIComponent(campaignId)}/resume`,
      body,
    ),

  // Two-Profile Business Entities (001-identity-access): 1:N Shops, 1:N Vehicles, Company Profile
  listMyShops: (params?: { ownerUid?: string; mine?: boolean; villageId?: string; activeOnly?: boolean }) => {
    const q = new URLSearchParams();
    if (params?.ownerUid) q.set("ownerUid", params.ownerUid);
    if (params?.mine) q.set("mine", "true");
    if (params?.villageId) q.set("villageId", params.villageId);
    if (params?.activeOnly) q.set("activeOnly", "true");
    const suffix = q.toString() ? `?${q.toString()}` : "";
    return api.get<{ success: boolean; shops: Record<string, unknown>[] }>(`/v1/shops${suffix}`);
  },
  createShop: (body: Record<string, unknown>) =>
    api.post<{ success: boolean; shop: Record<string, unknown> }>("/v1/shops", body),
  updateShop: (shopId: string, body: Record<string, unknown>) =>
    api.patch<{ success: boolean; shop: Record<string, unknown> }>(`/v1/shops/${encodeURIComponent(shopId)}`, body),
  deactivateShop: (shopId: string, reason: string) =>
    api.post<{ success: boolean; shopId: string; status: string }>(
      `/v1/shops/${encodeURIComponent(shopId)}/deactivate`,
      { reason },
    ),

  listMyVehicles: (params?: { ownerUid?: string; mine?: boolean; activeOnly?: boolean }) => {
    const q = new URLSearchParams();
    if (params?.ownerUid) q.set("ownerUid", params.ownerUid);
    if (params?.mine) q.set("mine", "true");
    if (params?.activeOnly) q.set("activeOnly", "true");
    const suffix = q.toString() ? `?${q.toString()}` : "";
    return api.get<{ success: boolean; vehicles: Record<string, unknown>[] }>(`/v1/vehicles${suffix}`);
  },
  createVehicle: (body: Record<string, unknown>) =>
    api.post<{ success: boolean; vehicle: Record<string, unknown> }>("/v1/vehicles", body),
  updateVehicle: (vehicleId: string, body: Record<string, unknown>) =>
    api.patch<{ success: boolean; vehicle: Record<string, unknown> }>(
      `/v1/vehicles/${encodeURIComponent(vehicleId)}`,
      body,
    ),
  deactivateVehicle: (vehicleId: string, reason: string) =>
    api.post<{ success: boolean; vehicleId: string; status: string }>(
      `/v1/vehicles/${encodeURIComponent(vehicleId)}/deactivate`,
      { reason },
    ),

  getSupplierCompanyProfile: (supplierId: string) =>
    api.get<{ success: boolean; companyProfile: Record<string, unknown> | null }>(
      `/v1/suppliers/${encodeURIComponent(supplierId)}/company-profile`,
    ),
  upsertSupplierCompanyProfile: (supplierId: string, body: Record<string, unknown>) =>
    api.put<{ success: boolean; companyProfile: Record<string, unknown> }>(
      `/v1/suppliers/${encodeURIComponent(supplierId)}/company-profile`,
      body,
    ),
};
