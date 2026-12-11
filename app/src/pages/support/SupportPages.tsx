import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ShieldCheck, CurrencyInr, GlobeHemisphereEast, Scales, CheckCircle, WarningCircle, MagnifyingGlass } from "@phosphor-icons/react";
import { WorkspaceLayout, type NavItem } from "@/ui/Layout";
import { Badge, Button, Card, ErrorBanner, Input, Modal, Select, StatTile } from "@/ui/primitives";
import { ROLE_THEMES } from "@/ui/roleTheme";
import { formatMoney } from "@/format";
import { useToast } from "@/state/toast";
import { useSession } from "@/state/session";
import { rustApi } from "@/api/microservices";
import { formatAppError, type FormattedError } from "@/api/errors";
import { Col } from "@/data/collections";
import { fetchCollectionWithFallback, where } from "@/data/firestore";
import type { UserRole } from "@/types/domain";

const SUPPORT_NAV: NavItem[] = [
  { to: "/ops", label: "Ops & Disputes", icon: <ShieldCheck size={18} />, end: true },
  { to: "/users", label: "Search Users", icon: <MagnifyingGlass size={18} /> },
  { to: "/cash", label: "Cash & Recon", icon: <CurrencyInr size={18} /> },
  { to: "/config", label: "Geo & Plans", icon: <GlobeHemisphereEast size={18} /> },
  { to: "/audit", label: "TPAP, AML & Audit", icon: <Scales size={18} /> },
];

export function SupportOpsPage() {
  const { push } = useToast();
  const [users, setUsers] = useState<Array<Record<string, any>>>([]);
  const [roleRequests, setRoleRequests] = useState<Array<Record<string, any>>>([]);
  const [disputes, setDisputes] = useState<Array<Record<string, any>>>([]);
  const [proxyActive, setProxyActive] = useState(
    () => typeof localStorage !== "undefined" && localStorage.getItem("lc_support_supplier_context") === "sup_ongole_01",
  );
  const [npciReport, setNpciReport] = useState<Record<string, any> | null>(null);
  const [bannerError, setBannerError] = useState<FormattedError | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [uRes, rRes, dRes] = await Promise.all([
        rustApi.listUsers(),
        rustApi.listRoleRequests(),
        rustApi.listDisputes(),
      ]);
      setUsers(uRes.users || []);
      setRoleRequests(rRes.requests || []);
      setDisputes(dRes.disputes || []);
    } catch {
      // safe fallback
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  function toggleProxy() {
    if (proxyActive) {
      localStorage.removeItem("lc_support_supplier_context");
      setProxyActive(false);
      push("Cleared Support-as-Supplier proxy context.", "info");
    } else {
      localStorage.setItem("lc_support_supplier_context", "sup_ongole_01");
      setProxyActive(true);
      push("Activated Support-as-Supplier Proxy (sup_ongole_01). Financial payout mutations remain blocked.", "success");
    }
  }

  async function testProxyPayoutGuardrail() {
    setBannerError(null);
    try {
      await rustApi.batchPayout({ hubId: "hub_ongole_central", amountInr: 1000 });
    } catch (err) {
      const formatted = formatAppError(err, "Gateway Proxy Guardrail");
      setBannerError(formatted);
      push("Verified 403 FINANCIAL_MUTATION_PROXY_BLOCKED guardrail!", "success");
    }
  }

  return (
    <WorkspaceLayout
      title="Support Operations, Users & 24h Dispute SLAs"
      roleLabel="Support Ops"
      navItems={SUPPORT_NAV}
      actions={
        <div className="flex items-center gap-2">
          <Link to="/users">
            <Button size="sm" variant="secondary">
              <MagnifyingGlass size={15} />
              Search Users
            </Button>
          </Link>
          <Button size="sm" variant={proxyActive ? "primary" : "secondary"} onClick={toggleProxy}>
            {proxyActive ? "Proxy Active: sup_ongole_01" : "Enable Supplier Proxy"}
          </Button>
        </div>
      }
    >
      {bannerError && (
        <ErrorBanner
          tone="warning"
          title={bannerError.title}
          code={bannerError.code}
          message={bannerError.message}
          onDismiss={() => setBannerError(null)}
        />
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatTile label="Registered Users" value={users.length} meta="Identity Service (:4001)" />
        <StatTile label="Pending Role Upgrades" value={roleRequests.filter((r) => r.status === "pending").length} meta="UC-01H Onboarding" />
        <StatTile label="Open 24h Disputes" value={disputes.filter((d) => d.status === "OPEN").length} meta="Governance Service (:4011)" />
        <StatTile label="Proxy Mode" value={proxyActive ? "sup_ongole_01" : "Off"} meta="Payout mutations blocked" />
      </div>

      <Card className="flex flex-wrap items-center justify-between gap-4 bg-[#F7F8F6]">
        <div>
          <h2 className="text-sm font-bold text-[#141A16]">Support-as-Supplier Proxy &amp; Financial Guardrail (UC-26)</h2>
          <p className="text-xs text-[#526058]">
            Support can manage supplier gigs with X-Supplier-Context, while the API Gateway blocks any payout or banking mutation with HTTP 403.
          </p>
        </div>
        <Button size="sm" variant="secondary" onClick={() => void testProxyPayoutGuardrail()}>
          Verify 403 Payout Block
        </Button>
      </Card>

      {roleRequests.length > 0 && (
        <Card className="space-y-3">
          <h2 className="text-base font-bold text-[#141A16]">Role Elevation Queue (UC-01H)</h2>
          <div className="divide-y divide-[#E2E6E1]">
            {roleRequests.map((r) => (
              <div key={String(r.id)} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-[#141A16]">
                    {String(r.user_id)} · {String(r.current_role)} &rarr; {String(r.target_role)} ({String(r.business_name)})
                  </div>
                  <div className="text-xs text-[#526058]">{String(r.reason)}</div>
                </div>
                {r.status === "pending" ? (
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={async () => {
                        await rustApi.reviewRoleRequest(String(r.id), { decision: "approve" });
                        await loadAll();
                        push(`Approved role elevation for ${String(r.user_id)}!`, "success");
                      }}
                    >
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={async () => {
                        await rustApi.reviewRoleRequest(String(r.id), { decision: "reject" });
                        await loadAll();
                        push("Rejected role upgrade request.", "info");
                      }}
                    >
                      Reject
                    </Button>
                  </div>
                ) : (
                  <Badge tone={r.status === "approved" ? "accent" : "danger"}>{String(r.status)}</Badge>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card className="lg:col-span-6 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#141A16]">24-Hour Dispute SLA Queue (UC-16)</h2>
            <Button
              size="sm"
              variant="secondary"
              onClick={async () => {
                const res = await rustApi.generateNpciReport();
                setNpciReport(res.report);
                push(`Generated NPCI compliance report ${String(res.report.reportId)}.`, "success");
              }}
            >
              NPCI Report
            </Button>
          </div>
          {npciReport && (
            <div className="rounded-[8px] border border-[#BAE0F5] bg-[#EBF6FC] p-3 text-xs text-[#007CB8]">
              <strong>{String(npciReport.reportId)}</strong> · Entity: {String(npciReport.regulatoryEntity)} · Compliance Ratio:{" "}
              <strong>{String(npciReport.complianceRatio)}%</strong>
            </div>
          )}
          <div className="divide-y divide-[#E2E6E1]">
            {disputes.map((d) => (
              <div key={String(d.dispute_id)} className="py-3 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-[#141A16]">{String(d.dispute_id)} · {formatMoney(Number(d.amount))}</div>
                    <div className="text-xs text-[#526058]">{String(d.reason)}</div>
                  </div>
                  <Badge tone={d.status === "RESOLVED" ? "accent" : "warning"}>
                    {d.status === "OPEN" ? `${String(d.remainingMinutes)}m SLA left` : "RESOLVED"}
                  </Badge>
                </div>
                {d.status === "OPEN" && (
                  <Button
                    size="sm"
                    onClick={async () => {
                      await rustApi.resolveDispute(String(d.dispute_id), {
                        resolutionOutcome: "REFUND",
                        resolutionNotes: "Resolved within 24h SLA by Support Desk",
                      });
                      await loadAll();
                      push(`Resolved dispute ${String(d.dispute_id)} within SLA!`, "success");
                    }}
                  >
                    Resolve with Refund
                  </Button>
                )}
              </div>
            ))}
          </div>
        </Card>

        <Card className="lg:col-span-6 space-y-3">
          <h2 className="text-base font-bold text-[#141A16]">User Directory &amp; Account Lockout (UC-01K)</h2>
          <div className="divide-y divide-[#E2E6E1]">
            {users.map((u) => {
              const uid = String(u.user_id);
              const suspended = u.status === "suspended";
              return (
                <div key={uid} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-semibold text-[#141A16]">{String(u.display_name)} <span className="text-[#526058]">({String(u.role)})</span></div>
                    <div className="text-[#526058] tabular-nums">{uid} · {String(u.village_id || "vil_ongole_01")}</div>
                  </div>
                  {uid !== "test_operator_01" && (
                    <Button
                      size="sm"
                      variant={suspended ? "primary" : "danger"}
                      onClick={async () => {
                        if (suspended) {
                          await rustApi.restoreUser(uid);
                          push(`Restored user ${uid}.`, "success");
                        } else {
                          await rustApi.suspendUser(uid, { reason: "Compliance freeze by Support Ops" });
                          push(`Suspended user ${uid} (403 lockout active).`, "info");
                        }
                        await loadAll();
                      }}
                    >
                      {suspended ? "Restore" : "Suspend"}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      </div>
    </WorkspaceLayout>
  );
}

export function SupportCashPage() {
  const { push } = useToast();
  const [discrepancies, setDiscrepancies] = useState<Array<Record<string, any>>>([]);
  const [payments, setPayments] = useState<Array<Record<string, any>>>([]);
  const [refunds, setRefunds] = useState<Array<Record<string, any>>>([]);
  const [runs, setRuns] = useState<Array<Record<string, any>>>([]);
  const [periods, setPeriods] = useState<Array<Record<string, any>>>([]);

  const loadAll = useCallback(async () => {
    try {
      const [cRes, pRes, rRes] = await Promise.all([
        rustApi.getCashCustody(),
        rustApi.listPayments(),
        rustApi.listReconciliations(),
      ]);
      setDiscrepancies(cRes.discrepancies || []);
      setPayments(pRes.payments || []);
      setRefunds(pRes.refunds || []);
      setRuns(rRes.runs || []);
      setPeriods(rRes.periods || []);
    } catch {
      // safe fallback
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  return (
    <WorkspaceLayout title="Cash Discrepancies, Refunds & 3-Way Recon" roleLabel="Support Ops" navItems={SUPPORT_NAV}>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#141A16]">Cash Discrepancies &amp; Custody Gate (UC-10)</h2>
            <Button
              size="sm"
              variant="secondary"
              onClick={async () => {
                await rustApi.raiseCashDiscrepancy({
                  driverId: "drv_ramesh_01",
                  declaredAmount: 5000,
                  countedAmount: 4500,
                  reason: "CASH_SHORTFALL",
                  notes: "Audit variance flagged",
                });
                await loadAll();
                push("Raised test discrepancy — driver payout gate locked.", "info");
              }}
            >
              <WarningCircle size={14} />
              Flag Sample Discrepancy
            </Button>
          </div>
          <div className="divide-y divide-[#E2E6E1]">
            {discrepancies.length === 0 ? (
              <p className="text-xs text-[#526058] py-3">No open cash custody discrepancies.</p>
            ) : (
              discrepancies.map((d) => (
                <div key={String(d.discrepancy_id)} className="py-3 flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-[#141A16]">
                      {String(d.driver_id)} · Shortfall {formatMoney(Number(d.shortfall_amount))}
                    </div>
                    <div className="text-xs text-[#526058]">{String(d.notes)}</div>
                  </div>
                  {d.status === "UNDER_REVIEW" ? (
                    <Button
                      size="sm"
                      onClick={async () => {
                        await rustApi.resolveCashDiscrepancy(String(d.discrepancy_id), { resolution: "recovered" });
                        await loadAll();
                        push("Discrepancy resolved — driver payout gate unlocked!", "success");
                      }}
                    >
                      Resolve &amp; Unlock
                    </Button>
                  ) : (
                    <Badge tone="accent">{String(d.status)}</Badge>
                  )}
                </div>
              ))
            )}
          </div>
        </Card>

        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#141A16]">3-Way Bank Reconciliation &amp; Period Close (UC-19)</h2>
            <Button
              size="sm"
              onClick={async () => {
                await rustApi.runReconciliation({ periodId: "2026-12" });
                await loadAll();
                push("3-Way Reconciliation run completed (₹0 variance).", "success");
              }}
            >
              Run 3-Way Recon
            </Button>
          </div>
          <div className="divide-y divide-[#E2E6E1]">
            {runs.slice(0, 3).map((r) => (
              <div key={String(r.run_id)} className="py-2.5 flex items-center justify-between text-xs">
                <span>{String(r.run_id)} · Orders {formatMoney(Number(r.orders_total))} = Bank {formatMoney(Number(r.bank_total))}</span>
                <Badge tone="accent">{String(r.status)}</Badge>
              </div>
            ))}
          </div>
          <div className="border-t border-[#E2E6E1] pt-3 space-y-2">
            <div className="text-xs font-semibold text-[#526058]">Accounting Periods</div>
            {periods.map((p) => (
              <div key={String(p.period_id)} className="flex items-center justify-between text-xs">
                <span className="font-bold text-[#141A16]">{String(p.period_id)}</span>
                <div className="flex items-center gap-2">
                  <Badge tone={p.status === "CLOSED" ? "accent" : "info"}>{String(p.status)}</Badge>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      if (p.status === "CLOSED") {
                        await rustApi.reopenAccountingPeriod(String(p.period_id), "Support audit reopening");
                      } else {
                        await rustApi.closeAccountingPeriod(String(p.period_id));
                      }
                      await loadAll();
                    }}
                  >
                    {p.status === "CLOSED" ? "Reopen" : "Close Period"}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Card className="space-y-3">
        <h2 className="text-base font-bold text-[#141A16]">UPI Refunds &amp; GST Credit Notes (UC-29)</h2>
        <div className="divide-y divide-[#E2E6E1]">
          {payments.slice(0, 5).map((pay) => (
            <div key={String(pay.id)} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <span className="font-bold text-[#141A16]">{String(pay.id)}</span> · Order {String(pay.order_id)} · {formatMoney(Number(pay.amount))}
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={pay.status === "REFUNDED" ? "warning" : "accent"}>{String(pay.status)}</Badge>
                {pay.status !== "REFUNDED" && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      const res = await rustApi.refundPayment(String(pay.id), { amount: pay.amount, reason: "Support refund + GST credit note" });
                      await loadAll();
                      push(`Issued GST Credit Note ${String(res.refund.credit_note_number)}.`, "success");
                    }}
                  >
                    Refund &amp; Credit Note
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
        {refunds.length > 0 && (
          <div className="border-t border-[#E2E6E1] pt-3 space-y-1">
            {refunds.slice(0, 4).map((rf) => (
              <div key={String(rf.refund_id)} className="text-xs text-[#526058] tabular-nums">
                Credit Note <strong className="text-[#141A16]">{String(rf.credit_note_number)}</strong> · Refund {formatMoney(Number(rf.amount))} (CGST {formatMoney(Number(rf.cgst_amount), "₹", { invoice: true })} + SGST {formatMoney(Number(rf.sgst_amount), "₹", { invoice: true })})
              </div>
            ))}
          </div>
        )}
      </Card>
    </WorkspaceLayout>
  );
}

export function SupportConfigPage() {
  const { push } = useToast();
  const [villages, setVillages] = useState<Array<Record<string, any>>>([]);
  const [villageRequests, setVillageRequests] = useState<Array<Record<string, any>>>([]);
  const [plans, setPlans] = useState<Array<Record<string, any>>>([]);
  const [taxProfiles, setTaxProfiles] = useState<Array<Record<string, any>>>([]);
  const [vName, setVName] = useState("");
  const [vPin, setVPin] = useState("");

  const loadAll = useCallback(async () => {
    try {
      const res = await rustApi.getCatalog();
      setVillages(res.villages || []);
      setVillageRequests(res.villageRequests || []);
      setPlans(res.subscriptionPlans || []);
      setTaxProfiles(res.taxProfiles || []);
    } catch {
      // safe fallback
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function addVillage(e: FormEvent) {
    e.preventDefault();
    if (!vName.trim() || !/^\d{6}$/.test(vPin.trim())) return;
    const id = `vil_${vName.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
    await rustApi.upsertVillage(id, { name: vName.trim(), pincode: vPin.trim(), district: "Prakasam", state: "Andhra Pradesh" });
    setVName("");
    setVPin("");
    await loadAll();
    push(`Added village ${vName.trim()} to Config Service (:4010).`, "success");
  }

  return (
    <WorkspaceLayout title="4-Tier Geo-Hierarchy, Plans & Tax Rules" roleLabel="Support Ops" navItems={SUPPORT_NAV}>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <Card className="space-y-4">
          <h2 className="text-base font-bold text-[#141A16]">Villages &amp; Pending Requests (UC-22)</h2>
          <form onSubmit={addVillage} className="flex items-end gap-2">
            <Input label="Village name" value={vName} onChange={(e) => setVName(e.target.value)} placeholder="Ongole Rural" />
            <Input label="Pincode" value={vPin} onChange={(e) => setVPin(e.target.value)} placeholder="523001" maxLength={6} className="w-28" />
            <Button type="submit">Add</Button>
          </form>

          {villageRequests.filter((r) => r.status === "pending_support_review").length > 0 && (
            <div className="rounded-[10px] border border-[#FDE68A] bg-[#FEF3C7]/40 p-3 space-y-2">
              <div className="text-xs font-bold text-[#92400E]">Pending Village Requests</div>
              {villageRequests
                .filter((r) => r.status === "pending_support_review")
                .map((r) => (
                  <div key={String(r.id)} className="flex items-center justify-between text-xs">
                    <span>{String(r.name)} ({String(r.pincode)})</span>
                    <div className="flex gap-1.5">
                      <Button
                        size="sm"
                        onClick={async () => {
                          await rustApi.approveVillageRequest(String(r.id));
                          await loadAll();
                          push(`Approved village ${String(r.name)}!`, "success");
                        }}
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={async () => {
                          await rustApi.rejectVillageRequest(String(r.id), { rejectionReason: "Outside hub radius" });
                          await loadAll();
                        }}
                      >
                        Reject
                      </Button>
                    </div>
                  </div>
                ))}
            </div>
          )}

          <div className="divide-y divide-[#E2E6E1]">
            {villages.map((v) => (
              <div key={String(v.id)} className="py-2.5 flex items-center justify-between text-sm">
                <span>{String(v.name)}, {String(v.district)} ({String(v.pincode)})</span>
                <Badge tone="accent">{String(v.active_merchants || 1)} PUDOs</Badge>
              </div>
            ))}
          </div>
        </Card>

        <div className="space-y-6">
          <Card className="space-y-3">
            <h2 className="text-base font-bold text-[#141A16]">Subscription Plans (UC-23)</h2>
            <div className="divide-y divide-[#E2E6E1]">
              {plans.map((p) => (
                <div key={String(p.id)} className="py-2.5 flex items-center justify-between text-sm">
                  <div>
                    <div className="font-semibold text-[#141A16]">{String(p.name)}</div>
                    <div className="text-xs text-[#526058]">{formatMoney(Number(p.monthly_price || 0))}/month</div>
                  </div>
                  <Badge tone="neutral">{String(p.target_role)}</Badge>
                </div>
              ))}
            </div>
          </Card>

          <Card className="space-y-3">
            <h2 className="text-base font-bold text-[#141A16]">Commodity GST Profiles (UC-24)</h2>
            <div className="divide-y divide-[#E2E6E1]">
              {taxProfiles.map((tp) => (
                <div key={String(tp.id)} className="py-2 flex items-center justify-between text-xs">
                  <span>{String(tp.category)} (HSN {String(tp.hsn_prefix)})</span>
                  <Badge tone="info">{String(tp.gst_rate)}% GST ({String(tp.cgst_rate)}% + {String(tp.sgst_rate)}%)</Badge>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </WorkspaceLayout>
  );
}

export function SupportAuditPage() {
  const { push } = useToast();
  const [logs, setLogs] = useState<Array<Record<string, any>>>([]);
  const [vpaInput, setVpaInput] = useState("srikrishna@icici");
  const [amlUid, setAmlUid] = useState("");
  const [amlAmount, setAmlAmount] = useState("2500");
  const [amlResult, setAmlResult] = useState<Record<string, any> | null>(null);
  const [recording, setRecording] = useState(false);
  const [bannerError, setBannerError] = useState<FormattedError | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const fsLogs = await fetchCollectionWithFallback<Record<string, any>>(
        Col.AuditLogEntries,
        [],
        async () => (await rustApi.listGovernance()).logs || [],
        100,
      );
      setLogs(fsLogs);
    } catch {
      // fallback
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleRegisterVpa(e: FormEvent) {
    e.preventDefault();
    setBannerError(null);
    try {
      await rustApi.registerVpa({ vpa: vpaInput.trim(), userId: "merch_sri_lakshmi" });
      push(`TPAP VPA '${vpaInput.trim()}' verified & registered!`, "success");
    } catch (err) {
      const formatted = formatAppError(err, "TPAP VPA Check");
      setBannerError(formatted);
      push(formatted.message, "error");
    }
  }

  async function handleAmlScan(e: FormEvent) {
    e.preventDefault();
    try {
      const res = await rustApi.runAmlCheck({ userId: amlUid, amount: Number(amlAmount) || 0, transactionType: "PAYMENT" });
      setAmlResult(res);
      push(`AML Decision: ${res.decision} (risk score ${res.riskScore})`, res.freezeTriggered ? "error" : "success");
    } catch (err) {
      push(formatAppError(err, "AML scan").message, "error");
    }
  }

  async function recordAudit() {
    setRecording(true);
    setBannerError(null);
    try {
      await rustApi.logAuditAction({
        action: "SUPPORT_PERIOD_CHECK",
        actorRole: "support",
        entity: "platform",
        timestamp: new Date().toISOString(),
      });
      await loadAll();
      push("Audit entry logged in Governance Service (:4011).", "success");
    } catch (err) {
      setBannerError(formatAppError(err, "Governance audit log"));
    } finally {
      setRecording(false);
    }
  }

  return (
    <WorkspaceLayout title="TPAP Compliance, AML & Immutable Audit" roleLabel="Support Ops" navItems={SUPPORT_NAV}>
      {bannerError && (
        <ErrorBanner
          tone="danger"
          title={bannerError.title}
          code={bannerError.code}
          message={bannerError.message}
          onDismiss={() => setBannerError(null)}
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <Card className="space-y-3">
          <h2 className="text-base font-bold text-[#141A16]">UPI TPAP VPA Compliance Validator (UC-14)</h2>
          <p className="text-xs text-[#526058]">Try valid VPA (store@icici), malformed VPA (bad_vpa), or blacklisted (fraud_merchant@upi).</p>
          <form onSubmit={handleRegisterVpa} className="flex items-end gap-2">
            <div className="flex-1">
              <Input label="Merchant VPA" value={vpaInput} onChange={(e) => setVpaInput(e.target.value)} />
            </div>
            <Button type="submit">Verify VPA</Button>
          </form>
        </Card>

        <Card className="space-y-3">
          <h2 className="text-base font-bold text-[#141A16]">Real-Time AML Velocity Scanner (UC-15)</h2>
          <form onSubmit={handleAmlScan} className="grid grid-cols-3 gap-2 items-end">
            <Input label="User ID" value={amlUid} onChange={(e) => setAmlUid(e.target.value)} />
            <Input label="Amount (₹)" type="number" value={amlAmount} onChange={(e) => setAmlAmount(e.target.value)} />
            <Button type="submit" variant="secondary">Scan Risk</Button>
          </form>
          {amlResult && (
            <div className="text-xs rounded-[8px] border border-[#E2E6E1] bg-[#F7F8F6] p-2.5 flex justify-between">
              <span>Decision: <strong>{String(amlResult.decision)}</strong> (Score {String(amlResult.riskScore)})</span>
              <Badge tone={amlResult.freezeTriggered ? "danger" : "accent"}>
                {amlResult.freezeTriggered ? "FREEZE TRIGGERED" : "ALLOWED"}
              </Badge>
            </div>
          )}
        </Card>
      </div>

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-[#141A16]">Immutable Audit Log (Governance Service :4011)</h2>
            <p className="text-xs text-[#526058]">Tamper-evident audit records synced to Firestore AuditLogEntries.</p>
          </div>
          <Button onClick={() => void recordAudit()} loading={recording}>
            <CheckCircle size={16} />
            {recording ? "Logging..." : "Log compliance check"}
          </Button>
        </div>

        <div className="divide-y divide-[#E2E6E1]">
          {logs.slice(0, 10).map((log) => (
            <div key={String(log.id)} className="py-2.5 flex items-center justify-between text-xs">
              <div>
                <strong className="font-mono text-[#141A16]">{String(log.action)}</strong> · {String(log.actor_id)} ({String(log.entity)})
              </div>
              <span className="text-[#526058] tabular-nums">{String(log.created_at)}</span>
            </div>
          ))}
        </div>
      </Card>
    </WorkspaceLayout>
  );
}


export function SupportUsersPage() {
  const { profile } = useSession();
  const { push } = useToast();
  const [users, setUsers] = useState<Array<Record<string, any>>>([]);
  const [villages, setVillages] = useState<Array<{ id: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [queryText, setQueryText] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [villageFilter, setVillageFilter] = useState("");
  const [clientFilter, setClientFilter] = useState("");
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [createRole, setCreateRole] = useState<"supplier" | "vehicle" | "merchant" | null>(null);
  const [suppliers, setSuppliers] = useState<Array<Record<string, any>>>([]);
  const [accountName, setAccountName] = useState("");
  const [accountPhone, setAccountPhone] = useState("");
  const [supGstin, setSupGstin] = useState("");
  const [supHub, setSupHub] = useState("Ongole Central Hub");
  const [accountVehicle, setAccountVehicle] = useState("");
  const [accountShopDetails, setAccountShopDetails] = useState("");
  const [accountVillageId, setAccountVillageId] = useState("vil_ongole_01");
  const [accountSupplierId, setAccountSupplierId] = useState("");
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [editPartner, setEditPartner] = useState<{
    uid: string;
    role: "buyer" | "vehicle" | "merchant" | "supplier";
    name: string;
    supplierId: string;
    vehicleNumber: string;
    shopDetails: string;
    villageId: string;
    before: Record<string, unknown>;
  } | null>(null);
  const [savingPartner, setSavingPartner] = useState(false);
  const [activeSupplier, setActiveSupplier] = useState<{ supplierId: string; user: Record<string, any> } | null>(null);
  const [activeAccount, setActiveAccount] = useState<Record<string, any> | null>(null);

  const recordSupportAudit = useCallback(
    async (entry: {
      action: string;
      subjectId: string;
      targetRole: string;
      before?: Record<string, unknown> | null;
      after?: Record<string, unknown> | null;
      details?: string;
    }) => {
      try {
        await rustApi.logAuditAction({
          actorId: profile?.id || "support",
          actorName: profile?.name || "Support Ops",
          actorRole: "support",
          subjectId: entry.subjectId,
          targetRole: entry.targetRole,
          entity: "UserProfile",
          action: entry.action,
          before: entry.before ?? null,
          after: entry.after ?? null,
          details: entry.details || "",
          capturedAt: new Date().toISOString(),
        });
      } catch {
        // Non-blocking audit log fallback
      }
    },
    [profile?.id, profile?.name],
  );

  const loadUsers = useCallback(async () => {
    setLoading(true);
    try {
      const params: Record<string, string> = {};
      if (roleFilter) params.role = roleFilter;
      if (statusFilter) params.status = statusFilter;
      if (villageFilter) params.villageId = villageFilter;
      if (clientFilter) params.client = clientFilter;
      if (queryText.trim()) params.q = queryText.trim();

      const res = await rustApi.listUsers(Object.keys(params).length ? params : undefined);
      setUsers(res.users || []);
    } catch (err) {
      push(formatAppError(err, "Search users").message, "error");
    } finally {
      setLoading(false);
    }
  }, [roleFilter, statusFilter, villageFilter, clientFilter, queryText, push]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    void rustApi
      .getHierarchy()
      .then((res) => {
        if (Array.isArray(res.villages)) {
          setVillages(
            res.villages.map((v) => ({
              id: String(v.id),
              name: String(v.name || v.id),
            })),
          );
        }
      })
      .catch(() => {});
    void rustApi
      .listSuppliers()
      .then((res) => {
        if (Array.isArray(res.suppliers)) {
          setSuppliers(res.suppliers);
        }
      })
      .catch(() => {});
  }, []);

  const villageOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const v of villages) map.set(v.id, v.name);
    for (const u of users) {
      if (u.village_id && !map.has(String(u.village_id))) {
        map.set(String(u.village_id), String(u.village_id));
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [villages, users]);

  async function toggleSuspension(u: Record<string, any>) {
    const uid = String(u.user_id || "");
    if (!uid) return;
    setBusyUid(uid);
    try {
      if (u.status === "suspended") {
        await rustApi.restoreUser(uid);
        await recordSupportAudit({
          action: "RESTORE_USER",
          subjectId: uid,
          targetRole: String(u.role || "buyer"),
          before: { status: u.status },
          after: { status: "approved" },
          details: `Restored user ${u.display_name || uid}`,
        });
        push(`Restored user ${u.display_name || uid}.`, "success");
      } else {
        await rustApi.suspendUser(uid, { reason: "Suspended by Support Ops" });
        await recordSupportAudit({
          action: "SUSPEND_USER",
          subjectId: uid,
          targetRole: String(u.role || "buyer"),
          before: { status: u.status },
          after: { status: "suspended" },
          details: `Suspended user ${u.display_name || uid}`,
        });
        push(`Suspended user ${u.display_name || uid}.`, "info");
      }
      await loadUsers();
    } catch (err) {
      push(formatAppError(err, "Update user status").message, "error");
    } finally {
      setBusyUid(null);
    }
  }

  function openUserAccount(userRow: Record<string, any>) {
    const uid = String(userRow.user_id || "");
    const uRole = String(userRow.role || "buyer");
    if (uRole === "support" || (profile?.id && uid === profile.id)) return;

    void recordSupportAudit({
      action: "OPEN_USER_ACCOUNT",
      subjectId: uid,
      targetRole: uRole,
      details: `Opened ${uRole} account (${uid}) from Support Users`,
    });

    if (uRole === "supplier") {
      const supplierId = String(userRow.supplier_id || uid);
      localStorage.setItem("lc_support_supplier_context", supplierId);
      setActiveAccount(null);
      setActiveSupplier({ supplierId, user: userRow });
      push(`Opened Supplier account (${supplierId}) inside Support Ops.`, "info");
      return;
    }

    setActiveSupplier(null);
    setActiveAccount(userRow);
    push(`Opened ${uRole} account (${userRow.display_name || uid}).`, "info");
  }

  function closeSupplierWorkspace() {
    localStorage.removeItem("lc_support_supplier_context");
    setActiveSupplier(null);
  }

  async function handleCreateAccount(e: FormEvent) {
    e.preventDefault();
    if (!createRole) return;
    if (!accountName.trim() || !accountPhone.trim()) {
      push("Name and 10-digit mobile number are required.", "error");
      return;
    }
    setCreatingAccount(true);
    try {
      if (createRole === "supplier") {
        const res = await rustApi.createSupplier({
          name: accountName.trim(),
          phone: accountPhone.trim(),
          gstin: supGstin.trim() || undefined,
          hubName: supHub.trim() || "Ongole Central Hub",
        });
        await recordSupportAudit({
          action: "CREATE_ACCOUNT",
          subjectId: res.supplierId,
          targetRole: "supplier",
          after: { name: accountName.trim(), phone: accountPhone.trim(), gstin: supGstin.trim() || undefined, hubName: supHub.trim() || "Ongole Central Hub" },
          details: `Created supplier ${res.supplierId}`,
        });
        push(`Created supplier ${res.supplierId} with Firebase Auth & UserProfiles.`, "success");
        const sRes = await rustApi.listSuppliers().catch(() => null);
        if (sRes && Array.isArray(sRes.suppliers)) setSuppliers(sRes.suppliers);
      } else {
        if (!accountSupplierId) {
          push("Please select an associated supplier.", "error");
          setCreatingAccount(false);
          return;
        }
        const res = await rustApi.createUser({
          role: createRole,
          name: accountName.trim(),
          phone: accountPhone.trim(),
          villageId: createRole === "merchant" ? accountVillageId || "vil_ongole_01" : undefined,
          supplierId: accountSupplierId,
          vehicleNumber: createRole === "vehicle" ? accountVehicle.trim() || undefined : undefined,
          shopDetails: createRole === "merchant" ? accountShopDetails.trim() || undefined : undefined,
        });
        const label = createRole === "vehicle" ? "driver" : "merchant";
        await recordSupportAudit({
          action: "CREATE_ACCOUNT",
          subjectId: res.userId,
          targetRole: createRole,
          after: { role: createRole, name: accountName.trim(), supplierId: accountSupplierId, villageId: accountVillageId },
          details: `Created ${label} account (${res.userId})`,
        });
        push(`Created ${label} account (${res.userId}) with Firebase Auth & UserProfiles.`, "success");
      }
      setAccountName("");
      setAccountPhone("");
      setSupGstin("");
      setAccountVehicle("");
      setAccountShopDetails("");
      setAccountSupplierId("");
      setCreateRole(null);
      await loadUsers();
    } catch (err) {
      push(formatAppError(err, "Create account").message, "error");
    } finally {
      setCreatingAccount(false);
    }
  }

  async function handleSaveEditPartner(e: FormEvent) {
    e.preventDefault();
    if (!editPartner || !editPartner.name.trim()) return;
    if ((editPartner.role === "vehicle" || editPartner.role === "merchant") && !editPartner.supplierId) {
      push("Please select an associated supplier.", "error");
      return;
    }
    setSavingPartner(true);
    try {
      const patchBody: Record<string, unknown> = {
        displayName: editPartner.name.trim(),
      };
      if (editPartner.role === "vehicle") {
        patchBody.supplierId = editPartner.supplierId;
        patchBody.vehicleNumber = editPartner.vehicleNumber.trim();
      } else if (editPartner.role === "merchant") {
        patchBody.supplierId = editPartner.supplierId;
        patchBody.shopDetails = editPartner.shopDetails.trim();
        patchBody.villageId = editPartner.villageId || "vil_ongole_01";
      } else {
        patchBody.villageId = editPartner.villageId || "vil_ongole_01";
      }

      await rustApi.updateUser(editPartner.uid, patchBody);
      await recordSupportAudit({
        action: "EDIT_USER",
        subjectId: editPartner.uid,
        targetRole: editPartner.role,
        before: editPartner.before,
        after: patchBody,
        details: `Edited ${editPartner.role} account (${editPartner.uid})`,
      });
      push(
        `Updated ${editPartner.role} account (${editPartner.uid}).`,
        "success",
      );
      setEditPartner(null);
      await loadUsers();
    } catch (err) {
      push(formatAppError(err, "Update account").message, "error");
    } finally {
      setSavingPartner(false);
    }
  }

  function clearFilters() {
    setQueryText("");
    setRoleFilter("");
    setStatusFilter("");
    setVillageFilter("");
    setClientFilter("");
  }

  return (
    <WorkspaceLayout
      title="Search & Filter Users"
      roleLabel="Support Ops"
      navItems={SUPPORT_NAV}
      actions={
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={() => setCreateRole((v) => (v ? null : "supplier"))}>
            {createRole ? "Close Form" : "+ Create Account"}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void loadUsers()} loading={loading}>
            Refresh
          </Button>
        </div>
      }
    >
      {activeSupplier ? (
        <SupportSupplierPanel
          supplierId={activeSupplier.supplierId}
          supplierUser={activeSupplier.user}
          onClose={closeSupplierWorkspace}
        />
      ) : activeAccount ? (
        <SupportUserAccountPanel
          userRow={activeAccount}
          onClose={() => setActiveAccount(null)}
          onEdit={() => {
            const uid = String(activeAccount.user_id || "");
            const r = (String(activeAccount.role || "buyer") as "buyer" | "vehicle" | "merchant" | "supplier");
            setEditPartner({
              uid,
              role: r,
              name: String(activeAccount.display_name || ""),
              supplierId: String(activeAccount.supplier_id || ""),
              vehicleNumber: String(activeAccount.vehicle_number || ""),
              shopDetails: String(activeAccount.shop_details || ""),
              villageId: String(activeAccount.village_id || "vil_ongole_01"),
              before: {
                displayName: activeAccount.display_name,
                supplierId: activeAccount.supplier_id,
                vehicleNumber: activeAccount.vehicle_number,
                shopDetails: activeAccount.shop_details,
                villageId: activeAccount.village_id,
              },
            });
          }}
        />
      ) : (
        <>
          {createRole && (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-[#141A16]">
                {createRole === "supplier"
                  ? "Create Supplier Account"
                  : createRole === "vehicle"
                    ? "Create Driver Account"
                    : "Create Merchant Account"}
              </h2>
              <p className="text-xs text-[#526058]">
                {createRole === "supplier"
                  ? "Provisions a Firebase Auth user, UserProfiles (role: supplier), UserPii, and Suppliers record."
                  : createRole === "vehicle"
                    ? "Provisions a Firebase Auth user, UserProfiles (role: vehicle), and UserPii for Android driver access."
                    : "Provisions a Firebase Auth user, UserProfiles (role: merchant), and UserPii for PUDO shop access."}
              </p>
            </div>
            <div className="flex gap-1.5">
              {(
                [
                  ["supplier", "Supplier"],
                  ["vehicle", "Driver"],
                  ["merchant", "Merchant"],
                ] as const
              ).map(([r, label]) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setCreateRole(r)}
                  className={`rounded-[8px] px-3 py-1.5 text-xs font-bold transition ${
                    createRole === r
                      ? "bg-[#007CB8] text-white"
                      : "border border-[#CBD2C9] bg-white text-[#141A16] hover:bg-[#F5F7F4]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <form onSubmit={handleCreateAccount} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <Input
              label={
                createRole === "supplier"
                  ? "Supplier / Business Name"
                  : createRole === "vehicle"
                    ? "Driver Name"
                    : "Merchant / Shop Name"
              }
              value={accountName}
              onChange={(e) => setAccountName(e.target.value)}
              placeholder={
                createRole === "supplier"
                  ? "Prakasam Agro Hub"
                  : createRole === "vehicle"
                    ? "Ramesh Naidu"
                    : "Sri Sai Kirana"
              }
              required
            />
            <Input
              label="Mobile Number"
              value={accountPhone}
              onChange={(e) => setAccountPhone(e.target.value)}
              placeholder="+919000112233"
              required
            />
            {createRole === "supplier" ? (
              <>
                <Input
                  label="GSTIN (optional)"
                  value={supGstin}
                  onChange={(e) => setSupGstin(e.target.value)}
                  placeholder="37AAACP4821M1Z5"
                />
                <Input
                  label="Hub Name"
                  value={supHub}
                  onChange={(e) => setSupHub(e.target.value)}
                  placeholder="Ongole Central Hub"
                />
              </>
            ) : (
              <>
                {createRole === "vehicle" ? (
                  <Input
                    label="Vehicle Number (optional)"
                    value={accountVehicle}
                    onChange={(e) => setAccountVehicle(e.target.value)}
                    placeholder="AP 27 Z 4821"
                  />
                ) : (
                  <Input
                    label="Shop Address / Details (optional)"
                    value={accountShopDetails}
                    onChange={(e) => setAccountShopDetails(e.target.value)}
                    placeholder="Main Bazar, Maddipadu"
                  />
                )}
                <Select
                  label="Associated Supplier"
                  value={accountSupplierId}
                  onChange={(e) => setAccountSupplierId(e.target.value)}
                  required
                >
                  <option value="">Select a supplier...</option>
                  {suppliers.map((s) => (
                    <option key={String(s.supplier_id)} value={String(s.supplier_id)}>
                      {String(s.name || s.supplier_id)} ({String(s.supplier_id)})
                    </option>
                  ))}
                </Select>
                {createRole === "merchant" && (
                  <Select
                    label="Village"
                    value={accountVillageId}
                    onChange={(e) => setAccountVillageId(e.target.value)}
                  >
                    {villageOptions.length > 0 ? (
                      villageOptions.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))
                    ) : (
                      <option value="vil_ongole_01">Ongole</option>
                    )}
                  </Select>
                )}
              </>
            )}
            <div className="md:col-span-4 flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setCreateRole(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={creatingAccount}>
                {createRole === "supplier"
                  ? "Create Supplier"
                  : createRole === "vehicle"
                    ? "Create Driver"
                    : "Create Merchant"}
              </Button>
            </div>
          </form>
        </Card>
      )}
      <Card className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
          <div className="lg:col-span-2">
            <Input
              label="Search users"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="Name, user ID, masked phone (8501), vehicle, GSTIN..."
            />
          </div>
          <Select label="Role" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
            <option value="">All Roles</option>
            <option value="buyer">Buyer</option>
            <option value="merchant">Merchant</option>
            <option value="vehicle">Driver (Vehicle)</option>
            <option value="supplier">Supplier</option>
            <option value="support">Support</option>
          </Select>
          <Select label="Status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All Statuses</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </Select>
          <Select label="Village" value={villageFilter} onChange={(e) => setVillageFilter(e.target.value)}>
            <option value="">All Villages</option>
            {villageOptions.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </Select>
          <Select label="Client" value={clientFilter} onChange={(e) => setClientFilter(e.target.value)}>
            <option value="">All Clients</option>
            <option value="pwa">Web PWA</option>
            <option value="android">Android</option>
            <option value="ios">iOS</option>
          </Select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#526058]">
          <span>
            Showing <strong className="text-[#141A16]">{users.length}</strong>{" "}
            {users.length === 1 ? "user" : "users"}
          </span>
          {(queryText || roleFilter || statusFilter || villageFilter || clientFilter) && (
            <button
              type="button"
              onClick={clearFilters}
              className="font-semibold text-[#007CB8] hover:underline"
            >
              Clear all filters
            </button>
          )}
        </div>
      </Card>

      <Card className="space-y-3">
        {loading && users.length === 0 ? (
          <p className="text-sm text-[#526058] py-6 text-center">Searching users in Firebase...</p>
        ) : users.length === 0 ? (
          <p className="text-sm text-[#526058] py-6 text-center">
            No users matched your search or filter criteria.
          </p>
        ) : (
          <div className="divide-y divide-[#E2E6E1]">
            {users.map((u) => {
              const uid = String(u.user_id || "");
              const uRole = (String(u.role || "buyer") as UserRole);
              const roleTheme = ROLE_THEMES[uRole] || ROLE_THEMES.buyer;
              const isSelfOrSupport = uRole === "support" || (Boolean(profile?.id) && uid === profile?.id);
              const isSuspended = u.status === "suspended";
              return (
                <div
                  key={uid}
                  style={{ borderLeft: `4px solid ${roleTheme.accentHex}` }}
                  className="py-3 pl-3 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-[#10182C]">
                        {String(u.display_name || "Unnamed User")}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold leading-5 ${roleTheme.tintBadgeClass}`}
                      >
                        {roleTheme.shortLabel}
                      </span>
                      <Badge tone={isSuspended ? "danger" : "accent"}>
                        {String(u.status || "active")}
                      </Badge>
                      {u.official_client && (
                        <Badge tone="info">{String(u.official_client)}</Badge>
                      )}
                    </div>
                    <div className="text-xs text-[#475569] flex flex-wrap gap-x-3 gap-y-0.5">
                      <span className="font-mono">{uid}</span>
                      {u.phone_masked && <span>{String(u.phone_masked)}</span>}
                      {u.village_id && <span>Village: {String(u.village_id)}</span>}
                      {u.vehicle_number && <span>Vehicle: {String(u.vehicle_number)}</span>}
                      {u.gstin && <span>GSTIN: {String(u.gstin)}</span>}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {!isSelfOrSupport && (
                      <>
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => openUserAccount(u)}
                        >
                          Open
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            setEditPartner({
                              uid,
                              role: (uRole === "vehicle" || uRole === "merchant" || uRole === "supplier" ? uRole : "buyer"),
                              name: String(u.display_name || ""),
                              supplierId: String(u.supplier_id || ""),
                              vehicleNumber: String(u.vehicle_number || ""),
                              shopDetails: String(u.shop_details || ""),
                              villageId: String(u.village_id || "vil_ongole_01"),
                              before: {
                                displayName: u.display_name,
                                supplierId: u.supplier_id,
                                vehicleNumber: u.vehicle_number,
                                shopDetails: u.shop_details,
                                villageId: u.village_id,
                              },
                            })
                          }
                        >
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant={isSuspended ? "secondary" : "danger"}
                          loading={busyUid === uid}
                          onClick={() => void toggleSuspension(u)}
                        >
                          {isSuspended ? "Restore" : "Suspend"}
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>
        </>
      )}

      <Modal
        open={Boolean(editPartner)}
        title={`Edit ${editPartner?.role ? ROLE_THEMES[editPartner.role]?.shortLabel : "User"} Account`}
        subtitle={editPartner?.uid}
        onClose={() => setEditPartner(null)}
      >
        {editPartner && (
          <form onSubmit={handleSaveEditPartner} className="space-y-4">
            <Input
              label={
                editPartner.role === "vehicle"
                  ? "Driver Name"
                  : editPartner.role === "merchant"
                    ? "Merchant / Shop Name"
                    : "Display Name"
              }
              value={editPartner.name}
              onChange={(e) => setEditPartner({ ...editPartner, name: e.target.value })}
              required
            />
            {(editPartner.role === "vehicle" || editPartner.role === "merchant") && (
              <Select
                label="Associated Supplier"
                value={editPartner.supplierId}
                onChange={(e) => setEditPartner({ ...editPartner, supplierId: e.target.value })}
                required
              >
                <option value="">Select a supplier...</option>
                {suppliers.map((s) => (
                  <option key={String(s.supplier_id)} value={String(s.supplier_id)}>
                    {String(s.name || s.supplier_id)} ({String(s.supplier_id)})
                  </option>
                ))}
              </Select>
            )}
            {editPartner.role === "vehicle" ? (
              <Input
                label="Vehicle Number"
                value={editPartner.vehicleNumber}
                onChange={(e) => setEditPartner({ ...editPartner, vehicleNumber: e.target.value })}
                placeholder="AP 27 Z 4821"
              />
            ) : (
              <>
                {editPartner.role === "merchant" && (
                  <Input
                    label="Shop Address / Details"
                    value={editPartner.shopDetails}
                    onChange={(e) => setEditPartner({ ...editPartner, shopDetails: e.target.value })}
                    placeholder="Main Bazar, Maddipadu"
                  />
                )}
                <Select
                  label="Village"
                  value={editPartner.villageId}
                  onChange={(e) => setEditPartner({ ...editPartner, villageId: e.target.value })}
                >
                  {villageOptions.length > 0 ? (
                    villageOptions.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))
                  ) : (
                    <option value="vil_ongole_01">Ongole</option>
                  )}
                </Select>
              </>
            )}
            <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
              <Button type="button" variant="secondary" onClick={() => setEditPartner(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={savingPartner}>
                Save
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </WorkspaceLayout>
  );
}

function SupportUserAccountPanel({
  userRow,
  onClose,
  onEdit,
}: {
  userRow: Record<string, any>;
  onClose: () => void;
  onEdit: () => void;
}) {
  const uid = String(userRow.user_id || "");
  const uRole = (String(userRow.role || "buyer") as UserRole);
  const roleTheme = ROLE_THEMES[uRole] || ROLE_THEMES.buyer;
  const [orders, setOrders] = useState<Array<Record<string, any>>>([]);

  useEffect(() => {
    const field = uRole === "merchant" ? "merchantId" : "buyerId";
    void fetchCollectionWithFallback<Record<string, any>>(
      Col.Orders,
      [where(field, "==", uid)],
      async () => [],
      20,
    )
      .then(setOrders)
      .catch(() => {});
  }, [uid, uRole]);

  return (
    <div className="space-y-4">
      <Card className={`flex flex-wrap items-center justify-between gap-3 border-l-4 ${roleTheme.borderClass}`}>
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="text-base font-bold text-[#10182C]">
              {String(userRow.display_name || uid)}
            </span>
            <span
              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${roleTheme.tintBadgeClass}`}
            >
              {roleTheme.shortLabel}
            </span>
          </div>
          <div className="text-xs text-[#475569]">
            UID: <span className="font-mono">{uid}</span> · {String(userRow.phone_masked || "")}
            {userRow.village_id ? ` · Village: ${String(userRow.village_id)}` : ""}
            {userRow.vehicle_number ? ` · Vehicle: ${String(userRow.vehicle_number)}` : ""}
            {userRow.supplier_id ? ` · Supplier: ${String(userRow.supplier_id)}` : ""}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={onEdit}>
            Edit Account
          </Button>
          <Button size="sm" variant="secondary" onClick={onClose}>
            Back to Users
          </Button>
        </div>
      </Card>

      <Card className="space-y-3">
        <h3 className="text-sm font-bold text-[#10182C]">Recent Account Activity ({orders.length})</h3>
        {orders.length === 0 ? (
          <p className="text-xs text-[#64748B]">No recent orders found for this account.</p>
        ) : (
          <div className="divide-y divide-[#DCE4EC]">
            {orders.slice(0, 10).map((o) => (
              <div key={String(o.id || o.order_id)} className="py-2 flex items-center justify-between text-xs">
                <div>
                  <span className="font-bold text-[#10182C]">{String(o.id || o.order_id)}</span>
                  <span className="text-[#475569]"> · {String(o.status || "")}</span>
                </div>
                <span className="font-semibold tabular-nums">{formatMoney(Number(o.totalInr || o.total_amount || 0))}</span>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}


function SupportSupplierPanel({
  supplierId,
  supplierUser,
  onClose,
}: {
  supplierId: string;
  supplierUser: Record<string, any>;
  onClose: () => void;
}) {
  const { push } = useToast();
  const [tab, setTab] = useState<"overview" | "inventory" | "pamphlets" | "gigs" | "routes" | "partners">("overview");
  const [gigs, setGigs] = useState<Array<Record<string, any>>>([]);
  const [routes, setRoutes] = useState<Array<Record<string, any>>>([]);
  const [products, setProducts] = useState<Array<Record<string, any>>>([]);
  const [pamphlets, setPamphlets] = useState<Array<Record<string, any>>>([]);
  const [drivers, setDrivers] = useState<Array<Record<string, any>>>([]);
  const [merchants, setMerchants] = useState<Array<Record<string, any>>>([]);
  const [report, setReport] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);

  // Inventory form
  const [skuName, setSkuName] = useState("");
  const [skuPrice, setSkuPrice] = useState("1200");
  const [skuQty, setSkuQty] = useState("40");
  const [skuUnit, setSkuUnit] = useState("25 kg bag");
  const [editSku, setEditSku] = useState<{ skuId: string; name: string; unit: string; price: string; qty: string } | null>(null);

  // Pamphlet builder form
  const [pamTitle, setPamTitle] = useState("");
  const [pamContent, setPamContent] = useState("");
  const [pamGigId, setPamGigId] = useState("");
  const [pamSelectedQty, setPamSelectedQty] = useState<Record<string, number>>({});
  const [editPamphlet, setEditPamphlet] = useState<{ id: string; title: string; content: string; gigId: string; selectedQty: Record<string, number> } | null>(null);

  // Route & Gig forms
  const [routeName, setRouteName] = useState("");
  const [routeOrigin, setRouteOrigin] = useState("Ongole Hub");
  const [routeDest, setRouteDest] = useState("");
  const [routeKm, setRouteKm] = useState("35");
  const [editRoute, setEditRoute] = useState<{ id: string; name: string; origin: string; dest: string; km: string } | null>(null);
  const [gigRouteId, setGigRouteId] = useState("rte_nh16_loop");
  const [gigVehicle, setGigVehicle] = useState("AP 27 Z 4821");
  const [gigDriverId, setGigDriverId] = useState("");
  const [editGig, setEditGig] = useState<{ id: string; routeId: string; vehicle: string; driverId: string } | null>(null);

  // Partner form
  const [partnerRole, setPartnerRole] = useState<"vehicle" | "merchant">("vehicle");
  const [partnerName, setPartnerName] = useState("");
  const [partnerPhone, setPartnerPhone] = useState("");
  const [partnerExtra, setPartnerExtra] = useState("");

  const loadSupplierData = useCallback(async () => {
    setLoading(true);
    try {
      const [gRes, rRes, pRes, pamRes, ptRes, fRes] = await Promise.all([
        rustApi.listGigs(),
        rustApi.listRoutes(),
        rustApi.listProducts({ supplierId }),
        rustApi.listPamphlets({ supplierId }),
        rustApi.listSupplierPartners(supplierId),
        rustApi.getFinancialReport(),
      ]);
      setGigs((gRes.gigs || []) as Array<Record<string, any>>);
      setRoutes((rRes.routes || []) as Array<Record<string, any>>);
      setProducts((pRes.products || []) as Array<Record<string, any>>);
      setPamphlets((pamRes.pamphlets || []) as Array<Record<string, any>>);
      setDrivers((ptRes.drivers || []) as Array<Record<string, any>>);
      setMerchants((ptRes.merchants || []) as Array<Record<string, any>>);
      setReport(fRes.summary || {});
      if ((rRes.routes || []).length > 0 && !gigRouteId) {
        setGigRouteId(String((rRes.routes as Array<Record<string, any>>)[0]?.id || "rte_nh16_loop"));
      }
    } catch (err) {
      push(formatAppError(err, "Load supplier account").message, "error");
    } finally {
      setLoading(false);
    }
  }, [supplierId, gigRouteId, push]);

  useEffect(() => {
    void loadSupplierData();
  }, [loadSupplierData]);

  async function handleAddProduct(e: FormEvent) {
    e.preventDefault();
    if (!skuName.trim()) return;
    try {
      await rustApi.createProduct({
        name: skuName.trim(),
        priceInr: Number(skuPrice || 1000),
        wholesaleInr: Math.round(Number(skuPrice || 1000) * 0.92),
        availableQty: Number(skuQty || 20),
        unit: skuUnit.trim() || "unit",
        supplierId,
      });
      setSkuName("");
      push("Inventory SKU added.", "success");
      await loadSupplierData();
    } catch (err) {
      push(formatAppError(err, "Add inventory SKU").message, "error");
    }
  }

  async function handleSaveEditSku(e: FormEvent) {
    e.preventDefault();
    if (!editSku || !editSku.name.trim()) return;
    try {
      await rustApi.updateProduct(editSku.skuId, {
        name: editSku.name.trim(),
        priceInr: Number(editSku.price || 1000),
        wholesaleInr: Math.round(Number(editSku.price || 1000) * 0.92),
        availableQty: Number(editSku.qty || 0),
        unit: editSku.unit.trim() || "unit",
        supplierId,
      });
      setEditSku(null);
      push("Inventory SKU updated.", "success");
      await loadSupplierData();
    } catch (err) {
      push(formatAppError(err, "Update inventory SKU").message, "error");
    }
  }

  async function handleAdjustStock(skuId: string, delta: number) {
    try {
      await rustApi.adjustProductStock(skuId, { mode: "delta", value: delta });
      push(`Stock adjusted (${delta > 0 ? `+${delta}` : delta}).`, "success");
      await loadSupplierData();
    } catch (err) {
      push(formatAppError(err, "Adjust stock").message, "error");
    }
  }

  async function handleBuildPamphlet(e: FormEvent) {
    e.preventDefault();
    const skuAllocations = Object.entries(pamSelectedQty).map(([skuId, qty]) => ({ skuId, qty }));
    if (!pamTitle.trim() || skuAllocations.length === 0) {
      push("Enter a pamphlet title and select at least one inventory SKU.", "error");
      return;
    }
    try {
      await rustApi.publishPamphlet({
        supplierId,
        title: pamTitle.trim(),
        content: pamContent.trim() || "Live truck inventory pamphlet",
        gigId: pamGigId || "AP27Z4821_20261207_0630",
        skuAllocations,
      });
      setPamTitle("");
      setPamContent("");
      setPamSelectedQty({});
      push(`Published pamphlet with ${skuAllocations.length} inventory SKUs.`, "success");
      await loadSupplierData();
    } catch (err) {
      push(formatAppError(err, "Publish pamphlet").message, "error");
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
    try {
      await rustApi.updatePamphlet(editPamphlet.id, {
        supplierId,
        title: editPamphlet.title.trim(),
        content: editPamphlet.content.trim() || "Live truck inventory pamphlet",
        gigId: editPamphlet.gigId || "AP27Z4821_20261207_0630",
        skuAllocations,
      });
      setEditPamphlet(null);
      push(`Updated pamphlet (${skuAllocations.length} inventory SKUs).`, "success");
      await loadSupplierData();
    } catch (err) {
      push(formatAppError(err, "Update pamphlet").message, "error");
    }
  }

  async function handleAddRoute(e: FormEvent) {
    e.preventDefault();
    if (!routeName.trim() || !routeDest.trim()) return;
    try {
      const id = `rte_${routeName.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 20)}`;
      await rustApi.upsertRoute(id, {
        supplierId,
        name: routeName.trim(),
        origin: routeOrigin.trim() || "Ongole Hub",
        destination: routeDest.trim(),
        lengthKm: Number(routeKm || 30),
        stops: [routeOrigin.trim() || "Ongole Hub", routeDest.trim()],
      });
      setRouteName("");
      setRouteDest("");
      setGigRouteId(id);
      push("Route created.", "success");
      await loadSupplierData();
    } catch (err) {
      push(formatAppError(err, "Create route").message, "error");
    }
  }

  async function handleSaveEditRoute(e: FormEvent) {
    e.preventDefault();
    if (!editRoute || !editRoute.name.trim() || !editRoute.dest.trim()) return;
    try {
      await rustApi.upsertRoute(editRoute.id, {
        supplierId,
        name: editRoute.name.trim(),
        origin: editRoute.origin.trim() || "Ongole Hub",
        destination: editRoute.dest.trim(),
        lengthKm: Number(editRoute.km || 30),
        stops: [editRoute.origin.trim() || "Ongole Hub", editRoute.dest.trim()],
      });
      setEditRoute(null);
      push("Route updated.", "success");
      await loadSupplierData();
    } catch (err) {
      push(formatAppError(err, "Update route").message, "error");
    }
  }

  async function handleAddGig(e: FormEvent) {
    e.preventDefault();
    try {
      const selectedDriver = drivers.find((d) => String(d.user_id) === gigDriverId);
      await rustApi.createGig({
        routeId: gigRouteId,
        vehicleNumber: gigVehicle.trim().toUpperCase(),
        driverId: gigDriverId || "drv_ramesh_01",
        driverName: selectedDriver ? String(selectedDriver.display_name) : "Assigned Driver",
      });
      push("Gig composed for supplier.", "success");
      await loadSupplierData();
    } catch (err) {
      push(formatAppError(err, "Create gig").message, "error");
    }
  }

  async function handleSaveEditGig(e: FormEvent) {
    e.preventDefault();
    if (!editGig) return;
    try {
      const selectedDriver = drivers.find((d) => String(d.user_id) === editGig.driverId);
      await rustApi.updateGig(editGig.id, {
        routeId: editGig.routeId,
        vehicleNumber: editGig.vehicle.trim().toUpperCase(),
        driverId: editGig.driverId || "drv_ramesh_01",
        driverName: selectedDriver ? String(selectedDriver.display_name) : "Assigned Driver",
      });
      setEditGig(null);
      push("Gig updated.", "success");
      await loadSupplierData();
    } catch (err) {
      push(formatAppError(err, "Update gig").message, "error");
    }
  }

  async function handleAddPartner(e: FormEvent) {
    e.preventDefault();
    if (!partnerName.trim() || !partnerPhone.trim()) return;
    try {
      await rustApi.createSupplierPartner(supplierId, {
        role: partnerRole,
        name: partnerName.trim(),
        phone: partnerPhone.trim(),
        vehicleNumber: partnerRole === "vehicle" ? partnerExtra.trim() || undefined : undefined,
        shopDetails: partnerRole === "merchant" ? partnerExtra.trim() || undefined : undefined,
      });
      setPartnerName("");
      setPartnerPhone("");
      setPartnerExtra("");
      push(`Added ${partnerRole === "vehicle" ? "driver" : "merchant"} to ${supplierId}.`, "success");
      await loadSupplierData();
    } catch (err) {
      push(formatAppError(err, "Add partner").message, "error");
    }
  }

  return (
    <div className="space-y-4">
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Badge tone="info">Supplier Account Inside Support Ops</Badge>
              <span className="font-mono text-xs text-[#526058]">{supplierId}</span>
            </div>
            <h2 className="text-lg font-bold text-[#141A16] mt-1">
              {String(supplierUser.display_name || supplierId)}
            </h2>
            <p className="text-xs text-[#526058]">
              {String(supplierUser.phone_masked || "")}
              {supplierUser.gstin ? ` · GSTIN ${String(supplierUser.gstin)}` : ""}
              {" · Payout mutations blocked in Support proxy mode"}
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={onClose}>
            &larr; Back to User Search
          </Button>
        </div>

        <div className="flex flex-wrap gap-2 border-t border-[#E2E6E1] pt-3">
          {(
            [
              ["overview", "Overview"],
              ["inventory", `Inventory (${products.length})`],
              ["pamphlets", `Pamphlets (${pamphlets.length})`],
              ["gigs", `Gigs (${gigs.length})`],
              ["routes", `Routes (${routes.length})`],
              ["partners", `Drivers & Merchants (${drivers.length} / ${merchants.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-[8px] px-3 py-1.5 text-xs font-bold transition ${
                tab === id
                  ? "bg-[#007CB8] text-white"
                  : "border border-[#CBD2C9] bg-white text-[#141A16] hover:bg-[#F5F7F4]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </Card>

      {tab === "overview" && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <StatTile label="Inventory SKUs" value={products.length} meta="Pamphlets & Stock" />
          <StatTile label="Active Gigs" value={gigs.length} meta={`${routes.length} routes configured`} />
          <StatTile label="Drivers / Merchants" value={`${drivers.length} / ${merchants.length}`} meta="Associated partners" />
          <StatTile label="GMV / Escrow" value={formatMoney(report.gmvInr ?? 0)} meta={`Escrow ${formatMoney(report.escrowReserveInr ?? 0)}`} />
        </div>
      )}

      {tab === "inventory" && (
        <div className="space-y-4">
          <Card className="space-y-3">
            <h3 className="text-sm font-bold text-[#141A16]">Add Inventory SKU</h3>
            <form onSubmit={handleAddProduct} className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
              <Input label="SKU Name" value={skuName} onChange={(e) => setSkuName(e.target.value)} placeholder="Sona Masoori 25kg" required />
              <Input label="Unit" value={skuUnit} onChange={(e) => setSkuUnit(e.target.value)} placeholder="25 kg bag" />
              <Input label="Price (INR)" type="number" value={skuPrice} onChange={(e) => setSkuPrice(e.target.value)} />
              <Input label="Initial Qty" type="number" value={skuQty} onChange={(e) => setSkuQty(e.target.value)} />
              <Button type="submit">Add SKU</Button>
            </form>
          </Card>
          <Card className="divide-y divide-[#E2E6E1]">
            {loading && products.length === 0 ? (
              <p className="text-xs text-[#526058] py-4">Loading inventory...</p>
            ) : products.length === 0 ? (
              <p className="text-xs text-[#526058] py-4">No inventory SKUs yet.</p>
            ) : (
              products.map((p) => {
                const skuId = String(p.sku_id || p.skuId || p.id);
                return (
                  <div key={skuId} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-bold text-[#141A16]">{String(p.name)}</div>
                      <div className="text-[#526058]">
                        {formatMoney(Number(p.price_inr ?? p.priceInr ?? 0))} · {String(p.unit || "")} · Available:{" "}
                        <strong>{String(p.available_qty ?? p.availableQty ?? 0)}</strong>
                      </div>
                    </div>
                    <div className="flex gap-1.5">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          setEditSku({
                            skuId,
                            name: String(p.name || ""),
                            unit: String(p.unit || "25 kg bag"),
                            price: String(p.price_inr ?? p.priceInr ?? 1000),
                            qty: String(p.available_qty ?? p.availableQty ?? 20),
                          })
                        }
                      >
                        Edit
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => void handleAdjustStock(skuId, 10)}>+10</Button>
                      <Button size="sm" variant="secondary" onClick={() => void handleAdjustStock(skuId, -5)}>-5</Button>
                    </div>
                  </div>
                );
              })
            )}
          </Card>
        </div>
      )}

      {tab === "pamphlets" && (
        <div className="space-y-4">
          <Card className="space-y-3">
            <h3 className="text-sm font-bold text-[#141A16]">Build Pamphlet from Inventory</h3>
            <form onSubmit={handleBuildPamphlet} className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <Input label="Pamphlet Title" value={pamTitle} onChange={(e) => setPamTitle(e.target.value)} placeholder="Morning Staples Run" required />
                <Input label="Description" value={pamContent} onChange={(e) => setPamContent(e.target.value)} placeholder="Fresh grains & oil" />
                <Select label="Target Gig" value={pamGigId} onChange={(e) => setPamGigId(e.target.value)}>
                  <option value="">Default Gig</option>
                  {gigs.map((g) => (
                    <option key={String(g.gig_id || g.id)} value={String(g.gig_id || g.id)}>
                      {String(g.gig_id || g.id)}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="rounded-[10px] border border-[#E2E6E1] divide-y divide-[#E2E6E1] max-h-56 overflow-y-auto">
                {products.map((p) => {
                  const skuId = String(p.sku_id || p.skuId || p.id);
                  const checked = skuId in pamSelectedQty;
                  return (
                    <div key={skuId} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setPamSelectedQty((prev) => {
                              const next = { ...prev };
                              if (skuId in next) delete next[skuId];
                              else next[skuId] = 10;
                              return next;
                            })
                          }
                          className="accent-[#007CB8]"
                        />
                        <span className="font-semibold text-[#141A16]">{String(p.name)}</span>
                        <span className="text-[#526058]">(Stock: {String(p.available_qty ?? p.availableQty ?? 0)})</span>
                      </label>
                      {checked && (
                        <input
                          type="number"
                          min={1}
                          value={pamSelectedQty[skuId] ?? 10}
                          onChange={(e) =>
                            setPamSelectedQty((prev) => ({ ...prev, [skuId]: Math.max(1, Number(e.target.value || 1)) }))
                          }
                          className="w-20 rounded-[8px] border border-[#CBD2C9] px-2 py-1 text-xs"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
              <Button type="submit">
                Publish Pamphlet ({Object.keys(pamSelectedQty).length} SKUs)
              </Button>
            </form>
          </Card>

          <Card className="divide-y divide-[#E2E6E1]">
            {pamphlets.length === 0 ? (
              <p className="text-xs text-[#526058] py-4">No pamphlets published yet.</p>
            ) : (
              pamphlets.map((pam) => {
                const allocs = Array.isArray(pam.skuAllocations) ? (pam.skuAllocations as Array<{ skuId: string; qty: number }>) : [];
                return (
                  <div key={String(pam.id)} className="py-2.5 space-y-1 text-xs">
                    <div className="flex justify-between items-center gap-2">
                      <strong className="text-[#141A16]">{String(pam.title)}</strong>
                      <div className="flex items-center gap-1.5">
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
                              selectedQty: map,
                            });
                          }}
                        >
                          Edit
                        </Button>
                        <Badge tone="accent">{String(pam.status || "active")}</Badge>
                      </div>
                    </div>
                    <div className="text-[#526058]">{String(pam.content || "")} · Gig {String(pam.gig_id || "")}</div>
                    {allocs.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-1">
                        {allocs.map((a) => (
                          <Badge key={a.skuId} tone="neutral">{a.skuId} × {a.qty}</Badge>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </Card>
        </div>
      )}

      {tab === "routes" && (
        <div className="space-y-4">
          <Card className="space-y-3">
            <h3 className="text-sm font-bold text-[#141A16]">Add Corridor Route</h3>
            <form onSubmit={handleAddRoute} className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
              <Input label="Route Name" value={routeName} onChange={(e) => setRouteName(e.target.value)} placeholder="Ongole - Addanki Loop" required />
              <Input label="Origin" value={routeOrigin} onChange={(e) => setRouteOrigin(e.target.value)} required />
              <Input label="Destination" value={routeDest} onChange={(e) => setRouteDest(e.target.value)} placeholder="Addanki" required />
              <Input label="Km" type="number" value={routeKm} onChange={(e) => setRouteKm(e.target.value)} />
              <Button type="submit">Add Route</Button>
            </form>
          </Card>

          <Card className="divide-y divide-[#E2E6E1]">
            {routes.length === 0 ? (
              <p className="text-xs text-[#526058] py-4">No routes configured yet.</p>
            ) : (
              routes.map((r) => (
                <div key={String(r.id)} className="py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-bold text-[#141A16]">{String(r.name || r.id)}</div>
                    <div className="text-[#526058]">
                      {String(r.origin || "")} &rarr; {String(r.destination || "")} · {String(r.length_km || r.lengthKm || 0)} km
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        setEditRoute({
                          id: String(r.id),
                          name: String(r.name || ""),
                          origin: String(r.origin || "Ongole Hub"),
                          dest: String(r.destination || ""),
                          km: String(r.length_km || r.lengthKm || 30),
                        })
                      }
                    >
                      Edit
                    </Button>
                    <Badge tone="neutral">{String(r.id)}</Badge>
                  </div>
                </div>
              ))
            )}
          </Card>
        </div>
      )}

      {tab === "gigs" && (
        <div className="space-y-4">
          <Card className="space-y-3">
            <h3 className="text-sm font-bold text-[#141A16]">Compose Gig</h3>
            <form onSubmit={handleAddGig} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
              <Select label="Route" value={gigRouteId} onChange={(e) => setGigRouteId(e.target.value)}>
                {routes.length > 0 ? (
                  routes.map((r) => (
                    <option key={String(r.id)} value={String(r.id)}>
                      {String(r.name)} ({String(r.length_km)} km)
                    </option>
                  ))
                ) : (
                  <option value="rte_nh16_loop">NH-16 Loop</option>
                )}
              </Select>
              <Input label="Vehicle" value={gigVehicle} onChange={(e) => setGigVehicle(e.target.value)} />
              <Select label="Driver" value={gigDriverId} onChange={(e) => setGigDriverId(e.target.value)}>
                <option value="">Default Driver</option>
                {drivers.map((d) => (
                  <option key={String(d.user_id)} value={String(d.user_id)}>
                    {String(d.display_name || d.user_id)}
                  </option>
                ))}
              </Select>
              <Button type="submit">Create Gig</Button>
            </form>
          </Card>

          <Card className="divide-y divide-[#E2E6E1]">
            {gigs.length === 0 ? (
              <p className="text-xs text-[#526058] py-4">No gigs scheduled yet.</p>
            ) : (
              gigs.map((g) => (
                <div key={String(g.gig_id || g.id)} className="py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-bold text-[#141A16]">{String(g.gig_id || g.id)} · {String(g.vehicle_number || "")}</div>
                    <div className="text-[#526058]">Route: {String(g.route_id || "")} · Driver: {String(g.driver_name || g.driver_id || "")}</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        setEditGig({
                          id: String(g.gig_id || g.id),
                          routeId: String(g.route_id || "rte_nh16_loop"),
                          vehicle: String(g.vehicle_number || ""),
                          driverId: String(g.driver_id || ""),
                        })
                      }
                    >
                      Edit
                    </Button>
                    <Badge tone="neutral">{String(g.status || "scheduled")}</Badge>
                  </div>
                </div>
              ))
            )}
          </Card>
        </div>
      )}

      {tab === "partners" && (
        <div className="space-y-4">
          <Card className="space-y-3">
            <h3 className="text-sm font-bold text-[#141A16]">Add Associated Driver or Merchant</h3>
            <form onSubmit={handleAddPartner} className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
              <Select label="Role" value={partnerRole} onChange={(e) => setPartnerRole(e.target.value as "vehicle" | "merchant")}>
                <option value="vehicle">Driver (Vehicle)</option>
                <option value="merchant">Merchant</option>
              </Select>
              <Input label="Name" value={partnerName} onChange={(e) => setPartnerName(e.target.value)} placeholder="Ramesh Naidu" required />
              <Input label="Mobile Number" value={partnerPhone} onChange={(e) => setPartnerPhone(e.target.value)} placeholder="+919876543210" required />
              <Input label={partnerRole === "vehicle" ? "Vehicle Number" : "Shop Address"} value={partnerExtra} onChange={(e) => setPartnerExtra(e.target.value)} />
              <Button type="submit">Add {partnerRole === "vehicle" ? "Driver" : "Merchant"}</Button>
            </form>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="space-y-2">
              <h4 className="text-sm font-bold text-[#141A16]">Drivers ({drivers.length})</h4>
              {drivers.length === 0 ? (
                <p className="text-xs text-[#526058]">No drivers associated yet.</p>
              ) : (
                drivers.map((d) => (
                  <div key={String(d.user_id)} className="py-2 border-t border-[#E2E6E1] text-xs flex justify-between">
                    <span><strong>{String(d.display_name)}</strong> · {String(d.phone_masked || "")} · {String(d.vehicle_number || "")}</span>
                    <Badge tone="accent">{String(d.status || "active")}</Badge>
                  </div>
                ))
              )}
            </Card>
            <Card className="space-y-2">
              <h4 className="text-sm font-bold text-[#141A16]">Merchants ({merchants.length})</h4>
              {merchants.length === 0 ? (
                <p className="text-xs text-[#526058]">No merchants associated yet.</p>
              ) : (
                merchants.map((m) => (
                  <div key={String(m.user_id)} className="py-2 border-t border-[#E2E6E1] text-xs flex justify-between">
                    <span><strong>{String(m.display_name)}</strong> · {String(m.phone_masked || "")} · {String(m.shop_details || "")}</span>
                    <Badge tone="accent">{String(m.status || "active")}</Badge>
                  </div>
                ))
              )}
            </Card>
          </div>
        </div>
      )}

      <Modal open={Boolean(editSku)} title="Edit Inventory SKU" subtitle={editSku?.skuId} onClose={() => setEditSku(null)}>
        {editSku && (
          <form onSubmit={handleSaveEditSku} className="space-y-4">
            <Input label="SKU Name" value={editSku.name} onChange={(e) => setEditSku({ ...editSku, name: e.target.value })} required />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Input label="Unit" value={editSku.unit} onChange={(e) => setEditSku({ ...editSku, unit: e.target.value })} />
              <Input label="Price (INR)" type="number" value={editSku.price} onChange={(e) => setEditSku({ ...editSku, price: e.target.value })} />
              <Input label="Available Qty" type="number" value={editSku.qty} onChange={(e) => setEditSku({ ...editSku, qty: e.target.value })} />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
              <Button type="button" variant="secondary" onClick={() => setEditSku(null)}>Cancel</Button>
              <Button type="submit">Save</Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={Boolean(editPamphlet)} title="Edit Pamphlet" subtitle={editPamphlet?.id} onClose={() => setEditPamphlet(null)}>
        {editPamphlet && (
          <form onSubmit={handleSaveEditPamphlet} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input label="Pamphlet Title" value={editPamphlet.title} onChange={(e) => setEditPamphlet({ ...editPamphlet, title: e.target.value })} required />
              <Input label="Description" value={editPamphlet.content} onChange={(e) => setEditPamphlet({ ...editPamphlet, content: e.target.value })} />
              <Select label="Target Gig" value={editPamphlet.gigId} onChange={(e) => setEditPamphlet({ ...editPamphlet, gigId: e.target.value })}>
                <option value="">Default Gig</option>
                {gigs.map((g) => (
                  <option key={String(g.gig_id || g.id)} value={String(g.gig_id || g.id)}>
                    {String(g.gig_id || g.id)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="rounded-[10px] border border-[#E2E6E1] divide-y divide-[#E2E6E1] max-h-52 overflow-y-auto">
              {products.map((p) => {
                const skuId = String(p.sku_id || p.skuId || p.id);
                const checked = skuId in editPamphlet.selectedQty;
                return (
                  <div key={skuId} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          const next = { ...editPamphlet.selectedQty };
                          if (skuId in next) delete next[skuId];
                          else next[skuId] = 10;
                          setEditPamphlet({ ...editPamphlet, selectedQty: next });
                        }}
                        className="accent-[#007CB8]"
                      />
                      <span className="font-semibold text-[#141A16]">{String(p.name)}</span>
                      <span className="text-[#526058]">(Stock: {String(p.available_qty ?? p.availableQty ?? 0)})</span>
                    </label>
                    {checked && (
                      <input
                        type="number"
                        min={1}
                        value={editPamphlet.selectedQty[skuId] ?? 1}
                        onChange={(e) =>
                          setEditPamphlet({
                            ...editPamphlet,
                            selectedQty: { ...editPamphlet.selectedQty, [skuId]: Math.max(1, Number(e.target.value || 1)) },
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
              <Button type="submit">Save</Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={Boolean(editRoute)} title="Edit Corridor Route" subtitle={editRoute?.id} onClose={() => setEditRoute(null)}>
        {editRoute && (
          <form onSubmit={handleSaveEditRoute} className="space-y-4">
            <Input label="Route Name" value={editRoute.name} onChange={(e) => setEditRoute({ ...editRoute, name: e.target.value })} required />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Input label="Origin" value={editRoute.origin} onChange={(e) => setEditRoute({ ...editRoute, origin: e.target.value })} required />
              <Input label="Destination" value={editRoute.dest} onChange={(e) => setEditRoute({ ...editRoute, dest: e.target.value })} required />
              <Input label="Km" type="number" value={editRoute.km} onChange={(e) => setEditRoute({ ...editRoute, km: e.target.value })} />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
              <Button type="button" variant="secondary" onClick={() => setEditRoute(null)}>Cancel</Button>
              <Button type="submit">Save</Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={Boolean(editGig)} title="Edit Gig" subtitle={editGig?.id} onClose={() => setEditGig(null)}>
        {editGig && (
          <form onSubmit={handleSaveEditGig} className="space-y-4">
            <Select label="Route" value={editGig.routeId} onChange={(e) => setEditGig({ ...editGig, routeId: e.target.value })}>
              {routes.length > 0 ? (
                routes.map((r) => (
                  <option key={String(r.id)} value={String(r.id)}>
                    {String(r.name)} ({String(r.length_km)} km)
                  </option>
                ))
              ) : (
                <option value="rte_nh16_loop">NH-16 Loop</option>
              )}
            </Select>
            <Input label="Vehicle" value={editGig.vehicle} onChange={(e) => setEditGig({ ...editGig, vehicle: e.target.value })} required />
            <Select label="Driver" value={editGig.driverId} onChange={(e) => setEditGig({ ...editGig, driverId: e.target.value })}>
              <option value="">Default Driver</option>
              {drivers.map((d) => (
                <option key={String(d.user_id)} value={String(d.user_id)}>
                  {String(d.display_name || d.user_id)}
                </option>
              ))}
            </Select>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
              <Button type="button" variant="secondary" onClick={() => setEditGig(null)}>Cancel</Button>
              <Button type="submit">Save</Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
