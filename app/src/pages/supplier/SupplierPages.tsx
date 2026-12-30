import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { deleteDoc, doc } from "firebase/firestore";
import {
  ChartBar,
  Truck,
  ClipboardText,
  CurrencyInr,
  Plus,
  Trash,
  CheckCircle,
  ShieldCheck,
  ArrowRight,
  WarningCircle,
  Users,
  Package,
  MapTrifold,
  CalendarBlank,
} from "@phosphor-icons/react";
import { WorkspaceLayout, type NavItem } from "@/ui/Layout";
import { Badge, Button, Card, ErrorBanner, Input, Modal, Select, StatTile } from "@/ui/primitives";
import { WorkingDaysSchedulePanel } from "@/shared/ScheduleManager";
import { formatMoney } from "@/format";
import { useToast } from "@/state/toast";
import { useSession } from "@/state/session";
import { rustApi, type ApiGig, type ApiSku } from "@/api/microservices";
import { formatAppError, type FormattedError } from "@/api/errors";
import { getDb } from "@/firebase/app";
import { Col } from "@/data/collections";
import { fetchCollectionWithFallback, queryDocuments, where } from "@/data/firestore";
import { resolveDriverDisplayName, UnifiedGigCard } from "./GigDepartureComposer";
import { GigScheduleWizard } from "./GigScheduleWizard";
import { PamphletCreatorCard, UnifiedPamphletCard } from "./PamphletCard";
import { InventoryCreatorCard, UnifiedInventoryCard, type InventoryFormValues } from "./InventoryCard";
import { RouteMapPreview, type StopOriginMetric } from "./RouteMapPreview";

function normalizeSku(raw: Record<string, unknown>): ApiSku {
  const skuId = String(raw.skuId ?? raw.sku_id ?? raw.id ?? "");
  const supplierId = String(raw.supplierId ?? raw.supplier_id ?? "");
  const priceInr = Number(raw.priceInr ?? raw.price_inr ?? raw.retailInr ?? raw.retail_inr ?? 0);
  const warehouseStock = Number(raw.warehouseStock ?? raw.warehouse_stock ?? raw.availableQty ?? raw.available_qty ?? 0);
  const availableQty = Number(raw.availableQty ?? raw.available_qty ?? warehouseStock);
  let villageIds: string[] = [];
  const rawVillages = raw.villageIds ?? raw.village_ids;
  if (Array.isArray(rawVillages)) {
    villageIds = rawVillages.map(String);
  } else if (typeof rawVillages === "string" && rawVillages.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(rawVillages);
      if (Array.isArray(parsed)) villageIds = parsed.map(String);
    } catch {
      // ignore malformed JSON
    }
  }
  return {
    ...raw,
    skuId,
    supplierId,
    name: String(raw.name ?? skuId),
    category: String(raw.category ?? "Grains & Pulses"),
    unit: String(raw.unit ?? "unit"),
    hsnCode: String(raw.hsnCode ?? raw.hsn_code ?? ""),
    gstRate: Number(raw.gstRate ?? raw.gst_rate ?? 0),
    mrpInr: Number(raw.mrpInr ?? raw.mrp_inr ?? priceInr),
    priceInr,
    wholesaleInr: Number(raw.wholesaleInr ?? raw.wholesale_inr ?? Math.round(priceInr * 0.92)),
    warehouseStock,
    availableQty,
    reservedQty: Number(raw.reservedQty ?? raw.reserved_qty ?? 0),
    gigId: String(raw.gigId ?? raw.gig_id ?? ""),
    villageIds,
    imageUrl: raw.imageUrl ? String(raw.imageUrl) : raw.image_url ? String(raw.image_url) : undefined,
  } as ApiSku;
}

function matchesSupplierOwner(row: Record<string, unknown> | ApiGig, supplierId: string): boolean {
  if (!supplierId) return false;
  const r = row as Record<string, unknown>;
  const owner = String(r.supplierId ?? r.supplier_id ?? "").trim();
  return owner === supplierId;
}

export async function fetchSupplierProducts(supplierId: string): Promise<ApiSku[]> {
  if (!supplierId) return [];
  const bySku = new Map<string, ApiSku>();
  const [camelRes, snakeRes, apiRes] = await Promise.all([
    queryDocuments<Record<string, unknown>>(Col.Products, [where("supplierId", "==", supplierId)], 200).catch(() => ({ rows: [] })),
    queryDocuments<Record<string, unknown>>(Col.Products, [where("supplier_id", "==", supplierId)], 200).catch(() => ({ rows: [] })),
    rustApi.listProducts({ supplierId }).catch(() => ({ products: [] as ApiSku[] })),
  ]);
  for (const row of [...camelRes.rows, ...snakeRes.rows, ...(apiRes.products || []) as unknown as Record<string, unknown>[]]) {
    if (!matchesSupplierOwner(row, supplierId)) continue;
    const sku = normalizeSku(row);
    if (sku.skuId) bySku.set(sku.skuId, sku);
  }
  return Array.from(bySku.values());
}

export const SUPPLIER_NAV: NavItem[] = [
  { to: "/dashboard", label: "Dashboard", icon: <ChartBar size={18} />, end: true },
  { to: "/inventory", label: "Inventory", icon: <Package size={18} /> },
  { to: "/pamphlets", label: "Pamphlets", icon: <ClipboardText size={18} /> },
  { to: "/gigs", label: "Gigs", icon: <Truck size={18} /> },
  { to: "/routes", label: "Routes", icon: <MapTrifold size={18} /> },
  { to: "/partners", label: "Drivers & Merchants", icon: <Users size={18} /> },
  { to: "/schedule", label: "Working Days", icon: <CalendarBlank size={18} /> },
  { to: "/finance", label: "Finance & Credit", icon: <CurrencyInr size={18} /> },
  { to: "/company-profile", label: "Company Profile", icon: <Users size={18} /> },
];

export interface EmbeddedSupplierProps {
  embedded?: boolean;
  supplierId?: string;
}

function useActiveSupplierId(overrideSupplierId?: string): { supplierId: string; isSupportProxy: boolean; exitProxy: () => void } {
  const { profile, role } = useSession();
  const nav = useNavigate();
  const isSupport = role === "support";
  // Never let a supplier session inherit a leftover Support proxy context from localStorage.
  const proxyId = isSupport
    ? overrideSupplierId ||
      (typeof localStorage !== "undefined" ? localStorage.getItem("lc_support_supplier_context") : null)
    : null;
  const isSupportProxy = isSupport && Boolean(proxyId);
  const supplierId = isSupportProxy ? (proxyId as string) : profile?.supplierId || profile?.id || "";
  const exitProxy = () => {
    localStorage.removeItem("lc_support_supplier_context");
    nav("/users");
  };
  return { supplierId, isSupportProxy, exitProxy };
}

function SupplierViewFrame({
  embedded,
  title,
  children,
}: {
  embedded?: boolean;
  title: string;
  children: ReactNode;
}) {
  if (embedded) return <div className="space-y-4">{children}</div>;
  return (
    <WorkspaceLayout title={title} roleLabel="Supplier" navItems={SUPPLIER_NAV}>
      <SupportProxyBanner />
      {children}
    </WorkspaceLayout>
  );
}

function SupportProxyBanner() {
  const { supplierId, isSupportProxy, exitProxy } = useActiveSupplierId();
  const { profile } = useSession();
  const isPendingSupplier = !isSupportProxy && profile?.role === "supplier" && profile?.status === "pending";
  return (
    <>
      {isPendingSupplier && (
        <div className="rounded-[12px] border border-[#FCD34D] bg-[#FFFBEB] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#92400E]">
          <div>
            <strong>Pending Approval:</strong> Your Supplier account is under Support review. You can preview the portal and draft <strong>Inventory</strong> and <strong>Routes</strong>, while active <strong>Gig</strong> publishing, dispatch, and payouts stay blocked until approved.
          </div>
          <a href="tel:+918001234567" className="font-bold underline shrink-0">
            Call Support: 1800-123-4567
          </a>
        </div>
      )}
      {isSupportProxy && (
        <div className="rounded-[12px] border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#1E3A8A]">
          <div>
            <strong>Support-as-Supplier Mode:</strong> Viewing &amp; managing{" "}
            <span className="font-mono font-bold">{supplierId}</span>. Financial payout mutations remain blocked.
          </div>
          <Button size="sm" variant="secondary" onClick={exitProxy}>
            Exit Supplier Account
          </Button>
        </div>
      )}
    </>
  );
}

export function SupplierDashboardPage({ embedded, supplierId: overrideSupplierId }: EmbeddedSupplierProps = {}) {
  const { push } = useToast();
  const { supplierId } = useActiveSupplierId(overrideSupplierId);
  const [gigs, setGigs] = useState<ApiGig[]>([]);
  const [skuCount, setSkuCount] = useState(6);
  const [lowStockCount, setLowStockCount] = useState(0);
  const [pendingCreditReqs, setPendingCreditReqs] = useState(1);
  const [report, setReport] = useState<Record<string, number>>({});
  const [activePlanId, setActivePlanId] = useState("plan_growth_supplier");
  const [availablePlans, setAvailablePlans] = useState<Array<Record<string, unknown>>>([]);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [requestingPlanId, setRequestingPlanId] = useState<string | null>(null);
  const [grants, setGrants] = useState<Array<Record<string, unknown>>>([]);

  const loadAll = useCallback(async () => {
    if (!supplierId) return;
    try {
      const [gigsRows, productsRows, cRes, dboardRes, eRes, dRes] = await Promise.all([
        fetchCollectionWithFallback<ApiGig>(
          Col.Gigs,
          [where("supplierId", "==", supplierId)],
          async () => (await rustApi.listGigs({ supplierId })).gigs || [],
          50,
        ),
        fetchSupplierProducts(supplierId),
        rustApi.listCreditProfiles().catch(() => ({ increaseRequests: [] as Record<string, unknown>[] })),
        rustApi.getSupplierDashboard(supplierId).catch(() => null),
        rustApi.getEntitlements().catch(() => ({ subscription: null as Record<string, unknown> | null })),
        rustApi.getDelegatedAccess(supplierId).catch(() => ({ grants: [] as Record<string, unknown>[] })),
      ]);
      setGigs(gigsRows.filter((g) => matchesSupplierOwner(g, supplierId)));
      setSkuCount(productsRows.length);
      setLowStockCount(productsRows.filter((p) => Number(p.availableQty ?? p.warehouseStock ?? 0) <= 5).length);
      setPendingCreditReqs((cRes.increaseRequests || []).filter((r) => r.status === "pending").length);
      if (dboardRes?.summary) {
        setReport(dboardRes.summary);
      } else {
        const fRes = await rustApi.getFinancialReport().catch(() => ({ summary: {} as Record<string, number> }));
        setReport(fRes.summary || {});
      }
      if (dboardRes?.activeSubscription?.planId) {
        setActivePlanId(String(dboardRes.activeSubscription.planId));
      } else if (eRes.subscription?.plan_id) {
        setActivePlanId(String(eRes.subscription.plan_id));
      }
      setGrants(dRes.grants || []);
    } catch {
      // safe fallback
    }
  }, [supplierId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function openUpgradeBrowser() {
    setUpgradeOpen(true);
    try {
      const res = await rustApi.listSupplierPlans();
      if (res.plans?.length) setAvailablePlans(res.plans);
    } catch {
      // fallback to SUBSCRIPTION_PLANS in UI
    }
  }

  async function requestUpgrade(targetPlanId: string) {
    setRequestingPlanId(targetPlanId);
    try {
      await rustApi.requestSubscriptionUpgrade({
        currentPlanId: activePlanId,
        targetPlanId,
        reason: `Upgrade requested from ${activePlanId} to ${targetPlanId}`,
      });
      push(`Upgrade request submitted for ${targetPlanId}. Support/billing will activate once reviewed.`, "success");
      setUpgradeOpen(false);
    } catch (err) {
      push(formatAppError(err, "Upgrade request").message, "error");
    } finally {
      setRequestingPlanId(null);
    }
  }

  async function toggleDelegatedSupport() {
    const activeGrant = grants.find((g) => g.status === "active");
    try {
      if (activeGrant) {
        await rustApi.revokeDelegatedAccess(supplierId);
        push("Revoked delegated Support Ops access.", "info");
      } else {
        await rustApi.grantDelegatedAccess(supplierId, { durationHours: 8 });
        push("Granted 8-hour delegated Support access (FEAT-01.05).", "success");
      }
      await loadAll();
    } catch (err) {
      push(formatAppError(err, "Delegated support").message, "error");
    }
  }

  const activeGrant = grants.find((g) => g.status === "active");
  const activePlan = availablePlans.find((p) => p.planId === activePlanId) || availablePlans[0];
  const catalogPlans = availablePlans;

  return (
    <SupplierViewFrame embedded={embedded} title="Supplier Network Overview">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatTile label="Active Gigs" value={gigs.length} meta={`${gigs.length} scheduled/active`} icon={<Truck size={18} />} />
        <StatTile label="Pamphlet SKUs" value={skuCount} meta={`${lowStockCount} low stock`} icon={<ClipboardText size={18} />} />
        <StatTile label="Escrow Reserve" value={formatMoney(report.escrowReserveInr ?? 18450)} meta={`GMV ${formatMoney(report.gmvInr ?? 42860)}`} icon={<CurrencyInr size={18} />} />
        <StatTile label="Credit Approvals" value={pendingCreditReqs} meta="Pending limit requests" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="space-y-3">
          <h2 className="text-base font-bold text-[#141A16]">Active Vehicle Gigs</h2>
          <div className="divide-y divide-[#E2E6E1]">
            {gigs.map((g) => (
              <div key={g.id} className="py-3 flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-[#141A16]">{g.title}</div>
                  <div className="text-xs text-[#526058] tabular-nums">
                    {g.id} &middot; {g.driver_name} &middot; Stop: {(g.stops || [])[g.current_stop_index] || "Hub"}
                  </div>
                </div>
                <Badge tone={g.status === "in_transit" ? "info" : g.status === "completed" ? "accent" : "neutral"}>
                  {g.status.replace(/_/g, " ")}
                </Badge>
              </div>
            ))}
          </div>
        </Card>

        <Card className="space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-[#141A16]">Active Subscription Plan</h2>
              <Button size="sm" variant="primary" onClick={() => void openUpgradeBrowser()}>
                Upgrade
              </Button>
            </div>
            {activePlan && (
              <div className="rounded-[12px] border border-[#E2E6E1] bg-[#F7FAF8] p-3.5 flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-[#141A16]">{String(activePlan.name || "")}</div>
                  <p className="text-xs text-[#526058] mt-0.5">
                    {Array.isArray(activePlan.highlights) ? activePlan.highlights.map(String).join(" · ") : ""}
                  </p>
                  <p className="text-xs font-semibold text-[#10182C] mt-1">
                    {formatMoney((activePlan as { priceInr?: number; monthlyInr?: number }).priceInr ?? (activePlan as { monthlyInr?: number }).monthlyInr ?? 0)} / month
                  </p>
                </div>
                <Badge tone="accent">Active</Badge>
              </div>
            )}
          </div>

          <div className="border-t border-[#E2E6E1] pt-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-1.5 text-sm font-bold text-[#141A16]">
                <ShieldCheck size={16} className="text-[#10182C]" />
                <span>Delegated Support Access (FEAT-01.05)</span>
              </div>
              <p className="text-xs text-[#526058]">
                {activeGrant ? `Ticket ${String(activeGrant.id)} active for 8h` : "Allow Support Ops proxy routing for this hub."}
              </p>
            </div>
            <Button size="sm" variant={activeGrant ? "danger" : "secondary"} onClick={() => void toggleDelegatedSupport()}>
              {activeGrant ? "Revoke Grant" : "Grant 8h Access"}
            </Button>
          </div>
        </Card>
      </div>

      <Modal
        open={upgradeOpen}
        onClose={() => setUpgradeOpen(false)}
        title="Browse Subscription Plans & Rates"
      >
        <div className="space-y-3">
          <p className="text-xs text-[#526058]">
            Compare available supplier plans and submit an upgrade request for Support/billing activation.
          </p>
          <div className="divide-y divide-[#E2E6E1]">
            {catalogPlans.map((plan) => {
              const pid = String(plan.planId || "");
              const isCurrent = pid === activePlanId;
              const highlights = Array.isArray(plan.highlights) ? (plan.highlights as string[]) : [];
              return (
                <div key={pid} className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-[#141A16]">{String(plan.name || pid)}</div>
                    <div className="text-xs font-semibold text-[#10182C]">
                      {formatMoney(Number(plan.priceInr || 0))} / {String(plan.billingCycle || "monthly")}
                    </div>
                    {highlights.length > 0 && (
                      <p className="text-xs text-[#526058] mt-0.5">{highlights.join(" · ")}</p>
                    )}
                  </div>
                  {isCurrent ? (
                    <Badge tone="accent">Current Plan</Badge>
                  ) : (
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={requestingPlanId === pid}
                      onClick={() => void requestUpgrade(pid)}
                    >
                      {requestingPlanId === pid ? "Submitting…" : "Request Upgrade"}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </Modal>
    </SupplierViewFrame>
  );
}

function toIstDatetimeLocal(ms: number): string {
  const d = new Date(ms + 5.5 * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

function SupplierWholesaleOrdersPanel({ supplierId }: { supplierId: string }) {
  const [orders, setOrders] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"pending_dispatch" | "all">("pending_dispatch");

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await rustApi.listMerchantWholesaleOrders();
      const rows = (res.orders || []).filter((o) => {
        const sid = String(o.supplierId ?? o.supplier_id ?? "");
        return !sid || !supplierId || sid === supplierId;
      });
      setOrders(rows);
    } catch (err) {
      setError(formatAppError(err, "Load wholesale orders").message);
    } finally {
      setLoading(false);
    }
  }, [supplierId]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const pendingDispatchCount = useMemo(
    () => orders.filter((o) => String(o.status || "").toLowerCase() === "pending_dispatch").length,
    [orders],
  );
  const visibleOrders = useMemo(
    () =>
      filter === "pending_dispatch"
        ? orders.filter((o) => String(o.status || "").toLowerCase() === "pending_dispatch")
        : orders,
    [orders, filter],
  );

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-[#141A16]">
            Wholesale Orders Fulfillment
          </h2>
          <p className="text-xs text-[#526058]">
            Incoming merchant wholesale orders awaiting dispatch from your hub.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant={filter === "pending_dispatch" ? "primary" : "secondary"}
            onClick={() => setFilter("pending_dispatch")}
          >
            Pending Dispatch ({pendingDispatchCount})
          </Button>
          <Button
            type="button"
            size="sm"
            variant={filter === "all" ? "primary" : "secondary"}
            onClick={() => setFilter("all")}
          >
            All ({orders.length})
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => void loadOrders()}>
            Refresh
          </Button>
        </div>
      </div>

      {loading ? (
        <p className="text-xs text-[#526058] py-2">Loading wholesale orders…</p>
      ) : error ? (
        <div
          role="alert"
          className="rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2.5 text-xs text-[#991B1B] flex flex-wrap items-center justify-between gap-2"
        >
          <span>{error}</span>
          <Button type="button" size="sm" variant="secondary" onClick={() => void loadOrders()}>
            Retry
          </Button>
        </div>
      ) : visibleOrders.length === 0 ? (
        <p className="text-xs text-[#526058] py-2">
          {filter === "pending_dispatch"
            ? "No wholesale orders are currently in pending_dispatch status."
            : "No wholesale orders found for this supplier hub yet."}
        </p>
      ) : (
        <div className="divide-y divide-[#E2E6E1]">
          {visibleOrders.map((o) => {
            const id = String(o.id || "");
            const status = String(o.status || "placed").toLowerCase();
            const items = Array.isArray(o.items) ? (o.items as Array<Record<string, unknown>>) : [];
            const totalAmt = Number(o.totalAmount ?? o.total_amount ?? 0);
            return (
              <div key={id} className="py-3 flex flex-wrap items-start justify-between gap-3 text-xs">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-[#141A16]">{id}</span>
                    <Badge tone={status === "pending_dispatch" ? "warning" : status === "delivered" ? "accent" : "neutral"}>
                      {status.replace(/_/g, " ")}
                    </Badge>
                    {Boolean(o.gigId || o.gig_id) && (
                      <span className="text-[#526058]">Gig: {String(o.gigId || o.gig_id)}</span>
                    )}
                  </div>
                  <div className="text-[#526058]">
                    Merchant: <span className="font-medium text-[#141A16]">{String(o.merchantId || o.merchant_id || "—")}</span>
                    {items.length > 0 && ` · ${items.length} line item(s)`}
                    {Boolean(o.paymentMethod || o.payment_method) && ` · ${String(o.paymentMethod || o.payment_method).toUpperCase()}`}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-sm font-bold text-[#141A16] tabular-nums">{formatMoney(totalAmt)}</div>
                  {Boolean(o.createdAt || o.created_at) && (
                    <div className="text-[11px] text-[#526058]">
                      {new Date(String(o.createdAt || o.created_at)).toLocaleString()}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

export function SupplierGigsPage({ embedded, supplierId: overrideSupplierId }: EmbeddedSupplierProps = {}) {
  const { push } = useToast();
  const { supplierId, isSupportProxy } = useActiveSupplierId(overrideSupplierId);
  const [gigs, setGigs] = useState<ApiGig[]>([]);
  const [routes, setRoutes] = useState<Array<Record<string, unknown>>>([]);
  const [pamphlets, setPamphlets] = useState<Array<Record<string, unknown>>>([]);
  const [products, setProducts] = useState<ApiSku[]>([]);
  const [drivers, setDrivers] = useState<Array<Record<string, unknown>>>([]);
  const [gigIdInput, setGigIdInput] = useState("");
  const [targetDate, setTargetDate] = useState(() => toIstDatetimeLocal(Date.now() + 26 * 3600 * 1000));
  const [orderCutoffAt, setOrderCutoffAt] = useState(() => toIstDatetimeLocal(Date.now() + 22 * 3600 * 1000));
  const [routeId, setRouteId] = useState("");
  const [pamphletId, setPamphletId] = useState("");
  const [vehicle, setVehicle] = useState("");
  const [driverId, setDriverId] = useState("");
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createModalError, setCreateModalError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [gatePromptGigIds, setGatePromptGigIds] = useState<Record<string, boolean>>({});
  const [gateFlags, setGateFlags] = useState<Record<string, { driverId?: string; manifest: boolean; temp: boolean; fragile: boolean; waybill: boolean }>>({});
  const [bannerError, setBannerError] = useState<FormattedError | null>(null);
  const [gigSearch, setGigSearch] = useState("");
  const [gigStatusFilter, setGigStatusFilter] = useState("all");
  const [gigRouteFilter, setGigRouteFilter] = useState("all");

  const filteredGigs = useMemo(() => {
    const q = gigSearch.trim().toLowerCase();
    return gigs.filter((g) => {
      const raw = g as unknown as Record<string, unknown>;
      const rawStatus = String(g.status || "").toLowerCase();
      const normalizedStatus =
        rawStatus === "created" || rawStatus === "started" || rawStatus === "in_transit" || rawStatus === "open"
          ? "running"
          : rawStatus;
      if (gigStatusFilter !== "all" && normalizedStatus !== gigStatusFilter) return false;
      const gRouteId = String(raw.routeId || g.route_id || "");
      if (gigRouteFilter !== "all" && gRouteId !== gigRouteFilter) return false;
      if (!q) return true;
      const haystack = [
        raw.id,
        raw.gigId,
        raw.gig_id,
        g.id,
        g.title,
        raw.vehicleNumber,
        g.vehicle_number,
        raw.driverId,
        g.driver_id,
        raw.driverName,
        g.driver_name,
        gRouteId,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [gigs, gigSearch, gigStatusFilter, gigRouteFilter]);

  const loadAll = useCallback(async () => {
    if (!supplierId) return;
    try {
      const [gigsRows, routesRows, partnerRes, fsPartnersRes, pams, prodRows] = await Promise.all([
        fetchCollectionWithFallback<ApiGig>(
          Col.Gigs,
          [where("supplierId", "==", supplierId)],
          async () => (await rustApi.listGigs({ supplierId })).gigs || [],
          50,
        ),
        fetchCollectionWithFallback<Record<string, unknown>>(
          Col.Routes,
          [where("supplierId", "==", supplierId)],
          async () => (await rustApi.listRoutes({ supplierId })).routes || [],
          100,
        ),
        rustApi.listSupplierPartners(supplierId).catch(() => ({ drivers: [] as Record<string, unknown>[] })),
        queryDocuments<Record<string, unknown>>(
          Col.UserProfiles,
          [where("supplierId", "==", supplierId)],
          200,
        ).catch(() => ({ rows: [] as Record<string, unknown>[] })),
        rustApi
          .listPamphlets({ supplierId })
          .then((res) => (res.pamphlets && res.pamphlets.length > 0 ? res.pamphlets : null))
          .catch(() => null)
          .then(async (apiRows) =>
            apiRows ??
            (await fetchCollectionWithFallback<Record<string, unknown>>(
              Col.Pamphlets,
              [where("supplierId", "==", supplierId)],
              async () => [],
              100,
            )),
          ),
        fetchSupplierProducts(supplierId).catch(() => [] as ApiSku[]),
      ]);
      // Merge API partner records with Firestore UserProfiles so firstName/lastName/name are always available.
      const driverById = new Map<string, Record<string, unknown>>();
      for (const d of partnerRes.drivers || []) {
        const id = String(d.user_id || d.uid || d.id || "").trim();
        if (id) driverById.set(id, { ...d });
      }
      for (const u of fsPartnersRes.rows || []) {
        if (String(u.role || "") !== "vehicle") continue;
        const id = String(u.id || u.uid || u.user_id || "").trim();
        if (!id) continue;
        const existing = driverById.get(id) || {};
        driverById.set(id, { ...existing, ...u, user_id: existing.user_id || id });
      }
      const mergedDrivers = Array.from(driverById.values());
      const scopedGigs = gigsRows.filter((g) => matchesSupplierOwner(g, supplierId));
      const scopedRoutes = routesRows.filter((r) => matchesSupplierOwner(r, supplierId));
      const scopedPams = pams.filter((p) => matchesSupplierOwner(p, supplierId));
      setGigs(scopedGigs);
      setRoutes(scopedRoutes);
      if (scopedRoutes.length > 0) {
        const firstRoute = scopedRoutes[0];
        if (firstRoute) setRouteId((prev) => prev || String(firstRoute.id || firstRoute.routeId || ""));
      }
      setDrivers(mergedDrivers);
      setPamphlets(scopedPams);
      if (scopedPams.length > 0) {
        const firstPam = scopedPams[0];
        if (firstPam) setPamphletId((prev) => prev || String(firstPam.id || firstPam.pamphletId || ""));
      }
      setProducts(prodRows);
    } catch {
      // safe fallback
    }
  }, [supplierId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const selectedPamphlet = pamphlets.find((p) => String(p.id || p.pamphletId) === pamphletId);
  const estimateFromPamphlet = (pam: Record<string, unknown> | undefined) => {
    const items = Array.isArray(pam?.skuAllocations) && pam.skuAllocations.length > 0
      ? (pam.skuAllocations as Array<Record<string, unknown>>)
      : Array.isArray(pam?.items)
        ? (pam.items as Array<Record<string, unknown>>)
        : [];
    let weightKg = 0;
    let valueInr = 0;
    let requiresTemp = false;
    let requiresFragile = false;
    for (const it of items) {
      const qty = Number(it.allocatedQty ?? it.qty ?? 0);
      const sku = products.find((p) => p.skuId === String(it.skuCode || it.skuId || ""));
      const rawSku = sku as unknown as Record<string, unknown> | undefined;
      const unitW = Number(it.unitWeightKg ?? rawSku?.unitWeightKg ?? rawSku?.unit_weight_kg ?? rawSku?.weightKg ?? rawSku?.weight_kg ?? 1);
      const unitP = Number(it.unitPriceInr ?? sku?.priceInr ?? sku?.wholesaleInr ?? 0);
      weightKg += qty * unitW;
      valueInr += qty * unitP;
      if (it.isPerishable || it.needsRefrigeration || it.needsServedHot || rawSku?.isPerishable || rawSku?.needsRefrigeration || rawSku?.needsServedHot) {
        requiresTemp = true;
      }
      if (it.isFragile || rawSku?.isFragile) {
        requiresFragile = true;
      }
    }
    return { weightKg, valueInr, requiresTemp, requiresFragile, items };
  };
  const composeEstimate = estimateFromPamphlet(selectedPamphlet);

  async function handleCompose(e: FormEvent) {
    e.preventDefault();
    setCreateModalError(null);
    if (!routeId) {
      const msg = "Select a route before saving a gig.";
      setCreateModalError(msg);
      push(msg, "error");
      return;
    }
    if (!pamphletId) {
      const msg = "Select a pamphlet manifest before drafting or creating a gig.";
      setCreateModalError(msg);
      push(msg, "error");
      return;
    }
    setBannerError(null);
    setCreating(true);
    try {
      const matchedDriver = driverId ? drivers.find((d) => String(d.user_id || d.uid || d.id) === driverId) : undefined;
      const driverName = matchedDriver
        ? resolveDriverDisplayName(matchedDriver, driverId)
        : undefined;
      const res = await rustApi.createGig({
        gigId: gigIdInput.trim() || undefined,
        targetDate: targetDate ? targetDate.slice(0, 10) : undefined,
        startDatetime: targetDate ? new Date(targetDate).toISOString() : undefined,
        wholesaleOrderCutoffAt: orderCutoffAt ? new Date(orderCutoffAt).toISOString() : undefined,
        supplierId,
        routeId,
        pamphletId: pamphletId || undefined,
        vehicleNumber: vehicle.trim() ? vehicle.trim().toUpperCase() : undefined,
        driverId: driverId || undefined,
        vehicleId: driverId || undefined,
        vehicleStatus: matchedDriver ? String(matchedDriver.status || "approved") : driverId ? "approved" : undefined,
        driverName,
        estimatedWeightKg: composeEstimate.weightKg,
        estimatedValueInr: composeEstimate.valueInr,
        items: composeEstimate.items,
      });
      setGigIdInput("");
      setCreateModalError(null);
      setShowCreateModal(false);
      push(`Saved gig ${res.gigId || (res as unknown as { gig?: { id?: string } }).gig?.id || ""}`, "success");
      await loadAll();
    } catch (err) {
      const formatted = formatAppError(err, "Gig dispatch");
      setCreateModalError(formatted.message);
      setBannerError(formatted);
      push(formatted.message, "error");
    } finally {
      setCreating(false);
    }
  }

  async function handlePublishScheduledGig(gigId: string, startVal?: string, cutoffVal?: string) {
    try {
      await rustApi.scheduleGig(gigId, {
        scheduledStartAt: new Date(startVal || targetDate).toISOString(),
        wholesaleOrderCutoffAt: new Date(cutoffVal || orderCutoffAt).toISOString(),
      });
      push(`Gig ${gigId} published to scheduled state and route villages notified.`, "success");
      await loadAll();
    } catch (err) {
      const formatted = formatAppError(err, "Publish scheduled gig");
      setBannerError(formatted);
      push(formatted.message, "error");
    }
  }

  async function handleSuspendGig(gigId: string) {
    const reason = window.prompt(
      isSupportProxy ? "Enter Support hold suspension reason:" : "Enter operational suspension reason:",
    )?.trim();
    if (!reason) return;
    try {
      await rustApi.suspendGig(
        gigId,
        isSupportProxy
          ? { suspensionReason: reason, supportHoldLocked: true }
          : { suspensionReason: reason },
      );
      push(isSupportProxy ? `Support hold placed on gig ${gigId}.` : `Gig ${gigId} suspended.`, "success");
      await loadAll();
    } catch (err) {
      push(formatAppError(err, "Suspend gig").message, "error");
    }
  }

  async function handleResumeGig(gigId: string) {
    try {
      await rustApi.resumeGig(gigId, { reason: "Operational hold lifted by supplier" });
      push(`Gig ${gigId} resumed.`, "success");
      await loadAll();
    } catch (err) {
      push(formatAppError(err, "Resume gig").message, "error");
    }
  }

  async function handleStartGate(gig: ApiGig, requiresTemp: boolean, requiresFragile: boolean) {
    setBannerError(null);
    const flags = gateFlags[gig.id] || { manifest: false, temp: false, fragile: false, waybill: false };
    const assignedDriverId = flags.driverId || gig.driver_id || "";
    const matchedDriver = drivers.find((d) => String(d.user_id) === assignedDriverId);
    try {
      await rustApi.startGig(gig.id, {
        vehicleId: assignedDriverId || undefined,
        driverId: assignedDriverId || undefined,
        vehicleStatus: matchedDriver ? String(matchedDriver.status || "approved") : assignedDriverId ? "approved" : undefined,
        manifestChecked: flags.manifest,
        waybillSigned: flags.waybill,
        temperatureCheck: flags.temp,
        fragileCheck: flags.fragile,
        requiresTemperatureCheck: requiresTemp,
        requiresFragileCheck: requiresFragile,
      });
      await loadAll();
      push(`Departure gate cleared! Gig ${gig.id} is now dispatched.`, "success");
    } catch (err) {
      const formatted = formatAppError(err, "Departure gate");
      setBannerError(formatted);
      push(formatted.message, "error");
    }
  }

  return (
    <SupplierViewFrame embedded={embedded} title="Gigs & Vehicle Departure Gate">
      {bannerError && (
        <ErrorBanner
          title={bannerError.title}
          code={bannerError.code}
          message={bannerError.message}
          hint="Ensure Manifest Checked, Temperature Check, and Waybill Signed are checked before clearing departure."
          onDismiss={() => setBannerError(null)}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#141A16]">
            Delivery Gigs ({filteredGigs.length}{filteredGigs.length !== gigs.length ? ` of ${gigs.length}` : ""})
          </h2>
          <p className="text-xs text-[#526058]">Click any gig card to edit inline, inspect order &amp; load details, or publish.</p>
        </div>
        <Button
          onClick={() => {
            setCreateModalError(null);
            setShowCreateModal(true);
          }}
        >
          <Plus size={16} />
          Create New Gig
        </Button>
      </div>

      <Card className="p-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 items-end">
          <div className="lg:col-span-2">
            <Input
              label="Search Gigs"
              placeholder="Search by Gig ID, title, vehicle, or driver…"
              value={gigSearch}
              onChange={(e) => setGigSearch(e.target.value)}
            />
          </div>
          <Select label="Status" value={gigStatusFilter} onChange={(e) => setGigStatusFilter(e.target.value)}>
            <option value="all">All statuses</option>
            <option value="draft">Draft</option>
            <option value="scheduled">Scheduled</option>
            <option value="running">Running</option>
            <option value="completed">Completed</option>
            <option value="suspended">Suspended</option>
          </Select>
          <div className="flex items-end gap-2">
            <div className="flex-1 min-w-0">
              <Select label="Route" value={gigRouteFilter} onChange={(e) => setGigRouteFilter(e.target.value)}>
                <option value="all">All routes</option>
                {routes.map((r) => (
                  <option key={String(r.id)} value={String(r.id)}>
                    {String(r.name || r.id)}
                  </option>
                ))}
              </Select>
            </div>
            {(gigSearch || gigStatusFilter !== "all" || gigRouteFilter !== "all") && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setGigSearch("");
                  setGigStatusFilter("all");
                  setGigRouteFilter("all");
                }}
              >
                Clear
              </Button>
            )}
          </div>
        </div>
      </Card>

      <Modal
        open={showCreateModal}
        title="Create New Gig"
        subtitle="24-hour advance dispatch & wholesale cutoff"
        onClose={() => {
          setCreateModalError(null);
          setShowCreateModal(false);
        }}
      >
        {createModalError && (
          <div
            role="alert"
            className="mb-3 rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#991B1B]"
          >
            {createModalError}
          </div>
        )}
        <GigScheduleWizard
          gigIdInput={gigIdInput}
          setGigIdInput={setGigIdInput}
          targetDate={targetDate}
          setTargetDate={setTargetDate}
          orderCutoffAt={orderCutoffAt}
          setOrderCutoffAt={setOrderCutoffAt}
          routeId={routeId}
          setRouteId={setRouteId}
          pamphletId={pamphletId}
          setPamphletId={setPamphletId}
          vehicle={vehicle}
          setVehicle={setVehicle}
          driverId={driverId}
          setDriverId={setDriverId}
          routes={routes}
          pamphlets={pamphlets}
          drivers={drivers}
          estimate={composeEstimate}
          creating={creating}
          onSubmitDraftOrCreate={handleCompose}
          onPublishScheduled={() => {
            void (async () => {
              setCreateModalError(null);
              if (!routeId) {
                const msg = "Select a route before publishing a scheduled gig.";
                setCreateModalError(msg);
                push(msg, "error");
                return;
              }
              if (!pamphletId) {
                const msg = "Select a pamphlet manifest before publishing a scheduled gig.";
                setCreateModalError(msg);
                push(msg, "error");
                return;
              }
              if (!targetDate || !orderCutoffAt) {
                const msg = "Scheduled start time and wholesale order cutoff are required.";
                setCreateModalError(msg);
                push(msg, "error");
                return;
              }
              const startMs = new Date(targetDate).getTime();
              const cutoffMs = new Date(orderCutoffAt).getTime();
              if (!Number.isFinite(startMs) || !Number.isFinite(cutoffMs) || cutoffMs >= startMs) {
                const msg = "Wholesale order cutoff must be earlier than the scheduled start time.";
                setCreateModalError(msg);
                push(msg, "error");
                return;
              }
              setBannerError(null);
              setCreating(true);
              try {
                const matchedDriver = driverId ? drivers.find((d) => String(d.user_id || d.uid || d.id) === driverId) : undefined;
                const res = await rustApi.createGig({
                  gigId: gigIdInput.trim() || undefined,
                  targetDate: targetDate ? targetDate.slice(0, 10) : undefined,
                  startDatetime: targetDate ? new Date(targetDate).toISOString() : undefined,
                  wholesaleOrderCutoffAt: orderCutoffAt ? new Date(orderCutoffAt).toISOString() : undefined,
                  status: "scheduled",
                  supplierId,
                  routeId,
                  pamphletId: pamphletId || undefined,
                  vehicleNumber: vehicle.trim() ? vehicle.trim().toUpperCase() : undefined,
                  driverId: driverId || undefined,
                  vehicleId: driverId || undefined,
                  vehicleStatus: matchedDriver ? String(matchedDriver.status || "approved") : driverId ? "approved" : undefined,
                  driverName: matchedDriver ? resolveDriverDisplayName(matchedDriver, driverId) : undefined,
                  estimatedWeightKg: composeEstimate.weightKg,
                  estimatedValueInr: composeEstimate.valueInr,
                  items: composeEstimate.items,
                });
                const createdId = res.gigId || (res as unknown as { gig?: { id?: string } }).gig?.id || "";
                if (createdId) {
                  await rustApi.scheduleGig(createdId, {
                    scheduledStartAt: new Date(targetDate).toISOString(),
                    wholesaleOrderCutoffAt: new Date(orderCutoffAt).toISOString(),
                  });
                }
                setGigIdInput("");
                setCreateModalError(null);
                setShowCreateModal(false);
                push(`Published scheduled gig ${createdId} and notified route villages.`, "success");
                await loadAll();
              } catch (err) {
                const formatted = formatAppError(err, "Publish scheduled gig");
                setCreateModalError(formatted.message);
                setBannerError(formatted);
                push(formatted.message, "error");
              } finally {
                setCreating(false);
              }
            })();
          }}
        />
      </Modal>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {filteredGigs.length === 0 ? (
          <Card className="p-6 text-xs text-[#526058] lg:col-span-2">
            {gigs.length === 0
              ? "No delivery gigs yet. Click Create New Gig to stage your first dispatch."
              : "No gigs match the current search or filter criteria."}
          </Card>
        ) : (
          filteredGigs.map((g) => {
          const flags = gateFlags[g.id] || { driverId: g.driver_id || "", manifest: false, temp: false, fragile: false, waybill: false };
          const rawGig = g as unknown as Record<string, unknown>;
          const gigIdVal = String(rawGig.id || rawGig.gigId || rawGig.gig_id || g.id);
          const gigRouteVal = String(rawGig.routeId || g.route_id || "");
          const gigVehicleVal = String(rawGig.vehicleNumber || g.vehicle_number || "");
          const gigDriverIdVal = String(rawGig.driverId || g.driver_id || rawGig.vehicleId || "");
          const matchedGigDriver = gigDriverIdVal
            ? drivers.find(
                (d) =>
                  String(d.user_id || "") === gigDriverIdVal ||
                  String(d.uid || "") === gigDriverIdVal ||
                  String(d.id || "") === gigDriverIdVal,
              )
            : undefined;
          const gigDriverNameVal =
            resolveDriverDisplayName(matchedGigDriver) ||
            String(rawGig.driverName || g.driver_name || "");
          const gigPam = pamphlets.find((p) => String(p.id || p.pamphletId) === String(rawGig.pamphletId || ""));
          const pamMeta = estimateFromPamphlet(gigPam);
          const estW = gigPam ? pamMeta.weightKg : Number(rawGig.estimatedWeightKg ?? 0);
          const estV = gigPam ? pamMeta.valueInr : Number(rawGig.estimatedValueInr ?? 0);
          const canStart = Boolean(gatePromptGigIds[gigIdVal]);
          return (
            <UnifiedGigCard
              key={gigIdVal}
              gigId={gigIdVal}
              title={g.title}
              status={g.status}
              startVal={String(rawGig.scheduledStartAt || rawGig.startDatetime || rawGig.targetDate || "")}
              cutoffVal={String(rawGig.wholesaleOrderCutoffAt || "")}
              routeId={gigRouteVal}
              pamphletId={String(rawGig.pamphletId || "")}
              vehicleNumber={gigVehicleVal}
              driverId={gigDriverIdVal}
              driverName={gigDriverNameVal}
              driverAcknowledgedAt={rawGig.driverAcknowledgedAt as string | null | undefined}
              currentVillageIndex={Number(rawGig.currentVillageIndex ?? 0)}
              currentVillageStatus={String(rawGig.currentVillageStatus || "none")}
              fallbackStops={g.stops}
              estWeightKg={estW}
              estValueInr={estV}
              skuCount={pamMeta.items.length}
              routes={routes}
              pamphlets={pamphlets}
              drivers={drivers}
              estimateForPamphlet={(pid) => estimateFromPamphlet(pamphlets.find((p) => String(p.id || p.pamphletId) === pid))}
              onSaveEdit={async (patch) => {
                try {
                  const prevNorm = String(g.status || "").toLowerCase();
                  const nextNorm = String(patch.status || prevNorm).toLowerCase();
                  const res = await rustApi.updateGig(gigIdVal, patch);
                  const updated = (res as unknown as { gig?: ApiGig })?.gig;
                  if (updated) {
                    setGigs((prev) =>
                      prev.map((item) => {
                        const rawItem = item as unknown as Record<string, unknown>;
                        const itemId = String(rawItem.id || rawItem.gigId || rawItem.gig_id || item.id);
                        return itemId === gigIdVal ? { ...item, ...updated } : item;
                      }),
                    );
                  }
                  if (nextNorm === "running" && prevNorm !== "running") {
                    setGatePromptGigIds((prev) => ({ ...prev, [gigIdVal]: true }));
                    push(`Gig ${gigIdVal} moved to Running — complete the Pre-Departure Gate to start.`, "info");
                  } else {
                    setGatePromptGigIds((prev) => {
                      const next = { ...prev };
                      delete next[gigIdVal];
                      return next;
                    });
                    push(`Updated gig ${gigIdVal}.`, "success");
                  }
                  await loadAll();
                } catch (err) {
                  const formatted = formatAppError(err, "Update gig");
                  push(formatted.message, "error");
                  throw new Error(formatted.message);
                }
              }}
              onPublishScheduled={async (sVal, cVal) => handlePublishScheduledGig(gigIdVal, sVal, cVal)}
              onSuspend={async () => handleSuspendGig(gigIdVal)}
              onResume={async () => handleResumeGig(gigIdVal)}
              onDelete={async () => {
                try {
                  await rustApi.deleteGig(gigIdVal);
                  push(`Deleted gig ${gigIdVal}.`, "success");
                  await loadAll();
                } catch (err) {
                  push(formatAppError(err, "Delete gig").message, "error");
                }
              }}
              footerActions={
                <>
                  {canStart && (
                    <div className="rounded-[10px] border border-[#E2E6E1] bg-[#F7F8F6] p-3 space-y-2.5">
                      <div className="text-xs font-bold text-[#141A16]">Start Gig &amp; Pre-Departure Gate</div>
                      <Select
                        label="Assign Approved Driver"
                        value={flags.driverId ?? gigDriverIdVal ?? ""}
                        onChange={(e) => setGateFlags((f) => ({ ...f, [g.id]: { ...flags, driverId: e.target.value } }))}
                      >
                        <option value="">Select approved driver...</option>
                        {drivers.map((d) => {
                          const id = String(d.user_id || d.uid || d.id || "");
                          const label = String(d.display_name || d.name || id);
                          return (
                            <option key={id} value={id}>
                              {label} ({String(d.status || "approved")})
                            </option>
                          );
                        })}
                      </Select>
                      <div className="flex flex-wrap gap-3 text-xs text-[#526058]">
                        <label className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={flags.manifest}
                            onChange={(e) => setGateFlags((f) => ({ ...f, [g.id]: { ...flags, manifest: e.target.checked } }))}
                            className="accent-[#10182C]"
                          />
                          Manifest Checked
                        </label>
                        <label className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={flags.waybill}
                            onChange={(e) => setGateFlags((f) => ({ ...f, [g.id]: { ...flags, waybill: e.target.checked } }))}
                            className="accent-[#10182C]"
                          />
                          Waybill Signed
                        </label>
                        {pamMeta.requiresTemp && (
                          <label className="flex items-center gap-1.5 text-[#141A16] font-medium">
                            <input
                              type="checkbox"
                              checked={flags.temp}
                              onChange={(e) => setGateFlags((f) => ({ ...f, [g.id]: { ...flags, temp: e.target.checked } }))}
                              className="accent-[#10182C]"
                            />
                            Temperature Check (Perishable/Cold/Hot)
                          </label>
                        )}
                        {pamMeta.requiresFragile && (
                          <label className="flex items-center gap-1.5 text-[#141A16] font-medium">
                            <input
                              type="checkbox"
                              checked={flags.fragile}
                              onChange={(e) => setGateFlags((f) => ({ ...f, [g.id]: { ...flags, fragile: e.target.checked } }))}
                              className="accent-[#10182C]"
                            />
                            Fragile Handling Check
                          </label>
                        )}
                      </div>
                      <Button
                        size="sm"
                        onClick={async () => {
                          await handleStartGate(g, pamMeta.requiresTemp, pamMeta.requiresFragile);
                          setGatePromptGigIds((prev) => {
                            const next = { ...prev };
                            delete next[gigIdVal];
                            return next;
                          });
                        }}
                      >
                        Start Gig &amp; Clear Gate
                      </Button>
                    </div>
                  )}

                  {(g.status === "running" || g.status === "in_transit" || g.status === "started") && (
                    <div className="flex flex-wrap gap-2 pt-2 border-t border-[#E2E6E1]">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={async () => {
                          try {
                            await rustApi.advanceGigStop(g.id, { advanceStop: true, stopStatus: "reached" });
                            await loadAll();
                            push(`Advanced ${g.id} to next village stop.`, "success");
                          } catch (err) {
                            push(formatAppError(err, "Advance stop").message, "error");
                          }
                        }}
                      >
                        <ArrowRight size={14} />
                        Advance Stop
                      </Button>
                      <Button
                        size="sm"
                        onClick={async () => {
                          try {
                            await rustApi.completeGig(g.id);
                            await loadAll();
                            push(`Gig ${g.id} finalized & completed.`, "success");
                          } catch (err) {
                            push(formatAppError(err, "Complete gig").message, "error");
                          }
                        }}
                      >
                        <CheckCircle size={14} />
                        Complete Gig
                      </Button>
                    </div>
                  )}
                </>
              }
            />
          );
        })
        )}
      </div>

      <SupplierWholesaleOrdersPanel supplierId={supplierId} />
    </SupplierViewFrame>
  );
}

export function SupplierInventoryPage({ embedded, supplierId: overrideSupplierId }: EmbeddedSupplierProps = {}) {
  const { push } = useToast();
  const { supplierId } = useActiveSupplierId(overrideSupplierId);
  const [products, setProducts] = useState<ApiSku[]>([]);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [creatingSku, setCreatingSku] = useState(false);
  const [categories, setCategories] = useState<string[]>([
    "Grains & Pulses",
    "Cooking Oil",
    "Dairy & Staples",
    "Beverages & Snacks",
  ]);
  const [unitOptions, setUnitOptions] = useState<
    Array<{
      unitId: string;
      label: string;
      symbol: string;
      unitType: "weight" | "volume" | "length";
      conversionToBase: number;
      weightKg: number;
    }>
  >([
    { unitId: "unit_g", label: "Grams (g)", symbol: "g", unitType: "weight", conversionToBase: 0.001, weightKg: 0.001 },
    { unitId: "unit_kg", label: "Kilograms (kg)", symbol: "kg", unitType: "weight", conversionToBase: 1, weightKg: 1 },
    { unitId: "unit_qtl", label: "Quintals (qtl)", symbol: "qtl", unitType: "weight", conversionToBase: 100, weightKg: 100 },
    { unitId: "unit_ml", label: "Milliliters (mL)", symbol: "mL", unitType: "volume", conversionToBase: 0.001, weightKg: 0.001 },
    { unitId: "unit_l", label: "Liters (L)", symbol: "L", unitType: "volume", conversionToBase: 1, weightKg: 1 },
    { unitId: "unit_gal", label: "Gallons (gal)", symbol: "gal", unitType: "volume", conversionToBase: 3.78541, weightKg: 3.78541 },
    { unitId: "unit_mm", label: "Millimeters (mm)", symbol: "mm", unitType: "length", conversionToBase: 0.1, weightKg: 0 },
    { unitId: "unit_cm", label: "Centimeters (cm)", symbol: "cm", unitType: "length", conversionToBase: 1, weightKg: 0 },
    { unitId: "unit_in", label: "Inches (in)", symbol: "in", unitType: "length", conversionToBase: 2.54, weightKg: 0 },
    { unitId: "unit_m", label: "Meters (m)", symbol: "m", unitType: "length", conversionToBase: 100, weightKg: 0 },
    { unitId: "unit_ft", label: "Feet (ft)", symbol: "ft", unitType: "length", conversionToBase: 30.48, weightKg: 0 },
  ]);
  const [bulkText, setBulkText] = useState("");
  const [bulkUploading, setBulkUploading] = useState(false);
  const [invSearch, setInvSearch] = useState("");
  const [invCategoryFilter, setInvCategoryFilter] = useState("all");
  const [invStockFilter, setInvStockFilter] = useState("all");

  const filteredProducts = useMemo(() => {
    const q = invSearch.trim().toLowerCase();
    return products.filter((s) => {
      const raw = s as unknown as Record<string, unknown>;
      if (invCategoryFilter !== "all" && String(s.category || "") !== invCategoryFilter) return false;
      const qty = Number(s.availableQty ?? s.warehouseStock ?? raw.stockQty ?? 0);
      if (invStockFilter === "in_stock" && qty <= 0) return false;
      if (invStockFilter === "low_stock" && (qty <= 0 || qty > 10)) return false;
      if (invStockFilter === "out_of_stock" && qty > 0) return false;
      const isPerishable = Boolean(raw.isPerishable ?? raw.is_perishable ?? raw.needsRefrigeration ?? raw.needs_refrigeration);
      const isFragile = Boolean(raw.isFragile ?? raw.is_fragile);
      const isHot = Boolean(raw.needsServedHot ?? raw.needs_served_hot);
      if (invStockFilter === "perishable" && !isPerishable) return false;
      if (invStockFilter === "fragile" && !isFragile) return false;
      if (invStockFilter === "hot" && !isHot) return false;
      if (!q) return true;
      const haystack = [s.name, raw.skuCode, raw.sku_code, s.skuId, s.hsnCode, s.category, s.unit]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [products, invSearch, invCategoryFilter, invStockFilter]);
  const [bulkResult, setBulkResult] = useState<{
    batchId: string;
    totalRows: number;
    validRows: number;
    failedRows: number;
    errors: Array<{ rowNumber: number; skuCode: string; field: string; message: string }>;
  } | null>(null);

  const loadProducts = useCallback(async () => {
    try {
      const [productsRows, catRes, unitRes] = await Promise.all([
        fetchSupplierProducts(supplierId),
        rustApi.listProductCategories(true).catch(() => ({ categories: [] })),
        rustApi.listProductUnits(true).catch(() => ({ units: [] })),
      ]);
      setProducts(productsRows);
      if (catRes.categories?.length) {
        const names = catRes.categories.map((c) => c.name).filter(Boolean);
        if (names.length > 0) {
          setCategories(names);
        }
      }
      if (unitRes.units?.length) {
        const activeUnits = unitRes.units.filter((u) => u.label || u.symbol);
        if (activeUnits.length > 0) {
          setUnitOptions(activeUnits);
        }
      }
    } catch {
      // safe fallback
    }
  }, [supplierId]);

  useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  function buildSkuPayload(values: InventoryFormValues) {
    const selectedUnit = unitOptions.find((u) => u.symbol === values.unit || u.label === values.unit);
    const parsedUnitVal = Number(values.unitValue) > 0 ? Number(values.unitValue) : 1;
    const computedWeightKg =
      selectedUnit && (selectedUnit.unitType === "weight" || selectedUnit.unitType === "volume")
        ? parsedUnitVal * (selectedUnit.conversionToBase || 1)
        : selectedUnit?.weightKg ?? 1;
    const unitSymbol = selectedUnit?.symbol || values.unit.trim() || "unit";
    return {
      supplierId,
      skuId: values.skuId.trim() || undefined,
      name: values.name.trim(),
      category: values.category,
      unit: `${parsedUnitVal} ${unitSymbol}`,
      unitValue: parsedUnitVal,
      unitType: selectedUnit?.unitType ?? "weight",
      unitWeightKg: computedWeightKg,
      imageUrl: values.imageUrl.trim() || undefined,
      dimensions: {
        length: values.dimLength ? Number(values.dimLength) : undefined,
        width: values.dimWidth ? Number(values.dimWidth) : undefined,
        height: values.dimHeight ? Number(values.dimHeight) : undefined,
        unit: values.dimUnit,
      },
      isPerishable: values.isPerishable,
      needsRefrigeration: values.needsRefrigeration,
      isFragile: values.isFragile,
      needsServedHot: values.needsServedHot,
      priceInr: Number(values.priceInr) || 480,
      wholesaleInr: Number(values.wholesaleInr) || Math.round((Number(values.priceInr) || 480) * 0.92),
      availableQty: Number(values.qty) || 0,
      warehouseStock: Number(values.qty) || 0,
      gstRate: values.category === "Cooking Oil" || values.category === "Dairy & Staples" ? 5 : 0,
    };
  }

  async function handleCreateSku(values: InventoryFormValues) {
    setCreatingSku(true);
    try {
      await rustApi.createProduct(buildSkuPayload(values));
      setShowCreateModal(false);
      await loadProducts();
      push("Added SKU to supplier inventory!", "success");
    } catch (err) {
      push(formatAppError(err, "Create SKU").message, "error");
    } finally {
      setCreatingSku(false);
    }
  }

  async function handleSaveEditSku(skuId: string, values: InventoryFormValues) {
    try {
      await rustApi.updateProduct(skuId, buildSkuPayload(values));
      await loadProducts();
      push("Updated inventory SKU!", "success");
    } catch (err) {
      const formatted = formatAppError(err, "Update SKU");
      push(formatted.message, "error");
      throw new Error(formatted.message);
    }
  }

  async function handleBulkUpload(e: FormEvent) {
    e.preventDefault();
    const raw = bulkText.trim();
    if (!raw) return;
    setBulkUploading(true);
    try {
      let items: Array<Record<string, unknown>> = [];
      if (raw.startsWith("[") || raw.startsWith("{")) {
        const parsed = JSON.parse(raw);
        items = Array.isArray(parsed) ? parsed : Array.isArray(parsed.items) ? parsed.items : [];
      } else {
        const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
        const header = (lines[0] || "").split(",").map((h) => h.trim());
        for (const line of lines.slice(1)) {
          const cols = line.split(",").map((c) => c.trim());
          const obj: Record<string, unknown> = {};
          header.forEach((h, i) => {
            const val = cols[i] ?? "";
            if (h === "basePriceInr" || h === "priceInr" || h === "stockQty" || h === "availableQty") {
              obj[h] = val === "" ? undefined : Number(val);
            } else {
              obj[h] = val;
            }
          });
          items.push(obj);
        }
      }
      const res = await rustApi.bulkUpsertSupplierInventory(supplierId, items);
      setBulkResult(res);
      await loadProducts();
      push(
        `Bulk upload processed: ${res.validRows} upserted, ${res.failedRows} failed.`,
        res.failedRows > 0 ? "info" : "success",
      );
    } catch (err) {
      push(formatAppError(err, "Bulk inventory upload").message, "error");
    } finally {
      setBulkUploading(false);
    }
  }

  function downloadBulkErrorReport() {
    if (!bulkResult || bulkResult.errors.length === 0) return;
    const csvLines = [
      "rowNumber,skuCode,field,message",
      ...bulkResult.errors.map(
        (er) =>
          `${er.rowNumber},"${String(er.skuCode || "").replace(/"/g, '""')}","${String(er.field || "").replace(/"/g, '""')}","${String(er.message || "").replace(/"/g, '""')}"`,
      ),
    ];
    const blob = new Blob([csvLines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `bulk-inventory-errors-${bulkResult.batchId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <SupplierViewFrame embedded={embedded} title="Supplier Inventory Control">

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#141A16]">Warehouse Inventory ({products.length})</h2>
          <p className="text-xs text-[#526058]">
            Click any inventory item card to edit details, upload product images, or adjust stock.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => setShowBulkImport((v) => !v)}>
            {showBulkImport ? "Hide Bulk Import" : "Bulk Import (CSV/JSON)"}
          </Button>
          <Button onClick={() => setShowCreateModal(true)}>
            <Plus size={16} />
            Create New Item
          </Button>
        </div>
      </div>

      {showBulkImport && (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#141A16]">Bulk Inventory Upload (CSV / JSON)</h3>
              <p className="text-xs text-[#526058]">
                Partial commit with upsert by <span className="font-mono">skuCode</span> and downloadable row-level error report.
              </p>
            </div>
            {bulkResult && bulkResult.errors.length > 0 && (
              <Button size="sm" variant="secondary" onClick={downloadBulkErrorReport}>
                Download Error Report ({bulkResult.errors.length})
              </Button>
            )}
          </div>
          <form onSubmit={handleBulkUpload} className="space-y-2">
            <textarea
              className="w-full min-h-[88px] rounded-[10px] border border-[#CBD5CE] p-2.5 text-xs font-mono"
              placeholder={'skuCode,name,unit,basePriceInr,stockQty,category\nSKU-101,Sona Masoori Rice,25 kg bag,1250,40,Grains & Pulses'}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button type="submit" size="sm" variant="primary" disabled={bulkUploading || !bulkText.trim()}>
                {bulkUploading ? "Uploading…" : "Upload & Upsert Batch"}
              </Button>
              {bulkResult && (
                <span className="text-xs text-[#526058]">
                  Batch <span className="font-mono">{bulkResult.batchId}</span>: {bulkResult.validRows}/{bulkResult.totalRows} committed, {bulkResult.failedRows} failed
                </span>
              )}
            </div>
          </form>
        </Card>
      )}

      <Modal open={showCreateModal} title="Create New Inventory Item" subtitle="Add SKU, pricing, dimensions, and product image" onClose={() => setShowCreateModal(false)}>
        <InventoryCreatorCard
          supplierId={supplierId}
          categories={categories}
          unitOptions={unitOptions}
          creating={creatingSku}
          onCreate={handleCreateSku}
          onCancel={() => setShowCreateModal(false)}
          onError={(msg) => push(msg, "error")}
        />
      </Modal>

      <Card className="p-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 items-end">
          <div className="lg:col-span-2">
            <Input
              label="Search Inventory"
              placeholder="Search by SKU name, code, HSN, or unit…"
              value={invSearch}
              onChange={(e) => setInvSearch(e.target.value)}
            />
          </div>
          <Select label="Category" value={invCategoryFilter} onChange={(e) => setInvCategoryFilter(e.target.value)}>
            <option value="all">All categories</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </Select>
          <div className="flex items-end gap-2">
            <div className="flex-1 min-w-0">
              <Select label="Stock &amp; Handling" value={invStockFilter} onChange={(e) => setInvStockFilter(e.target.value)}>
                <option value="all">All items ({products.length})</option>
                <option value="in_stock">In stock (&gt; 0)</option>
                <option value="low_stock">Low stock (1–10)</option>
                <option value="out_of_stock">Out of stock (0)</option>
                <option value="perishable">Perishable / Refrigerated</option>
                <option value="fragile">Fragile</option>
                <option value="hot">Needs served hot</option>
              </Select>
            </div>
            {(invSearch || invCategoryFilter !== "all" || invStockFilter !== "all") && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setInvSearch("");
                  setInvCategoryFilter("all");
                  setInvStockFilter("all");
                }}
              >
                Clear
              </Button>
            )}
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 items-start">
        {filteredProducts.length === 0 ? (
          <Card className="p-6 text-xs text-[#526058] md:col-span-2 xl:col-span-3">
            {products.length === 0 ? (
              <>
                No inventory items yet. Click <strong>Create New Item</strong> to add your first SKU.
              </>
            ) : (
              "No inventory items match the current search or filter criteria."
            )}
          </Card>
        ) : (
          filteredProducts.map((s) => (
            <UnifiedInventoryCard
              key={s.skuId}
              sku={s}
              supplierId={supplierId}
              categories={categories}
              unitOptions={unitOptions}
              onSaveEdit={handleSaveEditSku}
              onError={(msg) => push(msg, "error")}
            />
          ))
        )}
      </div>
    </SupplierViewFrame>
  );
}

export function SupplierPamphletsPage({ embedded, supplierId: overrideSupplierId }: EmbeddedSupplierProps = {}) {
  const { push } = useToast();
  const { supplierId } = useActiveSupplierId(overrideSupplierId);
  const [products, setProducts] = useState<ApiSku[]>([]);
  const [pamphlets, setPamphlets] = useState<Array<Record<string, unknown>>>([]);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [pamSearch, setPamSearch] = useState("");
  const [pamFilter, setPamFilter] = useState("all");

  const filteredPamphlets = useMemo(() => {
    const q = pamSearch.trim().toLowerCase();
    const productById = new Map(products.map((p) => [p.skuId, p]));
    return pamphlets.filter((pam) => {
      const allocs = Array.isArray(pam.skuAllocations) ? (pam.skuAllocations as Array<Record<string, unknown>>) : [];
      if (pamFilter === "with_items" && allocs.length === 0) return false;
      if (pamFilter === "empty" && allocs.length > 0) return false;
      if (pamFilter === "perishable") {
        const hasPerishable = allocs.some((a) => {
          const sku = productById.get(String(a.skuId || "")) as unknown as Record<string, unknown> | undefined;
          return Boolean(sku?.isPerishable ?? sku?.is_perishable ?? sku?.needsRefrigeration ?? sku?.needs_refrigeration);
        });
        if (!hasPerishable) return false;
      }
      if (pamFilter === "fragile") {
        const hasFragile = allocs.some((a) => {
          const sku = productById.get(String(a.skuId || "")) as unknown as Record<string, unknown> | undefined;
          return Boolean(sku?.isFragile ?? sku?.is_fragile);
        });
        if (!hasFragile) return false;
      }
      if (!q) return true;
      const skuNames = allocs
        .map((a) => {
          const sku = productById.get(String(a.skuId || ""));
          const rawSku = sku as unknown as Record<string, unknown> | undefined;
          return `${a.skuId || ""} ${sku?.name || ""} ${rawSku?.skuCode || rawSku?.sku_code || ""}`;
        })
        .join(" ");
      const haystack = [pam.id, pam.pamphletId, pam.title, pam.content, skuNames]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [pamphlets, products, pamSearch, pamFilter]);

  const loadAll = useCallback(async () => {
    if (!supplierId) return;
    try {
      const [productsRows, pamphletsRows] = await Promise.all([
        fetchSupplierProducts(supplierId),
        rustApi
          .listPamphlets({ supplierId })
          .then((res) => (res.pamphlets && res.pamphlets.length > 0 ? res.pamphlets : null))
          .catch(() => null)
          .then(async (apiRows) =>
            apiRows ??
            (await fetchCollectionWithFallback<Record<string, unknown>>(
              Col.Pamphlets,
              [where("supplierId", "==", supplierId)],
              async () => [],
              100,
            )),
          ),
      ]);
      setProducts(productsRows);
      setPamphlets(pamphletsRows.filter((p) => matchesSupplierOwner(p, supplierId)));
    } catch {
      // safe fallback
    }
  }, [supplierId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  return (
    <SupplierViewFrame embedded={embedded} title="Pamphlets Built from Inventory">

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#141A16]">
            Published Pamphlets ({filteredPamphlets.length}{filteredPamphlets.length !== pamphlets.length ? ` of ${pamphlets.length}` : ""})
          </h2>
          <p className="text-xs text-[#526058]">
            Reusable inventory manifests with live total value, weight, and volume. Click any pamphlet card to edit inline.
          </p>
        </div>
        <Button onClick={() => setShowCreateModal(true)}>
          <Plus size={16} />
          Create New Pamphlet
        </Button>
      </div>

      <Card className="p-3">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
          <div className="sm:col-span-2">
            <Input
              label="Search Pamphlets"
              placeholder="Search by pamphlet title, description, or SKU…"
              value={pamSearch}
              onChange={(e) => setPamSearch(e.target.value)}
            />
          </div>
          <div className="flex items-end gap-2">
            <div className="flex-1 min-w-0">
              <Select label="Filter" value={pamFilter} onChange={(e) => setPamFilter(e.target.value)}>
                <option value="all">All pamphlets ({pamphlets.length})</option>
                <option value="with_items">With allocated SKUs</option>
                <option value="empty">Empty (0 SKUs)</option>
                <option value="perishable">Contains perishable / refrigerated</option>
                <option value="fragile">Contains fragile items</option>
              </Select>
            </div>
            {(pamSearch || pamFilter !== "all") && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setPamSearch("");
                  setPamFilter("all");
                }}
              >
                Clear
              </Button>
            )}
          </div>
        </div>
      </Card>

      <Modal open={showCreateModal} title="Create New Pamphlet" subtitle="Select inventory SKUs & quantities" onClose={() => setShowCreateModal(false)}>
        <PamphletCreatorCard
          products={products}
          publishing={publishing}
          onCancel={() => setShowCreateModal(false)}
          onCreate={async (payload) => {
            setPublishing(true);
            try {
              await rustApi.publishPamphlet({
                supplierId,
                title: payload.title,
                content: payload.content,
                skuAllocations: payload.skuAllocations,
              });
              setShowCreateModal(false);
              push(`Published pamphlet with ${payload.skuAllocations.length} inventory items!`, "success");
              await loadAll();
            } catch (err) {
              push(formatAppError(err, "Publish pamphlet").message, "error");
            } finally {
              setPublishing(false);
            }
          }}
        />
      </Modal>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 items-start">
        {filteredPamphlets.length === 0 ? (
          <Card className="p-6 text-xs text-[#526058] md:col-span-2 xl:col-span-3">
            {pamphlets.length === 0 ? (
              <>
                No pamphlets published yet. Click <strong>Create New Pamphlet</strong> to build one from your inventory.
              </>
            ) : (
              "No pamphlets match the current search or filter criteria."
            )}
          </Card>
        ) : (
          filteredPamphlets.map((pam) => (
            <UnifiedPamphletCard
              key={String(pam.id)}
              pamphlet={pam}
              products={products}
              onSaveEdit={async (payload) => {
                try {
                  const res = await rustApi.updatePamphlet(payload.id, {
                    supplierId,
                    title: payload.title,
                    content: payload.content,
                    skuAllocations: payload.skuAllocations,
                  });
                  const updated = (res as unknown as { pamphlet?: Record<string, unknown> })?.pamphlet;
                  setPamphlets((prev) =>
                    prev.map((item) =>
                      String(item.id) === payload.id
                        ? {
                            ...item,
                            ...(updated || {}),
                            title: payload.title,
                            content: payload.content,
                            skuAllocations: payload.skuAllocations,
                          }
                        : item,
                    ),
                  );
                  push(`Updated pamphlet (${payload.skuAllocations.length} inventory items)!`, "success");
                  await loadAll();
                } catch (err) {
                  const formatted = formatAppError(err, "Update pamphlet");
                  push(formatted.message, "error");
                  throw new Error(formatted.message);
                }
              }}
            />
          ))
        )}
      </div>
    </SupplierViewFrame>
  );
}

export function SupplierFinancePage({
  defaultTab = "credit",
  embedded,
  supplierId: overrideSupplierId,
}: { defaultTab?: "credit" | "payouts" | "ledger" } & EmbeddedSupplierProps = {}) {
  const { push } = useToast();
  const { isSupportProxy } = useActiveSupplierId(overrideSupplierId);
  const [tab, setTab] = useState<"credit" | "payouts" | "ledger">(defaultTab);
  const [profiles, setProfiles] = useState<Array<Record<string, any>>>([]);
  const [increaseRequests, setIncreaseRequests] = useState<Array<Record<string, any>>>([]);
  const [payoutRequests, setPayoutRequests] = useState<Array<Record<string, any>>>([]);
  const [handovers, setHandovers] = useState<Array<Record<string, any>>>([]);
  const [journals, setJournals] = useState<Array<Record<string, any>>>([]);
  const [zeroSum, setZeroSum] = useState(true);
  const [tdsData, setTdsData] = useState<{ deductions: Array<Record<string, any>>; summary: Record<string, any> }>({ deductions: [], summary: {} });
  const [bsrCode, setBsrCode] = useState("0210001");
  const [challanNo, setChallanNo] = useState("99401");
  const [busy, setBusy] = useState(false);
  const [bannerError, setBannerError] = useState<FormattedError | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [cRes, pRes, cashRes, jRes, tRes] = await Promise.all([
        rustApi.listCreditProfiles().catch(() => ({ profiles: [] as Record<string, any>[], increaseRequests: [] as Record<string, any>[] })),
        rustApi.listPayouts().catch(() => ({ requests: [] as Record<string, any>[] })),
        rustApi.getCashCustody().catch(() => ({ handovers: [] as Record<string, any>[] })),
        rustApi.listJournalEntries().catch(() => ({ entries: [] as Record<string, any>[], zeroSumBalanced: true })),
        rustApi.getTdsRegister().catch(() => ({ deductions: [] as Record<string, any>[], summary: {} as Record<string, any> })),
      ]);
      setProfiles(cRes.profiles || []);
      setIncreaseRequests(cRes.increaseRequests || []);
      setPayoutRequests(pRes.requests || []);
      setHandovers(cashRes.handovers || []);
      setJournals(jRes.entries || []);
      setZeroSum(Boolean(jRes.zeroSumBalanced));
      setTdsData({ deductions: tRes.deductions || [], summary: tRes.summary || {} });
    } catch {
      // safe fallback
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleDepositChallan(e: FormEvent) {
    e.preventDefault();
    setBannerError(null);
    try {
      const res = (await rustApi.recordTdsChallan({
        taxPeriod: "2026-Q4",
        bsrCode: bsrCode.trim(),
        challanNumber: challanNo.trim(),
      })) as { linkedDeductionsCount?: number };
      await loadAll();
      push(`TDS Challan recorded (${res.linkedDeductionsCount ?? 0} deductions marked DEPOSITED).`, "success");
    } catch (err) {
      const formatted = formatAppError(err, "TDS Challan");
      setBannerError(formatted);
      push(formatted.message, "error");
    }
  }

  async function runPayoutBatch() {
    setBusy(true);
    setBannerError(null);
    try {
      const res = (await rustApi.batchPayout({ hubId: "hub_ongole_central", amountInr: 4850 })) as { utr?: string };
      await loadAll();
      push(`Driver payout batch settled (${res.utr || "IMPS"}) + 1% 194C TDS recorded!`, "success");
    } catch (err) {
      setBannerError(formatAppError(err, "Payout batch"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SupplierViewFrame embedded={embedded} title="Supplier Credit Governance, Settlements & TDS">
      {isSupportProxy && (
        <div className="rounded-[12px] border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-2.5 text-xs text-[#1E3A8A]">
          <strong>Read-only Financial Guardrail:</strong> Payout batch execution and IMPS disbursements are blocked in Support proxy mode.
        </div>
      )}
      {bannerError && (
        <ErrorBanner
          title={bannerError.title}
          code={bannerError.code}
          message={bannerError.message}
          onDismiss={() => setBannerError(null)}
        />
      )}

      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: "credit", label: "Merchant Credit Underwriting" },
            { id: "payouts", label: "Cash Settlements & Driver Payouts" },
            { id: "ledger", label: "Double-Entry Ledger & TDS 194C" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`min-h-[38px] rounded-[8px] border px-3.5 text-xs font-semibold transition-colors ${
              tab === t.id
                ? "border-[#10182C] bg-[#10182C] text-white"
                : "border-[#E2E6E1] bg-white text-[#526058]"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "credit" && (
        <div className="space-y-6">
          {increaseRequests.filter((r) => r.status === "pending").length > 0 && (
            <Card className="space-y-3 border-[#FDE68A] bg-[#FEF3C7]/30">
              <h2 className="text-base font-bold text-[#141A16]">Pending Credit Increase Requests (SUP-04.3)</h2>
              <div className="divide-y divide-[#E2E6E1]">
                {increaseRequests
                  .filter((r) => r.status === "pending")
                  .map((r) => (
                    <div key={String(r.id)} className="py-3 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="text-sm font-semibold text-[#141A16]">
                          {String(r.merchant_id)} · {formatMoney(Number(r.current_limit))} &rarr; {formatMoney(Number(r.requested_limit))}
                        </div>
                        <div className="text-xs text-[#526058]">{String(r.reason)}</div>
                      </div>
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          onClick={async () => {
                            try {
                              await rustApi.reviewCreditIncrease(String(r.id), { decision: "approve", approvedAmount: r.requested_limit });
                              await loadAll();
                              push("Credit limit increase approved!", "success");
                            } catch (err) {
                              push(formatAppError(err, "Approve credit increase").message, "error");
                            }
                          }}
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={async () => {
                            try {
                              await rustApi.reviewCreditIncrease(String(r.id), { decision: "reject" });
                              await loadAll();
                              push("Credit increase rejected.", "info");
                            } catch (err) {
                              push(formatAppError(err, "Reject credit increase").message, "error");
                            }
                          }}
                        >
                          Reject
                        </Button>
                      </div>
                    </div>
                  ))}
              </div>
            </Card>
          )}

          <Card padding="p-0" className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#E2E6E1] bg-[#F7F8F6] text-xs font-semibold text-[#526058]">
                <tr>
                  <th className="px-4 py-3">Merchant Shop</th>
                  <th className="px-4 py-3 text-right">Limit</th>
                  <th className="px-4 py-3 text-right">Utilized</th>
                  <th className="px-4 py-3 text-right">Available</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Governance (UC-30 / UC-31)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E6E1]">
                {profiles.map((p) => {
                  const locked = String(p.status).toUpperCase() === "LOCKED";
  return (
                    <tr key={String(p.id)}>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#141A16]">{String(p.shop_name || p.user_id)}</div>
                        <div className="text-xs text-[#526058]">Score {String(p.score)} · Overdue {formatMoney(Number(p.overdue_amount || 0))}</div>
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums">{formatMoney(Number(p.credit_limit))}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{formatMoney(Number(p.utilized_credit))}</td>
                      <td className="px-4 py-3 text-right font-semibold text-[#10182C] tabular-nums">{formatMoney(Number(p.available_balance))}</td>
                      <td className="px-4 py-3">
                        <Badge tone={locked ? "danger" : "accent"}>{String(p.status)}</Badge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex gap-1.5">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={async () => {
                              try {
                                await rustApi.grantCreditRelief(String(p.user_id), { extendedDays: 14 });
                                await loadAll();
                                push(`Granted 14-day harvest relief to ${String(p.user_id)}.`, "success");
                              } catch (err) {
                                push(formatAppError(err, "Grant credit relief").message, "error");
                              }
                            }}
                          >
                            +14d Relief
                          </Button>
                          <Button
                            size="sm"
                            variant={locked ? "primary" : "danger"}
                            onClick={async () => {
                              try {
                                await rustApi.toggleCreditLockdown(String(p.user_id), locked);
                                await loadAll();
                                push(locked ? "Unlocked credit line." : "Default lockdown applied (403 circuit breaker).", "info");
                              } catch (err) {
                                push(formatAppError(err, "Toggle credit lockdown").message, "error");
                              }
                            }}
                          >
                            {locked ? "Unlock" : "Lock"}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {tab === "payouts" && (
        <div className="space-y-6">
          <Card className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-[#141A16]">Disburse Driver Trip Payouts (Payouts Service :4006)</h2>
              <p className="text-xs text-[#526058]">
                Executes IMPS settlement, deducts 1% 194C TDS, and posts double-entry journal in Finance Service (:4009).
              </p>
            </div>
            <Button onClick={() => void runPayoutBatch()} loading={busy} disabled={isSupportProxy}>
              <CheckCircle size={16} />
              {busy ? "Processing..." : isSupportProxy ? "Blocked in Support Proxy" : "Run ₹4,850 Payout Batch"}
            </Button>
          </Card>

          <Card className="space-y-3">
            <h2 className="text-base font-bold text-[#141A16]">Driver Cash Handover Settlements &amp; Discrepancy Flagging</h2>
            <div className="divide-y divide-[#E2E6E1]">
              {handovers.map((h) => (
                <div key={String(h.handover_id)} className="py-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-[#141A16]">
                      {String(h.from_actor)} &rarr; {String(h.to_actor)}
                    </div>
                    <div className="text-xs text-[#526058] tabular-nums">
                      {String(h.handover_id)} · {formatMoney(Number(h.declared_amount))} · OTP <strong>{String(h.verification_code)}</strong>
                    </div>
                  </div>
                  {h.status === "CONFIRMED" ? (
                    <Badge tone="accent">CONFIRMED</Badge>
                  ) : (
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        onClick={async () => {
                          try {
                            await rustApi.confirmCashHandover({
                              handoverId: h.handover_id,
                              driverId: h.from_actor,
                              receivedAmount: h.declared_amount,
                              verificationCode: h.verification_code,
                            });
                            await loadAll();
                            push(`Confirmed depot cash handover ${String(h.handover_id)}.`, "success");
                          } catch (err) {
                            push(formatAppError(err, "Confirm cash handover").message, "error");
                          }
                        }}
                      >
                        Confirm OTP
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={async () => {
                          try {
                            await rustApi.raiseCashDiscrepancy({
                              driverId: String(h.driver_id || h.driverId || ""),
                              declaredAmount: Number(h.declared_amount),
                              countedAmount: Math.max(0, Number(h.declared_amount) - 500),
                              reason: "CASH_SHORTFALL",
                              notes: "₹500 missing at depot cash count",
                            });
                            await loadAll();
                            push("Shortage flagged! Driver payout custody gate locked (403).", "error");
                          } catch (err) {
                            push(formatAppError(err, "Flag cash shortfall").message, "error");
                          }
                        }}
                      >
                        <WarningCircle size={14} />
                        Flag ₹500 Shortfall
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </Card>

          <Card className="space-y-3">
            <h2 className="text-base font-bold text-[#141A16]">Driver Payout Withdrawal Queue</h2>
            <div className="divide-y divide-[#E2E6E1]">
              {payoutRequests.map((pr) => (
                <div key={String(pr.request_id)} className="py-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-[#141A16]">
                      {String(pr.driver_id)} · Gross {formatMoney(Number(pr.gross_amount))} (Net {formatMoney(Number(pr.net_amount))} after 1% TDS)
                    </div>
                    <div className="text-xs text-[#526058] tabular-nums">
                      {String(pr.request_id)} {pr.utr ? `· ${String(pr.utr)}` : ""}
                    </div>
                  </div>
                  {pr.status === "QUEUED" ? (
                    <Button
                      size="sm"
                      disabled={isSupportProxy}
                      onClick={async () => {
                        try {
                          await rustApi.reviewPayoutRequest(String(pr.request_id), { decision: "approve" });
                          await loadAll();
                          push(`Settled IMPS transfer for ${String(pr.request_id)}.`, "success");
                        } catch (err) {
                          push(formatAppError(err, "Disburse IMPS payout").message, "error");
                        }
                      }}
                    >
                      {isSupportProxy ? "Blocked" : "Disburse IMPS"}
                    </Button>
                  ) : (
                    <Badge tone={pr.status === "SETTLED" ? "accent" : "danger"}>{String(pr.status)}</Badge>
                  )}
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {tab === "ledger" && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <StatTile label="Zero-Sum Invariant" value={zeroSum ? "Balanced" : "Drift"} meta="Debits == Credits (UC-18)" />
            <StatTile label="Pending 194C TDS" value={formatMoney(Number(tdsData.summary.pendingAmount ?? 0))} meta={`${tdsData.summary.pendingCount ?? 0} entries`} />
            <StatTile label="Deposited TDS" value={formatMoney(Number(tdsData.summary.depositedAmount ?? 0))} meta={`${tdsData.summary.depositedCount ?? 0} challan linked`} />
          </div>

          <Card className="space-y-3">
            <h2 className="text-base font-bold text-[#141A16]">Record Section 194C Government TDS Challan (UC-20)</h2>
            <form onSubmit={handleDepositChallan} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <Input label="7-digit Bank BSR Code" value={bsrCode} onChange={(e) => setBsrCode(e.target.value)} hint="7-digit bank branch BSR code" />
              <Input label="Challan Serial No" value={challanNo} onChange={(e) => setChallanNo(e.target.value)} />
              <Button type="submit">Deposit Pending TDS</Button>
            </form>
          </Card>

          <Card padding="p-0" className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2E6E1] bg-[#F7F8F6] font-semibold text-[#526058]">
                <tr>
                  <th className="px-4 py-3">Account</th>
                  <th className="px-4 py-3">Reference &amp; Description</th>
                  <th className="px-4 py-3 text-right">Debit</th>
                  <th className="px-4 py-3 text-right">Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E6E1]">
                {journals.slice(0, 14).map((je) => (
                  <tr key={String(je.id)}>
                    <td className="px-4 py-2.5 font-mono font-semibold text-[#141A16]">{String(je.account)}</td>
                    <td className="px-4 py-2.5 text-[#526058]">{String(je.reference_id)} · {String(je.description)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{Number(je.debit) > 0 ? formatMoney(Number(je.debit)) : "—"}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{Number(je.credit) > 0 ? formatMoney(Number(je.credit)) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}
    </SupplierViewFrame>
  );
}


export function SupplierPartnersPage({ embedded, supplierId: overrideSupplierId }: EmbeddedSupplierProps = {}) {
  const { push } = useToast();
  const { supplierId } = useActiveSupplierId(overrideSupplierId);
  const [drivers, setDrivers] = useState<Array<Record<string, unknown>>>([]);
  const [merchants, setMerchants] = useState<Array<Record<string, unknown>>>([]);
  const [routes, setRoutes] = useState<Array<Record<string, unknown>>>([]);
  const [villages, setVillages] = useState<Array<{ id: string; name: string; pincode: string; lat?: number; lng?: number }>>([]);
  const [loading, setLoading] = useState(true);
  const [partnerRole, setPartnerRole] = useState<"vehicle" | "merchant">("vehicle");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [villageId, setVillageId] = useState("");
  const [routeId, setRouteId] = useState("");
  const [extraInfo, setExtraInfo] = useState("");
  const [saving, setSaving] = useState(false);
  const [editingPartner, setEditingPartner] = useState<{
    id: string;
    role: "vehicle" | "merchant";
    name: string;
    phone: string;
    extraInfo: string;
    villageId: string;
    routeId: string;
    status: string;
  } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [statusBusyId, setStatusBusyId] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [partnerSearch, setPartnerSearch] = useState("");
  const [partnerTypeFilter, setPartnerTypeFilter] = useState<"all" | "vehicle" | "merchant">("all");
  const [partnerStatusFilter, setPartnerStatusFilter] = useState("all");

  const filteredDrivers = useMemo(() => {
    if (partnerTypeFilter === "merchant") return [];
    const q = partnerSearch.trim().toLowerCase();
    return drivers.filter((d) => {
      const dStatus = String(d.status || "approved").toLowerCase();
      if (partnerStatusFilter !== "all" && dStatus !== partnerStatusFilter) return false;
      if (!q) return true;
      const haystack = [
        d.user_id,
        d.id,
        d.display_name,
        d.name,
        d.phone_masked,
        d.phone_number,
        d.vehicle_number,
        d.vehicleNumber,
        d.route_id,
        d.routeId,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [drivers, partnerSearch, partnerTypeFilter, partnerStatusFilter]);

  const filteredMerchants = useMemo(() => {
    if (partnerTypeFilter === "vehicle") return [];
    const q = partnerSearch.trim().toLowerCase();
    return merchants.filter((m) => {
      const mStatus = String(m.status || "approved").toLowerCase();
      if (partnerStatusFilter !== "all" && mStatus !== partnerStatusFilter) return false;
      if (!q) return true;
      const haystack = [
        m.user_id,
        m.id,
        m.display_name,
        m.name,
        m.phone_masked,
        m.phone_number,
        m.shop_details,
        m.shopDetails,
        m.village_id,
        m.villageId,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [merchants, partnerSearch, partnerTypeFilter, partnerStatusFilter]);

  const loadPartners = useCallback(async () => {
    if (!supplierId) return;
    setLoading(true);
    try {
      const [partnerRows, routesRows, villagesRows] = await Promise.all([
        fetchCollectionWithFallback<Record<string, unknown>>(
          Col.UserProfiles,
          [where("supplierId", "==", supplierId)],
          async () => {
            const res = await rustApi.listSupplierPartners(supplierId);
            return [...(res.drivers || []), ...(res.merchants || [])];
          },
          200,
        ),
        fetchCollectionWithFallback<Record<string, unknown>>(
          Col.Routes,
          [where("supplierId", "==", supplierId)],
          async () => (await rustApi.listRoutes({ supplierId })).routes || [],
          100,
        ).catch(() => [] as Record<string, unknown>[]),
        fetchCollectionWithFallback<Record<string, unknown>>(
          Col.Villages,
          [],
          async () => (await rustApi.getHierarchy()).villages || [],
          100,
        ).catch(() => [] as Record<string, unknown>[]),
      ]);
      setDrivers(partnerRows.filter((p) => p.role === "vehicle"));
      setMerchants(partnerRows.filter((p) => p.role === "merchant"));
      setRoutes(routesRows.filter((r) => matchesSupplierOwner(r, supplierId)));
      if (villagesRows.length > 0) {
        const mapped = villagesRows
          .map((v) => ({
            id: String(v.id || v.villageId || ""),
            name: String(v.name || ""),
            pincode: String(v.pincode || ""),
          }))
          .filter((v) => v.id);
        if (mapped.length > 0) {
          setVillages(mapped);
        }
      }
    } catch (err) {
      push(formatAppError(err, "Load partners").message, "error");
    } finally {
      setLoading(false);
    }
  }, [supplierId, push]);

  useEffect(() => {
    void loadPartners();
  }, [loadPartners]);

  async function handleAddPartner(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || !phone.trim()) {
      push("Name and 10-digit mobile number are required.", "error");
      return;
    }
    setSaving(true);
    try {
      await rustApi.createSupplierPartner(supplierId, {
        role: partnerRole,
        name: name.trim(),
        phone: phone.trim(),
        villageId: partnerRole === "merchant" ? villageId : undefined,
        routeId: partnerRole === "vehicle" ? routeId.trim() || undefined : undefined,
        vehicleNumber: partnerRole === "vehicle" ? extraInfo.trim() || undefined : undefined,
        shopDetails: partnerRole === "merchant" ? extraInfo.trim() || undefined : undefined,
      });
      setName("");
      setPhone("");
      setExtraInfo("");
      setShowCreateModal(false);
      push(
        `Associated ${partnerRole === "vehicle" ? "driver" : "merchant"} added to ${supplierId}.`,
        "success",
      );
      await loadPartners();
    } catch (err) {
      push(formatAppError(err, "Add partner").message, "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleSavePartnerEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingPartner) return;
    setSavingEdit(true);
    try {
      await rustApi.updateSupplierPartner(supplierId, editingPartner.id, {
        name: editingPartner.name.trim(),
        phone: editingPartner.phone.trim() || undefined,
        villageId: editingPartner.role === "merchant" ? editingPartner.villageId.trim() || undefined : undefined,
        routeId: editingPartner.role === "vehicle" ? editingPartner.routeId.trim() : undefined,
        status: editingPartner.status,
        vehicleNumber: editingPartner.role === "vehicle" ? editingPartner.extraInfo.trim() : undefined,
        shopDetails: editingPartner.role === "merchant" ? editingPartner.extraInfo.trim() : undefined,
      });
      push("Partner association updated.", "success");
      setEditingPartner(null);
      await loadPartners();
    } catch (err) {
      push(formatAppError(err, "Update partner").message, "error");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handlePartnerStatusChange(
    partnerId: string,
    partnerName: string,
    nextStatus: "approved" | "suspended" | "pending" | "rejected",
  ) {
    setStatusBusyId(partnerId);
    try {
      await rustApi.updateSupplierPartner(supplierId, partnerId, { status: nextStatus });
      push(
        nextStatus === "approved"
          ? `${partnerName} approved.`
          : nextStatus === "suspended"
            ? `${partnerName} suspended.`
            : `${partnerName} status set to ${nextStatus}.`,
        nextStatus === "approved" ? "success" : "info",
      );
      await loadPartners();
    } catch (err) {
      push(formatAppError(err, "Update partner status").message, "error");
    } finally {
      setStatusBusyId(null);
    }
  }

  async function handleDisassociatePartner() {
    if (!editingPartner) return;
    setSavingEdit(true);
    try {
      await rustApi.updateSupplierPartner(supplierId, editingPartner.id, {
        disassociate: true,
      });
      push(`${editingPartner.name} disassociated from ${supplierId}.`, "success");
      setEditingPartner(null);
      await loadPartners();
    } catch (err) {
      push(formatAppError(err, "Disassociate partner").message, "error");
    } finally {
      setSavingEdit(false);
    }
  }

  const totalPartners = drivers.length + merchants.length;
  const visiblePartners = filteredDrivers.length + filteredMerchants.length;

  return (
    <SupplierViewFrame embedded={embedded} title="Associated Drivers & Merchants">

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#141A16]">
            Associated Drivers &amp; Merchants ({visiblePartners}{visiblePartners !== totalPartners ? ` of ${totalPartners}` : ""})
          </h2>
          <p className="text-xs text-[#526058]">
            Manage drivers and merchants linked to {supplierId}. Click Edit on any partner to update or disassociate.
          </p>
        </div>
        <Button onClick={() => setShowCreateModal(true)}>
          <Plus size={16} />
          Add Driver / Merchant
        </Button>
      </div>

      <Card className="p-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 items-end">
          <div className="lg:col-span-2">
            <Input
              label="Search Partners"
              placeholder="Search by name, phone, vehicle number, shop, or village…"
              value={partnerSearch}
              onChange={(e) => setPartnerSearch(e.target.value)}
            />
          </div>
          <Select
            label="Partner Type"
            value={partnerTypeFilter}
            onChange={(e) => setPartnerTypeFilter(e.target.value as "all" | "vehicle" | "merchant")}
          >
            <option value="all">All partners ({totalPartners})</option>
            <option value="vehicle">Drivers ({drivers.length})</option>
            <option value="merchant">Merchants ({merchants.length})</option>
          </Select>
          <div className="flex items-end gap-2">
            <div className="flex-1 min-w-0">
              <Select label="Status" value={partnerStatusFilter} onChange={(e) => setPartnerStatusFilter(e.target.value)}>
                <option value="all">All statuses</option>
                <option value="approved">Approved</option>
                <option value="pending">Pending</option>
                <option value="suspended">Suspended</option>
                <option value="rejected">Rejected</option>
              </Select>
            </div>
            {(partnerSearch || partnerTypeFilter !== "all" || partnerStatusFilter !== "all") && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setPartnerSearch("");
                  setPartnerTypeFilter("all");
                  setPartnerStatusFilter("all");
                }}
              >
                Clear
              </Button>
            )}
          </div>
        </div>
      </Card>

      <Modal
        open={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        title="Add Driver or Merchant"
        subtitle={`Creates a Firebase Auth & UserProfiles account linked to ${supplierId}`}
      >
        <form onSubmit={handleAddPartner} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Partner Type"
              value={partnerRole}
              onChange={(e) => setPartnerRole(e.target.value as "vehicle" | "merchant")}
            >
              <option value="vehicle">Driver (Vehicle)</option>
              <option value="merchant">Merchant</option>
            </Select>
            <Input
              label="Full / Shop Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={partnerRole === "vehicle" ? "Ramesh Naidu" : "Sri Sai Kirana"}
              required
            />
            <Input
              label="Mobile Number"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+919876543210"
              required
            />
            <Input
              label={partnerRole === "vehicle" ? "Vehicle Number" : "Shop Address"}
              value={extraInfo}
              onChange={(e) => setExtraInfo(e.target.value)}
              placeholder={partnerRole === "vehicle" ? "AP 27 Z 4821" : "Main Road, Maddipadu"}
            />
            <div className="sm:col-span-2">
              {partnerRole === "vehicle" ? (
                routes.length > 0 ? (
                  <Select
                    label="Assigned Route"
                    value={routeId}
                    onChange={(e) => setRouteId(e.target.value)}
                  >
                    <option value="">Unassigned</option>
                    {routes.map((r) => {
                      const rid = String(r.routeId || r.id || "");
                      return (
                        <option key={rid} value={rid}>
                          {String(r.name || rid)}
                        </option>
                      );
                    })}
                  </Select>
                ) : (
                  <Input
                    label="Assigned Route ID"
                    value={routeId}
                    onChange={(e) => setRouteId(e.target.value)}
                    placeholder="route_ongole_01"
                  />
                )
              ) : (
                <Select
                  label="Assigned Village"
                  value={villageId}
                  onChange={(e) => setVillageId(e.target.value)}
                >
                  {villageId && !villages.some((v) => v.id === villageId) && (
                    <option value={villageId}>{villageId}</option>
                  )}
                  {villages.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} {v.pincode ? `(${v.pincode})` : ""}
                    </option>
                  ))}
                </Select>
              )}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
            <Button type="button" variant="secondary" onClick={() => setShowCreateModal(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              <Plus size={16} />
              Save {partnerRole === "vehicle" ? "Driver" : "Merchant"}
            </Button>
          </div>
        </form>
      </Modal>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {partnerTypeFilter !== "merchant" && (
          <Card className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[#141A16]">
                Associated Drivers ({filteredDrivers.length}{filteredDrivers.length !== drivers.length ? ` of ${drivers.length}` : ""})
              </h2>
              <Badge tone="info">vehicle</Badge>
            </div>
            {loading ? (
              <p className="text-xs text-[#526058]">Loading drivers...</p>
            ) : filteredDrivers.length === 0 ? (
              <p className="text-xs text-[#526058]">
                {drivers.length === 0 ? "No drivers associated with this supplier yet." : "No drivers match the current search or filter."}
              </p>
            ) : (
              <div className="divide-y divide-[#E2E6E1]">
                {filteredDrivers.map((d) => {
                const pid = String(d.user_id || d.id || "");
                const dName = resolveDriverDisplayName(d, pid);
                const dVeh = String(d.vehicle_number || d.vehicleNumber || "");
                const dRoute = String(d.route_id || d.routeId || d.assignedRouteId || "");
                const dRouteLabel =
                  routes.find((r) => String(r.routeId || r.id) === dRoute)?.name || dRoute || "No route";
                const dStatus = String(d.status || "pending").toLowerCase();
                const badgeTone =
                  dStatus === "approved" || dStatus === "active"
                    ? "accent"
                    : dStatus === "pending"
                      ? "warning"
                      : "danger";
                return (
                  <div key={pid} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-bold text-[#141A16]">{dName}</div>
                      <div className="text-[#526058]">
                        {String(d.phone_masked || "")} &middot; {dVeh || "No vehicle"} &middot; {String(dRouteLabel)}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={badgeTone}>{dStatus}</Badge>
                      {dStatus === "pending" || dStatus === "rejected" ? (
                        <Button
                          size="sm"
                          loading={statusBusyId === pid}
                          onClick={() => void handlePartnerStatusChange(pid, dName, "approved")}
                        >
                          Approve
                        </Button>
                      ) : dStatus === "suspended" ? (
                        <Button
                          size="sm"
                          loading={statusBusyId === pid}
                          onClick={() => void handlePartnerStatusChange(pid, dName, "approved")}
                        >
                          Reactivate
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={statusBusyId === pid}
                          onClick={() => void handlePartnerStatusChange(pid, dName, "suspended")}
                        >
                          Suspend
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          setEditingPartner({
                            id: pid,
                            role: "vehicle",
                            name: dName,
                            phone: String(d.phone_number || d.phone || ""),
                            extraInfo: dVeh,
                            villageId: "",
                            routeId: dRoute,
                            status: dStatus,
                          })
                        }
                      >
                        Edit
                      </Button>
                    </div>
                  </div>
                );
                })}
              </div>
            )}
          </Card>
        )}

        {partnerTypeFilter !== "vehicle" && (
          <Card className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[#141A16]">
                Associated Merchants ({filteredMerchants.length}{filteredMerchants.length !== merchants.length ? ` of ${merchants.length}` : ""})
              </h2>
              <Badge tone="info">merchant</Badge>
            </div>
            {loading ? (
              <p className="text-xs text-[#526058]">Loading merchants...</p>
            ) : filteredMerchants.length === 0 ? (
              <p className="text-xs text-[#526058]">
                {merchants.length === 0 ? "No merchants associated with this supplier yet." : "No merchants match the current search or filter."}
              </p>
            ) : (
              <div className="divide-y divide-[#E2E6E1]">
                {filteredMerchants.map((m) => {
                const pid = String(m.user_id || m.id || "");
                const mName = String(m.display_name || m.name || pid);
                const mShop = String(m.shop_details || m.shopDetails || "");
                const mVil = String(m.village_id || m.villageId || "");
                const mStatus = String(m.status || "approved");
                return (
                  <div key={pid} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-bold text-[#141A16]">{mName}</div>
                      <div className="text-[#526058]">
                        {String(m.phone_masked || "")} &middot; {mShop || mVil}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone={mStatus === "suspended" ? "warning" : "accent"}>{mStatus}</Badge>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          setEditingPartner({
                            id: pid,
                            role: "merchant",
                            name: mName,
                            phone: String(m.phone_number || m.phone || ""),
                            extraInfo: mShop,
                            villageId: mVil,
                            routeId: "",
                            status: mStatus,
                          })
                        }
                      >
                        Edit
                      </Button>
                    </div>
                  </div>
                );
                })}
              </div>
            )}
          </Card>
        )}
      </div>

      <Modal
        open={Boolean(editingPartner)}
        onClose={() => setEditingPartner(null)}
        title={`Review & Edit ${editingPartner?.role === "vehicle" ? "Driver" : "Merchant"}`}
      >
        {editingPartner && (
          <form onSubmit={handleSavePartnerEdit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="Full / Shop Name"
                value={editingPartner.name}
                onChange={(e) => setEditingPartner((p) => (p ? { ...p, name: e.target.value } : p))}
                required
              />
              <Input
                label="Mobile Number"
                type="tel"
                value={editingPartner.phone}
                onChange={(e) => setEditingPartner((p) => (p ? { ...p, phone: e.target.value } : p))}
                placeholder="+919876543210 (leave blank to keep current)"
              />
            </div>
            <Input
              label={editingPartner.role === "vehicle" ? "Vehicle Registration Number" : "Shop Address"}
              value={editingPartner.extraInfo}
              onChange={(e) => setEditingPartner((p) => (p ? { ...p, extraInfo: e.target.value } : p))}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {editingPartner.role === "vehicle" ? (
                routes.length > 0 ? (
                  <Select
                    label="Assigned Route"
                    value={editingPartner.routeId}
                    onChange={(e) => setEditingPartner((p) => (p ? { ...p, routeId: e.target.value } : p))}
                  >
                    <option value="">Unassigned</option>
                    {editingPartner.routeId &&
                      !routes.some((r) => String(r.routeId || r.id) === editingPartner.routeId) && (
                        <option value={editingPartner.routeId}>{editingPartner.routeId}</option>
                      )}
                    {routes.map((r) => {
                      const rid = String(r.routeId || r.id || "");
                      return (
                        <option key={rid} value={rid}>
                          {String(r.name || rid)}
                        </option>
                      );
                    })}
                  </Select>
                ) : (
                  <Input
                    label="Assigned Route ID"
                    value={editingPartner.routeId}
                    onChange={(e) => setEditingPartner((p) => (p ? { ...p, routeId: e.target.value } : p))}
                    placeholder="route_ongole_01"
                  />
                )
              ) : (
                <Select
                  label="Assigned Village"
                  value={editingPartner.villageId}
                  onChange={(e) => setEditingPartner((p) => (p ? { ...p, villageId: e.target.value } : p))}
                >
                  {editingPartner.villageId && !villages.some((v) => v.id === editingPartner.villageId) && (
                    <option value={editingPartner.villageId}>{editingPartner.villageId}</option>
                  )}
                  {villages.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} {v.pincode ? `(${v.pincode})` : ""}
                    </option>
                  ))}
                </Select>
              )}
              <Select
                label="Association Status"
                value={editingPartner.status}
                onChange={(e) => setEditingPartner((p) => (p ? { ...p, status: e.target.value } : p))}
              >
                <option value="approved">Approved</option>
                <option value="pending">Pending</option>
                <option value="suspended">Suspended</option>
                <option value="rejected">Rejected</option>
              </Select>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#DCE4EC]">
              <Button
                type="button"
                variant="danger"
                size="sm"
                loading={savingEdit}
                onClick={() => void handleDisassociatePartner()}
              >
                Disassociate
              </Button>
              <div className="flex gap-2">
                <Button type="button" variant="secondary" onClick={() => setEditingPartner(null)}>
                  Cancel
                </Button>
                <Button type="submit" loading={savingEdit}>
                  Save Changes
                </Button>
              </div>
            </div>
          </form>
        )}
      </Modal>
    </SupplierViewFrame>
  );
}


interface RouteStopItem {
  id: string;
  name: string;
  lat?: number;
  lng?: number;
}

function RouteStopsSelector({
  villages,
  stops,
  onChange,
}: {
  villages: Array<{ id: string; name: string; pincode: string; lat?: number; lng?: number }>;
  stops: RouteStopItem[];
  onChange: (next: RouteStopItem[]) => void;
}) {
  const [pickId, setPickId] = useState("");
  const [stopMetrics, setStopMetrics] = useState<Record<string, StopOriginMetric>>({});
  const available = villages.filter((v) => !stops.some((s) => s.id === v.id || s.name.toLowerCase() === v.name.toLowerCase()));

  const enrichedStops = useMemo(
    () =>
      stops.map((s) => {
        if (typeof s.lat === "number" && typeof s.lng === "number") return s;
        const match = villages.find((v) => v.id === s.id || v.name.toLowerCase() === s.name.toLowerCase());
        return match ? { ...s, lat: match.lat, lng: match.lng } : s;
      }),
    [stops, villages],
  );

  const handleMetricsChange = useCallback((metrics: Record<string, StopOriginMetric>) => {
    setStopMetrics(metrics);
  }, []);

  function addStop(idToAdd: string) {
    if (!idToAdd) return;
    const found = villages.find((v) => v.id === idToAdd);
    if (!found) return;
    onChange([...stops, { id: found.id, name: found.name, lat: found.lat, lng: found.lng }]);
    setPickId("");
  }

  function moveStop(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= stops.length) return;
    const copy = [...stops];
    const [item] = copy.splice(index, 1);
    if (!item) return;
    copy.splice(target, 0, item);
    onChange(copy);
  }

  function removeStop(index: number) {
    onChange(stops.filter((_, i) => i !== index));
  }

  return (
    <div className="space-y-2">
      <div className="flex items-end gap-2">
        <div className="flex-1 min-w-0">
          <Select
            label="Add Village Stop (in order)"
            value={pickId}
            onChange={(e) => {
              const val = e.target.value;
              setPickId(val);
              addStop(val);
            }}
          >
            <option value="">
              {available.length > 0 ? "Select a village to add…" : villages.length === 0 ? "No villages configured" : "All villages added"}
            </option>
            {available.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name} {v.pincode ? `(${v.pincode})` : ""}
              </option>
            ))}
          </Select>
        </div>
      </div>
      {stops.length > 0 && (
        <div className="rounded-xl border border-[#E2E6E1] bg-[#F7F8F6] divide-y divide-[#E2E6E1]">
          {enrichedStops.map((stop, idx) => {
            const metric = stopMetrics[stop.id];
            return (
              <div key={`${stop.id}-${idx}`} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#0A7B71] text-[11px] font-bold text-white tabular-nums">
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold text-[#141A16] truncate">{stop.name}</div>
                    {idx === 0 ? (
                      <div className="text-[11px] text-[#0A7B71] font-medium">Origin</div>
                    ) : metric ? (
                      <div className="text-[11px] text-[#526058] tabular-nums">
                        {metric.distanceText} · {metric.durationText} from origin
                      </div>
                    ) : null}
                  </div>
                </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={idx === 0}
                  onClick={() => moveStop(idx, -1)}
                  title="Move up"
                >
                  &uarr;
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={idx === stops.length - 1}
                  onClick={() => moveStop(idx, 1)}
                  title="Move down"
                >
                  &darr;
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => removeStop(idx)}
                  title="Remove stop"
                >
                  &times;
                </Button>
              </div>
            </div>
            );
          })}
        </div>
      )}
      <RouteMapPreview
        stops={enrichedStops}
        onMetricsChange={handleMetricsChange}
      />
    </div>
  );
}

export function SupplierRoutesPage({ embedded, supplierId: overrideSupplierId }: EmbeddedSupplierProps = {}) {
  const { push } = useToast();
  const { supplierId } = useActiveSupplierId(overrideSupplierId);
  const [routes, setRoutes] = useState<Array<Record<string, unknown>>>([]);
  const [villages, setVillages] = useState<Array<{ id: string; name: string; pincode: string; lat?: number; lng?: number }>>([]);
  const [routeName, setRouteName] = useState("");
  const [routeKm, setRouteKm] = useState("42");
  const [selectedStops, setSelectedStops] = useState<RouteStopItem[]>([]);
  const [editRoute, setEditRoute] = useState<{
    id: string;
    name: string;
    km: string;
    stops: RouteStopItem[];
  } | null>(null);
  const [savingRoute, setSavingRoute] = useState(false);
  const [deleteRouteTarget, setDeleteRouteTarget] = useState<{ id: string; name: string } | null>(null);
  const [deletingRoute, setDeletingRoute] = useState(false);
  const [creating, setCreating] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [routeSearch, setRouteSearch] = useState("");
  const [routeFilter, setRouteFilter] = useState("all");

  const filteredRoutes = useMemo(() => {
    const q = routeSearch.trim().toLowerCase();
    return routes.filter((r) => {
      const km = Number(r.length_km || r.lengthKm || 0);
      const stopsList = Array.isArray(r.villages)
        ? (r.villages as Array<Record<string, unknown>>).map((v) => String(v?.name || v || ""))
        : Array.isArray(r.stops)
          ? (r.stops as unknown[]).map(String)
          : [];
      if (routeFilter === "short" && km > 30) return false;
      if (routeFilter === "medium" && (km <= 30 || km > 80)) return false;
      if (routeFilter === "long" && km <= 80) return false;
      if (routeFilter === "multi_stop" && stopsList.length < 3) return false;
      if (!q) return true;
      const haystack = [r.id, r.routeId, r.name, r.origin, r.destination, ...stopsList]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [routes, routeSearch, routeFilter]);

  const loadRoutes = useCallback(async () => {
    if (!supplierId) return;
    try {
      const [routesRows, villagesRows] = await Promise.all([
        fetchCollectionWithFallback<Record<string, unknown>>(
          Col.Routes,
          [where("supplierId", "==", supplierId)],
          async () => (await rustApi.listRoutes({ supplierId })).routes || [],
          100,
        ),
        fetchCollectionWithFallback<Record<string, unknown>>(
          Col.Villages,
          [],
          async () => (await rustApi.getHierarchy()).villages || [],
          100,
        ).catch(() => [] as Record<string, unknown>[]),
      ]);
      setRoutes(routesRows.filter((r) => matchesSupplierOwner(r, supplierId)));
      if (villagesRows.length > 0) {
        const mapped = villagesRows
          .map((v) => {
            const loc = v.location as { latitude?: number; longitude?: number; lat?: number; lng?: number } | undefined;
            const rawLat = loc?.latitude ?? loc?.lat ?? v.latitude ?? v.lat;
            const rawLng = loc?.longitude ?? loc?.lng ?? v.longitude ?? v.lng;
            const lat = typeof rawLat === "number" ? rawLat : Number(rawLat);
            const lng = typeof rawLng === "number" ? rawLng : Number(rawLng);
            return {
              id: String(v.id || v.villageId || ""),
              name: String(v.name || ""),
              pincode: String(v.pincode || ""),
              lat: Number.isFinite(lat) && lat !== 0 ? lat : undefined,
              lng: Number.isFinite(lng) && lng !== 0 ? lng : undefined,
            };
          })
          .filter((v) => v.id && v.name);
        if (mapped.length > 0) {
          setVillages(mapped);
        }
      }
    } catch {
      // safe fallback
    }
  }, [supplierId]);

  useEffect(() => {
    void loadRoutes();
  }, [loadRoutes]);

  async function handleCreateRoute(e: FormEvent) {
    e.preventDefault();
    if (!routeName.trim() || selectedStops.length === 0) {
      push("Route name and at least one village stop are required.", "error");
      return;
    }
    setCreating(true);
    try {
      const trimmedName = routeName.trim();
      const id = `rte_${trimmedName.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 20)}`;
      const stopNames = selectedStops.map((s) => s.name);
      const villageIds = selectedStops.map((s) => s.id).filter(Boolean);
      const cleanStops = selectedStops.map((s) => {
        const entry: Record<string, unknown> = { id: s.id, name: s.name };
        if (typeof s.lat === "number" && Number.isFinite(s.lat)) entry.lat = s.lat;
        if (typeof s.lng === "number" && Number.isFinite(s.lng)) entry.lng = s.lng;
        return entry;
      });
      const routePayload: Record<string, unknown> = {
        id,
        routeId: id,
        supplierId,
        name: trimmedName,
        origin: stopNames[0] || "",
        destination: stopNames[stopNames.length - 1] || "",
        lengthKm: Number(routeKm || 30),
        stops: stopNames,
        villageIds,
        villages: cleanStops,
        status: "active",
      };
      await rustApi.upsertRoute(id, routePayload);
      setRoutes((prev) => {
        const exists = prev.some((r) => String(r.id || r.routeId || "") === id);
        return exists
          ? prev.map((r) => (String(r.id || r.routeId || "") === id ? { ...r, ...routePayload } : r))
          : [routePayload, ...prev];
      });
      setRouteName("");
      setSelectedStops([]);
      setShowCreateModal(false);
      push(`Route "${trimmedName}" saved.`, "success");
    } catch (err) {
      push(formatAppError(err, "Create route").message, "error");
    } finally {
      setCreating(false);
    }
  }

  async function handleSaveEditRoute(e: FormEvent) {
    e.preventDefault();
    if (!editRoute || !editRoute.name.trim() || editRoute.stops.length === 0) {
      push("Route name and at least one village stop are required.", "error");
      return;
    }
    setSavingRoute(true);
    try {
      const stopNames = editRoute.stops.map((s) => s.name);
      const villageIds = editRoute.stops.map((s) => s.id).filter(Boolean);
      const cleanStops = editRoute.stops.map((s) => {
        const entry: Record<string, unknown> = { id: s.id, name: s.name };
        if (typeof s.lat === "number" && Number.isFinite(s.lat)) entry.lat = s.lat;
        if (typeof s.lng === "number" && Number.isFinite(s.lng)) entry.lng = s.lng;
        return entry;
      });
      const existingRoute = routes.find((r) => String(r.id || r.routeId || "") === editRoute.id);
      const effectiveSupplierId = String(existingRoute?.supplierId || existingRoute?.supplier_id || supplierId || "");
      const savedPatch: Record<string, unknown> = {
        id: editRoute.id,
        routeId: editRoute.id,
        supplierId: effectiveSupplierId,
        name: editRoute.name.trim(),
        origin: stopNames[0] || "",
        destination: stopNames[stopNames.length - 1] || "",
        lengthKm: Number(editRoute.km || 30),
        stops: stopNames,
        villageIds,
        villages: cleanStops,
      };
      await rustApi.upsertRoute(editRoute.id, savedPatch);
      setRoutes((prev) =>
        prev.map((r) => {
          const rid = String(r.id || r.routeId || "");
          return rid === editRoute.id ? { ...r, ...savedPatch } : r;
        }),
      );
      setEditRoute(null);
      push(`Updated route "${String(savedPatch.name)}".`, "success");
    } catch (err) {
      push(formatAppError(err, "Update route").message, "error");
    } finally {
      setSavingRoute(false);
    }
  }

  async function handleConfirmDeleteRoute() {
    if (!deleteRouteTarget) return;
    const { id, name } = deleteRouteTarget;
    setDeletingRoute(true);
    try {
      let backendDeleted = false;
      try {
        await rustApi.deleteRoute(id);
        backendDeleted = true;
      } catch (err) {
        const status = (err as { status?: number })?.status;
        if (status === 409 || status === 403 || status === 401) {
          push(formatAppError(err, "Delete route").message, "error");
          return;
        }
        // If route isn't in gigs-service yet (404) or gateway is offline, verify no active gigs in Firestore.
        const gigRows = await queryDocuments<Record<string, unknown>>(
          Col.Gigs,
          [where("supplierId", "==", supplierId), where("routeId", "==", id)],
          25,
        ).catch(() => ({ rows: [] as Record<string, unknown>[] }));
        const hasActiveGig = gigRows.rows.some((g) => {
          const st = String(g.status || "").toLowerCase();
          return st !== "cancelled" && st !== "completed" && st !== "inactive";
        });
        if (hasActiveGig) {
          push("Cannot delete route while active or scheduled gigs reference it.", "error");
          return;
        }
      }

      // Ensure Firestore record is removed immediately (idempotent if outbox already deleted it).
      await deleteDoc(doc(getDb(), Col.Routes, id)).catch((fsErr) => {
        if (!backendDeleted) throw fsErr;
      });

      setRoutes((prev) => prev.filter((r) => String(r.id || r.routeId || "") !== id));
      if (editRoute?.id === id) setEditRoute(null);
      setDeleteRouteTarget(null);
      push(`Deleted route "${name}".`, "success");
    } catch (err) {
      push(formatAppError(err, "Delete route").message, "error");
    } finally {
      setDeletingRoute(false);
    }
  }

  return (
    <SupplierViewFrame embedded={embedded} title="Corridor Routes">

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#141A16]">
            Corridor Routes ({filteredRoutes.length}{filteredRoutes.length !== routes.length ? ` of ${routes.length}` : ""})
          </h2>
          <p className="text-xs text-[#526058]">
            Define delivery corridor routes and village stops for gig dispatch. Click any route card to edit.
          </p>
        </div>
        <Button onClick={() => setShowCreateModal(true)}>
          <Plus size={16} />
          Create New Route
        </Button>
      </div>

      <Card className="p-3">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
          <div className="sm:col-span-2">
            <Input
              label="Search Routes"
              placeholder="Search by route name, ID, origin, destination, or village stop…"
              value={routeSearch}
              onChange={(e) => setRouteSearch(e.target.value)}
            />
          </div>
          <div className="flex items-end gap-2">
            <div className="flex-1 min-w-0">
              <Select label="Filter" value={routeFilter} onChange={(e) => setRouteFilter(e.target.value)}>
                <option value="all">All routes ({routes.length})</option>
                <option value="short">Short (&le; 30 km)</option>
                <option value="medium">Medium (31–80 km)</option>
                <option value="long">Long (&gt; 80 km)</option>
                <option value="multi_stop">Multi-stop (3+ villages)</option>
              </Select>
            </div>
            {(routeSearch || routeFilter !== "all") && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setRouteSearch("");
                  setRouteFilter("all");
                }}
              >
                Clear
              </Button>
            )}
          </div>
        </div>
      </Card>

      <Modal
        open={showCreateModal}
        title="Create New Corridor Route"
        subtitle="Define route name, distance, and ordered village stops"
        onClose={() => setShowCreateModal(false)}
      >
        <form onSubmit={handleCreateRoute} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <Input label="Route Name" value={routeName} onChange={(e) => setRouteName(e.target.value)} placeholder="Ongole - Addanki Loop" required />
            </div>
            <Input label="Length (km)" type="number" value={routeKm} onChange={(e) => setRouteKm(e.target.value)} />
          </div>
          <RouteStopsSelector
            villages={villages}
            stops={selectedStops}
            onChange={setSelectedStops}
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
            <Button type="button" variant="secondary" onClick={() => setShowCreateModal(false)}>Cancel</Button>
            <Button type="submit" loading={creating} disabled={!routeName.trim() || selectedStops.length === 0}>
              <Plus size={16} />
              Save Route
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(editRoute)} title={editRoute?.name || "Edit Route"} onClose={() => setEditRoute(null)}>
        {editRoute && (
          <form onSubmit={handleSaveEditRoute} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <Input label="Route Name" value={editRoute.name} onChange={(e) => setEditRoute({ ...editRoute, name: e.target.value })} required />
              </div>
              <Input label="Length (km)" type="number" value={editRoute.km} onChange={(e) => setEditRoute({ ...editRoute, km: e.target.value })} />
            </div>
            <RouteStopsSelector
              villages={villages}
              stops={editRoute.stops}
              onChange={(next) => setEditRoute({ ...editRoute, stops: next })}
            />
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#E2E6E1]">
              <Button
                type="button"
                variant="danger"
                size="sm"
                onClick={() => setDeleteRouteTarget({ id: editRoute.id, name: editRoute.name })}
              >
                <Trash size={14} />
                Delete Route
              </Button>
              <div className="flex items-center gap-2">
                <Button type="button" variant="secondary" onClick={() => setEditRoute(null)}>Cancel</Button>
                <Button type="submit" loading={savingRoute} disabled={!editRoute.name.trim() || editRoute.stops.length === 0}>Save</Button>
              </div>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={Boolean(deleteRouteTarget)}
        title="Delete Route"
        subtitle={deleteRouteTarget ? `ID: ${deleteRouteTarget.id}` : undefined}
        onClose={() => !deletingRoute && setDeleteRouteTarget(null)}
      >
        {deleteRouteTarget && (
          <div className="space-y-4">
            <div className="rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
              This will permanently delete <strong>{deleteRouteTarget.name}</strong>. Routes referenced by active or scheduled gigs cannot be deleted.
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
              <Button
                type="button"
                variant="secondary"
                disabled={deletingRoute}
                onClick={() => setDeleteRouteTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                loading={deletingRoute}
                onClick={() => void handleConfirmDeleteRoute()}
              >
                <Trash size={14} />
                {deletingRoute ? "Deleting..." : "Confirm Delete"}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 items-start">
        {filteredRoutes.length === 0 ? (
          <Card className="p-6 text-xs text-[#526058] md:col-span-2 xl:col-span-3">
            {routes.length === 0 ? (
              <>
                No corridor routes configured yet. Click <strong>Create New Route</strong> to add your first route.
              </>
            ) : (
              "No routes match the current search or filter criteria."
            )}
          </Card>
        ) : (
          filteredRoutes.map((r) => {
            const rawStops = Array.isArray(r.villages) && r.villages.length > 0
              ? r.villages
              : Array.isArray(r.stops)
                ? r.stops
                : [];
            const stopItems: RouteStopItem[] = rawStops
              .map((entry) => {
                if (entry && typeof entry === "object") {
                  const obj = entry as Record<string, unknown>;
                  const id = String(obj.id || obj.villageId || obj.name || "");
                  const name = String(obj.name || obj.villageName || id);
                  const match = villages.find((v) => v.id === id || v.name.toLowerCase() === name.toLowerCase());
                  const rawLat = obj.lat ?? obj.latitude ?? match?.lat;
                  const rawLng = obj.lng ?? obj.longitude ?? match?.lng;
                  const lat = typeof rawLat === "number" && Number.isFinite(rawLat) ? rawLat : undefined;
                  const lng = typeof rawLng === "number" && Number.isFinite(rawLng) ? rawLng : undefined;
                  return { id, name, lat, lng };
                }
                const str = String(entry || "").trim();
                const match = villages.find((v) => v.id === str || v.name.toLowerCase() === str.toLowerCase());
                return match ? { id: match.id, name: match.name, lat: match.lat, lng: match.lng } : { id: str, name: str };
              })
              .filter((s) => s.name);
            const vList = stopItems.map((s) => s.name);
            const openEdit = () =>
              setEditRoute({
                id: String(r.id),
                name: String(r.name || ""),
                km: String(r.length_km || r.lengthKm || 30),
                stops: stopItems,
              });
            return (
              <div
                key={String(r.id)}
                className="cursor-pointer"
                onClick={openEdit}
              >
                <Card
                  padding="p-3.5"
                  className="space-y-2.5 transition-colors hover:border-[#0A7B71]/50"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-[#141A16] truncate">{String(r.name || r.id)}</h3>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <Badge tone="neutral">{String(r.length_km || r.lengthKm || 0)} km</Badge>
                      <Button size="sm" variant="secondary" onClick={openEdit}>
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        aria-label={`Delete ${String(r.name || r.id)}`}
                        onClick={() =>
                          setDeleteRouteTarget({
                            id: String(r.id || r.routeId || ""),
                            name: String(r.name || r.id || "Route"),
                          })
                        }
                      >
                        <Trash size={14} />
                        Delete
                      </Button>
                    </div>
                  </div>
                  {vList.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {vList.map((stop, idx) => (
                        <span
                          key={`${stop}-${idx}`}
                          className="inline-flex items-center gap-1 rounded-full border border-[#E2E6E1] bg-[#F7F8F6] px-2 py-0.5 text-[11px] text-[#141A16]"
                        >
                          <span className="font-bold text-[#0A7B71]">{idx + 1}.</span>
                          {stop}
                        </span>
                      ))}
                    </div>
                  )}
                </Card>
              </div>
            );
          })
        )}
      </div>
    </SupplierViewFrame>
  );
}

export function SupplierSchedulePage({ embedded, supplierId: overrideSupplierId }: EmbeddedSupplierProps = {}) {
  const { push } = useToast();
  const { supplierId } = useActiveSupplierId(overrideSupplierId);
  const [schedules, setSchedules] = useState<Array<Record<string, unknown>>>([]);
  const [name, setName] = useState("");
  const [routeId, setRouteId] = useState("");
  const [defaultVehicleId, setDefaultVehicleId] = useState("");
  const [departureTime, setDepartureTime] = useState("06:30");
  const [daysInput, setDaysInput] = useState("MON,WED,FRI");
  const [saving, setSaving] = useState(false);

  const loadSchedules = useCallback(async () => {
    try {
      const res = await rustApi.listDispatchSchedules(supplierId);
      setSchedules(res.schedules || []);
    } catch {
      // safe fallback
    }
  }, [supplierId]);

  useEffect(() => {
    void loadSchedules();
  }, [loadSchedules]);

  async function handleCreateSchedule(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || !routeId.trim()) return;
    setSaving(true);
    try {
      const daysOfWeek = daysInput
        .split(",")
        .map((d) => d.trim().toUpperCase())
        .filter(Boolean);
      await rustApi.createDispatchSchedule({
        name: name.trim(),
        routeId: routeId.trim(),
        defaultVehicleId: defaultVehicleId.trim() || undefined,
        daysOfWeek,
        departureTime: departureTime.trim() || "06:30",
      });
      setName("");
      await loadSchedules();
      push("Saved recurring dispatch schedule template.", "success");
    } catch (err) {
      push(formatAppError(err, "Create schedule").message, "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleGenerateGig(scheduleId: string) {
    try {
      const res = await rustApi.generateScheduleGigs(scheduleId, {});
      push(`Pre-staged gig ${String(res.gig?.id || "")} from schedule.`, "success");
    } catch (err) {
      push(formatAppError(err, "Generate gig").message, "error");
    }
  }

  return (
    <SupplierViewFrame embedded={embedded} title="Hub Working Days & Dispatch Schedules">
      <Card className="space-y-4">
        <div>
          <h2 className="text-base font-bold text-[#141A16]">Recurring Dispatch Schedule Templates</h2>
          <p className="text-xs text-[#526058]">
            Save recurring route templates and pre-stage upcoming delivery gigs on demand.
          </p>
        </div>
        <form onSubmit={handleCreateSchedule} className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
          <Input label="Template Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Morning Addanki Run" required />
          <Input label="Route ID" value={routeId} onChange={(e) => setRouteId(e.target.value)} required />
          <Input label="Default Vehicle/Driver ID" value={defaultVehicleId} onChange={(e) => setDefaultVehicleId(e.target.value)} placeholder="drv_ramesh_01" />
          <Input label="Days (comma separated)" value={daysInput} onChange={(e) => setDaysInput(e.target.value)} required />
          <Input label="Departure Time" value={departureTime} onChange={(e) => setDepartureTime(e.target.value)} placeholder="06:30" required />
          <div className="md:col-span-5 flex justify-end">
            <Button type="submit" loading={saving}>Save Schedule Template</Button>
          </div>
        </form>
        {schedules.length > 0 && (
          <div className="divide-y divide-[#E2E6E1] pt-2">
            {schedules.map((s) => {
              const sid = String(s.scheduleId || "");
              const days = Array.isArray(s.daysOfWeek) ? (s.daysOfWeek as string[]).join(", ") : "";
              return (
                <div key={sid} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-semibold text-[#141A16]">{String(s.name || sid)}</div>
                    <div className="text-[#526058]">
                      Route: {String(s.routeId || "")} · {days} @ {String(s.departureTime || "")}
                    </div>
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => void handleGenerateGig(sid)}>
                    Generate Gig
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </Card>
      <WorkingDaysSchedulePanel roleKind="supplier" />
    </SupplierViewFrame>
  );
}
