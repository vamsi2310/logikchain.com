import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Truck, CurrencyInr, DeviceMobile, MapPin, Bank, ShieldCheck, WarningCircle, Clock } from "@phosphor-icons/react";
import { WorkspaceLayout, type NavItem } from "@/ui/Layout";
import { Badge, Button, Card, ErrorBanner, Input, Select, StatTile } from "@/ui/primitives";
import { DriverShiftSchedulePanel } from "@/shared/ScheduleManager";
import { formatMoney } from "@/format";
import { useToast } from "@/state/toast";
import { useSession } from "@/state/session";
import { rustApi, type ApiGig, type ApiOrder } from "@/api/microservices";
import { formatAppError, type FormattedError } from "@/api/errors";
import { Col } from "@/data/collections";
import { fetchCollectionWithFallback } from "@/data/firestore";

const DRIVER_NAV: NavItem[] = [
  { to: "/d/gigs", label: "Assigned Gigs", icon: <Truck size={18} />, end: true },
  { to: "/d/shifts", label: "Shifts", icon: <Clock size={18} /> },
  { to: "/d/custody", label: "Cash Custody", icon: <CurrencyInr size={18} /> },
  { to: "/d/earnings", label: "Earnings & Payouts", icon: <Bank size={18} /> },
];

export function DriverGigsPage() {
  const [gigs, setGigs] = useState<ApiGig[]>([]);
  const [orders, setOrders] = useState<ApiOrder[]>([]);

  useEffect(() => {
    void Promise.all([
      fetchCollectionWithFallback<ApiGig>(Col.Gigs, [], async () => (await rustApi.listGigs()).gigs || [], 50),
      fetchCollectionWithFallback<ApiOrder>(Col.Orders, [], async () => (await rustApi.listOrders()).orders || [], 100),
    ])
      .then(([gigsRows, ordersRows]) => {
        setGigs(gigsRows);
        setOrders(ordersRows);
      })
      .catch(() => {});
  }, []);

  return (
    <WorkspaceLayout title="Assigned Vehicle Gigs" roleLabel="Fleet Driver" navItems={DRIVER_NAV}>
      {/* Official Client Handoff Notice per Logikchain_Architecture.md §2 */}
      <Card className="border-[#FCD9BD] bg-[#FFF6EE]/60 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-bold text-[#D85604]">
            <DeviceMobile size={18} />
            <span>Official Driver Execution: Android App</span>
          </div>
          <p className="text-xs text-[#526058] max-w-[68ch]">
            Field execution (starting gigs, background GPS pings, camera POD) runs on the official Android app with durable Room outbox. Web provides live manifest visibility, cash custody checks, and payout beneficiary management.
          </p>
        </div>
        <Badge tone="accent">Read-only Route · Web Custody &amp; Payouts</Badge>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {gigs.map((g) => {
          const gigOrders = orders.filter((o) => o.gig_id === g.id);
          return (
            <Card key={g.id} className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[#526058] tabular-nums">{g.id}</div>
                  <h2 className="text-base font-bold text-[#141A16]">{g.title}</h2>
                </div>
                <Badge tone={g.status === "in_transit" ? "info" : g.status === "completed" ? "accent" : "neutral"}>
                  {g.status.replace(/_/g, " ")}
                </Badge>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(g.stops || []).map((s, idx) => (
                  <span
                    key={s}
                    className={`inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-xs ${
                      idx === g.current_stop_index
                        ? "bg-[#FFF6EE] text-[#D85604] font-semibold border border-[#FCD9BD]"
                        : "bg-[#F0F2EF] text-[#141A16]"
                    }`}
                  >
                    <MapPin size={12} className="text-[#D85604]" />
                    {s}
                  </span>
                ))}
              </div>
              <div className="pt-2 border-t border-[#E2E6E1] flex items-center justify-between text-xs text-[#526058] tabular-nums">
                <span>Vehicle: {g.vehicle_number}</span>
                <span>Manifest Orders: {gigOrders.length || g.orders_count}</span>
                <span>Departure Gate: {g.manifest_checked ? "Cleared" : "Pending"}</span>
              </div>
            </Card>
          );
        })}
      </div>
    </WorkspaceLayout>
  );
}

export function DriverCustodyPage() {
  const { profile } = useSession();
  const { push } = useToast();
  const driverId = profile?.id?.startsWith("drv_") ? profile.id : "drv_ramesh_01";

  const [summary, setSummary] = useState({
    activeBalance: 6450,
    totalCollected: 12450,
    totalTurnedIn: 6000,
    dailyLimit: 50000,
    remainingHeadroom: 43550,
    unresolvedDiscrepancyCount: 0,
    isLocked: false,
  });
  const [handovers, setHandovers] = useState<Array<Record<string, any>>>([]);
  const [collectAmt, setCollectAmt] = useState("2500");
  const [turnInAmt, setTurnInAmt] = useState("6450");
  const [bannerError, setBannerError] = useState<FormattedError | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [sumRes, custRes] = await Promise.all([
        rustApi.getDriverCashSummary(driverId),
        rustApi.getCashCustody(driverId),
      ]);
      setSummary(sumRes);
      setHandovers(custRes.handovers || []);
      if (sumRes.activeBalance > 0) setTurnInAmt(String(sumRes.activeBalance));
    } catch {
      // safe fallback
    }
  }, [driverId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleCollectCod(e: FormEvent) {
    e.preventDefault();
    setBannerError(null);
    try {
      await rustApi.collectCash({
        driverId,
        orderId: `ORD-COD-${Date.now().toString().slice(-4)}`,
        amount: Number(collectAmt) || 0,
        collectionType: "COD",
      });
      await loadAll();
      push(`Recorded ₹${collectAmt} CoD cash collection.`, "success");
    } catch (err) {
      const formatted = formatAppError(err, "CoD collection");
      setBannerError(formatted);
      push(formatted.message, "error");
    }
  }

  async function handleDeclareTurnIn(e: FormEvent) {
    e.preventDefault();
    setBannerError(null);
    try {
      const res = await rustApi.declareCashHandover({
        driverId,
        recipientId: "Ongole Central Hub Cashier",
        declaredAmount: Number(turnInAmt) || summary.activeBalance,
      });
      await loadAll();
      push(`Turn-in ${res.handoverId} declared! Read OTP ${res.verificationCode} to Hub Cashier.`, "success");
    } catch (err) {
      setBannerError(formatAppError(err, "Declare turn-in"));
    }
  }

  return (
    <WorkspaceLayout title="Field Cash Custody & Turn-In" roleLabel="Fleet Driver" navItems={DRIVER_NAV}>
      {bannerError && (
        <ErrorBanner
          title={bannerError.title}
          code={bannerError.code}
          message={bannerError.message}
          onDismiss={() => setBannerError(null)}
        />
      )}

      {summary.isLocked && (
        <ErrorBanner
          title="Payout Custody Gate Locked"
          code="CUSTODY_DISCREPANCY_LOCK"
          message={`${summary.unresolvedDiscrepancyCount} unresolved cash discrepancy blocks payout withdrawals until resolved by Support Ops (/x/cash).`}
        />
      )}

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <StatTile label="Active Cash in Hand" value={formatMoney(summary.activeBalance)} meta="Must turn in before payout" />
        <StatTile label="Daily Transit Ceiling" value={formatMoney(summary.dailyLimit)} meta={`Headroom ${formatMoney(summary.remainingHeadroom)}`} />
        <StatTile label="Total Collected" value={formatMoney(summary.totalCollected)} meta="Current shift" />
        <StatTile label="Turned In to Hub" value={formatMoney(summary.totalTurnedIn)} meta="OTP verified" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="space-y-3">
          <h2 className="text-base font-bold text-[#141A16]">Record CoD Cash Collection (UC-08 Limit Guard)</h2>
          <p className="text-xs text-[#526058]">
            Insurance limit is ₹50,000 per driver. Amounts exceeding ceiling trigger 422 DAILY_CUSTODY_LIMIT_EXCEEDED.
          </p>
          <form onSubmit={handleCollectCod} className="flex items-end gap-3">
            <div className="flex-1">
              <Input label="Collection amount (₹)" type="number" value={collectAmt} onChange={(e) => setCollectAmt(e.target.value)} />
            </div>
            <Button type="submit" variant="secondary">Record CoD</Button>
          </form>
        </Card>

        <Card className="space-y-3">
          <h2 className="text-base font-bold text-[#141A16]">End-of-Shift Cash Turn-In (UC-09)</h2>
          <p className="text-xs text-[#526058]">
            Generates a single-use 6-digit OTP for Ongole Hub Cashier / Supplier to discharge your cash balance to ₹0.
          </p>
          <form onSubmit={handleDeclareTurnIn} className="flex items-end gap-3">
            <div className="flex-1">
              <Input label="Declared cash (₹)" type="number" value={turnInAmt} onChange={(e) => setTurnInAmt(e.target.value)} />
            </div>
            <Button type="submit">Declare Turn-In</Button>
          </form>
        </Card>
      </div>

      <Card className="space-y-3">
        <h2 className="text-base font-bold text-[#141A16]">My Handover Receipts</h2>
        <div className="divide-y divide-[#E2E6E1]">
          {handovers.map((h) => (
            <div key={String(h.handover_id)} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm">
              <div>
                <span className="font-semibold text-[#141A16]">{String(h.from_actor)} &rarr; {String(h.to_actor)}</span>
                <div className="text-xs text-[#526058] tabular-nums">{String(h.handover_id)} · OTP: <strong>{String(h.verification_code)}</strong></div>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-bold tabular-nums">{formatMoney(Number(h.declared_amount))}</span>
                <Badge tone={h.status === "CONFIRMED" ? "accent" : "warning"}>{String(h.status)}</Badge>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </WorkspaceLayout>
  );
}

export function DriverEarningsPage() {
  const { profile } = useSession();
  const { push } = useToast();
  const driverId = profile?.id?.startsWith("drv_") ? profile.id : "drv_ramesh_01";

  const [beneficiaries, setBeneficiaries] = useState<Array<Record<string, any>>>([]);
  const [requests, setRequests] = useState<Array<Record<string, any>>>([]);
  const [benType, setBenType] = useState<"bank" | "upi">("bank");
  const [acctOrVpa, setAcctOrVpa] = useState("501002394821");
  const [ifsc, setIfsc] = useState("HDFC0001204");
  const [payoutAmt, setPayoutAmt] = useState("4850");
  const [bannerError, setBannerError] = useState<FormattedError | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [bRes, pRes] = await Promise.all([
        rustApi.listBeneficiaries(driverId),
        rustApi.listPayouts(driverId),
      ]);
      setBeneficiaries(bRes.beneficiaries || []);
      setRequests(pRes.requests || []);
    } catch {
      // fallback
    }
  }, [driverId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleAddBeneficiary(e: FormEvent) {
    e.preventDefault();
    setBannerError(null);
    try {
      await rustApi.registerBeneficiary({
        ownerId: driverId,
        type: benType,
        accountNumber: benType === "bank" ? acctOrVpa : undefined,
        vpa: benType === "upi" ? acctOrVpa : undefined,
        ifscCode: benType === "bank" ? ifsc : undefined,
        bankName: benType === "bank" ? "HDFC" : undefined,
      });
      await loadAll();
      push("Beneficiary encrypted via Cloud KMS & registered (UC-11).", "success");
    } catch (err) {
      setBannerError(formatAppError(err, "Beneficiary registration"));
    }
  }

  async function handleRequestPayout(e: FormEvent) {
    e.preventDefault();
    setBannerError(null);
    try {
      await rustApi.requestPayout({
        driverId,
        amount: Number(payoutAmt) || 4850,
      });
      await loadAll();
      push("Payout withdrawal queued for Supplier IMPS disbursement (UC-12)!", "success");
    } catch (err) {
      const formatted = formatAppError(err, "Payout request");
      setBannerError(formatted);
      push(formatted.message, "error");
    }
  }

  return (
    <WorkspaceLayout title="Trip Earnings, Beneficiaries & Payouts" roleLabel="Fleet Driver" navItems={DRIVER_NAV}>
      {bannerError && (
        <ErrorBanner
          title={bannerError.title}
          code={bannerError.code}
          message={bannerError.message}
          hint="Turn in CoD cash on /d/custody or ask Support Ops to resolve open discrepancies on /x/cash."
          onDismiss={() => setBannerError(null)}
        />
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatTile label="Available Trip Earnings" value={formatMoney(4850)} meta="Base + per-km + per-delivery" />
        <StatTile label="Completed Gigs" value={6} meta="On-time rate 100%" />
        <StatTile label="Settled Payouts" value={requests.filter((r) => r.status === "SETTLED").length} meta="IMPS UTR + 1% 194C TDS" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card className="lg:col-span-6 space-y-4">
          <div className="flex items-center gap-2 text-[#D85604]">
            <ShieldCheck size={18} />
            <h2 className="text-base font-bold text-[#141A16]">Register Bank / UPI Beneficiary (UC-11 KMS)</h2>
          </div>
          <form onSubmit={handleAddBeneficiary} className="space-y-3">
            <Select label="Destination type" value={benType} onChange={(e) => setBenType(e.target.value as "bank" | "upi")}>
              <option value="bank">Bank Account (IMPS)</option>
              <option value="upi">UPI Handle (VPA)</option>
            </Select>
            <Input
              label={benType === "bank" ? "Account number" : "UPI VPA"}
              value={acctOrVpa}
              onChange={(e) => setAcctOrVpa(e.target.value)}
            />
            {benType === "bank" && (
              <Input label="IFSC Code" value={ifsc} onChange={(e) => setIfsc(e.target.value)} />
            )}
            <Button type="submit" variant="secondary">Encrypt &amp; Save Beneficiary</Button>
          </form>

          <div className="border-t border-[#E2E6E1] pt-3 space-y-2">
            {beneficiaries.map((b) => (
              <div key={String(b.beneficiary_id)} className="flex items-center justify-between text-xs">
                <div>
                  <strong className="text-[#141A16]">{String(b.masked_label)}</strong>
                  <div className="text-[#526058] font-mono text-[11px] truncate max-w-[30ch]">{String(b.kms_cipher_ref)}</div>
                </div>
                <Badge tone={b.status === "ACTIVE" ? "accent" : "danger"}>{String(b.status)}</Badge>
              </div>
            ))}
          </div>
        </Card>

        <Card className="lg:col-span-6 space-y-4">
          <div className="flex items-center gap-2 text-[#D85604]">
            <WarningCircle size={18} />
            <h2 className="text-base font-bold text-[#141A16]">Request Payout Withdrawal (UC-10 Custody Gate)</h2>
          </div>
          <p className="text-xs text-[#526058]">
            Payouts Service (:4006) checks Cash Service (:4007) before queuing withdrawal. If unremitted cash or a discrepancy exists, it blocks with 403 PAYOUT_CUSTODY_GATE_BLOCKED.
          </p>
          <form onSubmit={handleRequestPayout} className="flex items-end gap-3">
            <div className="flex-1">
              <Input label="Withdrawal amount (₹)" type="number" value={payoutAmt} onChange={(e) => setPayoutAmt(e.target.value)} />
            </div>
            <Button type="submit">Request Payout</Button>
          </form>

          <div className="border-t border-[#E2E6E1] pt-3 space-y-2">
            {requests.map((r) => (
              <div key={String(r.request_id)} className="flex items-center justify-between text-xs">
                <div>
                  <span className="font-bold text-[#141A16] tabular-nums">{formatMoney(Number(r.gross_amount))}</span>
                  <span className="text-[#526058]"> (Net {formatMoney(Number(r.net_amount))})</span>
                  {r.utr && <div className="font-mono text-[#D85604]">{String(r.utr)}</div>}
                </div>
                <Badge tone={r.status === "SETTLED" ? "accent" : r.status === "QUEUED" ? "info" : "danger"}>{String(r.status)}</Badge>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </WorkspaceLayout>
  );
}

export function DriverShiftsPage() {
  return (
    <WorkspaceLayout title="Shift Management" roleLabel="Fleet Driver" navItems={DRIVER_NAV}>
      <DriverShiftSchedulePanel />
    </WorkspaceLayout>
  );
}
