import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ShoppingBag,
  ShoppingCart,
  Receipt,
  Truck,
  Plus,
  Minus,
  CheckCircle,
  Key,
  MapPin,
  QrCode,
  WarningCircle,
  House,
  Storefront,
  XCircle,
} from "@phosphor-icons/react";
import { WorkspaceLayout, type NavItem } from "@/ui/Layout";
import { Badge, Button, Card, EmptyState, ErrorBanner, Input, StatTile } from "@/ui/primitives";
import { GIG_RUNS, PAMPHLET_SKUS, SAMPLE_ORDERS, VILLAGES } from "@/data/domainData";
import { formatMoney, formatPickupCode, newIdempotencyKey } from "@/format";
import { useToast } from "@/state/toast";
import { useSession } from "@/state/session";
import { useI18n } from "@/state/locale";
import { rustApi, type ApiGig, type ApiOrder, type ApiSku } from "@/api/microservices";
import { formatAppError, type FormattedError } from "@/api/errors";
import { Col } from "@/data/collections";
import { fetchCollectionWithFallback } from "@/data/firestore";

const BUYER_NAV: NavItem[] = [
  { to: "/home", label: "Truck Feed", icon: <ShoppingBag size={18} />, end: true },
  { to: "/cart", label: "Cart", icon: <ShoppingCart size={18} /> },
  { to: "/orders", label: "My Orders", icon: <Receipt size={18} /> },
];

function loadLocalCart(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem("lc_buyer_cart") || "{}") as Record<string, number>;
  } catch {
    return {};
  }
}

export function BuyerHomePage() {
  const { profile } = useSession();
  const { t } = useI18n();
  const { push } = useToast();

  const [villageId, setVillageId] = useState(() => localStorage.getItem("lc_buyer_village") || profile?.villageId || "vil_ongole_01");
  const [villages, setVillages] = useState<Array<{ id: string; name: string; pincode: string }>>(
    VILLAGES.map((v) => ({ id: v.id, name: v.name, pincode: v.pincode })),
  );
  const [serviceInfo, setServiceInfo] = useState<{
    serviceable: boolean;
    merchantName: string;
    merchantId: string;
    homeDeliveryEnabled: boolean;
    homeDeliveryFee: number;
    message: string;
  }>({
    serviceable: true,
    merchantName: "Sri Lakshmi Kirana & PUDO",
    merchantId: "merch_sri_lakshmi",
    homeDeliveryEnabled: true,
    homeDeliveryFee: 20,
    message: "Verified PUDO shop active",
  });
  const [skus, setSkus] = useState<ApiSku[]>(
    PAMPHLET_SKUS.map((s) => ({
      ...s,
      supplierId: "sup_ongole_01",
      hsnCode: "1006",
      gstRate: s.category === "Cooking Oil" || s.category === "Dairy & Staples" ? 5 : 0,
      wholesaleInr: Math.round(s.priceInr * 0.92),
      warehouseStock: 100,
      reservedQty: 0,
      villageIds: ["vil_ongole_01", "vil_ongole_02", "vil_ongole_03", "vil_kandukur_01"],
    })),
  );
  const [gigs, setGigs] = useState<ApiGig[]>([]);
  const [category, setCategory] = useState<string>("All");
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<Record<string, number>>(loadLocalCart);

  const loadFeed = useCallback(async (targetVillage: string) => {
    try {
      const [villagesRows, svcRes, gigsRows, skusRows] = await Promise.all([
        fetchCollectionWithFallback<Record<string, unknown>>(
          Col.Villages,
          [],
          async () => (await rustApi.getHierarchy()).villages || [],
          100,
        ),
        rustApi.checkVillageServiceability(targetVillage).catch(() => null),
        fetchCollectionWithFallback<ApiGig>(
          Col.Gigs,
          [],
          async () => (await rustApi.listGigs({ villageId: targetVillage })).gigs || [],
          50,
        ),
        fetchCollectionWithFallback<ApiSku>(
          Col.Products,
          [],
          async () => (await rustApi.pamphletFeed({ villageId: targetVillage })).skus || [],
          100,
        ),
      ]);
      if (villagesRows.length > 0) {
        setVillages(
          villagesRows.map((v) => ({
            id: String(v.id || v.villageId || ""),
            name: String(v.name || ""),
            pincode: String(v.pincode || ""),
          })),
        );
      }
      if (svcRes) {
        const firstMerch = svcRes.merchants?.[0];
        setServiceInfo({
          serviceable: Boolean(svcRes.serviceable),
          merchantName: String(firstMerch?.display_name || "Sri Lakshmi Kirana & PUDO"),
          merchantId: String(firstMerch?.user_id || "merch_sri_lakshmi"),
          homeDeliveryEnabled: Boolean(firstMerch?.home_delivery_enabled ?? true),
          homeDeliveryFee: Number(firstMerch?.home_delivery_fee ?? 20),
          message: svcRes.message,
        });
        localStorage.setItem(
          "lc_buyer_pudo",
          JSON.stringify({
            villageId: targetVillage,
            merchantId: String(firstMerch?.user_id || "merch_sri_lakshmi"),
            merchantName: String(firstMerch?.display_name || "Sri Lakshmi Kirana & PUDO"),
            homeDeliveryEnabled: Boolean(firstMerch?.home_delivery_enabled ?? true),
            homeDeliveryFee: Number(firstMerch?.home_delivery_fee ?? 20),
          }),
        );
      }
      if (gigsRows.length > 0) setGigs(gigsRows);
      if (skusRows.length > 0) setSkus(skusRows);
    } catch {
      // Fallback to seeded domain data cleanly
    }
  }, []);

  useEffect(() => {
    void loadFeed(villageId);
  }, [villageId, loadFeed]);

  const categories = ["All", "Grains & Pulses", "Cooking Oil", "Agri Inputs", "Dairy & Staples"];
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return skus.filter((s) => {
      if (category !== "All" && s.category !== category) return false;
      if (q && !s.name.toLowerCase().includes(q) && !s.category.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [skus, category, search]);

  const totalItems = Object.values(cart).reduce((a, b) => a + b, 0);
  const activeGig = gigs[0];

  function handleVillageChange(nextV: string) {
    setVillageId(nextV);
    localStorage.setItem("lc_buyer_village", nextV);
  }

  function updateQty(skuId: string, delta: number, name: string, maxStock: number) {
    setCart((prev) => {
      const current = prev[skuId] || 0;
      if (delta > 0 && current >= maxStock) {
        push(`Maximum available truck stock (${maxStock}) reached for ${name}.`, "error");
        return prev;
      }
      const next = { ...prev, [skuId]: Math.max(0, current + delta) };
      if (next[skuId] === 0) delete next[skuId];
      localStorage.setItem("lc_buyer_cart", JSON.stringify(next));
      return next;
    });
    if (delta > 0) push(`Added ${name} to cart`, "success");
  }

  const currentVillageName = villages.find((v) => v.id === villageId)?.name || "Maddipadu";

  return (
    <WorkspaceLayout
      title={t("truckFeed")}
      roleLabel="Buyer"
      navItems={BUYER_NAV}
      actions={
        <Link
          to="/cart"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] bg-[#007CB8] px-4 text-xs font-bold text-white whitespace-nowrap hover:bg-[#006396]"
        >
          <ShoppingCart size={16} />
          <span className="tabular-nums">{t("cart")} ({totalItems})</span>
        </Link>
      }
    >
      <div className="rounded-[12px] border border-[#BAE0F5] bg-white px-4 py-2.5 text-xs font-medium text-[#141A16] flex flex-wrap items-center justify-between gap-2">
        <span>Easy steps: <strong>1. Add items below</strong> &rarr; <strong>2. Open Cart</strong> &rarr; <strong>3. Collect with 6-digit code</strong></span>
        <Link to="/orders" className="font-bold text-[#007CB8] hover:underline">
          View My Orders &rarr;
        </Link>
      </div>

      <Card className={serviceInfo.serviceable ? "bg-[#EBF6FC]/60 border-[#BAE0F5]" : "bg-[#FEF3C7]/60 border-[#FDE68A]"}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Truck size={18} className="text-[#007CB8]" />
              <span className="text-sm font-bold text-[#141A16]">
                {activeGig ? activeGig.title : GIG_RUNS[0]!.routeName}
              </span>
              <Badge tone={activeGig?.status === "in_transit" || !activeGig ? "accent" : "info"}>
                {(activeGig?.status || "in_transit").replace(/_/g, " ")}
              </Badge>
            </div>
            <p className="text-xs text-[#526058]">
              {serviceInfo.serviceable ? (
                <>
                  Pickup Shop: <strong className="text-[#141A16]">{serviceInfo.merchantName}</strong>, {currentVillageName}
                  {" · "}Truck {activeGig?.vehicle_number || GIG_RUNS[0]!.vehicleNumber}
                  {serviceInfo.homeDeliveryEnabled && ` · Home Delivery ₹${serviceInfo.homeDeliveryFee}`}
                </>
              ) : (
                <span className="font-semibold text-[#92400E]">{serviceInfo.message}</span>
              )}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="buyer-village" className="text-xs font-semibold text-[#526058]">
              {t("village")}:
            </label>
            <select
              id="buyer-village"
              value={villageId}
              onChange={(e) => handleVillageChange(e.target.value)}
              className="min-h-[38px] rounded-[8px] border border-[#BAE0F5] bg-white px-2.5 text-xs font-semibold text-[#141A16]"
            >
              {villages.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.pincode})
                </option>
              ))}
            </select>
          </div>
        </div>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`min-h-[36px] rounded-full border px-3.5 text-xs font-semibold transition-colors ${
                category === cat
                  ? "border-[#007CB8] bg-[#007CB8] text-white"
                  : "border-[#E2E6E1] bg-white text-[#526058] hover:text-[#141A16]"
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
        <div className="w-full sm:w-64">
          <Input
            placeholder="Search rice, oil, seeds..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filtered.map((sku) => {
          const qty = cart[sku.skuId] || 0;
          const savings = Math.max(0, sku.mrpInr - sku.priceInr);
          return (
            <Card key={sku.skuId} className="flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Badge tone="neutral">{sku.category}</Badge>
                  <span className="text-xs font-semibold text-[#007CB8] tabular-nums">
                    {sku.availableQty} on truck
                  </span>
                </div>
                <h2 className="text-base font-bold text-[#141A16]">{sku.name}</h2>
                <div className="flex items-baseline gap-2">
                  <span className="text-xl font-bold text-[#141A16] tabular-nums">
                    {formatMoney(sku.priceInr)}
                  </span>
                  <span className="text-xs text-[#6E7C74] line-through tabular-nums">
                    {formatMoney(sku.mrpInr)}
                  </span>
                  <span className="text-xs text-[#526058]">/ {sku.unit}</span>
                </div>
                <div className="text-[11px] text-[#526058] tabular-nums">
                  HSN {sku.hsnCode} · GST {sku.gstRate}% incl. · Save {formatMoney(savings)}
                </div>
              </div>

              {qty === 0 ? (
                <Button
                  disabled={!serviceInfo.serviceable || sku.availableQty <= 0}
                  onClick={() => updateQty(sku.skuId, 1, sku.name, sku.availableQty)}
                  className="w-full"
                >
                  <Plus size={16} />
                  {sku.availableQty <= 0 ? "Out of truck stock" : t("addToOrder")}
                </Button>
              ) : (
                <div className="flex items-center justify-between rounded-[8px] border border-[#007CB8] bg-[#EBF6FC] px-2 py-1">
                  <button
                    type="button"
                    aria-label={`Decrease ${sku.name}`}
                    onClick={() => updateQty(sku.skuId, -1, sku.name, sku.availableQty)}
                    className="flex h-9 w-9 items-center justify-center rounded-[6px] text-[#007CB8] hover:bg-white"
                  >
                    <Minus size={16} />
                  </button>
                  <span className="text-sm font-bold text-[#007CB8] tabular-nums">{qty}</span>
                  <button
                    type="button"
                    aria-label={`Increase ${sku.name}`}
                    onClick={() => updateQty(sku.skuId, 1, sku.name, sku.availableQty)}
                    className="flex h-9 w-9 items-center justify-center rounded-[6px] text-[#007CB8] hover:bg-white"
                  >
                    <Plus size={16} />
                  </button>
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </WorkspaceLayout>
  );
}

export function BuyerCartPage() {
  const { profile } = useSession();
  const { t } = useI18n();
  const nav = useNavigate();
  const { push } = useToast();

  const [cart, setCart] = useState<Record<string, number>>(loadLocalCart);
  const [skus, setSkus] = useState<ApiSku[]>(
    PAMPHLET_SKUS.map((s) => ({
      ...s,
      supplierId: "sup_ongole_01",
      hsnCode: "1006",
      gstRate: s.category === "Cooking Oil" || s.category === "Dairy & Staples" ? 5 : 0,
      wholesaleInr: Math.round(s.priceInr * 0.92),
      warehouseStock: 100,
      reservedQty: 0,
      villageIds: ["vil_ongole_01", "vil_ongole_02"],
    })),
  );
  const [fulfillmentMode, setFulfillmentMode] = useState<"merchant_pickup" | "merchant_home_delivery">("merchant_pickup");
  const [paymentMode, setPaymentMode] = useState<"online" | "cash_on_pickup">("online");
  const [placing, setPlacing] = useState(false);
  const [orderError, setOrderError] = useState<FormattedError | null>(null);
  const [upiModal, setUpiModal] = useState<{ orderId: string; intentId: string; upiLink: string; amount: number } | null>(null);

  const pudo = (() => {
    try {
      return JSON.parse(localStorage.getItem("lc_buyer_pudo") || "{}") as {
        villageId?: string;
        merchantId?: string;
        merchantName?: string;
        homeDeliveryEnabled?: boolean;
        homeDeliveryFee?: number;
      };
    } catch {
      return {};
    }
  })();

  useEffect(() => {
    void rustApi.listProducts().then((res) => {
      if (res.products?.length) setSkus(res.products);
    }).catch(() => {});
  }, []);

  const lines = skus
    .filter((s) => (cart[s.skuId] || 0) > 0)
    .map((s) => {
      const qty = cart[s.skuId] || 0;
      const lineTotal = s.priceInr * qty;
      const taxable = lineTotal / (1 + (s.gstRate || 0) / 100);
      return { ...s, qty, subtotal: lineTotal, gstAmount: lineTotal - taxable };
    });

  const goodsTotal = lines.reduce((sum, l) => sum + l.subtotal, 0);
  const gstTotal = Math.round(lines.reduce((sum, l) => sum + l.gstAmount, 0) * 100) / 100;
  const deliveryFee = fulfillmentMode === "merchant_home_delivery" ? (pudo.homeDeliveryFee ?? 20) : 0;
  const totalInr = goodsTotal + deliveryFee;

  async function placeOrder() {
    if (lines.length === 0) return;
    setPlacing(true);
    setOrderError(null);
    const idempotencyKey = newIdempotencyKey();

    try {
      const res = await rustApi.createOrder(
        {
          buyerId: profile?.id || "usr_8977848501",
          buyerName: profile?.name || "Kalyan Chakravarthy",
          merchantId: pudo.merchantId || "merch_sri_lakshmi",
          merchantName: pudo.merchantName || "Sri Lakshmi Kirana & PUDO",
          villageId: pudo.villageId || "vil_ongole_01",
          gigId: lines[0]?.gigId || GIG_RUNS[0]!.id,
          fulfillmentMode,
          deliveryFee,
          paymentMode,
          totalInr,
          items: lines.map((l) => ({
            skuId: l.skuId,
            name: l.name,
            qty: l.qty,
            unitPrice: l.priceInr,
            hsnCode: l.hsnCode,
            gstRate: l.gstRate,
          })),
        },
        idempotencyKey,
      );

      localStorage.removeItem("lc_buyer_cart");
      setCart({});

      if (paymentMode === "online" && res.paymentIntent?.intentId) {
        setUpiModal({
          orderId: res.orderId,
          intentId: String(res.paymentIntent.intentId),
          upiLink: String(res.paymentIntent.upiLink || ""),
          amount: totalInr,
        });
        push(`Order ${res.orderId} created — complete UPI QR escrow capture.`, "info");
      } else {
        push(`Order ${res.orderId} placed! Pickup code: ${res.handoverOtp}`, "success");
        nav(`/orders/${res.orderId}`);
      }
    } catch (err) {
      const formatted = formatAppError(err, "Order placement");
      setOrderError(formatted);
      push(formatted.message, "error");
    } finally {
      setPlacing(false);
    }
  }

  async function confirmUpiCapture() {
    if (!upiModal) return;
    try {
      await rustApi.capturePaymentIntent(upiModal.intentId, { rrn: `RRN${Date.now()}` });
      push(`UPI Escrow locked for ${upiModal.orderId}!`, "success");
      const target = upiModal.orderId;
      setUpiModal(null);
      nav(`/orders/${target}`);
    } catch (err) {
      push(formatAppError(err, "UPI Capture").message, "error");
    }
  }

  return (
    <WorkspaceLayout title={t("reviewCheckout")} roleLabel="Buyer" navItems={BUYER_NAV}>
      {orderError && (
        <ErrorBanner
          title={orderError.title}
          code={orderError.code}
          message={orderError.message}
          hint={orderError.hint}
          onRetry={() => void placeOrder()}
          onDismiss={() => setOrderError(null)}
        />
      )}

      {upiModal ? (
        <Card className="max-w-lg mx-auto space-y-4 border-[#BAE0F5]">
          <div className="flex items-center justify-between">
            <Badge tone="accent">UC-05 · Dynamic UPI QR Intent</Badge>
            <span className="text-xs font-mono text-[#526058]">{upiModal.intentId}</span>
          </div>
          <div className="flex items-center gap-4 rounded-[10px] border border-[#E2E6E1] bg-[#F7F8F6] p-4">
            <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-[8px] border border-[#CBD2C9] bg-white text-[#007CB8]">
              <QrCode size={52} />
            </div>
            <div className="space-y-1 min-w-0">
              <div className="text-sm font-bold text-[#141A16]">
                Pay {formatMoney(upiModal.amount)} into Escrow
              </div>
              <p className="text-xs text-[#526058]">Order {upiModal.orderId} · Logikchain Nodal Escrow</p>
              <p className="text-[11px] font-mono text-[#526058] truncate">{upiModal.upiLink}</p>
            </div>
          </div>
          <div className="flex gap-2">
            <Button className="flex-1" onClick={() => void confirmUpiCapture()}>
              <CheckCircle size={16} />
              Simulate UPI App Payment &amp; Lock Escrow
            </Button>
            <Button variant="secondary" onClick={() => nav(`/orders/${upiModal.orderId}`)}>
              Pay later
            </Button>
          </div>
        </Card>
      ) : lines.length === 0 ? (
        <EmptyState
          icon={<ShoppingCart size={24} />}
          title="Your cart is empty"
          description="Select staples or agri-inputs from the active village truck pamphlet to place a pickup or home-delivery order."
          action={
            <Link
              to="/home"
              className="inline-flex min-h-[42px] items-center rounded-[8px] bg-[#007CB8] px-4 text-sm font-semibold text-white"
            >
              Browse truck feed
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <Card className="lg:col-span-7 divide-y divide-[#E2E6E1]" padding="p-0">
            {lines.map((l) => (
              <div key={l.skuId} className="p-4 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-bold text-[#141A16]">{l.name}</div>
                  <div className="text-xs text-[#526058] tabular-nums">
                    {l.qty} &times; {formatMoney(l.priceInr)} · HSN {l.hsnCode} ({l.gstRate}% GST)
                  </div>
                </div>
                <div className="text-sm font-bold text-[#141A16] tabular-nums">
                  {formatMoney(l.subtotal)}
                </div>
              </div>
            ))}
          </Card>

          <Card className="lg:col-span-5 space-y-5">
            <div className="space-y-2">
              <h2 className="text-base font-bold text-[#141A16]">Fulfillment &amp; Payment</h2>
              <div className="flex items-center gap-2 text-xs text-[#526058]">
                <MapPin size={15} className="text-[#007CB8]" />
                <span>{pudo.merchantName || "Sri Lakshmi Kirana & PUDO"}</span>
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-semibold text-[#141A16]">Delivery choice (US-02.01.01)</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setFulfillmentMode("merchant_pickup")}
                  className={`min-h-[46px] rounded-[8px] border px-3 py-2 text-left text-xs font-semibold transition-colors ${
                    fulfillmentMode === "merchant_pickup"
                      ? "border-[#007CB8] bg-[#EBF6FC] text-[#007CB8]"
                      : "border-[#CBD2C9] bg-white text-[#526058]"
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <Storefront size={14} />
                    <span>PUDO Pickup</span>
                  </div>
                  <div className="text-[11px] font-normal mt-0.5">Free at Kirana shop</div>
                </button>
                <button
                  type="button"
                  disabled={pudo.homeDeliveryEnabled === false}
                  onClick={() => setFulfillmentMode("merchant_home_delivery")}
                  className={`min-h-[46px] rounded-[8px] border px-3 py-2 text-left text-xs font-semibold transition-colors ${
                    fulfillmentMode === "merchant_home_delivery"
                      ? "border-[#007CB8] bg-[#EBF6FC] text-[#007CB8]"
                      : "border-[#CBD2C9] bg-white text-[#526058]"
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <House size={14} />
                    <span>Home Delivery</span>
                  </div>
                  <div className="text-[11px] font-normal mt-0.5">+{formatMoney(pudo.homeDeliveryFee ?? 20)}</div>
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-semibold text-[#141A16]">Payment method</label>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: "online", label: "UPI Escrow" },
                    { id: "cash_on_pickup", label: "Cash on Pickup" },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setPaymentMode(m.id)}
                    className={`min-h-[42px] rounded-[8px] border px-3 text-xs font-semibold transition-colors ${
                      paymentMode === m.id
                        ? "border-[#007CB8] bg-[#EBF6FC] text-[#007CB8]"
                        : "border-[#CBD2C9] bg-white text-[#526058]"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="border-t border-[#E2E6E1] pt-3 space-y-1.5 text-xs text-[#526058]">
              <div className="flex justify-between tabular-nums">
                <span>Items subtotal (incl. {formatMoney(gstTotal, "₹", { invoice: true })} GST)</span>
                <span>{formatMoney(goodsTotal)}</span>
              </div>
              <div className="flex justify-between tabular-nums">
                <span>Village delivery fee</span>
                <span>{deliveryFee > 0 ? formatMoney(deliveryFee) : "Free"}</span>
              </div>
              <div className="flex justify-between text-base font-bold text-[#141A16] pt-1.5 border-t border-[#E2E6E1] tabular-nums">
                <span>Total payable</span>
                <span>{formatMoney(totalInr)}</span>
              </div>
            </div>

            <Button size="lg" className="w-full" onClick={() => void placeOrder()} loading={placing}>
              <CheckCircle size={18} />
              {placing ? "Placing order..." : t("confirmOrder")}
            </Button>
          </Card>
        </div>
      )}
    </WorkspaceLayout>
  );
}

export function BuyerOrdersPage() {
  const { t } = useI18n();
  const [orders, setOrders] = useState<ApiOrder[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void rustApi
      .listOrders()
      .then((res) => {
        setOrders(res.orders || []);
      })
      .catch(() => {
        setOrders(
          SAMPLE_ORDERS.map((o) => ({
            order_id: o.id,
            buyer_id: "usr_8977848501",
            buyer_name: o.buyerName,
            merchant_id: "merch_sri_lakshmi",
            merchant_name: o.merchantName,
            village_name: o.villageName,
            gig_id: o.gigId,
            status: o.status,
            payment_type: o.paymentMode,
            escrow_status: o.escrowStatus,
            total_amount: o.totalInr,
            items: [{ skuId: "sku_sample", name: o.itemsSummary, qty: 1, unitPrice: o.totalInr }],
            handover_otp: o.pickupCode,
            created_at: o.createdAt,
          })),
        );
      })
      .finally(() => setLoading(false));
  }, []);

  return (
    <WorkspaceLayout title={t("myOrders")} roleLabel="Buyer" navItems={BUYER_NAV}>
      {loading ? (
        <div className="text-sm text-[#526058]">Loading orders from Orders Service (:4002)...</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {orders.map((o) => (
            <Card key={o.order_id} className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[#526058] tabular-nums">{o.order_id}</div>
                  <h2 className="text-base font-bold text-[#141A16]">{o.merchant_name || "Sri Lakshmi Kirana & PUDO"}</h2>
                </div>
                <Badge
                  tone={
                    o.status.toLowerCase() === "delivered" || o.status === "ready_for_pickup"
                      ? "accent"
                      : o.status.toLowerCase() === "cancelled" || o.status.toLowerCase() === "rto_initiated"
                        ? "danger"
                        : "info"
                  }
                >
                  {o.status.replace(/_/g, " ")}
                </Badge>
              </div>
              <p className="text-xs text-[#526058]">
                {o.items.map((i) => `${i.name || i.skuId} × ${i.qty}`).join(", ")}
              </p>
              <div className="flex items-center justify-between text-xs text-[#526058]">
                <span>{o.fulfillment_mode === "merchant_home_delivery" ? "Home Delivery" : "PUDO Pickup"}</span>
                <span>{o.payment_type === "online" ? "UPI Escrow" : "Cash on Pickup"}</span>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-[#E2E6E1]">
                <span className="text-sm font-bold text-[#141A16] tabular-nums">
                  {formatMoney(o.total_amount)}
                </span>
                <Link
                  to={`/orders/${o.order_id}`}
                  className="text-xs font-semibold text-[#007CB8] hover:underline"
                >
                  Track, invoice &amp; pickup code &rarr;
                </Link>
              </div>
            </Card>
          ))}
        </div>
      )}
    </WorkspaceLayout>
  );
}

export function BuyerOrderDetailPage() {
  const { orderId } = useParams();
  const { push } = useToast();
  const [order, setOrder] = useState<ApiOrder | null>(null);
  const [returns, setReturns] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [issueReason, setIssueReason] = useState("");
  const [refundReq, setRefundReq] = useState("");

  const loadOrder = useCallback(async () => {
    if (!orderId) return;
    setLoading(true);
    try {
      const res = await rustApi.getOrder(orderId);
      setOrder(res.order);
      setReturns(res.returns || []);
    } catch {
      const fallback = SAMPLE_ORDERS.find((o) => o.id === orderId);
      if (fallback) {
        setOrder({
          order_id: fallback.id,
          buyer_id: "usr_8977848501",
          buyer_name: fallback.buyerName,
          merchant_id: "merch_sri_lakshmi",
          merchant_name: fallback.merchantName,
          village_name: fallback.villageName,
          gig_id: fallback.gigId,
          status: fallback.status,
          payment_type: fallback.paymentMode,
          escrow_status: fallback.escrowStatus,
          total_amount: fallback.totalInr,
          items: [{ skuId: "sku_sample", name: fallback.itemsSummary, qty: 1, unitPrice: fallback.totalInr }],
          handover_otp: fallback.pickupCode,
          invoice_number: `INV-${fallback.id.slice(-4)}`,
          created_at: fallback.createdAt,
        });
      }
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    void loadOrder();
  }, [loadOrder]);

  if (loading) {
    return (
      <WorkspaceLayout title="Loading Order..." roleLabel="Buyer" navItems={BUYER_NAV}>
        <Card>Loading order details from Orders Service (:4002)...</Card>
      </WorkspaceLayout>
    );
  }

  if (!order) {
    return (
      <WorkspaceLayout title="Order Not Found" roleLabel="Buyer" navItems={BUYER_NAV}>
        <ErrorBanner
          title="Order not found"
          code="ORDER_NOT_FOUND"
          message={`No order matching ID "${orderId ?? ""}" exists in your account.`}
          hint="Return to My Orders to view your active orders."
        />
        <Link
          to="/orders"
          className="inline-flex min-h-[40px] items-center rounded-[8px] bg-[#007CB8] px-4 text-sm font-semibold text-white"
        >
          Back to orders
        </Link>
      </WorkspaceLayout>
    );
  }

  const normalizedStatus = order.status.toLowerCase();
  const isTerminal = normalizedStatus === "delivered" || normalizedStatus === "cancelled" || normalizedStatus === "rto_initiated";
  const canPayOnline = !isTerminal && (order.payment_type === "cash_on_pickup" || order.payment_type === "cod");

  async function handlePayOnlineNow() {
    if (!order) return;
    setBusy(true);
    try {
      await rustApi.payOrderOnline(order.order_id);
      await loadOrder();
      push("Switched CoD order to UPI Escrow! No cash needed at pickup.", "success");
    } catch (err) {
      push(formatAppError(err, "Pay online").message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleCancel() {
    if (!order) return;
    setBusy(true);
    try {
      const res = await rustApi.cancelOrder(order.order_id, { reason: "Cancelled by buyer in PWA" });
      await loadOrder();
      push(
        res.creditNoteNumber
          ? `Order cancelled & refunded (${res.creditNoteNumber}). Stock restored.`
          : "Order cancelled and truck stock restored.",
        "success",
      );
    } catch (err) {
      push(formatAppError(err, "Cancel order").message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleReportIssue(e: FormEvent) {
    e.preventDefault();
    if (!order || !issueReason.trim()) return;
    setBusy(true);
    try {
      const amount = Number(refundReq) || order.total_amount;
      await Promise.all([
        rustApi.initiateReturn(order.order_id, {
          reason: issueReason.trim(),
          lineItems: order.items.slice(0, 1),
          refundAmount: amount,
        }),
        rustApi.createDispute({
          orderId: order.order_id,
          transactionId: order.payment_intent_id || order.order_id,
          userId: order.buyer_id,
          amount,
          reason: issueReason.trim(),
        }),
      ]);
      setIssueReason("");
      setRefundReq("");
      await loadOrder();
      push("Return & 24-hour SLA dispute logged with Governance Service (:4011).", "success");
    } catch (err) {
      push(formatAppError(err, "Raise return/dispute").message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <WorkspaceLayout title={`Order ${order.order_id}`} roleLabel="Buyer" navItems={BUYER_NAV}>
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <StatTile label="Total Amount" value={formatMoney(order.total_amount)} meta={order.payment_type.replace(/_/g, " ")} />
        <StatTile label="Status" value={order.status.replace(/_/g, " ")} meta={order.fulfillment_mode === "merchant_home_delivery" ? "Home delivery" : "PUDO pickup"} />
        <StatTile label="Escrow State" value={(order.escrow_status || "pending").replace(/_/g, " ")} meta="Payments Service (:4005)" />
        <StatTile label="Pickup Code" value={formatPickupCode(order.handover_otp || "482915")} meta="Show at PUDO counter" icon={<Key size={18} />} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#141A16]">Tax Invoice &amp; Items ({order.invoice_number || "INV-2026"})</h2>
            {order.credit_note_number && <Badge tone="warning">Credit Note: {order.credit_note_number}</Badge>}
          </div>

          <div className="divide-y divide-[#E2E6E1] border-y border-[#E2E6E1]">
            {order.items.map((item, idx) => (
              <div key={`${item.skuId}-${idx}`} className="py-2.5 flex items-center justify-between text-sm">
                <div>
                  <div className="font-semibold text-[#141A16]">{item.name || item.skuId}</div>
                  <div className="text-xs text-[#526058]">
                    Qty {item.qty} &times; {formatMoney(item.unitPrice)} · HSN {item.hsnCode || "1006"} · GST {item.gstRate ?? 0}%
                  </div>
                </div>
                <span className="font-bold tabular-nums">{formatMoney(item.qty * item.unitPrice)}</span>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-3 text-xs text-[#526058] tabular-nums">
            <div>Taxable: <strong className="text-[#141A16]">{formatMoney(order.sub_total ?? order.total_amount)}</strong></div>
            <div>CGST: <strong className="text-[#141A16]">{formatMoney(order.cgst_amount ?? 0, "₹", { invoice: true })}</strong></div>
            <div>SGST: <strong className="text-[#141A16]">{formatMoney(order.sgst_amount ?? 0, "₹", { invoice: true })}</strong></div>
          </div>

          <div className="text-xs text-[#526058]">
            Gig Run: <span className="font-mono text-[#141A16]">{order.gig_id}</span> · PUDO: {order.merchant_name} ({order.village_name || "Maddipadu"})
          </div>

          <div className="flex flex-wrap gap-2 pt-2">
            {canPayOnline && (
              <Button loading={busy} onClick={() => void handlePayOnlineNow()}>
                <QrCode size={16} />
                Pay Online via UPI Now (Convert CoD)
              </Button>
            )}
            {!isTerminal && (
              <Button variant="danger" loading={busy} onClick={() => void handleCancel()}>
                <XCircle size={16} />
                Cancel Order
              </Button>
            )}
          </div>
        </Card>

        <Card className="lg:col-span-5 space-y-4">
          <div className="flex items-center gap-2 text-[#B45309]">
            <WarningCircle size={18} />
            <h2 className="text-sm font-bold text-[#141A16]">Doorstep Return or 24h Dispute (UC-07 / UC-16)</h2>
          </div>
          <form onSubmit={handleReportIssue} className="space-y-3">
            <Input
              label="Issue or damaged item reason"
              placeholder="e.g. Damaged 5 kg Toor Dal pouch at PUDO"
              value={issueReason}
              onChange={(e) => setIssueReason(e.target.value)}
            />
            <Input
              label="Refund amount (₹)"
              type="number"
              placeholder={String(order.total_amount)}
              value={refundReq}
              onChange={(e) => setRefundReq(e.target.value)}
            />
            <Button type="submit" variant="secondary" size="sm" loading={busy}>
              Submit return &amp; dispute
            </Button>
          </form>

          {returns.length > 0 && (
            <div className="border-t border-[#E2E6E1] pt-3 space-y-2">
              <div className="text-xs font-semibold text-[#526058]">Recorded Returns</div>
              {returns.map((r) => (
                <div key={String(r.return_id)} className="rounded-[8px] bg-[#F7F8F6] p-2.5 text-xs flex justify-between">
                  <span>{String(r.reason)}</span>
                  <Badge tone="warning">{String(r.status)}</Badge>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </WorkspaceLayout>
  );
}
