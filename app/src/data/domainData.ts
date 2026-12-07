/**
 * Canonical rural logistics domain data & live-with-fallback helpers.
 * Mirrors seed/Logikchain_Seed_Data.md and the 12 Rust microservices.
 */

export interface VillageNode {
  id: string;
  name: string;
  district: string;
  state: string;
  pincode: string;
  hubId: string;
  activeMerchants: number;
  nextGigEta: string;
}

export interface PamphletSku {
  skuId: string;
  name: string;
  category: "Grains & Pulses" | "Cooking Oil" | "Agri Inputs" | "Dairy & Staples";
  unit: string;
  priceInr: number;
  mrpInr: number;
  availableQty: number;
  gigId: string;
}

export interface GigRun {
  id: string;
  vehicleNumber: string;
  driverName: string;
  driverPhone: string;
  supplierName: string;
  hubName: string;
  routeName: string;
  status: "scheduled" | "in_transit" | "arrived" | "completed";
  departureAt: string;
  stops: string[];
  loadPercent: number;
  codCollectedInr: number;
  ordersCount: number;
}

export interface OrderRecord {
  id: string;
  gigId: string;
  buyerName: string;
  merchantName: string;
  villageName: string;
  itemsSummary: string;
  totalInr: number;
  paymentMode: "cash_on_pickup" | "online";
  escrowStatus: "locked" | "released" | "cod_pending";
  status: "placed" | "dispatched" | "ready_for_pickup" | "delivered";
  pickupCode: string;
  createdAt: string;
}

export interface MerchantCreditSummary {
  merchantId: string;
  shopName: string;
  villageName: string;
  creditLimitInr: number;
  utilizedInr: number;
  availableInr: number;
  overdueInr: number;
  nextDueDate: string;
  scoreBand: "Tier A" | "Tier B";
}

export interface CashCustodyEntry {
  id: string;
  gigId: string;
  fromActor: string;
  toActor: string;
  amountInr: number;
  handoverOtp: string;
  status: "pending_otp" | "confirmed" | "discrepancy";
  updatedAt: string;
}

export interface SubscriptionPlanSummary {
  id: string;
  name: string;
  targetRole: "supplier" | "merchant";
  description: string;
  highlights: string[];
}

export const VILLAGES: VillageNode[] = [
  {
    id: "vil_ongole_01",
    name: "Maddipadu",
    district: "Prakasam",
    state: "Andhra Pradesh",
    pincode: "523211",
    hubId: "hub_ongole_central",
    activeMerchants: 4,
    nextGigEta: "Today, 04:30 PM",
  },
  {
    id: "vil_ongole_02",
    name: "Tangutur",
    district: "Prakasam",
    state: "Andhra Pradesh",
    pincode: "523274",
    hubId: "hub_ongole_central",
    activeMerchants: 6,
    nextGigEta: "Today, 05:15 PM",
  },
  {
    id: "vil_ongole_03",
    name: "Chimakurthy",
    district: "Prakasam",
    state: "Andhra Pradesh",
    pincode: "523226",
    hubId: "hub_ongole_central",
    activeMerchants: 5,
    nextGigEta: "Tomorrow, 08:30 AM",
  },
];

export const GIG_RUNS: GigRun[] = [
  {
    id: "AP27Z4821_20261207_0630",
    vehicleNumber: "AP 27 Z 4821",
    driverName: "Ramesh Naidu",
    driverPhone: "+91 98480 22114",
    supplierName: "Prakasam Agro & Staples Hub",
    hubName: "Ongole Central Hub",
    routeName: "NH-16 Maddipadu -> Tangutur Loop",
    status: "in_transit",
    departureAt: "2026-12-07T06:30:00+05:30",
    stops: ["Ongole Central Hub", "Maddipadu PUDO", "Tangutur Market"],
    loadPercent: 84,
    codCollectedInr: 18450,
    ordersCount: 19,
  },
  {
    id: "AP27T9104_20261207_0900",
    vehicleNumber: "AP 27 T 9104",
    driverName: "Srinivas Rao",
    driverPhone: "+91 99891 44012",
    supplierName: "Prakasam Agro & Staples Hub",
    hubName: "Ongole Central Hub",
    routeName: "West Chimakurthy Granite Belt",
    status: "scheduled",
    departureAt: "2026-12-07T09:00:00+05:30",
    stops: ["Ongole Central Hub", "Chimakurthy PUDO", "Podili Cross"],
    loadPercent: 68,
    codCollectedInr: 0,
    ordersCount: 12,
  },
];

export const PAMPHLET_SKUS: PamphletSku[] = [
  {
    skuId: "sku_sona_25kg",
    name: "Sona Masoori Steam Rice (25 kg)",
    category: "Grains & Pulses",
    unit: "25 kg bag",
    priceInr: 1340,
    mrpInr: 1490,
    availableQty: 42,
    gigId: "AP27Z4821_20261207_0630",
  },
  {
    skuId: "sku_toor_5kg",
    name: "Unpolished Toor Dal (5 kg)",
    category: "Grains & Pulses",
    unit: "5 kg pack",
    priceInr: 720,
    mrpInr: 810,
    availableQty: 28,
    gigId: "AP27Z4821_20261207_0630",
  },
  {
    skuId: "sku_sunflower_15l",
    name: "Refined Sunflower Oil Tin (15 L)",
    category: "Cooking Oil",
    unit: "15 L tin",
    priceInr: 1980,
    mrpInr: 2210,
    availableQty: 16,
    gigId: "AP27Z4821_20261207_0630",
  },
  {
    skuId: "sku_urea_dap_50kg",
    name: "NPK Balanced Crop Nutrition (50 kg)",
    category: "Agri Inputs",
    unit: "50 kg sack",
    priceInr: 1350,
    mrpInr: 1450,
    availableQty: 20,
    gigId: "AP27T9104_20261207_0900",
  },
  {
    skuId: "sku_ghee_1l",
    name: "Farm Cultured Cow Ghee (1 L)",
    category: "Dairy & Staples",
    unit: "1 L jar",
    priceInr: 640,
    mrpInr: 710,
    availableQty: 35,
    gigId: "AP27Z4821_20261207_0630",
  },
];

export const SAMPLE_ORDERS: OrderRecord[] = [
  {
    id: "ORD-2026-8841",
    gigId: "AP27Z4821_20261207_0630",
    buyerName: "Kalyan Chakravarthy",
    merchantName: "Sri Lakshmi Kirana & PUDO",
    villageName: "Maddipadu",
    itemsSummary: "Sona Masoori 25 kg x 1, Toor Dal 5 kg x 1",
    totalInr: 2060,
    paymentMode: "online",
    escrowStatus: "locked",
    status: "ready_for_pickup",
    pickupCode: "482915",
    createdAt: "2026-12-07T07:12:00+05:30",
  },
  {
    id: "ORD-2026-8842",
    gigId: "AP27Z4821_20261207_0630",
    buyerName: "Padma Kumari",
    merchantName: "Sri Lakshmi Kirana & PUDO",
    villageName: "Maddipadu",
    itemsSummary: "Refined Sunflower Oil 15 L x 1",
    totalInr: 1980,
    paymentMode: "cash_on_pickup",
    escrowStatus: "cod_pending",
    status: "dispatched",
    pickupCode: "739104",
    createdAt: "2026-12-07T07:45:00+05:30",
  },
];

export const MERCHANT_CREDIT: MerchantCreditSummary = {
  merchantId: "merch_sri_lakshmi",
  shopName: "Sri Lakshmi Kirana & PUDO",
  villageName: "Maddipadu, Prakasam",
  creditLimitInr: 75000,
  utilizedInr: 28400,
  availableInr: 46600,
  overdueInr: 0,
  nextDueDate: "2026-12-14",
  scoreBand: "Tier A",
};

export const CASH_CUSTODY_ITEMS: CashCustodyEntry[] = [
  {
    id: "CASH-4091",
    gigId: "AP27Z4821_20261207_0630",
    fromActor: "Sri Lakshmi Kirana (Maddipadu)",
    toActor: "Driver Ramesh Naidu (AP 27 Z 4821)",
    amountInr: 12450,
    handoverOtp: "619302",
    status: "pending_otp",
    updatedAt: "2026-12-07T10:15:00+05:30",
  },
  {
    id: "CASH-4088",
    gigId: "AP27Z4821_20261207_0630",
    fromActor: "Driver Ramesh Naidu",
    toActor: "Ongole Central Hub Cashier",
    amountInr: 6000,
    handoverOtp: "304811",
    status: "confirmed",
    updatedAt: "2026-12-07T08:50:00+05:30",
  },
];

export const SUBSCRIPTION_PLANS: SubscriptionPlanSummary[] = [
  {
    id: "plan_starter_supplier",
    name: "Supplier Starter",
    targetRole: "supplier",
    description: "Entry plan for a single-hub supplier launching rural routes.",
    highlights: ["1 hub, 3 routes, 20 gigs/month", "10 merchants & 5 drivers", "12-month statements"],
  },
  {
    id: "plan_growth_supplier",
    name: "Supplier Growth",
    targetRole: "supplier",
    description: "Multi-hub plan for expanding regional supplier networks.",
    highlights: ["5 hubs, 20 routes, 200 gigs/month", "Merchant ageing & cash-flow reports", "CSV & PDF exports"],
  },
  {
    id: "plan_enterprise_supplier",
    name: "Supplier Enterprise",
    targetRole: "supplier",
    description: "Unlimited operational caps for large regional suppliers.",
    highlights: ["Unlimited hubs, routes & gigs", "Reconciliation & period close", "GST & TDS filing packs"],
  },
  {
    id: "plan_basic_merchant",
    name: "Merchant Basic",
    targetRole: "merchant",
    description: "Entry plan for a village PUDO shop buying on credit.",
    highlights: ["Credit balance, dues & repayments", "Bulk-order receipts", "12-month statements"],
  },
  {
    id: "plan_finance_merchant",
    name: "Merchant Finance",
    targetRole: "merchant",
    description: "For merchants managing credit across harvest seasons.",
    highlights: ["Ageing & repayment allocation", "Cash-flow & supplier-spend reports", "CSV & PDF exports"],
  },
];
