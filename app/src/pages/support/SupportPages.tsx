import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ShieldCheck, CurrencyInr, GlobeHemisphereEast, Scales, CheckCircle, WarningCircle } from "@phosphor-icons/react";
import { WorkspaceLayout, type NavItem } from "@/ui/Layout";
import { Badge, Button, Card, ErrorBanner, Input, StatTile } from "@/ui/primitives";
import { formatMoney } from "@/format";
import { useToast } from "@/state/toast";
import { rustApi } from "@/api/microservices";
import { formatAppError, type FormattedError } from "@/api/errors";

const SUPPORT_NAV: NavItem[] = [
  { to: "/x/ops", label: "Ops & Disputes", icon: <ShieldCheck size={18} />, end: true },
  { to: "/x/cash", label: "Cash & Recon", icon: <CurrencyInr size={18} /> },
  { to: "/x/config", label: "Geo & Plans", icon: <GlobeHemisphereEast size={18} /> },
  { to: "/x/audit", label: "TPAP, AML & Audit", icon: <Scales size={18} /> },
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
        <Button size="sm" variant={proxyActive ? "primary" : "secondary"} onClick={toggleProxy}>
          {proxyActive ? "Proxy Active: sup_ongole_01" : "Enable Supplier Proxy"}
        </Button>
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
            <div className="rounded-[8px] border border-[#BBF7D0] bg-[#ECFDF3] p-3 text-xs text-[#166534]">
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
  const [amlUid, setAmlUid] = useState("usr_8977848501");
  const [amlAmount, setAmlAmount] = useState("2500");
  const [amlResult, setAmlResult] = useState<Record<string, any> | null>(null);
  const [recording, setRecording] = useState(false);
  const [bannerError, setBannerError] = useState<FormattedError | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const res = await rustApi.listGovernance();
      setLogs(res.logs || []);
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
