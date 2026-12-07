import { useCallback, useEffect, useState, type FormEvent } from "react";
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
} from "@phosphor-icons/react";
import { WorkspaceLayout, type NavItem } from "@/ui/Layout";
import { Badge, Button, Card, ErrorBanner, Input, Select, StatTile } from "@/ui/primitives";
import { SUBSCRIPTION_PLANS } from "@/data/domainData";
import { formatMoney } from "@/format";
import { useToast } from "@/state/toast";
import { rustApi, type ApiGig, type ApiSku } from "@/api/microservices";
import { formatAppError, type FormattedError } from "@/api/errors";

const SUPPLIER_NAV: NavItem[] = [
  { to: "/s/dashboard", label: "Dashboard", icon: <ChartBar size={18} />, end: true },
  { to: "/s/gigs", label: "Gigs & Dispatch", icon: <Truck size={18} /> },
  { to: "/s/pamphlets", label: "Pamphlets & Stock", icon: <ClipboardText size={18} /> },
  { to: "/s/finance", label: "Finance & Credit", icon: <CurrencyInr size={18} /> },
];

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
      const [gRes, pRes, cRes, fRes, eRes, dRes] = await Promise.all([
        rustApi.listGigs(),
        rustApi.listProducts(),
        rustApi.listCreditProfiles(),
        rustApi.getFinancialReport(),
        rustApi.getEntitlements(),
        rustApi.getDelegatedAccess("sup_ongole_01"),
      ]);
      setGigs(gRes.gigs || []);
      setSkuCount((pRes.products || []).length);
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
                <ShieldCheck size={16} className="text-[#166534]" />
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
  const [gigs, setGigs] = useState<ApiGig[]>([]);
  const [routes, setRoutes] = useState<Array<Record<string, unknown>>>([]);
  const [routeId, setRouteId] = useState("rte_nh16_loop");
  const [vehicle, setVehicle] = useState("AP 27 Z 4821");
  const [driverId, setDriverId] = useState("drv_ramesh_01");
  const [creating, setCreating] = useState(false);
  const [gateFlags, setGateFlags] = useState<Record<string, { manifest: boolean; temp: boolean; waybill: boolean }>>({});
  const [bannerError, setBannerError] = useState<FormattedError | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [gRes, rRes] = await Promise.all([rustApi.listGigs(), rustApi.listRoutes()]);
      setGigs(gRes.gigs || []);
      setRoutes(rRes.routes || []);
    } catch {
      // safe fallback
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleCompose(e: FormEvent) {
    e.preventDefault();
    setBannerError(null);
    setCreating(true);
    try {
      const driverName = driverId === "drv_srinivas_02" ? "Srinivas Rao" : "Ramesh Naidu";
      const res = await rustApi.createGig({
        routeId,
        vehicleNumber: vehicle.trim().toUpperCase(),
        driverId,
        driverName,
      });
      await loadAll();
      push(`Composed vehicle-keyed gig ${res.gigId}`, "success");
    } catch (err) {
      const formatted = formatAppError(err, "Gig dispatch");
      setBannerError(formatted);
      push(formatted.message, "error");
    } finally {
      setCreating(false);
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
    <WorkspaceLayout title="Gigs, Routes & Vehicle Departure Gate" roleLabel="Supplier" navItems={SUPPLIER_NAV}>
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
          </Select>
          <Button type="submit" loading={creating}>
            <Plus size={16} />
            {creating ? "Composing..." : "Compose gig"}
          </Button>
        </form>
      </Card>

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
                <Badge tone={g.status === "in_transit" ? "info" : g.status === "completed" ? "accent" : g.status === "suspended" ? "danger" : "neutral"}>
                  {g.status.replace(/_/g, " ")}
                </Badge>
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
                        className="accent-[#166534]"
                      />
                      Manifest Checked
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={flags.temp}
                        onChange={(e) => setGateFlags((f) => ({ ...f, [g.id]: { ...flags, temp: e.target.checked } }))}
                        className="accent-[#166534]"
                      />
                      Temp OK
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={flags.waybill}
                        onChange={(e) => setGateFlags((f) => ({ ...f, [g.id]: { ...flags, waybill: e.target.checked } }))}
                        className="accent-[#166534]"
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

export function SupplierPamphletsPage() {
  const { push } = useToast();
  const [products, setProducts] = useState<ApiSku[]>([]);
  const [skuName, setSkuName] = useState("");
  const [category, setCategory] = useState("Grains & Pulses");
  const [priceInr, setPriceInr] = useState("480");
  const [qty, setQty] = useState("30");

  const loadProducts = useCallback(async () => {
    try {
      const res = await rustApi.listProducts();
      setProducts(res.products || []);
    } catch {
      // safe fallback
    }
  }, []);

  useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  async function adjustStock(skuId: string, delta: number) {
    try {
      await rustApi.adjustProductStock(skuId, { mode: "delta", value: delta });
      await loadProducts();
      push(`Updated truck stock (${delta > 0 ? `+${delta}` : delta}) in Pamphlet Service (:4004).`, "success");
    } catch (err) {
      push(formatAppError(err, "Stock update").message, "error");
    }
  }

  async function handleAddSku(e: FormEvent) {
    e.preventDefault();
    if (!skuName.trim()) return;
    try {
      await rustApi.createProduct({
        name: skuName.trim(),
        category,
        priceInr: Number(priceInr) || 480,
        availableQty: Number(qty) || 30,
        gstRate: category === "Cooking Oil" || category === "Dairy & Staples" ? 5 : 0,
      });
      setSkuName("");
      await loadProducts();
      push("Added SKU & broadcast to live village truck pamphlet!", "success");
    } catch (err) {
      push(formatAppError(err, "Create SKU").message, "error");
    }
  }

  return (
    <WorkspaceLayout title="Catalog, Stock & Live Truck Pamphlets" roleLabel="Supplier" navItems={SUPPLIER_NAV}>
      <Card className="space-y-4">
        <h2 className="text-base font-bold text-[#141A16]">Publish New SKU to Truck Pamphlet (Pamphlet Service :4004)</h2>
        <form onSubmit={handleAddSku} className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
          <div className="md:col-span-2">
            <Input label="SKU Name" placeholder="e.g. Organic Jaggery Block (5 kg)" value={skuName} onChange={(e) => setSkuName(e.target.value)} />
          </div>
          <Select label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option>Grains &amp; Pulses</option>
            <option>Cooking Oil</option>
            <option>Agri Inputs</option>
            <option>Dairy &amp; Staples</option>
          </Select>
          <Input label="Price (₹)" type="number" value={priceInr} onChange={(e) => setPriceInr(e.target.value)} />
          <div className="flex gap-2">
            <Input label="Truck Qty" type="number" value={qty} onChange={(e) => setQty(e.target.value)} className="w-20" />
            <Button type="submit" className="mt-6">Add</Button>
          </div>
        </form>
      </Card>

      <Card padding="p-0" className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-[#E2E6E1] bg-[#F7F8F6] text-xs font-semibold text-[#526058]">
            <tr>
              <th className="px-4 py-3">SKU</th>
              <th className="px-4 py-3">Category · HSN</th>
              <th className="px-4 py-3 text-right">Retail</th>
              <th className="px-4 py-3 text-right">Wholesale</th>
              <th className="px-4 py-3 text-right">Truck Stock</th>
              <th className="px-4 py-3 text-right">Adjust</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E6E1]">
            {products.map((s) => (
              <tr key={s.skuId}>
                <td className="px-4 py-3">
                  <div className="font-semibold text-[#141A16]">{s.name}</div>
                  <div className="text-[11px] text-[#526058] tabular-nums">{s.gigId}</div>
                </td>
                <td className="px-4 py-3 text-xs text-[#526058]">{s.category} · HSN {s.hsnCode} ({s.gstRate}%)</td>
                <td className="px-4 py-3 text-right font-semibold tabular-nums">{formatMoney(s.priceInr)}</td>
                <td className="px-4 py-3 text-right text-[#166534] font-semibold tabular-nums">{formatMoney(s.wholesaleInr)}</td>
                <td className="px-4 py-3 text-right font-bold tabular-nums">{s.availableQty}</td>
                <td className="px-4 py-3 text-right">
                  <div className="inline-flex gap-1.5">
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
                ? "border-[#166534] bg-[#166534] text-white"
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
                      <td className="px-4 py-3 text-right font-semibold text-[#166534] tabular-nums">{formatMoney(Number(p.available_balance))}</td>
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
