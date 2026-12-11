import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import {
  ChartBar,
  Truck,
  ClipboardText,
  CurrencyInr,
  Plus,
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
import { SUBSCRIPTION_PLANS, VILLAGES } from "@/data/domainData";
import { formatMoney } from "@/format";
import { useToast } from "@/state/toast";
import { useSession } from "@/state/session";
import { rustApi, type ApiGig, type ApiSku } from "@/api/microservices";
import { formatAppError, type FormattedError } from "@/api/errors";
import { Col } from "@/data/collections";
import { fetchCollectionWithFallback, where } from "@/data/firestore";

const SUPPLIER_NAV: NavItem[] = [
  { to: "/dashboard", label: "Dashboard", icon: <ChartBar size={18} />, end: true },
  { to: "/inventory", label: "Inventory", icon: <Package size={18} /> },
  { to: "/pamphlets", label: "Pamphlets", icon: <ClipboardText size={18} /> },
  { to: "/gigs", label: "Gigs", icon: <Truck size={18} /> },
  { to: "/routes", label: "Routes", icon: <MapTrifold size={18} /> },
  { to: "/partners", label: "Drivers & Merchants", icon: <Users size={18} /> },
  { to: "/schedule", label: "Working Days", icon: <CalendarBlank size={18} /> },
  { to: "/finance", label: "Finance & Credit", icon: <CurrencyInr size={18} /> },
];

function useActiveSupplierId(): { supplierId: string; isSupportProxy: boolean; exitProxy: () => void } {
  const { profile, role } = useSession();
  const nav = useNavigate();
  const proxyId =
    typeof localStorage !== "undefined" ? localStorage.getItem("lc_support_supplier_context") : null;
  const isSupportProxy = role === "support" && Boolean(proxyId);
  const supplierId = proxyId || profile?.supplierId || "sup_ongole_01";
  const exitProxy = () => {
    localStorage.removeItem("lc_support_supplier_context");
    nav("/users");
  };
  return { supplierId, isSupportProxy, exitProxy };
}

function SupportProxyBanner() {
  const { supplierId, isSupportProxy, exitProxy } = useActiveSupplierId();
  if (!isSupportProxy) return null;
  return (
    <div className="rounded-[12px] border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#1E3A8A]">
      <div>
        <strong>Support-as-Supplier Mode:</strong> Viewing &amp; managing{" "}
        <span className="font-mono font-bold">{supplierId}</span>. Financial payout mutations remain blocked.
      </div>
      <Button size="sm" variant="secondary" onClick={exitProxy}>
        Exit Supplier Account
      </Button>
    </div>
  );
}

export function SupplierDashboardPage() {
  const { push } = useToast();
  const [gigs, setGigs] = useState<ApiGig[]>([]);
  const [skuCount, setSkuCount] = useState(6);
  const [pendingCreditReqs, setPendingCreditReqs] = useState(1);
  const [report, setReport] = useState<Record<string, number>>({});
  const [activePlanId, setActivePlanId] = useState("plan_growth_supplier");
  const [grants, setGrants] = useState<Array<Record<string, unknown>>>([]);

  const loadAll = useCallback(async () => {
    try {
      const [gigsRows, productsRows, cRes, fRes, eRes, dRes] = await Promise.all([
        fetchCollectionWithFallback<ApiGig>(Col.Gigs, [], async () => (await rustApi.listGigs()).gigs || [], 50),
        fetchCollectionWithFallback<ApiSku>(Col.Products, [], async () => (await rustApi.listProducts()).products || [], 100),
        rustApi.listCreditProfiles().catch(() => ({ increaseRequests: [] as Record<string, unknown>[] })),
        rustApi.getFinancialReport().catch(() => ({ summary: {} as Record<string, number> })),
        rustApi.getEntitlements().catch(() => ({ subscription: null as Record<string, unknown> | null })),
        rustApi.getDelegatedAccess("sup_ongole_01").catch(() => ({ grants: [] as Record<string, unknown>[] })),
      ]);
      setGigs(gigsRows);
      setSkuCount(productsRows.length);
      setPendingCreditReqs((cRes.increaseRequests || []).filter((r) => r.status === "pending").length);
      setReport(fRes.summary || {});
      if (eRes.subscription?.plan_id) setActivePlanId(String(eRes.subscription.plan_id));
      setGrants(dRes.grants || []);
    } catch {
      // safe fallback
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function switchPlan(planId: string) {
    try {
      await rustApi.subscribeSelf({ planId, subscriberId: "sup_ongole_01" });
      setActivePlanId(planId);
      push(`Subscription switched to ${planId} via Config Service (:4010).`, "success");
    } catch (err) {
      push(formatAppError(err, "Subscription switch").message, "error");
    }
  }

  async function toggleDelegatedSupport() {
    const activeGrant = grants.find((g) => g.status === "active");
    try {
      if (activeGrant) {
        await rustApi.revokeDelegatedAccess("sup_ongole_01");
        push("Revoked delegated Support Ops access.", "info");
      } else {
        await rustApi.grantDelegatedAccess("sup_ongole_01", { durationHours: 8 });
        push("Granted 8-hour delegated Support access (FEAT-01.05).", "success");
      }
      await loadAll();
    } catch (err) {
      push(formatAppError(err, "Delegated support").message, "error");
    }
  }

  const activeGrant = grants.find((g) => g.status === "active");

  return (
    <WorkspaceLayout title="Supplier Network Overview" roleLabel="Supplier" navItems={SUPPLIER_NAV}>
      <SupportProxyBanner />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatTile label="Active Gigs" value={gigs.length} meta="Ongole Central Hub" icon={<Truck size={18} />} />
        <StatTile label="Pamphlet SKUs" value={skuCount} meta="Live stock syndicated" icon={<ClipboardText size={18} />} />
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
            <h2 className="text-base font-bold text-[#141A16]">Subscription Tiers (UC-23)</h2>
            <div className="divide-y divide-[#E2E6E1]">
              {SUBSCRIPTION_PLANS.filter((p) => p.targetRole === "supplier").map((p) => {
                const isActive = activePlanId === p.id;
  return (
                  <div key={p.id} className="py-3 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-[#141A16]">{p.name}</div>
                      <p className="text-xs text-[#526058]">{p.highlights.join(" · ")}</p>
                    </div>
                    {isActive ? (
                      <Badge tone="accent">Active</Badge>
                    ) : (
                      <Button size="sm" variant="secondary" onClick={() => void switchPlan(p.id)}>
                        Switch
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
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
    </WorkspaceLayout>
  );
}

export function SupplierGigsPage() {
  const { push } = useToast();
  const { supplierId } = useActiveSupplierId();
  const [gigs, setGigs] = useState<ApiGig[]>([]);
  const [routes, setRoutes] = useState<Array<Record<string, unknown>>>([]);
  const [drivers, setDrivers] = useState<Array<Record<string, unknown>>>([]);
  const [routeId, setRouteId] = useState("rte_nh16_loop");
  const [vehicle, setVehicle] = useState("AP 27 Z 4821");
  const [driverId, setDriverId] = useState("drv_ramesh_01");
  const [editGig, setEditGig] = useState<{ id: string; routeId: string; vehicle: string; driverId: string } | null>(null);
  const [savingEditGig, setSavingEditGig] = useState(false);
  const [creating, setCreating] = useState(false);
  const [gateFlags, setGateFlags] = useState<Record<string, { manifest: boolean; temp: boolean; waybill: boolean }>>({});
  const [bannerError, setBannerError] = useState<FormattedError | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [gigsRows, routesRows, pRes] = await Promise.all([
        fetchCollectionWithFallback<ApiGig>(Col.Gigs, [], async () => (await rustApi.listGigs()).gigs || [], 50),
        fetchCollectionWithFallback<Record<string, unknown>>(Col.Routes, [], async () => (await rustApi.listRoutes()).routes || [], 100),
        rustApi.listSupplierPartners(supplierId).catch(() => ({ drivers: [] as Record<string, unknown>[] })),
      ]);
      setGigs(gigsRows);
      setRoutes(routesRows);
      setDrivers(pRes.drivers || []);
    } catch {
      // safe fallback
    }
  }, [supplierId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleCompose(e: FormEvent) {
    e.preventDefault();
    setBannerError(null);
    setCreating(true);
    try {
      const matchedDriver = drivers.find((d) => String(d.user_id) === driverId);
      const driverName = matchedDriver
        ? String(matchedDriver.display_name)
        : driverId === "drv_srinivas_02"
          ? "Srinivas Rao"
          : "Ramesh Naidu";
      const res = await rustApi.createGig({
        routeId,
        vehicleNumber: vehicle.trim().toUpperCase(),
        driverId,
        driverName,
      });
      push(`Composed vehicle-keyed gig ${res.gigId}`, "success");
      await loadAll();
    } catch (err) {
      const formatted = formatAppError(err, "Gig dispatch");
      setBannerError(formatted);
      push(formatted.message, "error");
    } finally {
      setCreating(false);
    }
  }

  async function handleSaveEditGig(e: FormEvent) {
    e.preventDefault();
    if (!editGig) return;
    setSavingEditGig(true);
    try {
      const matchedDriver = drivers.find((d) => String(d.user_id) === editGig.driverId);
      const driverName = matchedDriver
        ? String(matchedDriver.display_name)
        : editGig.driverId === "drv_srinivas_02"
          ? "Srinivas Rao"
          : "Ramesh Naidu";
      await rustApi.updateGig(editGig.id, {
        routeId: editGig.routeId,
        vehicleNumber: editGig.vehicle.trim().toUpperCase(),
        driverId: editGig.driverId,
        driverName,
      });
      push(`Updated gig ${editGig.id}.`, "success");
      setEditGig(null);
      await loadAll();
    } catch (err) {
      push(formatAppError(err, "Update gig").message, "error");
    } finally {
      setSavingEditGig(false);
    }
  }

  async function handleStartGate(gig: ApiGig) {
    setBannerError(null);
    const flags = gateFlags[gig.id] || { manifest: false, temp: true, waybill: true };
    try {
      await rustApi.startGig(gig.id, {
        manifestChecked: flags.manifest,
        temperatureCheck: flags.temp,
        waybillSigned: flags.waybill,
      });
      await loadAll();
      push(`Departure gate cleared! Gig ${gig.id} is now in transit.`, "success");
    } catch (err) {
      const formatted = formatAppError(err, "Departure gate");
      setBannerError(formatted);
      push(formatted.message, "error");
    }
  }

  return (
    <WorkspaceLayout title="Gigs & Vehicle Departure Gate" roleLabel="Supplier" navItems={SUPPLIER_NAV}>
      <SupportProxyBanner />
      {bannerError && (
        <ErrorBanner
          title={bannerError.title}
          code={bannerError.code}
          message={bannerError.message}
          hint="Ensure Manifest Checked, Temperature Check, and Waybill Signed are checked before clearing departure."
          onDismiss={() => setBannerError(null)}
        />
      )}

      <Card className="space-y-4">
        <h2 className="text-base font-bold text-[#141A16]">Compose Vehicle-Keyed Gig (Gigs Service :4003)</h2>
        <form onSubmit={handleCompose} className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
          <Select label="Corridor route" value={routeId} onChange={(e) => setRouteId(e.target.value)}>
            {routes.length > 0 ? (
              routes.map((r) => (
                <option key={String(r.id)} value={String(r.id)}>
                  {String(r.name)} ({String(r.length_km)} km)
                </option>
              ))
            ) : (
              <option value="rte_nh16_loop">NH-16 Maddipadu -&gt; Tangutur Loop</option>
            )}
          </Select>
          <Input label="Vehicle registration" value={vehicle} onChange={(e) => setVehicle(e.target.value)} />
          <Select label="Assigned driver" value={driverId} onChange={(e) => setDriverId(e.target.value)}>
            <option value="drv_ramesh_01">Ramesh Naidu (AP 27 Z 4821)</option>
            <option value="drv_srinivas_02">Srinivas Rao (AP 27 T 9104)</option>
            {drivers.map((d) => (
              <option key={String(d.user_id)} value={String(d.user_id)}>
                {String(d.display_name || d.user_id)} ({String(d.vehicle_number || "Driver")})
              </option>
            ))}
          </Select>
          <Button type="submit" loading={creating}>
            <Plus size={16} />
            {creating ? "Composing..." : "Compose gig"}
          </Button>
        </form>
      </Card>

      <Modal open={Boolean(editGig)} title={`Edit Gig`} subtitle={editGig?.id} onClose={() => setEditGig(null)}>
        {editGig && (
          <form onSubmit={handleSaveEditGig} className="space-y-4">
            <Select label="Corridor route" value={editGig.routeId} onChange={(e) => setEditGig({ ...editGig, routeId: e.target.value })}>
              {routes.length > 0 ? (
                routes.map((r) => (
                  <option key={String(r.id)} value={String(r.id)}>
                    {String(r.name)} ({String(r.length_km)} km)
                  </option>
                ))
              ) : (
                <option value="rte_nh16_loop">NH-16 Maddipadu -&gt; Tangutur Loop</option>
              )}
            </Select>
            <Input label="Vehicle registration" value={editGig.vehicle} onChange={(e) => setEditGig({ ...editGig, vehicle: e.target.value })} required />
            <Select label="Assigned driver" value={editGig.driverId} onChange={(e) => setEditGig({ ...editGig, driverId: e.target.value })}>
              <option value="drv_ramesh_01">Ramesh Naidu (AP 27 Z 4821)</option>
              <option value="drv_srinivas_02">Srinivas Rao (AP 27 T 9104)</option>
              {drivers.map((d) => (
                <option key={String(d.user_id)} value={String(d.user_id)}>
                  {String(d.display_name || d.user_id)} ({String(d.vehicle_number || "Driver")})
                </option>
              ))}
            </Select>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
              <Button type="button" variant="secondary" onClick={() => setEditGig(null)}>Cancel</Button>
              <Button type="submit" loading={savingEditGig}>Save</Button>
            </div>
          </form>
        )}
      </Modal>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {gigs.map((g) => {
          const flags = gateFlags[g.id] || { manifest: false, temp: true, waybill: true };
  return (
            <Card key={g.id} className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[#526058] tabular-nums">{g.id}</div>
                  <h3 className="text-base font-bold text-[#141A16]">{g.title}</h3>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      setEditGig({
                        id: g.id,
                        routeId: String(g.route_id || "rte_nh16_loop"),
                        vehicle: String(g.vehicle_number || ""),
                        driverId: String(g.driver_id || "drv_ramesh_01"),
                      })
                    }
                  >
                    Edit
                  </Button>
                  <Badge tone={g.status === "in_transit" ? "info" : g.status === "completed" ? "accent" : g.status === "suspended" ? "danger" : "neutral"}>
                    {g.status.replace(/_/g, " ")}
                  </Badge>
                </div>
              </div>

              <div className="text-xs text-[#526058]">
                {g.driver_name} &middot; {g.vehicle_number} &middot; Stops: {(g.stops || []).join(" → ")}
              </div>

              {g.status === "scheduled" && (
                <div className="rounded-[10px] border border-[#E2E6E1] bg-[#F7F8F6] p-3 space-y-2.5">
                  <div className="text-xs font-bold text-[#141A16]">UC-06 Vehicle Departure Gate</div>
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
                        checked={flags.temp}
                        onChange={(e) => setGateFlags((f) => ({ ...f, [g.id]: { ...flags, temp: e.target.checked } }))}
                        className="accent-[#10182C]"
                      />
                      Temp OK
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
                  </div>
                  <Button size="sm" onClick={() => void handleStartGate(g)}>
                    Clear Departure Gate &amp; Start
                  </Button>
                </div>
              )}

              {g.status === "in_transit" && (
                <div className="flex flex-wrap gap-2 pt-2 border-t border-[#E2E6E1]">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      await rustApi.advanceGigStop(g.id, { advanceStop: true, stopStatus: "reached" });
                      await loadAll();
                      push(`Advanced ${g.id} to next village stop.`, "success");
                    }}
                  >
                    <ArrowRight size={14} />
                    Advance Stop
                  </Button>
                  <Button
                    size="sm"
                    onClick={async () => {
                      await rustApi.completeGig(g.id);
                      await loadAll();
                      push(`Gig ${g.id} finalized & completed.`, "success");
                    }}
                  >
                    <CheckCircle size={14} />
                    Complete Gig
                  </Button>
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </WorkspaceLayout>
  );
}

export function SupplierInventoryPage() {
  const { push } = useToast();
  const { supplierId } = useActiveSupplierId();
  const [products, setProducts] = useState<ApiSku[]>([]);
  const [skuName, setSkuName] = useState("");
  const [category, setCategory] = useState("Grains & Pulses");
  const [unit, setUnit] = useState("25 kg bag");
  const [priceInr, setPriceInr] = useState("480");
  const [wholesaleInr, setWholesaleInr] = useState("440");
  const [qty, setQty] = useState("30");
  const [editSku, setEditSku] = useState<{
    skuId: string;
    name: string;
    category: string;
    unit: string;
    priceInr: string;
    wholesaleInr: string;
    qty: string;
  } | null>(null);
  const [savingSku, setSavingSku] = useState(false);

  const loadProducts = useCallback(async () => {
    try {
      const productsRows = await fetchCollectionWithFallback<ApiSku>(
        Col.Products,
        [where("supplierId", "==", supplierId)],
        async () => (await rustApi.listProducts({ supplierId })).products || [],
        200,
      );
      setProducts(productsRows);
    } catch {
      // safe fallback
    }
  }, [supplierId]);

  useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  async function adjustStock(skuId: string, delta: number) {
    try {
      await rustApi.adjustProductStock(skuId, { mode: "delta", value: delta });
      await loadProducts();
      push(`Updated inventory stock (${delta > 0 ? `+${delta}` : delta}).`, "success");
    } catch (err) {
      push(formatAppError(err, "Stock update").message, "error");
    }
  }

  async function handleAddSku(e: FormEvent) {
    e.preventDefault();
    if (!skuName.trim()) return;
    try {
      await rustApi.createProduct({
        supplierId,
        name: skuName.trim(),
        category,
        unit: unit.trim() || "unit",
        priceInr: Number(priceInr) || 480,
        wholesaleInr: Number(wholesaleInr) || Math.round((Number(priceInr) || 480) * 0.92),
        availableQty: Number(qty) || 30,
        warehouseStock: Number(qty) || 30,
        gstRate: category === "Cooking Oil" || category === "Dairy & Staples" ? 5 : 0,
      });
      setSkuName("");
      await loadProducts();
      push("Added SKU to supplier inventory!", "success");
    } catch (err) {
      push(formatAppError(err, "Create SKU").message, "error");
    }
  }

  async function handleSaveEditSku(e: FormEvent) {
    e.preventDefault();
    if (!editSku || !editSku.name.trim()) return;
    setSavingSku(true);
    try {
      await rustApi.updateProduct(editSku.skuId, {
        supplierId,
        name: editSku.name.trim(),
        category: editSku.category,
        unit: editSku.unit.trim() || "unit",
        priceInr: Number(editSku.priceInr) || 480,
        wholesaleInr: Number(editSku.wholesaleInr) || Math.round((Number(editSku.priceInr) || 480) * 0.92),
        availableQty: Number(editSku.qty) || 0,
        warehouseStock: Number(editSku.qty) || 0,
        gstRate: editSku.category === "Cooking Oil" || editSku.category === "Dairy & Staples" ? 5 : 0,
      });
      setEditSku(null);
      await loadProducts();
      push("Updated inventory SKU!", "success");
    } catch (err) {
      push(formatAppError(err, "Update SKU").message, "error");
    } finally {
      setSavingSku(false);
    }
  }

  return (
    <WorkspaceLayout title="Supplier Inventory Control" roleLabel="Supplier" navItems={SUPPLIER_NAV}>
      <SupportProxyBanner />
      <Card className="space-y-4">
        <h2 className="text-base font-bold text-[#141A16]">Add SKU to Warehouse Inventory</h2>
        <form onSubmit={handleAddSku} className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
          <div className="md:col-span-2">
            <Input label="SKU Name" placeholder="e.g. Organic Jaggery Block (5 kg)" value={skuName} onChange={(e) => setSkuName(e.target.value)} required />
          </div>
          <Select label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option>Grains &amp; Pulses</option>
            <option>Cooking Oil</option>
            <option>Agri Inputs</option>
            <option>Dairy &amp; Staples</option>
          </Select>
          <Input label="Unit" value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="25 kg bag" />
          <Input label="Retail (₹)" type="number" value={priceInr} onChange={(e) => setPriceInr(e.target.value)} />
          <div className="flex gap-2">
            <Input label="Wholesale (₹)" type="number" value={wholesaleInr} onChange={(e) => setWholesaleInr(e.target.value)} className="w-24" />
            <Input label="Qty" type="number" value={qty} onChange={(e) => setQty(e.target.value)} className="w-20" />
          </div>
          <div className="md:col-span-6 flex justify-end">
            <Button type="submit">
              <Plus size={16} />
              Add Inventory SKU
            </Button>
          </div>
        </form>
      </Card>

      <Modal open={Boolean(editSku)} title="Edit Inventory SKU" subtitle={editSku?.skuId} onClose={() => setEditSku(null)}>
        {editSku && (
          <form onSubmit={handleSaveEditSku} className="space-y-4">
            <Input label="SKU Name" value={editSku.name} onChange={(e) => setEditSku({ ...editSku, name: e.target.value })} required />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Select label="Category" value={editSku.category} onChange={(e) => setEditSku({ ...editSku, category: e.target.value })}>
                <option>Grains &amp; Pulses</option>
                <option>Cooking Oil</option>
                <option>Agri Inputs</option>
                <option>Dairy &amp; Staples</option>
              </Select>
              <Input label="Unit" value={editSku.unit} onChange={(e) => setEditSku({ ...editSku, unit: e.target.value })} />
              <Input label="Retail (₹)" type="number" value={editSku.priceInr} onChange={(e) => setEditSku({ ...editSku, priceInr: e.target.value })} />
              <Input label="Wholesale (₹)" type="number" value={editSku.wholesaleInr} onChange={(e) => setEditSku({ ...editSku, wholesaleInr: e.target.value })} />
              <Input label="Available Qty" type="number" value={editSku.qty} onChange={(e) => setEditSku({ ...editSku, qty: e.target.value })} />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
              <Button type="button" variant="secondary" onClick={() => setEditSku(null)}>Cancel</Button>
              <Button type="submit" loading={savingSku}>Save</Button>
            </div>
          </form>
        )}
      </Modal>

      <Card padding="p-0" className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-[#E2E6E1] bg-[#F7F8F6] text-xs font-semibold text-[#526058]">
            <tr>
              <th className="px-4 py-3">SKU</th>
              <th className="px-4 py-3">Category · Unit</th>
              <th className="px-4 py-3 text-right">Retail</th>
              <th className="px-4 py-3 text-right">Wholesale</th>
              <th className="px-4 py-3 text-right">Available Stock</th>
              <th className="px-4 py-3 text-right">Adjust</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E6E1]">
            {products.map((s) => (
              <tr key={s.skuId}>
                <td className="px-4 py-3">
                  <div className="font-semibold text-[#141A16]">{s.name}</div>
                  <div className="text-[11px] text-[#526058] font-mono">{s.skuId}</div>
                </td>
                <td className="px-4 py-3 text-xs text-[#526058]">{s.category} · {s.unit}</td>
                <td className="px-4 py-3 text-right font-semibold tabular-nums">{formatMoney(s.priceInr)}</td>
                <td className="px-4 py-3 text-right text-[#10182C] font-semibold tabular-nums">{formatMoney(s.wholesaleInr)}</td>
                <td className="px-4 py-3 text-right font-bold tabular-nums">{s.availableQty}</td>
                <td className="px-4 py-3 text-right">
                  <div className="inline-flex gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        setEditSku({
                          skuId: s.skuId,
                          name: s.name,
                          category: s.category || "Grains & Pulses",
                          unit: s.unit || "25 kg bag",
                          priceInr: String(s.priceInr),
                          wholesaleInr: String(s.wholesaleInr),
                          qty: String(s.availableQty),
                        })
                      }
                    >
                      Edit
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => void adjustStock(s.skuId, -5)}>-5</Button>
                    <Button size="sm" variant="secondary" onClick={() => void adjustStock(s.skuId, 10)}>+10</Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </WorkspaceLayout>
  );
}

export function SupplierPamphletsPage() {
  const { push } = useToast();
  const { supplierId } = useActiveSupplierId();
  const [products, setProducts] = useState<ApiSku[]>([]);
  const [pamphlets, setPamphlets] = useState<Array<Record<string, unknown>>>([]);
  const [gigs, setGigs] = useState<ApiGig[]>([]);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [gigId, setGigId] = useState("");
  const [villageId, setVillageId] = useState("vil_ongole_01");
  const [selectedQty, setSelectedQty] = useState<Record<string, number>>({});
  const [editPamphlet, setEditPamphlet] = useState<{
    id: string;
    title: string;
    content: string;
    gigId: string;
    villageId: string;
    selectedQty: Record<string, number>;
  } | null>(null);
  const [savingPamphlet, setSavingPamphlet] = useState(false);
  const [publishing, setPublishing] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [productsRows, pamphletsRows, gigsRows] = await Promise.all([
        fetchCollectionWithFallback<ApiSku>(
          Col.Products,
          [where("supplierId", "==", supplierId)],
          async () => (await rustApi.listProducts({ supplierId })).products || [],
          200,
        ),
        fetchCollectionWithFallback<Record<string, unknown>>(
          Col.Pamphlets,
          [],
          async () => (await rustApi.listPamphlets({ supplierId })).pamphlets || [],
          100,
        ),
        fetchCollectionWithFallback<ApiGig>(Col.Gigs, [], async () => (await rustApi.listGigs()).gigs || [], 50),
      ]);
      setProducts(productsRows);
      setPamphlets(pamphletsRows);
      setGigs(gigsRows);
      if (gigsRows.length > 0 && !gigId) {
        setGigId(String(gigsRows[0]?.id || ""));
      }
    } catch {
      // safe fallback
    }
  }, [supplierId, gigId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  function toggleSku(sku: ApiSku) {
    setSelectedQty((prev) => {
      const next = { ...prev };
      if (sku.skuId in next) {
        delete next[sku.skuId];
      } else {
        next[sku.skuId] = Math.min(20, Math.max(1, sku.availableQty || 10));
      }
      return next;
    });
  }

  async function handleBuildPamphlet(e: FormEvent) {
    e.preventDefault();
    const skuAllocations = Object.entries(selectedQty).map(([skuId, qty]) => ({ skuId, qty }));
    if (!title.trim() || skuAllocations.length === 0) {
      push("Enter a pamphlet title and select at least one inventory SKU.", "error");
      return;
    }
    setPublishing(true);
    try {
      await rustApi.publishPamphlet({
        supplierId,
        title: title.trim(),
        content: content.trim() || "Live truck inventory pamphlet",
        gigId: gigId || "AP27Z4821_20261207_0630",
        villageId,
        skuAllocations,
      });
      setTitle("");
      setContent("");
      setSelectedQty({});
      push(`Published pamphlet with ${skuAllocations.length} inventory items!`, "success");
      await loadAll();
    } catch (err) {
      push(formatAppError(err, "Publish pamphlet").message, "error");
    } finally {
      setPublishing(false);
    }
  }

  async function handleSaveEditPamphlet(e: FormEvent) {
    e.preventDefault();
    if (!editPamphlet) return;
    const skuAllocations = Object.entries(editPamphlet.selectedQty).map(([skuId, qty]) => ({ skuId, qty }));
    if (!editPamphlet.title.trim() || skuAllocations.length === 0) {
      push("Enter a pamphlet title and select at least one inventory SKU.", "error");
      return;
    }
    setSavingPamphlet(true);
    try {
      await rustApi.updatePamphlet(editPamphlet.id, {
        supplierId,
        title: editPamphlet.title.trim(),
        content: editPamphlet.content.trim() || "Live truck inventory pamphlet",
        gigId: editPamphlet.gigId || "AP27Z4821_20261207_0630",
        villageId: editPamphlet.villageId,
        skuAllocations,
      });
      setEditPamphlet(null);
      push(`Updated pamphlet (${skuAllocations.length} inventory items)!`, "success");
      await loadAll();
    } catch (err) {
      push(formatAppError(err, "Update pamphlet").message, "error");
    } finally {
      setSavingPamphlet(false);
    }
  }

  return (
    <WorkspaceLayout title="Pamphlets Built from Inventory" roleLabel="Supplier" navItems={SUPPLIER_NAV}>
      <SupportProxyBanner />
      <Card className="space-y-4">
        <div>
          <h2 className="text-base font-bold text-[#141A16]">Build Pamphlet from Inventory</h2>
          <p className="text-xs text-[#526058]">
            Select SKUs from your inventory list and set the truck quantity for each item in this pamphlet.
          </p>
        </div>
        <form onSubmit={handleBuildPamphlet} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <Input label="Pamphlet Title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Morning Staples Run" required />
            <Input label="Description" value={content} onChange={(e) => setContent(e.target.value)} placeholder="Fresh grains & oil for Maddipadu" />
            <Select label="Target Gig" value={gigId} onChange={(e) => setGigId(e.target.value)}>
              <option value="">Default Gig</option>
              {gigs.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.id} ({g.vehicle_number || ""})
                </option>
              ))}
            </Select>
            <Input label="Village ID" value={villageId} onChange={(e) => setVillageId(e.target.value)} />
          </div>

          <div className="rounded-[10px] border border-[#E2E6E1] divide-y divide-[#E2E6E1] max-h-72 overflow-y-auto">
            {products.length === 0 ? (
              <div className="p-4 text-xs text-[#526058]">No inventory SKUs found. Add SKUs on the Inventory page first.</div>
            ) : (
              products.map((s) => {
                const checked = s.skuId in selectedQty;
  return (
                  <div key={s.skuId} className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <label className="flex items-center gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSku(s)}
                        className="accent-[#10182C] h-4 w-4"
                      />
                      <span className="font-semibold text-[#141A16]">{s.name}</span>
                      <span className="text-[#526058]">
                        ({formatMoney(s.priceInr)} · Stock: {s.availableQty})
                      </span>
                    </label>
                    {checked && (
                      <div className="flex items-center gap-2">
                        <span className="text-[#526058]">Pamphlet Qty:</span>
                        <input
                          type="number"
                          min={1}
                          value={selectedQty[s.skuId] ?? 1}
                          onChange={(e) =>
                            setSelectedQty((prev) => ({
                              ...prev,
                              [s.skuId]: Math.max(1, Number(e.target.value || 1)),
                            }))
                          }
                          className="w-20 rounded-[8px] border border-[#CBD2C9] px-2 py-1 text-xs"
                        />
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <div className="flex items-center justify-between">
            <span className="text-xs text-[#526058]">
              Selected: <strong>{Object.keys(selectedQty).length}</strong> inventory items
            </span>
            <Button type="submit" loading={publishing}>
              <Plus size={16} />
              Publish Pamphlet
            </Button>
          </div>
        </form>
      </Card>

      <Modal open={Boolean(editPamphlet)} title="Edit Pamphlet" subtitle={editPamphlet?.id} onClose={() => setEditPamphlet(null)}>
        {editPamphlet && (
          <form onSubmit={handleSaveEditPamphlet} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input label="Pamphlet Title" value={editPamphlet.title} onChange={(e) => setEditPamphlet({ ...editPamphlet, title: e.target.value })} required />
              <Input label="Description" value={editPamphlet.content} onChange={(e) => setEditPamphlet({ ...editPamphlet, content: e.target.value })} />
              <Select label="Target Gig" value={editPamphlet.gigId} onChange={(e) => setEditPamphlet({ ...editPamphlet, gigId: e.target.value })}>
                <option value="">Default Gig</option>
                {gigs.map((g) => (
                  <option key={g.id} value={g.id}>{g.id} ({g.vehicle_number || ""})</option>
                ))}
              </Select>
              <Input label="Village ID" value={editPamphlet.villageId} onChange={(e) => setEditPamphlet({ ...editPamphlet, villageId: e.target.value })} />
            </div>
            <div className="rounded-[10px] border border-[#E2E6E1] divide-y divide-[#E2E6E1] max-h-52 overflow-y-auto">
              {products.map((s) => {
                const checked = s.skuId in editPamphlet.selectedQty;
  return (
                  <div key={s.skuId} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          const next = { ...editPamphlet.selectedQty };
                          if (s.skuId in next) delete next[s.skuId];
                          else next[s.skuId] = Math.min(20, Math.max(1, s.availableQty || 10));
                          setEditPamphlet({ ...editPamphlet, selectedQty: next });
                        }}
                        className="accent-[#10182C]"
                      />
                      <span className="font-semibold text-[#141A16]">{s.name}</span>
                    </label>
                    {checked && (
                      <input
                        type="number"
                        min={1}
                        value={editPamphlet.selectedQty[s.skuId] ?? 1}
                        onChange={(e) =>
                          setEditPamphlet({
                            ...editPamphlet,
                            selectedQty: { ...editPamphlet.selectedQty, [s.skuId]: Math.max(1, Number(e.target.value || 1)) },
                          })
                        }
                        className="w-20 rounded-[8px] border border-[#CBD2C9] px-2 py-1 text-xs"
                      />
                    )}
                  </div>
                );
              })}
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
              <Button type="button" variant="secondary" onClick={() => setEditPamphlet(null)}>Cancel</Button>
              <Button type="submit" loading={savingPamphlet}>Save</Button>
            </div>
          </form>
        )}
      </Modal>

      <div className="space-y-3">
        <h3 className="text-sm font-bold text-[#141A16]">Published Pamphlets ({pamphlets.length})</h3>
        {pamphlets.map((pam) => {
          const allocs = Array.isArray(pam.skuAllocations) ? (pam.skuAllocations as Array<{ skuId: string; qty: number }>) : [];
  return (
            <Card key={String(pam.id)} className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-[#141A16]">{String(pam.title)}</div>
                  <div className="text-xs text-[#526058]">
                    {String(pam.content || "")} · Gig {String(pam.gig_id || "")} · Village {String(pam.village_id || "")}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      const map: Record<string, number> = {};
                      for (const a of allocs) map[a.skuId] = a.qty;
                      setEditPamphlet({
                        id: String(pam.id),
                        title: String(pam.title || ""),
                        content: String(pam.content || ""),
                        gigId: String(pam.gig_id || ""),
                        villageId: String(pam.village_id || "vil_ongole_01"),
                        selectedQty: map,
                      });
                    }}
                  >
                    Edit
                  </Button>
                  <Badge tone="accent">{String(pam.status || "active")}</Badge>
                </div>
              </div>
              {allocs.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {allocs.map((a) => {
                    const sku = products.find((p) => p.skuId === a.skuId);
  return (
                      <Badge key={a.skuId} tone="neutral">
                        {sku ? sku.name : a.skuId} × {a.qty}
                      </Badge>
                    );
                  })}
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </WorkspaceLayout>
  );
}

export function SupplierFinancePage({ defaultTab = "credit" }: { defaultTab?: "credit" | "payouts" | "ledger" }) {
  const { push } = useToast();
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
        rustApi.listCreditProfiles(),
        rustApi.listPayouts(),
        rustApi.getCashCustody(),
        rustApi.listJournalEntries(),
        rustApi.getTdsRegister(),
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
    <WorkspaceLayout title="Supplier Credit Governance, Settlements & TDS" roleLabel="Supplier" navItems={SUPPLIER_NAV}>
      <SupportProxyBanner />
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
                            await rustApi.reviewCreditIncrease(String(r.id), { decision: "approve", approvedAmount: r.requested_limit });
                            await loadAll();
                            push("Credit limit increase approved!", "success");
                          }}
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={async () => {
                            await rustApi.reviewCreditIncrease(String(r.id), { decision: "reject" });
                            await loadAll();
                            push("Credit increase rejected.", "info");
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
                              await rustApi.grantCreditRelief(String(p.user_id), { extendedDays: 14 });
                              await loadAll();
                              push(`Granted 14-day harvest relief to ${String(p.user_id)}.`, "success");
                            }}
                          >
                            +14d Relief
                          </Button>
                          <Button
                            size="sm"
                            variant={locked ? "primary" : "danger"}
                            onClick={async () => {
                              await rustApi.toggleCreditLockdown(String(p.user_id), locked);
                              await loadAll();
                              push(locked ? "Unlocked credit line." : "Default lockdown applied (403 circuit breaker).", "info");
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
            <Button onClick={() => void runPayoutBatch()} loading={busy}>
              <CheckCircle size={16} />
              {busy ? "Processing..." : "Run ₹4,850 Payout Batch"}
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
                          await rustApi.confirmCashHandover({
                            handoverId: h.handover_id,
                            driverId: h.from_actor,
                            receivedAmount: h.declared_amount,
                            verificationCode: h.verification_code,
                          });
                          await loadAll();
                          push(`Confirmed depot cash handover ${String(h.handover_id)}.`, "success");
                        }}
                      >
                        Confirm OTP
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={async () => {
                          await rustApi.raiseCashDiscrepancy({
                            driverId: "drv_ramesh_01",
                            declaredAmount: Number(h.declared_amount),
                            countedAmount: Math.max(0, Number(h.declared_amount) - 500),
                            reason: "CASH_SHORTFALL",
                            notes: "₹500 missing at depot cash count",
                          });
                          await loadAll();
                          push("Shortage flagged! Driver payout custody gate locked (403).", "error");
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
                      onClick={async () => {
                        await rustApi.reviewPayoutRequest(String(pr.request_id), { decision: "approve" });
                        await loadAll();
                        push(`Settled IMPS transfer for ${String(pr.request_id)}.`, "success");
                      }}
                    >
                      Disburse IMPS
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
              <Input label="7-digit Bank BSR Code" value={bsrCode} onChange={(e) => setBsrCode(e.target.value)} hint="Try '123' to test 422 circuit breaker" />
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
    </WorkspaceLayout>
  );
}


export function SupplierPartnersPage() {
  const { push } = useToast();
  const { supplierId } = useActiveSupplierId();
  const [drivers, setDrivers] = useState<Array<Record<string, unknown>>>([]);
  const [merchants, setMerchants] = useState<Array<Record<string, unknown>>>([]);
  const [routes, setRoutes] = useState<Array<Record<string, unknown>>>([]);
  const [villages, setVillages] = useState<Array<{ id: string; name: string; pincode: string }>>(
    VILLAGES.map((v) => ({ id: v.id, name: v.name, pincode: v.pincode })),
  );
  const [loading, setLoading] = useState(true);
  const [partnerRole, setPartnerRole] = useState<"vehicle" | "merchant">("vehicle");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [villageId, setVillageId] = useState(VILLAGES[0]?.id || "vil_ongole_01");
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

  const loadPartners = useCallback(async () => {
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
          [],
          async () => (await rustApi.listRoutes()).routes || [],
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
      setRoutes(routesRows);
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
        villageId: editingPartner.role === "merchant" ? editingPartner.villageId.trim() || "vil_ongole_01" : undefined,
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

  return (
    <WorkspaceLayout title="Associated Drivers & Merchants" roleLabel="Supplier" navItems={SUPPLIER_NAV}>
      <SupportProxyBanner />

      <Card className="space-y-4">
        <div>
          <h2 className="text-base font-bold text-[#141A16]">
            Add &amp; Associate Driver or Merchant ({supplierId})
          </h2>
          <p className="text-xs text-[#526058]">
            Creates a Firebase Auth &amp; UserProfiles account linked to this supplier.
          </p>
        </div>
        <form onSubmit={handleAddPartner} className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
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
          <div className="md:col-span-5 flex justify-end">
            <Button type="submit" loading={saving}>
              <Plus size={16} />
              Add {partnerRole === "vehicle" ? "Driver" : "Merchant"}
            </Button>
          </div>
        </form>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#141A16]">Associated Drivers ({drivers.length})</h2>
            <Badge tone="info">vehicle</Badge>
          </div>
          {loading ? (
            <p className="text-xs text-[#526058]">Loading drivers...</p>
          ) : drivers.length === 0 ? (
            <p className="text-xs text-[#526058]">No drivers associated with this supplier yet.</p>
          ) : (
            <div className="divide-y divide-[#E2E6E1]">
              {drivers.map((d) => {
                const pid = String(d.user_id || d.id || "");
                const dName = String(d.display_name || d.name || pid);
                const dVeh = String(d.vehicle_number || d.vehicleNumber || "");
                const dRoute = String(d.route_id || d.routeId || d.assignedRouteId || "");
                const dRouteLabel =
                  routes.find((r) => String(r.routeId || r.id) === dRoute)?.name || dRoute || "No route";
                const dStatus = String(d.status || "approved");
                return (
                  <div key={pid} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-bold text-[#141A16]">{dName}</div>
                      <div className="text-[#526058]">
                        {String(d.phone_masked || "")} · {dVeh || "No vehicle"} · {String(dRouteLabel)}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone={dStatus === "suspended" ? "warning" : "accent"}>{dStatus}</Badge>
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
                        Review / Edit
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#141A16]">Associated Merchants ({merchants.length})</h2>
            <Badge tone="info">merchant</Badge>
          </div>
          {loading ? (
            <p className="text-xs text-[#526058]">Loading merchants...</p>
          ) : merchants.length === 0 ? (
            <p className="text-xs text-[#526058]">No merchants associated with this supplier yet.</p>
          ) : (
            <div className="divide-y divide-[#E2E6E1]">
              {merchants.map((m) => {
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
                        {String(m.phone_masked || "")} · {mShop || mVil}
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
                        Review / Edit
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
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
                <option value="suspended">Suspended</option>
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
    </WorkspaceLayout>
  );
}


export function SupplierRoutesPage() {
  const { push } = useToast();
  const { supplierId } = useActiveSupplierId();
  const [routes, setRoutes] = useState<Array<Record<string, unknown>>>([]);
  const [routeName, setRouteName] = useState("");
  const [routeOrigin, setRouteOrigin] = useState("Ongole Hub");
  const [routeDest, setRouteDest] = useState("");
  const [routeKm, setRouteKm] = useState("42");
  const [stopsText, setStopsText] = useState("");
  const [editRoute, setEditRoute] = useState<{
    id: string;
    name: string;
    origin: string;
    dest: string;
    km: string;
    stopsText: string;
  } | null>(null);
  const [savingRoute, setSavingRoute] = useState(false);
  const [creating, setCreating] = useState(false);

  const loadRoutes = useCallback(async () => {
    try {
      const routesRows = await fetchCollectionWithFallback<Record<string, unknown>>(
        Col.Routes,
        [],
        async () => (await rustApi.listRoutes()).routes || [],
        100,
      );
      setRoutes(routesRows);
    } catch {
      // safe fallback
    }
  }, []);

  useEffect(() => {
    void loadRoutes();
  }, [loadRoutes]);

  async function handleCreateRoute(e: FormEvent) {
    e.preventDefault();
    if (!routeName.trim() || !routeDest.trim()) return;
    setCreating(true);
    try {
      const id = `rte_${routeName.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 20)}`;
      const parsedStops = stopsText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      await rustApi.upsertRoute(id, {
        supplierId,
        name: routeName.trim(),
        origin: routeOrigin.trim() || "Ongole Hub",
        destination: routeDest.trim(),
        lengthKm: Number(routeKm || 30),
        stops: parsedStops.length > 0 ? parsedStops : [routeOrigin.trim() || "Ongole Hub", routeDest.trim()],
      });
      setRouteName("");
      setRouteDest("");
      setStopsText("");
      push(`Route "${routeName.trim()}" saved.`, "success");
      await loadRoutes();
    } catch (err) {
      push(formatAppError(err, "Create route").message, "error");
    } finally {
      setCreating(false);
    }
  }

  async function handleSaveEditRoute(e: FormEvent) {
    e.preventDefault();
    if (!editRoute || !editRoute.name.trim() || !editRoute.dest.trim()) return;
    setSavingRoute(true);
    try {
      const parsedStops = editRoute.stopsText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      await rustApi.upsertRoute(editRoute.id, {
        supplierId,
        name: editRoute.name.trim(),
        origin: editRoute.origin.trim() || "Ongole Hub",
        destination: editRoute.dest.trim(),
        lengthKm: Number(editRoute.km || 30),
        stops: parsedStops.length > 0 ? parsedStops : [editRoute.origin.trim() || "Ongole Hub", editRoute.dest.trim()],
      });
      setEditRoute(null);
      push(`Updated route "${editRoute.name.trim()}".`, "success");
      await loadRoutes();
    } catch (err) {
      push(formatAppError(err, "Update route").message, "error");
    } finally {
      setSavingRoute(false);
    }
  }

  return (
    <WorkspaceLayout title="Corridor Routes" roleLabel="Supplier" navItems={SUPPLIER_NAV}>
      <SupportProxyBanner />

      <Card className="space-y-4">
        <div>
          <h2 className="text-base font-bold text-[#141A16]">Add Corridor Route</h2>
          <p className="text-xs text-[#526058]">
            Define delivery corridor routes that can be assigned when composing Gigs.
          </p>
        </div>
        <form onSubmit={handleCreateRoute} className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
          <Input label="Route Name" value={routeName} onChange={(e) => setRouteName(e.target.value)} placeholder="Ongole - Addanki Loop" required />
          <Input label="Origin Hub" value={routeOrigin} onChange={(e) => setRouteOrigin(e.target.value)} required />
          <Input label="Destination" value={routeDest} onChange={(e) => setRouteDest(e.target.value)} placeholder="Addanki" required />
          <Input label="Length (km)" type="number" value={routeKm} onChange={(e) => setRouteKm(e.target.value)} />
          <Input label="Stops (comma separated)" value={stopsText} onChange={(e) => setStopsText(e.target.value)} placeholder="Maddipadu, Tangutur" />
          <div className="md:col-span-5 flex justify-end">
            <Button type="submit" loading={creating}>
              <Plus size={16} />
              Save Route
            </Button>
          </div>
        </form>
      </Card>

      <Modal open={Boolean(editRoute)} title="Edit Corridor Route" subtitle={editRoute?.id} onClose={() => setEditRoute(null)}>
        {editRoute && (
          <form onSubmit={handleSaveEditRoute} className="space-y-4">
            <Input label="Route Name" value={editRoute.name} onChange={(e) => setEditRoute({ ...editRoute, name: e.target.value })} required />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Input label="Origin Hub" value={editRoute.origin} onChange={(e) => setEditRoute({ ...editRoute, origin: e.target.value })} required />
              <Input label="Destination" value={editRoute.dest} onChange={(e) => setEditRoute({ ...editRoute, dest: e.target.value })} required />
              <Input label="Length (km)" type="number" value={editRoute.km} onChange={(e) => setEditRoute({ ...editRoute, km: e.target.value })} />
            </div>
            <Input label="Stops (comma separated)" value={editRoute.stopsText} onChange={(e) => setEditRoute({ ...editRoute, stopsText: e.target.value })} />
            <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
              <Button type="button" variant="secondary" onClick={() => setEditRoute(null)}>Cancel</Button>
              <Button type="submit" loading={savingRoute}>Save</Button>
            </div>
          </form>
        )}
      </Modal>

      <Card className="divide-y divide-[#E2E6E1]">
        {routes.length === 0 ? (
          <p className="text-xs text-[#526058] py-4">No corridor routes configured yet.</p>
        ) : (
          routes.map((r) => (
            <div key={String(r.id)} className="py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <div className="font-bold text-[#141A16]">{String(r.name || r.id)}</div>
                <div className="text-[#526058]">
                  {String(r.origin || "")} &rarr; {String(r.destination || "")} · {String(r.length_km || r.lengthKm || 0)} km
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const vList = Array.isArray(r.villages)
                      ? (r.villages as Array<Record<string, any>>).map((v) => v.name || v).join(", ")
                      : "";
                    setEditRoute({
                      id: String(r.id),
                      name: String(r.name || ""),
                      origin: String(r.origin || "Ongole Hub"),
                      dest: String(r.destination || ""),
                      km: String(r.length_km || r.lengthKm || 30),
                      stopsText: vList,
                    });
                  }}
                >
                  Edit
                </Button>
                <Badge tone="neutral">{String(r.id)}</Badge>
              </div>
            </div>
          ))
        )}
      </Card>
    </WorkspaceLayout>
  );
}

export function SupplierSchedulePage() {
  return (
    <WorkspaceLayout title="Hub Working Days & Dispatch Hours" roleLabel="Supplier" navItems={SUPPLIER_NAV}>
      <SupportProxyBanner />
      <WorkingDaysSchedulePanel roleKind="supplier" />
    </WorkspaceLayout>
  );
}
