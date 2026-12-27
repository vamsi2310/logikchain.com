import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Storefront,
  CreditCard,
  Package,
  CheckCircle,
  Key,
  ShoppingCart,
  ArrowCounterClockwise,
  Plus,
  Minus,
  CalendarBlank,
} from "@phosphor-icons/react";
import { WorkspaceLayout, type NavItem } from "@/ui/Layout";
import { Badge, Button, Card, ErrorBanner, Input, Select, StatTile } from "@/ui/primitives";
import { WorkingDaysSchedulePanel } from "@/shared/ScheduleManager";
import { formatMoney } from "@/format";
import { useToast } from "@/state/toast";
import { useSession } from "@/state/session";
import { rustApi, type ApiGig, type ApiOrder, type ApiSku } from "@/api/microservices";
import { formatAppError, type FormattedError } from "@/api/errors";
import { Col } from "@/data/collections";
import { fetchCollectionWithFallback } from "@/data/firestore";
import { MerchantDeliveriesPanel } from "./MerchantDeliveries";
import { MerchantRetailOrdersPanel } from "./MerchantRetailOrders";
import { MerchantCalendarPanel } from "./MerchantCalendar";
import { PamphletPreviewModal, type PamphletPreviewItem } from "@/shared/PamphletPreviewModal";

const MERCHANT_NAV: NavItem[] = [
  { to: "/gigs", label: "Gigs", icon: <Storefront size={18} />, end: true },
  { to: "/pickups", label: "Buyer Pickups", icon: <Package size={18} /> },
  { to: "/wholesale", label: "Wholesale", icon: <ShoppingCart size={18} /> },
  { to: "/credit", label: "Credit & Cash", icon: <CreditCard size={18} /> },
  { to: "/schedule", label: "Working Days", icon: <CalendarBlank size={18} /> },
];

export function MerchantGigsPage() {
  const { profile } = useSession();
  const { push } = useToast();
  const merchantId = profile?.id?.startsWith("merch_") ? profile.id : "merch_sri_lakshmi";

  const [gigs, setGigs] = useState<ApiGig[]>([]);
  const [orders, setOrders] = useState<ApiOrder[]>([]);
  const [homeDelivery, setHomeDelivery] = useState(true);
  const [deliveryFee, setDeliveryFee] = useState("20");
  const [savingSettings, setSavingSettings] = useState(false);
  const [upcomingGigs, setUpcomingGigs] = useState<Array<Record<string, unknown>>>([]);
  const [statusFilter, setStatusFilter] = useState<"all" | "scheduled" | "running">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [hasOrdersOnly, setHasOrdersOnly] = useState(false);
  const [dateFilter, setDateFilter] = useState("");
  const [activePamphlet, setActivePamphlet] = useState<{
    gigId: string;
    status: "scheduled" | "running";
    items: Array<Record<string, unknown>>;
  } | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [gigsRows, ordersRows, uRes, upRes] = await Promise.all([
        fetchCollectionWithFallback<ApiGig>(Col.Gigs, [], async () => (await rustApi.listGigs()).gigs || [], 50),
        fetchCollectionWithFallback<ApiOrder>(Col.Orders, [], async () => (await rustApi.listOrders()).orders || [], 100),
        rustApi.getUser(merchantId).catch(() => ({ user: null as Record<string, unknown> | null })),
        rustApi.listMerchantUpcomingGigs().catch(() => ({ gigs: [] as Array<Record<string, unknown>> })),
      ]);
      setGigs(gigsRows);
      setUpcomingGigs(upRes.gigs || []);
      setOrders(ordersRows);
      if (uRes.user) {
        setHomeDelivery(Boolean(uRes.user.home_delivery_enabled ?? true));
        setDeliveryFee(String(uRes.user.home_delivery_fee ?? 20));
      }
    } catch {
      // Fallback safely
    }
  }, [merchantId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleAcknowledge(gigId: string) {
    try {
      await rustApi.acknowledgeGig(gigId, { merchantId });
      await loadData();
      push(`Shop readiness confirmed for ${gigId}`, "success");
    } catch (err) {
      push(formatAppError(err, "Shop readiness").message, "error");
    }
  }

  async function saveShopSettings(e: FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await rustApi.updateUser(merchantId, {
        homeDeliveryEnabled: homeDelivery,
        homeDeliveryFee: Number(deliveryFee) || 20,
      });
      push("Shop delivery settings updated.", "success");
    } catch (err) {
      push(formatAppError(err, "Shop settings").message, "error");
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleOpenPamphlet(gigId: string, normalizedStatus: "scheduled" | "running") {
    try {
      const res = await rustApi.getMerchantGigPamphlet(gigId);
      setActivePamphlet({ gigId, status: normalizedStatus, items: res.items || [] });
    } catch (err) {
      push(formatAppError(err, "Open pamphlet").message, "error");
    }
  }

  const normalizeGigStatus = (rawStatus: string): "scheduled" | "running" | "other" => {
    const s = rawStatus.toLowerCase();
    if (s === "scheduled") return "scheduled";
    if (s === "running" || s === "started" || s === "in_transit") return "running";
    return "other";
  };

  const visibleGigs = (upcomingGigs.length > 0 ? upcomingGigs : gigs)
    .map((raw) => raw as ApiGig & Record<string, unknown>)
    .filter((gig) => {
      const norm = normalizeGigStatus(String(gig.status || "scheduled"));
      if (norm === "other") return false;
      if (statusFilter !== "all" && norm !== statusFilter) return false;
      const gigId = String(gig.id || gig.gigId || "");
      const linkedOrders = orders.filter((o) => o.gig_id === gigId);
      if (hasOrdersOnly && linkedOrders.length === 0) return false;
      const q = searchQuery.trim().toLowerCase();
      if (q) {
        const hay = `${gigId} ${String(gig.title || "")} ${(gig.stops || []).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (dateFilter) {
        const d = String(gig.scheduledStartAt || gig.startDatetime || "").slice(0, 10);
        if (d && d !== dateFilter) return false;
      }
      return true;
    });

  return (
    <WorkspaceLayout title="Gigs" roleLabel="Merchant" navItems={MERCHANT_NAV}>
      <Card className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <Input
            label="Search Gigs"
            placeholder="Gig ID, route, stop..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          <Select
            label="Status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as "all" | "scheduled" | "running")}
          >
            <option value="all">All (Scheduled &amp; Running)</option>
            <option value="scheduled">Scheduled</option>
            <option value="running">Running</option>
          </Select>
          <Input
            label="Departure Date"
            type="date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
          />
          <label className="flex items-center gap-2 text-sm text-[#141A16] min-h-[44px] self-end pb-1">
            <input
              type="checkbox"
              checked={hasOrdersOnly}
              onChange={(e) => setHasOrdersOnly(e.target.checked)}
              className="h-4 w-4 accent-[#0A7B71]"
            />
            <span>Has linked orders</span>
          </label>
        </div>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {visibleGigs.map((gig) => {
          const gigId = String(gig.id || gig.gigId || "");
          const normStatus = normalizeGigStatus(String(gig.status || "scheduled")) as "scheduled" | "running";
          const isReady = (gig.ready_merchants || []).includes(merchantId);
          const schedStart = String(gig.scheduledStartAt || gig.startDatetime || "");
          const cutoffAt = String(gig.wholesaleOrderCutoffAt || "");
          const linkedOrders = orders.filter((o) => o.gig_id === gigId);
          return (
            <Card key={gigId} className="space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[#526058] tabular-nums">{gigId}</div>
                  <h2 className="text-base font-bold text-[#141A16]">{String(gig.title || "Scheduled Delivery Gig")}</h2>
                </div>
                <Badge tone={normStatus === "running" ? "info" : "neutral"}>
                  {normStatus}
                </Badge>
              </div>
              <div className="text-xs text-[#526058] space-y-1">
                {schedStart && <div>Scheduled Departure: <strong>{schedStart.slice(0, 16).replace("T", " ")}</strong></div>}
                {cutoffAt && <div>Order Before (Cutoff): <strong>{cutoffAt.slice(0, 16).replace("T", " ")}</strong></div>}
                <div>
                  Tracking: Stop #{Number(gig.currentVillageIndex ?? 0) + 1} ({String(gig.currentVillageStatus || "none")})
                </div>
                {gig.driver_name && <div>Driver: {String(gig.driver_name)} ({String(gig.vehicle_number || "")})</div>}
                {(gig.stops || []).length > 0 && <div>Stops: {(gig.stops || []).join(" → ")}</div>}
              </div>

              <div className="rounded-[8px] border border-[#E2E6E1] bg-[#F7F8F6] px-3 py-2 text-xs">
                <div className="font-semibold text-[#141A16]">
                  Linked Orders ({linkedOrders.length})
                </div>
                {linkedOrders.length > 0 && (
                  <div className="mt-1 space-y-1 text-[#526058]">
                    {linkedOrders.slice(0, 3).map((o) => (
                      <div key={o.order_id} className="flex justify-between gap-2 tabular-nums">
                        <span className="truncate">{o.order_id}</span>
                        <span>{o.status.replace(/_/g, " ")} · {formatMoney(o.total_amount)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" className="min-h-[44px]" onClick={() => void handleOpenPamphlet(gigId, normStatus)}>
                  Open Pamphlet
                </Button>
                <Button
                  variant={isReady ? "secondary" : "primary"}
                  size="sm"
                  className="min-h-[44px]"
                  onClick={() => void handleAcknowledge(gigId)}
                >
                  <CheckCircle size={15} />
                  {isReady ? "Readiness confirmed" : "Confirm readiness"}
                </Button>
              </div>
            </Card>
          );
        })}
        {visibleGigs.length === 0 && (
          <Card className="md:col-span-2 text-sm text-[#526058]">
            No scheduled or running Gigs match your filters.
          </Card>
        )}
      </div>

      <PamphletPreviewModal
        open={Boolean(activePamphlet)}
        onClose={() => setActivePamphlet(null)}
        title={`Pamphlet — Gig ${activePamphlet?.gigId ?? ""}`}
        subtitle="Shared live view across Supplier, Driver, Merchant & Buyer (dynamic stock based on orders)"
        statusLabel={activePamphlet?.status === "scheduled" ? "Wholesale ordering open" : "View-only (Running)"}
        statusTone={activePamphlet?.status === "scheduled" ? "accent" : "neutral"}
        items={
          activePamphlet
            ? activePamphlet.items.map((it): PamphletPreviewItem => {
                const skuId = String(it.skuId || it.skuCode || it.id || "");
                const orderedFromGig = orders
                  .filter((o) => o.gig_id === activePamphlet.gigId && o.status.toLowerCase() !== "cancelled")
                  .flatMap((o) => o.items || [])
                  .filter((li) => li.skuId === skuId)
                  .reduce((sum, li) => sum + Number(li.qty || 0), 0);
                return {
                  skuId,
                  name: String(it.name || it.skuCode || it.skuId || "Item"),
                  unit: it.unit ? String(it.unit) : undefined,
                  allocatedQty: Number(it.allocatedQty ?? it.qty ?? 0),
                  orderedQty: Number(it.orderedQty ?? orderedFromGig),
                  unitPriceInr: Number(it.unitPriceInr ?? it.priceInr ?? 0),
                  mrpInr: it.mrpInr ? Number(it.mrpInr) : undefined,
                };
              })
            : []
        }
        footer={
          activePamphlet?.status === "scheduled" ? (
            <a
              href="/wholesale"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-[8px] bg-[#0A7B71] px-4 text-xs font-semibold text-white hover:bg-[#085C54]"
            >
              <ShoppingCart size={15} />
              Place Wholesale Order
            </a>
          ) : undefined
        }
      />

      <Card className="space-y-3">
        <h2 className="text-sm font-bold text-[#141A16]">Shop Settings</h2>
        <form onSubmit={saveShopSettings} className="flex flex-wrap items-end gap-4">
          <label className="flex items-center gap-2 text-sm text-[#141A16] min-h-[44px]">
            <input
              type="checkbox"
              checked={homeDelivery}
              onChange={(e) => setHomeDelivery(e.target.checked)}
              className="h-4 w-4 accent-[#0A7B71]"
            />
            <span>Offer doorstep delivery within village</span>
          </label>
          <div className="w-36">
            <Input
              label="Delivery fee (₹)"
              type="number"
              value={deliveryFee}
              onChange={(e) => setDeliveryFee(e.target.value)}
            />
          </div>
          <Button type="submit" size="md" loading={savingSettings}>
            Save settings
          </Button>
        </form>
      </Card>

      <MerchantDeliveriesPanel />
    </WorkspaceLayout>
  );
}

export function MerchantPickupsPage() {
  const { push } = useToast();
  const [orders, setOrders] = useState<ApiOrder[]>([]);
  const [codeInput, setCodeInput] = useState<Record<string, string>>({});
  const [codeError, setCodeError] = useState<Record<string, string>>({});
  const [bannerError, setBannerError] = useState<FormattedError | null>(null);

  const loadOrders = useCallback(async () => {
    try {
      const ordersRows = await fetchCollectionWithFallback<ApiOrder>(
        Col.Orders,
        [],
        async () => (await rustApi.listOrders()).orders || [],
        100,
      );
      setOrders(ordersRows);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  async function handleVerify(order: ApiOrder, e: FormEvent) {
    e.preventDefault();
    setBannerError(null);
    const entered = (codeInput[order.order_id] || "").trim();
    if (!/^[0-9]{6}$/.test(entered)) {
      setCodeError((p) => ({ ...p, [order.order_id]: "Enter a 6-digit numeric pickup code." }));
      return;
    }
    setCodeError((p) => ({ ...p, [order.order_id]: "" }));
    try {
      await rustApi.deliverOrderOtp(order.order_id, { otpCode: entered, signaturePod: "MERCHANT_PUDO_COUNTER" });
      await loadOrders();
      push(
        order.payment_type === "cash_on_pickup"
          ? `Order ${order.order_id} handed over & ₹${order.total_amount} CoD recorded in Cash Service.`
          : `Order ${order.order_id} handed over & UPI escrow released!`,
        "success",
      );
    } catch (err) {
      const formatted = formatAppError(err, "OTP handover");
      setCodeError((p) => ({ ...p, [order.order_id]: formatted.message }));
      setBannerError(formatted);
      push(formatted.message, "error");
    }
  }

  async function handleRto(orderId: string) {
    try {
      await rustApi.triggerRto(orderId, { triggerReason: "72_HOUR_EXPIRATION" });
      await loadOrders();
      push(`72-hour RTO return triggered for ${orderId}.`, "info");
    } catch (err) {
      push(formatAppError(err, "72h RTO").message, "error");
    }
  }

  return (
    <WorkspaceLayout title="Buyer Pickup Verification (PUDO Counter)" roleLabel="Merchant" navItems={MERCHANT_NAV}>
      <MerchantRetailOrdersPanel />
      {bannerError && (
        <ErrorBanner
          title={bannerError.title}
          code={bannerError.code}
          message={bannerError.message}
          hint={bannerError.hint}
          onDismiss={() => setBannerError(null)}
        />
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {orders.map((order) => {
          const st = order.status.toLowerCase();
          const isDone = st === "delivered";
          const isClosed = isDone || st === "cancelled" || st === "rto_initiated";
          return (
            <Card key={order.order_id} className="space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[#526058] tabular-nums">{order.order_id}</div>
                  <h2 className="text-base font-bold text-[#141A16]">{order.buyer_name || order.buyer_id}</h2>
                </div>
                <Badge tone={isDone ? "accent" : st === "rto_initiated" || st === "cancelled" ? "danger" : "warning"}>
                  {isDone ? "Delivered" : order.payment_type === "cash_on_pickup" ? "Collect CoD" : "Prepaid Escrow"}
                </Badge>
              </div>
              <p className="text-xs text-[#526058]">
                {order.items.map((i) => `${i.name || i.skuId} × ${i.qty}`).join(", ")}
              </p>
              <div className="flex items-center justify-between text-xs text-[#526058]">
                <span>{order.fulfillment_mode === "merchant_home_delivery" ? "Home Delivery" : "Counter Pickup"}</span>
                <span className="text-sm font-bold text-[#141A16] tabular-nums">{formatMoney(order.total_amount)}</span>
              </div>

              {!isClosed && (
                <>
                  <form
                    onSubmit={(e) => void handleVerify(order, e)}
                    className="flex items-start gap-2 pt-2 border-t border-[#E2E6E1]"
                  >
                    <div className="flex-1">
                      <Input
                        label={`Enter 6-digit code (demo: ${order.handover_otp})`}
                        inputMode="numeric"
                        maxLength={6}
                        value={codeInput[order.order_id] || ""}
                        error={codeError[order.order_id]}
                        onChange={(e) => setCodeInput((p) => ({ ...p, [order.order_id]: e.target.value }))}
                        placeholder={order.handover_otp}
                      />
                    </div>
                    <Button type="submit" size="md" className="mt-6">
                      <Key size={15} />
                      Handover
                    </Button>
                  </form>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => void handleRto(order.order_id)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#92400E] hover:underline"
                    >
                      <ArrowCounterClockwise size={13} />
                      Trigger 72h Uncollected RTO
                    </button>
                  </div>
                </>
              )}
            </Card>
          );
        })}
      </div>

      <MerchantDeliveriesPanel />
    </WorkspaceLayout>
  );
}

export function MerchantWholesalePage() {
  const { profile } = useSession();
  const { push } = useToast();
  const merchantId = profile?.id?.startsWith("merch_") ? profile.id : "merch_sri_lakshmi";

  const [products, setProducts] = useState<ApiSku[]>([]);
  const [qtyMap, setQtyMap] = useState<Record<string, number>>({});
  const [paymentMode, setPaymentMode] = useState<"credit" | "online" | "cash_on_delivery">("credit");
  const [creditAvail, setCreditAvail] = useState(46600);
  const [creditLimit, setCreditLimit] = useState(75000);
  const [creditStatus, setCreditStatus] = useState("ACTIVE");
  const [bulkOrders, setBulkOrders] = useState<Array<Record<string, unknown>>>([]);
  const [otpInput, setOtpInput] = useState<Record<string, string>>({});
  const [bannerError, setBannerError] = useState<FormattedError | null>(null);
  const [placing, setPlacing] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [productsRows, cRes, mRes] = await Promise.all([
        fetchCollectionWithFallback<ApiSku>(Col.Products, [], async () => (await rustApi.listProducts()).products || [], 100),
        rustApi.getCreditStatement(merchantId).catch(() => ({ summary: {} as Record<string, unknown> })),
        rustApi.listMerchantOrders({ merchantId }).catch(() => ({ merchantOrders: [] })),
      ]);
      setProducts(productsRows);
      setCreditAvail(Number(cRes.summary?.totalAvailable ?? 0));
      setCreditLimit(Number(cRes.summary?.totalLimit ?? 75000));
      setCreditStatus(String(cRes.summary?.status || "ACTIVE"));
      setBulkOrders(mRes.merchantOrders || []);
    } catch {
      // fallback
    }
  }, [merchantId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const selectedLines = products
    .filter((p) => (qtyMap[p.skuId] || 0) > 0)
    .map((p) => ({ ...p, qty: qtyMap[p.skuId] || 0, lineTotal: p.wholesaleInr * (qtyMap[p.skuId] || 0) }));
  const totalAmount = selectedLines.reduce((s, l) => s + l.lineTotal, 0);

  async function placeWholesaleOrder() {
    if (selectedLines.length === 0) return;
    setPlacing(true);
    setBannerError(null);
    try {
      const res = await rustApi.placeMerchantOrder({
        merchantId,
        merchantName: profile?.name || "Sri Lakshmi Kirana & PUDO",
        supplierId: "sup_ongole_01",
        paymentMode,
        totalAmount,
        items: selectedLines.map((l) => ({ skuId: l.skuId, name: l.name, qty: l.qty, unitPrice: l.wholesaleInr })),
      });
      setQtyMap({});
      await loadAll();
      push(`Bulk order ${res.merchantOrderId} placed! Receipt OTP: ${res.handoverOtp}`, "success");
    } catch (err) {
      const formatted = formatAppError(err, "Wholesale bulk order");
      setBannerError(formatted);
      push(formatted.message, "error");
    } finally {
      setPlacing(false);
    }
  }

  async function confirmReceipt(mo: Record<string, unknown>, e: FormEvent) {
    e.preventDefault();
    const id = String(mo.merchant_order_id);
    const entered = (otpInput[id] || "").trim();
    try {
      await rustApi.updateMerchantOrderStatus(id, { status: "DELIVERED", proof: { method: "otp", confirmationCode: entered } });
      await loadAll();
      push(`Bulk order ${id} received! Credit hold committed.`, "success");
    } catch (err) {
      push(formatAppError(err, "Bulk order receipt").message, "error");
    }
  }

  return (
    <WorkspaceLayout title="Wholesale B2B Restock (Trade Credit)" roleLabel="Merchant" navItems={MERCHANT_NAV}>
      {bannerError && (
        <ErrorBanner
          title={bannerError.title}
          code={bannerError.code}
          message={bannerError.message}
          hint="Try reducing cart size or repaying credit balance in Credit & Cash."
          onDismiss={() => setBannerError(null)}
        />
      )}

      <Card className="flex flex-wrap items-center justify-between gap-4 bg-[#E8F7F5]/60 border-[#AEE3DD]">
        <div>
          <div className="text-xs font-semibold text-[#526058]">Prakasam Agro &amp; Staples Hub · 14-Day Trade Credit</div>
          <div className="text-lg font-bold text-[#141A16] tabular-nums">
            Available Headroom: {formatMoney(creditAvail)} <span className="text-xs font-normal text-[#526058]">/ {formatMoney(creditLimit)}</span>
          </div>
        </div>
        <Badge tone={creditStatus === "ACTIVE" ? "accent" : "danger"}>{creditStatus}</Badge>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card className="lg:col-span-7 space-y-3">
          <h2 className="text-base font-bold text-[#141A16]">Wholesale Catalog (MER-05)</h2>
          <div className="divide-y divide-[#E2E6E1]">
            {products.map((p) => {
              const q = qtyMap[p.skuId] || 0;
              return (
                <div key={p.skuId} className="py-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-[#141A16]">{p.name}</div>
                    <div className="text-xs text-[#526058] tabular-nums">
                      Wholesale: <strong className="text-[#0A7B71]">{formatMoney(p.wholesaleInr)}</strong> / {p.unit} · Depot stock: {p.warehouseStock}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-label={`Decrease wholesale ${p.name}`}
                      onClick={() => setQtyMap((m) => ({ ...m, [p.skuId]: Math.max(0, (m[p.skuId] || 0) - 5) }))}
                    >
                      <Minus size={14} />
                    </Button>
                    <span className="w-8 text-center text-sm font-bold tabular-nums">{q}</span>
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-label={`Increase wholesale ${p.name}`}
                      onClick={() => setQtyMap((m) => ({ ...m, [p.skuId]: (m[p.skuId] || 0) + 5 }))}
                    >
                      <Plus size={14} />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        <Card className="lg:col-span-5 space-y-4">
          <h2 className="text-base font-bold text-[#141A16]">Bulk Order Checkout (UC-04 Hold Gate)</h2>
          <Select label="Payment mode" value={paymentMode} onChange={(e) => setPaymentMode(e.target.value as "credit" | "online" | "cash_on_delivery")}>
            <option value="credit">14-Day Trade Credit (2-Phase Hold)</option>
            <option value="online">UPI Instant Transfer</option>
            <option value="cash_on_delivery">Cash on Delivery</option>
          </Select>

          <div className="border-t border-[#E2E6E1] pt-3 flex items-center justify-between">
            <span className="text-sm text-[#526058]">Wholesale total ({selectedLines.reduce((s, l) => s + l.qty, 0)} units)</span>
            <span className="text-xl font-bold text-[#141A16] tabular-nums">{formatMoney(totalAmount)}</span>
          </div>
          {paymentMode === "credit" && totalAmount > creditAvail && (
            <p className="text-xs font-medium text-[#B91C1C]">
              Exceeds available credit ({formatMoney(creditAvail)}) — submitting tests the 402 Headroom Circuit Breaker!
            </p>
          )}
          <Button
            className="w-full"
            disabled={selectedLines.length === 0}
            loading={placing}
            onClick={() => void placeWholesaleOrder()}
          >
            Place Wholesale Order
          </Button>
        </Card>
      </div>

      <Card className="space-y-3">
        <h2 className="text-base font-bold text-[#141A16]">Wholesale Bulk Orders &amp; Store Receipt (MER-07)</h2>
        <div className="divide-y divide-[#E2E6E1]">
          {bulkOrders.map((mo) => {
            const id = String(mo.merchant_order_id);
            const st = String(mo.status);
            return (
              <div key={id} className="py-3 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-[#141A16] tabular-nums">{id}</span>
                    <Badge tone={st === "DELIVERED" ? "accent" : st === "CANCELLED" ? "danger" : "info"}>{st}</Badge>
                  </div>
                  <div className="text-xs text-[#526058]">
                    {String(mo.payment_mode).toUpperCase()} · Total {formatMoney(Number(mo.total_amount))} · Receipt OTP: <strong>{String(mo.handover_otp)}</strong>
                  </div>
                </div>
                {st !== "DELIVERED" && st !== "CANCELLED" && (
                  <form onSubmit={(e) => void confirmReceipt(mo, e)} className="flex items-center gap-2">
                    <Input
                      placeholder={String(mo.handover_otp)}
                      maxLength={6}
                      value={otpInput[id] || ""}
                      onChange={(e) => setOtpInput((p) => ({ ...p, [id]: e.target.value }))}
                      className="w-28"
                    />
                    <Button type="submit" size="sm">Confirm Delivery</Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        await rustApi.cancelMerchantOrder(id);
                        await loadAll();
                        push(`Cancelled ${id} & released credit hold.`, "info");
                      }}
                    >
                      Cancel
                    </Button>
                  </form>
                )}
              </div>
            );
          })}
        </div>
      </Card>
    </WorkspaceLayout>
  );
}

export function MerchantCreditPage() {
  const { profile } = useSession();
  const { push } = useToast();
  const merchantId = profile?.id?.startsWith("merch_") ? profile.id : "merch_sri_lakshmi";

  const [statement, setStatement] = useState<Record<string, any> | null>(null);
  const [handovers, setHandovers] = useState<Array<Record<string, any>>>([]);
  const [scoring, setScoring] = useState(false);
  const [repayAmount, setRepayAmount] = useState("5000");
  const [repayChannel, setRepayChannel] = useState("UPI");
  const [incAmount, setIncAmount] = useState("100000");
  const [incReason, setIncReason] = useState("Rabi harvest season grain restocking");
  const [cashDeclAmount, setCashDeclAmount] = useState("6000");
  const [otpConfirm, setOtpConfirm] = useState<Record<string, string>>({});
  const [bannerError, setBannerError] = useState<FormattedError | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [cRes, cashRes] = await Promise.all([
        rustApi.getCreditStatement(merchantId),
        rustApi.getCashCustody(merchantId),
      ]);
      setStatement(cRes);
      setHandovers(cashRes.handovers || []);
    } catch {
      // ignore
    }
  }, [merchantId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const summary = statement?.summary || {
    totalLimit: 75000,
    totalUtilized: 28400,
    pendingHolds: 0,
    totalAvailable: 46600,
    overdueAmount: 0,
    score: 785,
    status: "ACTIVE",
    termsCycleDays: 14,
  };
  const aging = statement?.agingBuckets || { current0to7Days: 18460, due8to14Days: 9940, overdue15to30Days: 0 };

  async function refreshScore() {
    setScoring(true);
    setBannerError(null);
    try {
      await rustApi.scoreCredit({ merchantId });
      await loadAll();
      push("Credit score refreshed via Credit Service (:4008).", "success");
    } catch (err) {
      setBannerError(formatAppError(err, "Credit scoring"));
    } finally {
      setScoring(false);
    }
  }

  async function handleRepay(e: FormEvent) {
    e.preventDefault();
    try {
      await rustApi.repayCredit({
        merchantId,
        supplierId: "sup_ongole_01",
        amount: Number(repayAmount) || 0,
        repaymentChannel: repayChannel,
        notes: `Repayment via ${repayChannel}`,
      });
      await loadAll();
      push(`Repayment of ${formatMoney(Number(repayAmount))} confirmed & credit headroom restored!`, "success");
    } catch (err) {
      push(formatAppError(err, "Credit repayment").message, "error");
    }
  }

  async function handleIncreaseRequest(e: FormEvent) {
    e.preventDefault();
    try {
      await rustApi.requestCreditIncrease(merchantId, {
        requestedLimit: Number(incAmount) || 100000,
        reason: incReason,
      });
      await loadAll();
      push("Credit limit increase request submitted for Supplier approval (/s/credit).", "success");
    } catch (err) {
      push(formatAppError(err, "Limit increase").message, "error");
    }
  }

  async function handleAcceptTerms() {
    try {
      await rustApi.acceptCreditTerms(merchantId, profile?.supplierId || "", {
        termsVersion: "v2.1",
        cycleDays: 14,
        interestRatePct: 1.5,
      });
      await loadAll();
      push("Trade Credit Agreement v2.1 accepted.", "success");
    } catch (err) {
      push(formatAppError(err, "Accept terms").message, "error");
    }
  }

  async function handleDeclareHandover(e: FormEvent) {
    e.preventDefault();
    try {
      const res = await rustApi.declareCashHandover({
        driverId: merchantId,
        recipientId: profile?.supplierId || "",
        declaredAmount: Number(cashDeclAmount) || 0,
      });
      await loadAll();
      push(`Cash handover ${res.handoverId} declared! Share OTP ${res.verificationCode} with Driver.`, "success");
    } catch (err) {
      push(formatAppError(err, "Declare handover").message, "error");
    }
  }

  async function handleConfirmOtp(handover: Record<string, any>) {
    setBannerError(null);
    const id = String(handover.handover_id);
    const code = (otpConfirm[id] || String(handover.verification_code)).trim();
    try {
      await rustApi.confirmCashHandover({
        handoverId: id,
        driverId: handover.from_actor,
        receivedAmount: Number(handover.declared_amount),
        verificationCode: code,
      });
      await loadAll();
      push(`Cash handover ${id} OTP verified & custody updated.`, "success");
    } catch (err) {
      const formatted = formatAppError(err, "Cash handover OTP");
      setBannerError(formatted);
      push(formatted.message, "error");
    }
  }

  return (
    <WorkspaceLayout title="Working Capital Credit & Cash Custody" roleLabel="Merchant" navItems={MERCHANT_NAV}>
      {bannerError && (
        <ErrorBanner
          tone="danger"
          title={bannerError.title}
          code={bannerError.code}
          message={bannerError.message}
          onDismiss={() => setBannerError(null)}
        />
      )}

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <StatTile label="Credit Limit" value={formatMoney(summary.totalLimit)} meta={`Score ${summary.score} · ${summary.termsCycleDays}d cycle`} />
        <StatTile label="Utilized" value={formatMoney(summary.totalUtilized)} meta={`Pending holds ${formatMoney(summary.pendingHolds)}`} />
        <StatTile label="Available Headroom" value={formatMoney(summary.totalAvailable)} meta={summary.status} />
        <StatTile label="Overdue" value={formatMoney(summary.overdueAmount)} meta={`0-7d: ${formatMoney(aging.current0to7Days)}`} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card className="lg:col-span-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-[#141A16]">Repay Trade Credit (UC-30)</h2>
              <p className="text-xs text-[#526058]">Instantly restores available wholesale credit headroom.</p>
            </div>
            <Button variant="secondary" size="sm" onClick={() => void refreshScore()} loading={scoring}>
              Score ({summary.score})
            </Button>
          </div>
          <form onSubmit={handleRepay} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <Input label="Amount (₹)" type="number" value={repayAmount} onChange={(e) => setRepayAmount(e.target.value)} />
            <Select label="Channel" value={repayChannel} onChange={(e) => setRepayChannel(e.target.value)}>
              <option value="UPI">UPI Instant</option>
              <option value="CASH_TO_DRIVER">Cash to Driver</option>
            </Select>
            <Button type="submit">Confirm Repayment</Button>
          </form>

          <div className="border-t border-[#E2E6E1] pt-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#526058]">Digital Credit Agreement (UC-31)</span>
              <Button size="sm" variant="secondary" onClick={() => void handleAcceptTerms()}>
                Accept Terms v2.1
              </Button>
            </div>
            {(statement?.recentRepayments || []).slice(0, 3).map((r: Record<string, any>) => (
              <div key={String(r.id)} className="text-xs flex justify-between text-[#526058] tabular-nums">
                <span>{String(r.channel)} · {String(r.reference_id)}</span>
                <strong className="text-[#0A7B71]">+{formatMoney(Number(r.amount))}</strong>
              </div>
            ))}
          </div>
        </Card>

        <Card className="lg:col-span-6 space-y-4">
          <h2 className="text-base font-bold text-[#141A16]">Request Credit Limit Increase (MER-10)</h2>
          <form onSubmit={handleIncreaseRequest} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input label="Requested limit (₹)" type="number" value={incAmount} onChange={(e) => setIncAmount(e.target.value)} />
              <Input label="Business justification" value={incReason} onChange={(e) => setIncReason(e.target.value)} />
            </div>
            <Button type="submit" variant="secondary">Submit Limit Request</Button>
          </form>

          {(statement?.increaseRequests || []).length > 0 && (
            <div className="border-t border-[#E2E6E1] pt-3 space-y-1.5">
              {(statement?.increaseRequests || []).slice(0, 3).map((reqItem: Record<string, any>) => (
                <div key={String(reqItem.id)} className="flex items-center justify-between text-xs">
                  <span className="text-[#526058]">Target {formatMoney(Number(reqItem.requested_limit))}</span>
                  <Badge tone={reqItem.status === "approved" ? "accent" : reqItem.status === "rejected" ? "danger" : "warning"}>
                    {String(reqItem.status)}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <Card className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-[#141A16]">CoD Cash Custody Handovers (Cash Service :4007)</h2>
            <p className="text-xs text-[#526058]">Declare physical rupee turn-in to route driver and confirm 6-digit handover OTP.</p>
          </div>
          <form onSubmit={handleDeclareHandover} className="flex items-end gap-2">
            <Input
              label="Turn-in amount (₹)"
              type="number"
              value={cashDeclAmount}
              onChange={(e) => setCashDeclAmount(e.target.value)}
              className="w-32"
            />
            <Button type="submit" size="md">Declare Handover</Button>
          </form>
        </div>

        <div className="divide-y divide-[#E2E6E1]">
          {handovers.map((item) => {
            const confirmed = item.status === "CONFIRMED";
            const id = String(item.handover_id);
            return (
              <div key={id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-sm font-semibold text-[#141A16]">
                    {String(item.from_actor)} &rarr; {String(item.to_actor)}
                  </div>
                  <div className="text-xs text-[#526058] tabular-nums">
                    {id} &middot; Gig {String(item.gig_id)} &middot; OTP <strong>{String(item.verification_code)}</strong>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-[#141A16] tabular-nums">
                    {formatMoney(Number(item.declared_amount))}
                  </span>
                  {confirmed ? (
                    <Badge tone="accent">Confirmed</Badge>
                  ) : (
                    <>
                      <Input
                        placeholder={String(item.verification_code)}
                        maxLength={6}
                        value={otpConfirm[id] ?? String(item.verification_code)}
                        onChange={(e) => setOtpConfirm((p) => ({ ...p, [id]: e.target.value }))}
                        className="w-24"
                      />
                      <Button size="sm" onClick={() => void handleConfirmOtp(item)}>
                        Confirm OTP
                      </Button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </Card>
    </WorkspaceLayout>
  );
}

export function MerchantSchedulePage() {
  return (
    <WorkspaceLayout title="Shop Working Days & Hours" roleLabel="Merchant" navItems={MERCHANT_NAV}>
      <div className="space-y-4">
        <MerchantCalendarPanel />
        <WorkingDaysSchedulePanel roleKind="merchant" />
      </div>
    </WorkspaceLayout>
  );
}
