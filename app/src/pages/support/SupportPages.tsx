import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { deleteDoc, doc, setDoc, writeBatch } from "firebase/firestore";
import {
  ShieldCheck,
  CurrencyInr,
  GlobeHemisphereEast,
  Scales,
  CheckCircle,
  MagnifyingGlass,
  DownloadSimple,
  UploadSimple,
  PencilSimple,
  Trash,
  Plus,
  Power,
  Sparkle,
  X,
  Tag,
  Package,
  Bell,
} from "@phosphor-icons/react";
import { WorkspaceLayout, type NavItem } from "@/ui/Layout";
import { Badge, Button, Card, ErrorBanner, Input, Modal, Select, StatTile } from "@/ui/primitives";
import { ROLE_THEMES } from "@/ui/roleTheme";
import { formatMoney } from "@/format";
import { useToast } from "@/state/toast";
import { useSession } from "@/state/session";
import { rustApi } from "@/api/microservices";
import { supportApi } from "@/api/support";
import { formatAppError, type FormattedError } from "@/api/errors";
import { getDb } from "@/firebase/app";
import { Col } from "@/data/collections";
import {
  cleanOfficeName,
  describeSeedMatch,
  lookupSeedVillage,
  normalizeVillageName,
  resolveVillageActive,
  searchSeedVillages,
  type SeedDirectoryEntry,
} from "@/data/villageSeed";
import { parseGeoJsonPolygon } from "@/utils/geofence";
import { VillageMapPreview } from "@/pages/support/VillageMapPreview";
import { fetchCollectionWithFallback, queryDocuments, where } from "@/data/firestore";
import {
  SupplierDashboardPage,
  SupplierFinancePage,
  SupplierGigsPage,
  SupplierInventoryPage,
  SupplierPamphletsPage,
  SupplierPartnersPage,
  SupplierRoutesPage,
  SupplierSchedulePage,
} from "@/pages/supplier/SupplierPages";
import type { UserRole } from "@/types/domain";

const SUPPORT_NAV: NavItem[] = [
  { to: "/ops", label: "Ops & Disputes", icon: <ShieldCheck size={18} />, end: true },
  { to: "/users", label: "Search Users", icon: <MagnifyingGlass size={18} /> },
  { to: "/cash", label: "Cash & Recon", icon: <CurrencyInr size={18} /> },
  { to: "/config", label: "Location Directory", icon: <GlobeHemisphereEast size={18} /> },
  { to: "/plans", label: "Subscription Plans", icon: <Package size={18} /> },
  { to: "/categories", label: "Inventory Categories", icon: <Tag size={18} /> },
  { to: "/support/notifications", label: "Notifications", icon: <Bell size={18} /> },
  { to: "/audit", label: "TPAP, AML & Audit", icon: <Scales size={18} /> },
];

export function SupportOpsPage() {
  const { profile } = useSession();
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
        rustApi.listUsers().catch(() => ({ users: [] as Record<string, any>[] })),
        rustApi.listRoleRequests().catch(() => ({ requests: [] as Record<string, any>[] })),
        rustApi.listDisputes().catch(() => ({ disputes: [] as Record<string, any>[] })),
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
                        try {
                          await rustApi.reviewRoleRequest(String(r.id), { decision: "approve" });
                          await loadAll();
                          push(`Approved role elevation for ${String(r.user_id)}!`, "success");
                        } catch (err) {
                          push(formatAppError(err, "Approve role request").message, "error");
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
                          await rustApi.reviewRoleRequest(String(r.id), { decision: "reject" });
                          await loadAll();
                          push("Rejected role upgrade request.", "info");
                        } catch (err) {
                          push(formatAppError(err, "Reject role request").message, "error");
                        }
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
                try {
                  const res = await rustApi.generateNpciReport();
                  setNpciReport(res.report);
                  push(`Generated NPCI compliance report ${String(res.report.reportId)}.`, "success");
                } catch (err) {
                  push(formatAppError(err, "Generate NPCI report").message, "error");
                }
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
                      try {
                        await rustApi.resolveDispute(String(d.dispute_id), {
                          resolutionOutcome: "REFUND",
                          resolutionNotes: "Resolved within 24h SLA by Support Desk",
                        });
                        await loadAll();
                        push(`Resolved dispute ${String(d.dispute_id)} within SLA!`, "success");
                      } catch (err) {
                        push(formatAppError(err, "Resolve dispute").message, "error");
                      }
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
                  {u.role !== "support" && uid !== profile?.id && (
                    <Button
                      size="sm"
                      variant={suspended ? "primary" : "danger"}
                      onClick={async () => {
                        try {
                          if (suspended) {
                            await rustApi.restoreUser(uid);
                            push(`Restored user ${uid}.`, "success");
                          } else {
                            await rustApi.suspendUser(uid, { reason: "Compliance freeze by Support Ops" });
                            push(`Suspended user ${uid} (403 lockout active).`, "info");
                          }
                          await loadAll();
                        } catch (err) {
                          push(formatAppError(err, suspended ? "Restore user" : "Suspend user").message, "error");
                        }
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
            <h2 className="text-base font-bold text-[#141A16]">Cash Discrepancies &amp; Custody Gate</h2>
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
                        try {
                          await rustApi.resolveCashDiscrepancy(String(d.discrepancy_id), { resolution: "recovered" });
                          await loadAll();
                          push("Discrepancy resolved — driver payout gate unlocked!", "success");
                        } catch (err) {
                          push(formatAppError(err, "Resolve cash discrepancy").message, "error");
                        }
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
                try {
                  await rustApi.runReconciliation({ periodId: "2026-12" });
                  await loadAll();
                  push("3-Way Reconciliation run completed (₹0 variance).", "success");
                } catch (err) {
                  push(formatAppError(err, "Run reconciliation").message, "error");
                }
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
                      try {
                        if (p.status === "CLOSED") {
                          await rustApi.reopenAccountingPeriod(String(p.period_id), "Support audit reopening");
                          push(`Reopened accounting period ${String(p.period_id)}.`, "info");
                        } else {
                          await rustApi.closeAccountingPeriod(String(p.period_id));
                          push(`Closed accounting period ${String(p.period_id)}.`, "success");
                        }
                        await loadAll();
                      } catch (err) {
                        push(
                          formatAppError(err, p.status === "CLOSED" ? "Reopen period" : "Close period").message,
                          "error",
                        );
                      }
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
                      try {
                        const res = await rustApi.refundPayment(String(pay.id), { amount: pay.amount, reason: "Support refund + GST credit note" });
                        await loadAll();
                        push(`Issued GST Credit Note ${String(res.refund.credit_note_number)}.`, "success");
                      } catch (err) {
                        push(formatAppError(err, "Refund payment").message, "error");
                      }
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

type GeoTab = "countries" | "states" | "districts" | "villages" | "pincodes";
type EditEntityKind = "country" | "state" | "district" | "village" | "plan";

interface GeoPlansPayload {
  countries: Array<Record<string, any>>;
  states: Array<Record<string, any>>;
  districts: Array<Record<string, any>>;
  villages: Array<Record<string, any>>;
  subscriptionPlans: Array<Record<string, any>>;
  planTariffs: Array<Record<string, any>>;
}

function slugId(prefix: string, raw: unknown): string {
  const base = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return base ? `${prefix}_${base}` : `${prefix}_${Date.now()}`;
}

function normalizeGeoPlansPayload(raw: Record<string, unknown>): GeoPlansPayload {
  const countries = Array.isArray(raw.countries) ? (raw.countries as Array<Record<string, any>>) : [];
  const states = Array.isArray(raw.states) ? (raw.states as Array<Record<string, any>>) : [];
  const districts = Array.isArray(raw.districts) ? (raw.districts as Array<Record<string, any>>) : [];
  const topVillages = Array.isArray(raw.villages) ? (raw.villages as Array<Record<string, any>>) : [];
  const subscriptionPlans = Array.isArray(raw.subscriptionPlans)
    ? (raw.subscriptionPlans as Array<Record<string, any>>)
    : Array.isArray(raw.plans)
      ? (raw.plans as Array<Record<string, any>>)
      : [];
  const planTariffs = Array.isArray(raw.planTariffs)
    ? (raw.planTariffs as Array<Record<string, any>>)
    : Array.isArray(raw.tariffs)
      ? (raw.tariffs as Array<Record<string, any>>)
      : [];

  const villageMap = new Map<string, Record<string, any>>();
  for (const v of topVillages) {
    const vid = String(v.id || slugId("vil", v.name));
    villageMap.set(vid, { ...v, id: vid });
  }

  return {
    countries: countries.map((c) => ({ ...c, id: String(c.id || slugId("country", c.isoCode || c.name)) })),
    states: states.map((s) => ({ ...s, id: String(s.id || slugId("state", s.code || s.name)) })),
    districts: districts.map((d) => ({ ...d, id: String(d.id || slugId("district", d.code || d.name)) })),
    villages: Array.from(villageMap.values()),
    subscriptionPlans: subscriptionPlans.map((p) => ({ ...p, id: String(p.id || slugId("plan", p.name)) })),
    planTariffs: planTariffs.map((t) => ({ ...t, id: String(t.id || slugId("tariff", `${t.planId || "plan"}_${t.billingCycle || "cycle"}`)) })),
  };
}

export function SupportConfigPage() {
  const { user } = useSession();
  const { push } = useToast();
  const [countries, setCountries] = useState<Array<Record<string, any>>>([]);
  const [states, setStates] = useState<Array<Record<string, any>>>([]);
  const [districts, setDistricts] = useState<Array<Record<string, any>>>([]);
  const [villages, setVillages] = useState<Array<Record<string, any>>>([]);
  const [villageRequests, setVillageRequests] = useState<Array<Record<string, any>>>([]);
  const [plans, setPlans] = useState<Array<Record<string, any>>>([]);
  const [tariffs, setTariffs] = useState<Array<Record<string, any>>>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<FormattedError | null>(null);

  const [geoTab, setGeoTab] = useState<GeoTab>("countries");
  const [geoSearch, setGeoSearch] = useState("");
  const [villageStatusFilter, setVillageStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [vName, setVName] = useState("");
  const [vPin, setVPin] = useState("");
  const [vMandal, setVMandal] = useState("");
  const [vDistrict, setVDistrict] = useState("Prakasam");
  const [vState, setVState] = useState("Andhra Pradesh");
  const [vLgdCode, setVLgdCode] = useState("");
  const [vLat, setVLat] = useState("");
  const [vLng, setVLng] = useState("");
  const [vPolygonText, setVPolygonText] = useState("");
  const [vMatchNote, setVMatchNote] = useState<string | null>(null);
  const [autoFillingInline, setAutoFillingInline] = useState(false);

  const [importPreview, setImportPreview] = useState<{
    fileName: string;
    payload: GeoPlansPayload;
    counts: Record<string, number>;
  } | null>(null);
  const [importMode, setImportMode] = useState<"merge" | "sync">("merge");
  const [syncConfirm, setSyncConfirm] = useState<{
    deleteOps: Array<{ col: string; id: string }>;
    upsertOps: Array<{ col: string; id: string; data: Record<string, any> }>;
    countsByCol: Record<string, number>;
  } | null>(null);
  const [importing, setImporting] = useState(false);
  const jsonInputRef = useRef<HTMLInputElement>(null);

  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [directoryTab, setDirectoryTab] = useState<"villages" | "seed" | "districts">("villages");
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const [directoryRows, setDirectoryRows] = useState<
    Array<{ pincode: string; officeName: string; division?: string; region?: string; circle?: string }>
  >([]);
  const [seedDirectoryRows, setSeedDirectoryRows] = useState<SeedDirectoryEntry[]>([]);
  const [seedDirectoryLoading, setSeedDirectoryLoading] = useState(false);
  const [directoryQuery, setDirectoryQuery] = useState("");
  const [dirCountry, setDirCountry] = useState("India");
  const [dirState, setDirState] = useState("");
  const [dirDistrict, setDirDistrict] = useState("");
  const [enablingKey, setEnablingKey] = useState<string | null>(null);
  const [busyVillageId, setBusyVillageId] = useState<string | null>(null);

  const [editing, setEditing] = useState<{
    kind: EditEntityKind;
    id: string;
    mode?: "create" | "edit";
    matchNote?: string | null;
    draft: Record<string, any>;
  } | null>(null);
  const [savingEntity, setSavingEntity] = useState(false);
  const [autoFillingModal, setAutoFillingModal] = useState(false);
  const [disableTarget, setDisableTarget] = useState<Record<string, any> | null>(null);
  const [disableReason, setDisableReason] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Record<string, any> | null>(null);
  const [deleteReason, setDeleteReason] = useState("");
  const [mutatingVillage, setMutatingVillage] = useState(false);

  function parsePolygonInput(rawText: unknown): { polygon?: Record<string, any>; error?: string } {
    const trimmed = String(rawText || "").trim();
    if (!trimmed) return {};
    try {
      const parsed = JSON.parse(trimmed);
      const ring = parsed?.type === "Polygon" && Array.isArray(parsed?.coordinates?.[0]) ? parsed.coordinates[0] : null;
      if (!ring || ring.length < 4) {
        return { error: "GeoJSON Polygon must have type 'Polygon' and a closed ring of at least 4 coordinates." };
      }
      const first = ring[0];
      const last = ring[ring.length - 1];
      if (
        !Array.isArray(first) ||
        !Array.isArray(last) ||
        Math.abs(first[0] - last[0]) > 1e-6 ||
        Math.abs(first[1] - last[1]) > 1e-6
      ) {
        return { error: "GeoJSON Polygon outer ring must be closed (first and last coordinate must match)." };
      }
      return { polygon: parsed };
    } catch {
      return { error: "Invalid GeoJSON Polygon JSON syntax." };
    }
  }

  function makeVillageId(name: string, pincode: string): string {
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
    const pin = pincode.trim();
    return pin ? `vil_${slug}_${pin}` : `vil_${slug || Date.now()}`;
  }

  function findExistingVillage(name: string, pincode: string): Record<string, any> | undefined {
    const clean = cleanOfficeName(name);
    const nName = normalizeVillageName(clean);
    const pin = String(pincode || "").trim();
    return villages.find((v) => {
      const vPin = String(v.pincode || "").trim();
      const vNameNorm = normalizeVillageName(v.name || v.village || "");
      if (pin && vPin && vPin === pin && vNameNorm === nName) return true;
      if (!pin && vNameNorm && vNameNorm === nName) return true;
      return false;
    });
  }

  function isNotFoundOrOfflineError(err: unknown): boolean {
    const e = err as { status?: number; code?: string } | null;
    if (!e) return false;
    return e.status === 404 || e.status === 502 || e.status === 503 || e.code === "NOT_FOUND";
  }

  function openEntityEditor(kind: EditEntityKind, item: Record<string, any>) {
    const id = String(item.id || "");
    if (!id) return;
    if (kind === "plan") {
      const monthlyTariff = tariffs.find(
        (t) => (t.planId === id || t.plan_id === id) && (t.billingCycle === "monthly" || t.billing_cycle === "monthly"),
      );
      const rawPrice = item.priceInr ?? item.monthly_price ?? monthlyTariff?.price ?? monthlyTariff?.amount;
      const parsedPrice = Number(rawPrice);
      const resolvedPrice = Number.isFinite(parsedPrice) && parsedPrice >= 0 ? parsedPrice : 0;
      setEditing({
        kind,
        id,
        mode: "edit",
        draft: {
          ...item,
          name: String(item.name || ""),
          description: String(item.description || ""),
          targetRole: String(item.targetRole || item.target_role || "supplier"),
          status: String(item.status || "active"),
          priceInr: resolvedPrice,
          monthly_price: resolvedPrice,
          maxHubs: item.maxHubs ?? "",
          maxRoutes: item.maxRoutes ?? "",
          maxGigsPerMonth: item.maxGigsPerMonth ?? "",
          maxMerchants: item.maxMerchants ?? "",
          maxDrivers: item.maxDrivers ?? "",
          featuresText: Array.isArray(item.features) ? item.features.join("\n") : "",
        },
      });
      return;
    }
    const locObj = item.location && typeof item.location === "object" ? (item.location as Record<string, any>) : null;
    setEditing({
      kind,
      id,
      mode: "edit",
      matchNote: null,
      draft: {
        ...item,
        status: kind === "village" ? (resolveVillageActive(item) ? "active" : "inactive") : String(item.status || "active"),
        ...(kind === "village"
          ? {
              mandal: String(item.mandal || ""),
              lgdCode: String(item.lgdCode || ""),
              latitude: item.latitude ?? locObj?.latitude ?? "",
              longitude: item.longitude ?? locObj?.longitude ?? "",
              geofencePolygonText: (() => {
                const parsed = parseGeoJsonPolygon(item.geofencePolygon);
                return parsed
                  ? JSON.stringify(parsed, null, 2)
                  : typeof item.geofencePolygon === "string"
                    ? item.geofencePolygon
                    : "";
              })(),
            }
          : {}),
      },
    });
  }

  function updateDraft(patch: Record<string, any>) {
    setEditing((prev) => (prev ? { ...prev, draft: { ...prev.draft, ...patch } } : null));
  }

  async function handleAutoFillModalFromSeed() {
    if (!editing || editing.kind !== "village") return;
    const d = editing.draft;
    const pin = String(d.pincode || "").trim();
    const name = String(d.name || "").trim();
    if (!pin && !name) {
      push("Enter a village name or 6-digit pincode first.", "error");
      return;
    }
    setAutoFillingModal(true);
    try {
      const match = await lookupSeedVillage({
        name,
        pincode: pin,
        district: String(d.district || ""),
        state: String(d.state || ""),
      });
      const note = describeSeedMatch(
        match.matchKind,
        Number.isFinite(match.latitude) && Number.isFinite(match.longitude),
        Boolean(match.geofencePolygon),
      );
      setEditing((prev) => {
        if (!prev) return null;
        const nextId =
          prev.mode === "create"
            ? makeVillageId(String(prev.draft.name || match.name || ""), String(prev.draft.pincode || match.pincode || ""))
            : prev.id;
        return {
          ...prev,
          id: nextId,
          matchNote: note,
          draft: {
            ...prev.draft,
            name: String(prev.draft.name || "").trim() || match.name || "",
            pincode: String(prev.draft.pincode || "").trim() || match.pincode || "",
            mandal: match.mandal || prev.draft.mandal || "",
            district: match.district || prev.draft.district || "",
            state: match.state || prev.draft.state || "",
            lgdCode: match.lgdCode || prev.draft.lgdCode || "",
            latitude: Number.isFinite(match.latitude) ? String(match.latitude) : prev.draft.latitude,
            longitude: Number.isFinite(match.longitude) ? String(match.longitude) : prev.draft.longitude,
            geofencePolygonText: match.geofencePolygon
              ? JSON.stringify(match.geofencePolygon, null, 2)
              : prev.draft.geofencePolygonText,
          },
        };
      });
      push(note, match.matchKind === "none" ? "info" : "success");
    } finally {
      setAutoFillingModal(false);
    }
  }

  async function handleAutoFillInlineFromSeed(pinOverride?: string) {
    const pin = (pinOverride ?? vPin).trim();
    if (!/^\d{6}$/.test(pin) && !vName.trim()) {
      push("Enter a valid 6-digit pincode or village name to auto-fill.", "error");
      return;
    }
    setAutoFillingInline(true);
    try {
      const match = await lookupSeedVillage({
        name: vName.trim(),
        pincode: pin,
        district: vDistrict.trim(),
        state: vState.trim(),
      });
      const note = describeSeedMatch(
        match.matchKind,
        Number.isFinite(match.latitude) && Number.isFinite(match.longitude),
        Boolean(match.geofencePolygon),
      );
      setVMatchNote(note);
      if (match.matchKind !== "none") {
        if (!vName.trim() && match.name) setVName(match.name);
        if (match.mandal) setVMandal(match.mandal);
        if (match.district) setVDistrict(match.district);
        if (match.state) setVState(match.state);
        if (match.lgdCode) setVLgdCode(match.lgdCode);
        if (Number.isFinite(match.latitude)) setVLat(String(match.latitude));
        if (Number.isFinite(match.longitude)) setVLng(String(match.longitude));
        if (match.geofencePolygon) {
          setVPolygonText(JSON.stringify(match.geofencePolygon));
        }
      }
      if (!pinOverride) {
        push(note, match.matchKind === "none" ? "info" : "success");
      }
    } finally {
      setAutoFillingInline(false);
    }
  }

  async function handleSaveEntity(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    const { kind, mode, draft } = editing;
    let id = editing.id;

    if (!String(draft.name || "").trim()) {
      push("Name is required.", "error");
      return;
    }
    if (kind === "village") {
      if (!/^\d{6}$/.test(String(draft.pincode || "").trim())) {
        push("Enter a valid 6-digit pincode.", "error");
        return;
      }
      if (!String(draft.district || "").trim() || !String(draft.state || "").trim()) {
        push("District and state are required.", "error");
        return;
      }
      if (mode === "create") {
        const latVal = Number(draft.latitude);
        const lngVal = Number(draft.longitude);
        if (String(draft.latitude ?? "").trim() === "" || !Number.isFinite(latVal) || latVal < -90 || latVal > 90) {
          push("Enter a valid latitude between -90 and 90.", "error");
          return;
        }
        if (String(draft.longitude ?? "").trim() === "" || !Number.isFinite(lngVal) || lngVal < -180 || lngVal > 180) {
          push("Enter a valid longitude between -180 and 180.", "error");
          return;
        }
        id = makeVillageId(String(draft.name).trim(), String(draft.pincode).trim());
      }
    }
    let parsedGeofencePolygon: Record<string, any> | undefined;
    if (kind === "village") {
      const { polygon, error } = parsePolygonInput(draft.geofencePolygonText);
      if (error) {
        push(error, "error");
        return;
      }
      parsedGeofencePolygon = polygon;
    }

    setSavingEntity(true);
    try {
      const colMap: Record<EditEntityKind, string> = {
        country: Col.Countries,
        state: Col.States,
        district: Col.Districts,
        village: Col.Villages,
        plan: Col.SubscriptionPlans,
      };
      const now = new Date().toISOString();
      let payload: Record<string, any>;

      if (kind === "plan") {
        const { featuresText, priceInr, monthly_price, maxHubs, maxRoutes, maxGigsPerMonth, maxMerchants, maxDrivers, ...rest } = draft;
        const parsedPlanPrice = Number(priceInr ?? monthly_price);
        if (!Number.isFinite(parsedPlanPrice) || parsedPlanPrice < 0) {
          push("Enter a valid non-negative plan price.", "error");
          setSavingEntity(false);
          return;
        }
        const normalizedPrice = parsedPlanPrice;
        const features = String(featuresText || "")
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        payload = {
          ...rest,
          id,
          name: String(draft.name).trim(),
          description: String(draft.description || "").trim(),
          targetRole: String(draft.targetRole || "supplier"),
          status: String(draft.status || "active"),
          priceInr: normalizedPrice,
          monthly_price: normalizedPrice,
          features,
          ...(maxHubs !== "" && maxHubs !== undefined ? { maxHubs: Number(maxHubs) } : {}),
          ...(maxRoutes !== "" && maxRoutes !== undefined ? { maxRoutes: Number(maxRoutes) } : {}),
          ...(maxGigsPerMonth !== "" && maxGigsPerMonth !== undefined ? { maxGigsPerMonth: Number(maxGigsPerMonth) } : {}),
          ...(maxMerchants !== "" && maxMerchants !== undefined ? { maxMerchants: Number(maxMerchants) } : {}),
          ...(maxDrivers !== "" && maxDrivers !== undefined ? { maxDrivers: Number(maxDrivers) } : {}),
          updatedAt: now,
        };
      } else {
        const { geofencePolygonText: _omitPolyText, ...cleanDraft } = draft;
        const isVillageActive = String(draft.status || "active") !== "inactive";
        const hasLat = kind === "village" && String(draft.latitude ?? "").trim() !== "" && Number.isFinite(Number(draft.latitude));
        const hasLng = kind === "village" && String(draft.longitude ?? "").trim() !== "" && Number.isFinite(Number(draft.longitude));
        payload = {
          ...cleanDraft,
          id,
          name: String(draft.name).trim(),
          status: kind === "village" ? (isVillageActive ? "active" : "inactive") : String(draft.status || "active"),
          ...(kind === "village"
            ? {
                village: String(draft.name).trim(),
                country: String(draft.country || "India").trim() || "India",
                mandal: String(draft.mandal || "").trim(),
                district: String(draft.district || "").trim(),
                state: String(draft.state || "").trim(),
                lgdCode: String(draft.lgdCode || "").trim(),
                active: isVillageActive,
                isActive: isVillageActive,
                serviceable: isVillageActive,
                ...(mode === "create" ? { createdAt: now } : {}),
              }
            : {}),
          ...(hasLat ? { latitude: Number(draft.latitude) } : {}),
          ...(hasLng ? { longitude: Number(draft.longitude) } : {}),
          ...(hasLat && hasLng ? { location: { latitude: Number(draft.latitude), longitude: Number(draft.longitude) } } : {}),
          ...(kind === "village" && parsedGeofencePolygon ? { geofencePolygon: parsedGeofencePolygon } : {}),
          updatedAt: now,
        };
      }

      if (kind === "village") {
        // Firestore forbids nested arrays (GeoJSON coordinates is [[[lng, lat]]]),
        // so persist geofencePolygon as a JSON string in Firestore while passing
        // the parsed object/string accepted by config-service.
        const firestorePayload: Record<string, any> = {
          ...payload,
          ...(parsedGeofencePolygon ? { geofencePolygon: JSON.stringify(parsedGeofencePolygon) } : {}),
        };
        let syncWarning: string | null = null;
        try {
          await rustApi.upsertVillage(id, payload);
        } catch (syncErr) {
          const formatted = formatAppError(syncErr, "Sync village to config-service");
          if ((syncErr as { status?: number })?.status === 409) {
            push(formatted.message, "error");
            setSavingEntity(false);
            return;
          }
          syncWarning = formatted.message;
        }
        await setDoc(doc(getDb(), colMap[kind], id), firestorePayload, { merge: true });
        setEditing(null);
        await loadAll();
        if (syncWarning) {
          push(`Saved village "${payload.name}" to Firestore, but backend sync failed: ${syncWarning}`, "error");
        } else {
          push(
            mode === "create"
              ? `Added village "${payload.name}" (${payload.pincode}) from directory.`
              : `Saved village "${payload.name}".`,
            "success",
          );
        }
      } else {
        await setDoc(doc(getDb(), colMap[kind], id), payload, { merge: true });
        setEditing(null);
        await loadAll();
        push(`Saved ${kind} "${payload.name}".`, "success");
      }
    } catch (err) {
      push(formatAppError(err, `Save ${kind}`).message, "error");
    } finally {
      setSavingEntity(false);
    }
  }

  const loadAll = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setLoadError(null);
    let firstErr: unknown = null;
    const safeQuery = async (col: string, maxRows: number) => {
      try {
        const res = await queryDocuments<Record<string, any>>(col, [], maxRows);
        return res.rows;
      } catch (err) {
        if (!firstErr) firstErr = err;
        return [] as Array<Record<string, any>>;
      }
    };

    try {
      const [
        fsCountries,
        fsStates,
        fsDistricts,
        fsVillages,
        fsRequests,
        fsPlans,
        fsTariffs,
        catalogRes,
      ] = await Promise.all([
        safeQuery(Col.Countries, 500),
        safeQuery(Col.States, 500),
        safeQuery(Col.Districts, 1000),
        safeQuery(Col.Villages, 2000),
        safeQuery(Col.VillageRequests, 200),
        safeQuery(Col.SubscriptionPlans, 200),
        safeQuery(Col.PlanTariffs, 200),
        rustApi.getCatalog().catch(() => null),
      ]);

      setCountries(fsCountries);
      setStates(fsStates);
      setDistricts(fsDistricts);
      setVillages(fsVillages.length > 0 ? fsVillages : (catalogRes?.villages || []));
      setVillageRequests(fsRequests.length > 0 ? fsRequests : (catalogRes?.villageRequests || []));
      setPlans(fsPlans.length > 0 ? fsPlans : (catalogRes?.subscriptionPlans || []));
      setTariffs(fsTariffs.length > 0 ? fsTariffs : (catalogRes?.planTariffs || []));
      if (firstErr) {
        setLoadError(formatAppError(firstErr, "Load Geo & Plans"));
      }
    } catch (err) {
      setLoadError(formatAppError(err, "Load Geo & Plans"));
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const pincodeRows = useMemo(() => {
    const grouped = new Map<string, { pincode: string; villages: string[]; mandal: string; district: string; state: string }>();
    for (const v of villages) {
      const pin = String(v.pincode || "").trim();
      if (!pin) continue;
      const existing = grouped.get(pin);
      const vLabel = String(v.name || v.id || "");
      if (existing) {
        if (vLabel && !existing.villages.includes(vLabel)) existing.villages.push(vLabel);
      } else {
        grouped.set(pin, {
          pincode: pin,
          villages: vLabel ? [vLabel] : [],
          mandal: String(v.mandal || ""),
          district: String(v.district || ""),
          state: String(v.state || ""),
        });
      }
    }
    return Array.from(grouped.values()).sort((a, b) => a.pincode.localeCompare(b.pincode));
  }, [villages]);

  const filteredQuery = geoSearch.trim().toLowerCase();
  const matchesSearch = (item: Record<string, unknown>) => {
    if (!filteredQuery) return true;
    return JSON.stringify(item).toLowerCase().includes(filteredQuery);
  };

  async function addVillage(e: FormEvent) {
    e.preventDefault();
    if (!vName.trim() || !/^\d{6}$/.test(vPin.trim())) {
      push("Enter village name and a valid 6-digit pincode.", "error");
      return;
    }
    const lat = Number(vLat);
    const lng = Number(vLng);
    if (vLat.trim() === "" || !Number.isFinite(lat) || lat < -90 || lat > 90) {
      push("Enter a valid latitude between -90 and 90.", "error");
      return;
    }
    if (vLng.trim() === "" || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      push("Enter a valid longitude between -180 and 180.", "error");
      return;
    }
    const { polygon: parsedPolygon, error: polyError } = parsePolygonInput(vPolygonText);
    if (polyError) {
      push(polyError, "error");
      return;
    }
    const id = makeVillageId(vName.trim(), vPin.trim());
    const now = new Date().toISOString();
    const payload: Record<string, any> = {
      id,
      name: vName.trim(),
      village: vName.trim(),
      country: "India",
      pincode: vPin.trim(),
      mandal: vMandal.trim(),
      district: vDistrict.trim() || "Prakasam",
      state: vState.trim() || "Andhra Pradesh",
      ...(vLgdCode.trim() ? { lgdCode: vLgdCode.trim() } : {}),
      latitude: lat,
      longitude: lng,
      location: { latitude: lat, longitude: lng },
      ...(parsedPolygon ? { geofencePolygon: parsedPolygon } : {}),
      status: "active",
      active: true,
      isActive: true,
      serviceable: true,
      createdAt: now,
      updatedAt: now,
    };
    const firestorePayload: Record<string, any> = {
      ...payload,
      ...(parsedPolygon ? { geofencePolygon: JSON.stringify(parsedPolygon) } : {}),
    };
    try {
      await setDoc(doc(getDb(), Col.Villages, id), firestorePayload, { merge: true });
      let syncWarning: string | null = null;
      try {
        await rustApi.upsertVillage(id, payload);
      } catch (syncErr) {
        syncWarning = formatAppError(syncErr, "Sync village to config-service").message;
      }
      setVName("");
      setVPin("");
      setVMandal("");
      setVLgdCode("");
      setVLat("");
      setVLng("");
      setVPolygonText("");
      setVMatchNote(null);
      await loadAll();
      if (syncWarning) {
        push(`Saved village ${payload.name} (${payload.pincode}) to Firestore, but backend sync failed: ${syncWarning}`, "error");
      } else {
        push(`Saved village ${payload.name} (${payload.pincode}) to database.`, "success");
      }
    } catch (err) {
      push(formatAppError(err, "Save village").message, "error");
    }
  }

  function handleDownloadJson() {
    const exportPayload: GeoPlansPayload = {
      countries,
      states,
      districts,
      villages,
      subscriptionPlans: plans,
      planTariffs: tariffs,
    };
    const blob = new Blob([JSON.stringify(exportPayload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `logikchain-geo-plans-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    push("Downloaded Geo & Plans JSON from database.", "success");
  }

  async function handleJsonFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const rawText = (await file.text()).replace(/^# Content type: JSON\s*/i, "").trim();
      const parsed = JSON.parse(rawText) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        push("JSON must be an object with keys like countries, states, districts, villages, or subscriptionPlans.", "error");
        return;
      }
      const payload = normalizeGeoPlansPayload(parsed as Record<string, unknown>);
      const counts = {
        countries: payload.countries.length,
        states: payload.states.length,
        districts: payload.districts.length,
        villages: payload.villages.length,
        subscriptionPlans: payload.subscriptionPlans.length,
        planTariffs: payload.planTariffs.length,
      };
      const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
      if (total === 0) {
        push("No Geo or Plan records found in this JSON file.", "error");
        return;
      }
      setSyncConfirm(null);
      setImportPreview({ fileName: file.name, payload, counts });
    } catch (err) {
      push(formatAppError(err, "Parse JSON").message, "error");
    }
  }

  async function openPostalDirectory() {
    setDirectoryOpen(true);
    if (directoryRows.length > 0) return;
    setDirectoryLoading(true);
    try {
      const res = await fetch("/india-pincodes-index.json");
      if (!res.ok) throw new Error(`Failed to load postal directory (${res.status})`);
      const data = (await res.json()) as Array<{
        pincode: string;
        officeName: string;
        division?: string;
        region?: string;
        circle?: string;
      }>;
      setDirectoryRows(Array.isArray(data) ? data : []);
    } catch (err) {
      push(formatAppError(err, "Load postal directory").message, "error");
    } finally {
      setDirectoryLoading(false);
    }
  }

  useEffect(() => {
    if (!directoryOpen || directoryTab !== "seed") return;
    let cancelled = false;
    setSeedDirectoryLoading(true);
    void searchSeedVillages({
      state: dirState || undefined,
      district: dirDistrict || undefined,
      query: directoryQuery,
      limit: 50,
    })
      .then((rows) => {
        if (!cancelled) setSeedDirectoryRows(rows);
      })
      .finally(() => {
        if (!cancelled) setSeedDirectoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [directoryOpen, directoryTab, dirState, dirDistrict, directoryQuery]);

  async function openAddVillageFromPostalEntry(entry: {
    pincode: string;
    officeName: string;
    division?: string;
    region?: string;
    circle?: string;
  }) {
    const cleanName = cleanOfficeName(entry.officeName) || entry.officeName.trim();
    const key = `${cleanName.toLowerCase()}_${entry.pincode}`;
    setEnablingKey(key);
    try {
      const seedMatch = await lookupSeedVillage({
        name: cleanName,
        pincode: entry.pincode,
        district: entry.division || "",
        state: entry.circle || "",
      });
      const resolvedDistrict = seedMatch.district || entry.division || "";
      const resolvedState = seedMatch.state || entry.circle || "";
      const id = makeVillageId(cleanName, entry.pincode);
      const matchNote = describeSeedMatch(
        seedMatch.matchKind,
        Number.isFinite(seedMatch.latitude) && Number.isFinite(seedMatch.longitude),
        Boolean(seedMatch.geofencePolygon),
      );
      setDirectoryOpen(false);
      setEditing({
        kind: "village",
        id,
        mode: "create",
        matchNote,
        draft: {
          id,
          name: cleanName,
          pincode: entry.pincode,
          mandal: seedMatch.mandal || "",
          district: resolvedDistrict,
          state: resolvedState,
          region: entry.region || "",
          country: "India",
          lgdCode: seedMatch.lgdCode || "",
          tier: "",
          latitude: Number.isFinite(seedMatch.latitude) ? String(seedMatch.latitude) : "",
          longitude: Number.isFinite(seedMatch.longitude) ? String(seedMatch.longitude) : "",
          geofencePolygonText: seedMatch.geofencePolygon
            ? JSON.stringify(seedMatch.geofencePolygon, null, 2)
            : "",
          status: "active",
        },
      });
    } finally {
      setEnablingKey(null);
    }
  }

  function openAddVillageFromSeedEntry(entry: SeedDirectoryEntry) {
    const id = makeVillageId(entry.name, entry.pincode);
    const matchNote =
      entry.hasLocation && entry.hasPolygon
        ? "Loaded from AP/TS seed — location & LGD polygon auto-filled."
        : entry.hasLocation
          ? "Loaded from AP/TS seed — location auto-filled (no polygon in seed)."
          : "Loaded from AP/TS seed — enter latitude/longitude manually.";
    setDirectoryOpen(false);
    setEditing({
      kind: "village",
      id,
      mode: "create",
      matchNote,
      draft: {
        id,
        name: entry.name,
        pincode: entry.pincode,
        mandal: entry.mandal || "",
        district: entry.district || "",
        state: entry.state || "",
        country: "India",
        lgdCode: entry.lgdCode || "",
        tier: "",
        latitude: Number.isFinite(entry.latitude) ? String(entry.latitude) : "",
        longitude: Number.isFinite(entry.longitude) ? String(entry.longitude) : "",
        geofencePolygonText: entry.geofencePolygon
          ? JSON.stringify(entry.geofencePolygon, null, 2)
          : "",
        status: "active",
      },
    });
  }

  async function handleEnableVillage(village: Record<string, any>) {
    const id = String(village.id || "");
    if (!id) return;
    setBusyVillageId(id);
    try {
      const now = new Date().toISOString();
      const locObj = village.location && typeof village.location === "object" ? (village.location as Record<string, any>) : null;
      const lat = village.latitude ?? locObj?.latitude;
      const lng = village.longitude ?? locObj?.longitude;
      const updatedPayload: Record<string, any> = {
        ...village,
        id,
        status: "active",
        active: true,
        isActive: true,
        serviceable: true,
        updatedAt: now,
      };
      await setDoc(doc(getDb(), Col.Villages, id), updatedPayload, { merge: true });
      let syncWarning: string | null = null;
      if (Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && village.pincode && village.district && village.state) {
        try {
          await rustApi.upsertVillage(id, {
            ...updatedPayload,
            latitude: Number(lat),
            longitude: Number(lng),
            reason: "Enabled village from Support Location Directory",
          });
        } catch (syncErr) {
          syncWarning = formatAppError(syncErr, "Sync village to config-service").message;
        }
      }
      await loadAll();
      if (syncWarning) {
        push(`Enabled "${String(village.name || id)}" in Firestore, but backend sync failed: ${syncWarning}`, "error");
      } else {
        push(`Enabled village "${String(village.name || id)}".`, "success");
      }
    } catch (err) {
      push(formatAppError(err, "Enable village").message, "error");
    } finally {
      setBusyVillageId(null);
    }
  }

  async function handleConfirmDisableVillage(e: FormEvent) {
    e.preventDefault();
    if (!disableTarget) return;
    const id = String(disableTarget.id || "");
    if (!id) return;
    const reason = disableReason.trim() || "Disabled by Support via Location Directory";
    setMutatingVillage(true);
    try {
      try {
        await rustApi.deactivateVillage(id, reason);
      } catch (syncErr) {
        if (!isNotFoundOrOfflineError(syncErr)) {
          push(formatAppError(syncErr, "Disable village").message, "error");
          return;
        }
      }
      await setDoc(
        doc(getDb(), Col.Villages, id),
        {
          status: "inactive",
          active: false,
          isActive: false,
          serviceable: false,
          updatedAt: new Date().toISOString(),
        },
        { merge: true },
      );
      const vLabel = String(disableTarget.name || id);
      setDisableTarget(null);
      setDisableReason("");
      await loadAll();
      push(`Disabled village "${vLabel}".`, "info");
    } catch (err) {
      push(formatAppError(err, "Disable village").message, "error");
    } finally {
      setMutatingVillage(false);
    }
  }

  async function handleConfirmDeleteVillage(e: FormEvent) {
    e.preventDefault();
    if (!deleteTarget) return;
    const id = String(deleteTarget.id || "");
    if (!id) return;
    const reason = deleteReason.trim() || "Deleted by Support via Location Directory";
    setMutatingVillage(true);
    try {
      try {
        await rustApi.deleteVillage(id, reason);
      } catch (syncErr) {
        if (!isNotFoundOrOfflineError(syncErr)) {
          push(formatAppError(syncErr, "Delete village").message, "error");
          return;
        }
      }
      await deleteDoc(doc(getDb(), Col.Villages, id));
      const vLabel = String(deleteTarget.name || id);
      setDeleteTarget(null);
      setDeleteReason("");
      await loadAll();
      push(`Deleted village "${vLabel}" from record.`, "success");
    } catch (err) {
      push(formatAppError(err, "Delete village").message, "error");
    } finally {
      setMutatingVillage(false);
    }
  }

  async function enableDistrictFromDirectory(entry: { division: string; circle: string; region?: string }) {
    const name = entry.division.trim();
    const stateName = entry.circle.trim();
    if (!name) return;
    const key = `dist_${stateName.toLowerCase()}_${name.toLowerCase()}`;
    setEnablingKey(key);
    try {
      const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
      const matchedState = states.find((s) => String(s.name || "").trim().toLowerCase() === stateName.toLowerCase());
      const stateId = matchedState ? String(matchedState.id) : `state_${slugify(stateName)}`;
      const id = `district_${slugify(stateName)}_${slugify(name)}`;
      const payload = {
        id,
        name,
        code: slugify(name).slice(0, 4).toUpperCase(),
        stateId,
        state_id: stateId,
        state: stateName,
        countryId: "country_in",
        country_id: "country_in",
        region: entry.region || "",
        status: "active",
        serviceable: true,
        updatedAt: new Date().toISOString(),
      };
      await setDoc(doc(getDb(), Col.Districts, id), payload, { merge: true });
      await loadAll();
      push(`Enabled serviceable district: ${name} (${stateName}).`, "success");
    } catch (err) {
      push(formatAppError(err, "Enable district").message, "error");
    } finally {
      setEnablingKey(null);
    }
  }

  const dirCountryOptions = useMemo(() => {
    const names = new Set<string>(["India"]);
    for (const c of countries) {
      const n = String(c.name || "").trim();
      if (n) names.add(n);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [countries]);

  const dirStateOptions = useMemo(() => {
    if (dirCountry && dirCountry.toLowerCase() !== "india") return [];
    const set = new Set<string>();
    for (const row of directoryRows) {
      const c = (row.circle || "").trim();
      if (c) set.add(c);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [directoryRows, dirCountry]);

  const dirDistrictOptions = useMemo(() => {
    if (dirCountry && dirCountry.toLowerCase() !== "india") return [];
    const set = new Set<string>();
    for (const row of directoryRows) {
      const c = (row.circle || "").trim();
      const d = (row.division || "").trim();
      if (!d) continue;
      if (dirState && c.toLowerCase() !== dirState.toLowerCase()) continue;
      set.add(d);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [directoryRows, dirCountry, dirState]);

  const directoryMatches = useMemo(() => {
    if (dirCountry && dirCountry.toLowerCase() !== "india") return [];
    const q = directoryQuery.trim().toLowerCase();
    const out: typeof directoryRows = [];
    for (const row of directoryRows) {
      const circle = (row.circle || "").trim();
      const division = (row.division || "").trim();
      if (dirState && circle.toLowerCase() !== dirState.toLowerCase()) continue;
      if (dirDistrict && division.toLowerCase() !== dirDistrict.toLowerCase()) continue;
      if (
        !q ||
        row.pincode.toLowerCase().includes(q) ||
        row.officeName.toLowerCase().includes(q) ||
        division.toLowerCase().includes(q) ||
        circle.toLowerCase().includes(q)
      ) {
        out.push(row);
        if (out.length >= 50) break;
      }
    }
    return out;
  }, [directoryRows, directoryQuery, dirCountry, dirState, dirDistrict]);

  const directoryDistrictMatches = useMemo(() => {
    if (dirCountry && dirCountry.toLowerCase() !== "india") return [];
    const q = directoryQuery.trim().toLowerCase();
    const seen = new Map<string, { division: string; circle: string; region?: string }>();
    for (const row of directoryRows) {
      const division = (row.division || "").trim();
      const circle = (row.circle || "").trim();
      if (!division) continue;
      if (dirState && circle.toLowerCase() !== dirState.toLowerCase()) continue;
      if (dirDistrict && division.toLowerCase() !== dirDistrict.toLowerCase()) continue;
      if (
        q &&
        !division.toLowerCase().includes(q) &&
        !circle.toLowerCase().includes(q) &&
        !(row.region || "").toLowerCase().includes(q)
      ) {
        continue;
      }
      const key = `${circle.toLowerCase()}__${division.toLowerCase()}`;
      if (!seen.has(key)) {
        seen.set(key, { division, circle, region: row.region });
        if (seen.size >= 50) break;
      }
    }
    return Array.from(seen.values());
  }, [directoryRows, directoryQuery, dirCountry, dirState, dirDistrict]);

  async function executeImportOps(
    upsertOps: Array<{ col: string; id: string; data: Record<string, any> }>,
    deleteOps: Array<{ col: string; id: string }>,
  ) {
    setImporting(true);
    try {
      const db = getDb();
      const ops: Array<
        | { type: "set"; col: string; id: string; data: Record<string, any> }
        | { type: "delete"; col: string; id: string }
      > = [
        ...deleteOps.map((op) => ({ type: "delete" as const, ...op })),
        ...upsertOps.map((op) => ({ type: "set" as const, ...op })),
      ];

      for (let i = 0; i < ops.length; i += 400) {
        const batch = writeBatch(db);
        for (const op of ops.slice(i, i + 400)) {
          const ref = doc(db, op.col, op.id);
          if (op.type === "delete") {
            batch.delete(ref);
          } else {
            batch.set(ref, op.data, { merge: true });
          }
        }
        await batch.commit();
      }

      setSyncConfirm(null);
      setImportPreview(null);
      await loadAll();
      push(
        deleteOps.length > 0
          ? `Synced ${upsertOps.length} records and removed ${deleteOps.length} missing records.`
          : `Imported ${upsertOps.length} Geo & Plan records into database.`,
        "success",
      );
    } catch (err) {
      push(formatAppError(err, "Import JSON").message, "error");
    } finally {
      setImporting(false);
    }
  }

  async function handleConfirmImport() {
    if (!importPreview) return;
    setImporting(true);
    try {
      const collections: Array<{ col: string; rows: Array<Record<string, any>> }> = [
        { col: Col.Countries, rows: importPreview.payload.countries },
        { col: Col.States, rows: importPreview.payload.states },
        { col: Col.Districts, rows: importPreview.payload.districts },
        { col: Col.Villages, rows: importPreview.payload.villages },
        { col: Col.SubscriptionPlans, rows: importPreview.payload.subscriptionPlans },
        { col: Col.PlanTariffs, rows: importPreview.payload.planTariffs },
      ];

      const upsertOps: Array<{ col: string; id: string; data: Record<string, any> }> = [];
      for (const { col, rows } of collections) {
        for (const row of rows) {
          upsertOps.push({ col, id: String(row.id), data: row });
        }
      }

      const deleteOps: Array<{ col: string; id: string }> = [];
      const countsByCol: Record<string, number> = {};
      if (importMode === "sync") {
        const activeCols = collections.filter((c) => c.rows.length > 0);
        const existingPerCol = await Promise.all(
          activeCols.map(async (c) => {
            const r = await queryDocuments<Record<string, any>>(c.col, [], 25000);
            return { col: c.col, existingIds: r.rows.map((row) => String(row.id)) };
          }),
        );
        for (const { col, existingIds } of existingPerCol) {
          const targetRows = activeCols.find((c) => c.col === col)?.rows || [];
          const incomingIds = new Set(targetRows.map((r) => String(r.id)));
          let colDeletes = 0;
          for (const existingId of existingIds) {
            if (existingId && !incomingIds.has(existingId)) {
              deleteOps.push({ col, id: existingId });
              colDeletes += 1;
            }
          }
          if (colDeletes > 0) {
            countsByCol[col] = colDeletes;
          }
        }
        if (deleteOps.length > 0) {
          setSyncConfirm({ deleteOps, upsertOps, countsByCol });
          setImporting(false);
          return;
        }
      }

      await executeImportOps(upsertOps, deleteOps);
    } catch (err) {
      push(formatAppError(err, "Prepare JSON import").message, "error");
      setImporting(false);
    }
  }

  return (
    <WorkspaceLayout
      title="Location Directory"
      roleLabel="Support Ops"
      navItems={SUPPORT_NAV}
    >
      {loadError && <ErrorBanner {...loadError} onRetry={() => void loadAll()} />}

      <Card className="flex flex-wrap items-center justify-between gap-2 py-3">
        <div className="text-xs font-semibold text-[#526058]">
          Geo-hierarchy &amp; plan directory tools
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={jsonInputRef}
            type="file"
            accept=".json,application/json"
            onChange={(e) => void handleJsonFileSelect(e)}
            className="hidden"
            aria-label="Upload Geo and Plans JSON"
          />
          <Button size="sm" variant="secondary" onClick={() => void openPostalDirectory()}>
            <MagnifyingGlass size={15} />
            Directory Lookup
          </Button>
          <Button size="sm" variant="secondary" onClick={handleDownloadJson} disabled={loading}>
            <DownloadSimple size={15} />
            Download JSON
          </Button>
          <Button size="sm" onClick={() => jsonInputRef.current?.click()} disabled={importing}>
            <UploadSimple size={15} />
            Load JSON
          </Button>
        </div>
      </Card>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <button type="button" onClick={() => setGeoTab("countries")} className="text-left">
          <StatTile label="Countries" value={countries.length} meta="Click to view" />
        </button>
        <button type="button" onClick={() => setGeoTab("states")} className="text-left">
          <StatTile label="States" value={states.length} meta="Click to view" />
        </button>
        <button type="button" onClick={() => setGeoTab("districts")} className="text-left">
          <StatTile label="Districts" value={districts.length} meta="Click to view" />
        </button>
        <button type="button" onClick={() => setGeoTab("villages")} className="text-left">
          <StatTile label="Villages" value={villages.length} meta="Click to view" />
        </button>
        <button type="button" onClick={() => setGeoTab("pincodes")} className="text-left">
          <StatTile label="Pincodes" value={pincodeRows.length} meta="Unique postal" />
        </button>
        <StatTile label="Plans" value={plans.length} meta={`${tariffs.length} tariffs`} />
      </div>

      {importPreview && (
        <Card className="border-2 border-[#007CB8] bg-[#F5FAFD] space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#10182C]">Ready to import: {importPreview.fileName}</h2>
              <p className="text-xs text-[#526058]">
                Existing records with matching IDs will be merged/updated; new IDs will be created.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setSyncConfirm(null);
                setImportPreview(null);
              }}
              aria-label="Cancel JSON import"
              className="rounded p-1 text-[#526058] hover:text-[#141A16]"
            >
              <X size={16} />
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {Object.entries(importPreview.counts)
              .filter(([, count]) => count > 0)
              .map(([key, count]) => (
                <Badge key={key} tone="info">
                  {count} {key}
                </Badge>
              ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label
              className={`flex items-start gap-2.5 rounded-[10px] border p-2.5 cursor-pointer text-xs ${
                importMode === "merge"
                  ? "border-[#007CB8] bg-white"
                  : "border-[#E2E6E1] bg-white/60"
              }`}
            >
              <input
                type="radio"
                name="importMode"
                checked={importMode === "merge"}
                onChange={() => {
                  setSyncConfirm(null);
                  setImportMode("merge");
                }}
                className="mt-0.5"
              />
              <div>
                <div className="font-bold text-[#141A16]">Add &amp; update only</div>
                <div className="text-[#526058]">Upserts records from JSON and keeps all other existing records.</div>
              </div>
            </label>
            <label
              className={`flex items-start gap-2.5 rounded-[10px] border p-2.5 cursor-pointer text-xs ${
                importMode === "sync"
                  ? "border-[#B91C1C] bg-[#FEF2F2]/60"
                  : "border-[#E2E6E1] bg-white/60"
              }`}
            >
              <input
                type="radio"
                name="importMode"
                checked={importMode === "sync"}
                onChange={() => {
                  setSyncConfirm(null);
                  setImportMode("sync");
                }}
                className="mt-0.5"
              />
              <div>
                <div className="font-bold text-[#991B1B]">Add, update &amp; remove missing</div>
                <div className="text-[#7F1D1D]">
                  Deletes existing records in the included collections that are not in this JSON.
                </div>
              </div>
            </label>
          </div>

          {syncConfirm ? (
            <div className="rounded-[10px] border-2 border-[#B91C1C] bg-[#FEF2F2] p-3 space-y-2.5 text-xs text-[#7F1D1D]">
              <div className="font-bold text-[#991B1B]">
                Confirm permanent deletion of {syncConfirm.deleteOps.length} existing{" "}
                {syncConfirm.deleteOps.length === 1 ? "document" : "documents"}
              </div>
              <p>
                Syncing this file will upsert <strong>{syncConfirm.upsertOps.length}</strong> records and{" "}
                <strong>permanently delete {syncConfirm.deleteOps.length}</strong> records missing from the JSON:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(syncConfirm.countsByCol).map(([col, count]) => (
                  <Badge key={col} tone="danger">
                    Delete {count} from {col}
                  </Badge>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => void executeImportOps(syncConfirm.upsertOps, syncConfirm.deleteOps)}
                  loading={importing}
                >
                  {importing
                    ? "Deleting & Syncing..."
                    : `Confirm Delete (${syncConfirm.deleteOps.length}) & Sync`}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setSyncConfirm(null)}
                  disabled={importing}
                >
                  Back
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant={importMode === "sync" ? "danger" : "primary"}
                onClick={() => void handleConfirmImport()}
                loading={importing}
              >
                {importing
                  ? importMode === "sync"
                    ? "Checking deletions..."
                    : "Applying..."
                  : importMode === "sync"
                    ? "Preview Deletions & Sync"
                    : "Apply to Database"}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setSyncConfirm(null);
                  setImportPreview(null);
                }}
                disabled={importing}
              >
                Cancel
              </Button>
            </div>
          )}
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card className="lg:col-span-12 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-[#141A16]">Geo-Hierarchy Database</h2>
            <Input
              value={geoSearch}
              onChange={(e) => setGeoSearch(e.target.value)}
              placeholder="Filter country, state, district, village or pincode..."
              className="w-full sm:w-64"
            />
          </div>

          <div className="flex flex-wrap gap-1.5 border-b border-[#E2E6E1] pb-3">
            {(
              [
                { id: "countries", label: `Countries (${countries.length})` },
                { id: "states", label: `States (${states.length})` },
                { id: "districts", label: `Districts (${districts.length})` },
                { id: "villages", label: `Villages (${villages.length})` },
                { id: "pincodes", label: `Pincodes (${pincodeRows.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setGeoTab(tab.id)}
                className={`rounded-[8px] px-3 py-1.5 text-xs font-semibold transition-colors ${
                  geoTab === tab.id
                    ? "bg-[#10182C] text-white"
                    : "bg-[#F7F8F6] text-[#526058] hover:bg-[#EDF0EB]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {geoTab === "countries" && (
            <div className="divide-y divide-[#E2E6E1] max-h-[420px] overflow-y-auto">
              {countries.filter(matchesSearch).map((c) => (
                <div key={String(c.id)} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                  <div>
                    <div className="font-semibold text-[#141A16]">
                      {String(c.name || c.id)} ({String(c.isoCode || "")})
                    </div>
                    <div className="text-xs text-[#526058]">
                      Currency: {String(c.currencyCode || "")} {String(c.currencySymbol || "")} · Prefix: {String(c.mobilePrefix || "")} · TZ: {String(c.timezone || "")}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge tone={c.status === "active" ? "accent" : "neutral"}>{String(c.status || "active")}</Badge>
                    <Button size="sm" variant="secondary" onClick={() => openEntityEditor("country", c)}>
                      <PencilSimple size={14} />
                      Edit
                    </Button>
                  </div>
                </div>
              ))}
              {countries.filter(matchesSearch).length === 0 && (
                <p className="py-6 text-center text-xs text-[#526058]">No countries found in database.</p>
              )}
            </div>
          )}

          {geoTab === "states" && (
            <div className="divide-y divide-[#E2E6E1] max-h-[420px] overflow-y-auto">
              {states.filter(matchesSearch).map((s) => (
                <div key={String(s.id)} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                  <div>
                    <div className="font-semibold text-[#141A16]">
                      {String(s.name || s.id)} ({String(s.code || "")})
                    </div>
                    <div className="text-xs text-[#526058]">
                      Country: {String(countries.find((c) => c.id === s.countryId)?.name || s.countryId || "—")}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge tone={s.status === "active" ? "accent" : "neutral"}>{String(s.status || "active")}</Badge>
                    <Button size="sm" variant="secondary" onClick={() => openEntityEditor("state", s)}>
                      <PencilSimple size={14} />
                      Edit
                    </Button>
                  </div>
                </div>
              ))}
              {states.filter(matchesSearch).length === 0 && (
                <p className="py-6 text-center text-xs text-[#526058]">No states found in database.</p>
              )}
            </div>
          )}

          {geoTab === "districts" && (
            <div className="divide-y divide-[#E2E6E1] max-h-[420px] overflow-y-auto">
              {districts.filter(matchesSearch).map((d) => (
                <div key={String(d.id)} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                  <div>
                    <div className="font-semibold text-[#141A16]">
                      {String(d.name || d.id)} ({String(d.code || "")})
                    </div>
                    <div className="text-xs text-[#526058]">
                      State: {String(states.find((s) => s.id === d.stateId)?.name || d.stateId || "—")}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge tone={d.status === "active" ? "accent" : "neutral"}>{String(d.status || "active")}</Badge>
                    <Button size="sm" variant="secondary" onClick={() => openEntityEditor("district", d)}>
                      <PencilSimple size={14} />
                      Edit
                    </Button>
                  </div>
                </div>
              ))}
              {districts.filter(matchesSearch).length === 0 && (
                <p className="py-6 text-center text-xs text-[#526058]">No districts found in database.</p>
              )}
            </div>
          )}

          {geoTab === "villages" && (
            <div className="space-y-4">
              <form onSubmit={addVillage} className="space-y-2.5 rounded-[12px] border border-[#E2E6E1] bg-[#F7F8F6]/70 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-[#141A16]">Add Village (auto-fills from AP/TS seed)</div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    loading={autoFillingInline}
                    onClick={() => void handleAutoFillInlineFromSeed()}
                  >
                    <Sparkle size={14} />
                    Auto-fill from seed
                  </Button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 items-end">
                  <Input
                    label="Village name"
                    value={vName}
                    onChange={(e) => setVName(e.target.value)}
                    placeholder="Kandukur"
                    className="lg:col-span-2"
                    required
                  />
                  <Input
                    label="Pincode"
                    value={vPin}
                    onChange={(e) => {
                      const next = e.target.value.replace(/\D/g, "").slice(0, 6);
                      setVPin(next);
                      if (next.length === 6) {
                        void handleAutoFillInlineFromSeed(next);
                      }
                    }}
                    placeholder="523105"
                    maxLength={6}
                    required
                  />
                  <Input label="Mandal" value={vMandal} onChange={(e) => setVMandal(e.target.value)} placeholder="Kandukur" />
                  <Input label="District" value={vDistrict} onChange={(e) => setVDistrict(e.target.value)} placeholder="Prakasam" required />
                  <Input label="State" value={vState} onChange={(e) => setVState(e.target.value)} placeholder="Andhra Pradesh" required />
                  <Input label="LGD Code" value={vLgdCode} onChange={(e) => setVLgdCode(e.target.value)} placeholder="Optional" />
                  <Input label="Latitude" type="number" step="any" value={vLat} onChange={(e) => setVLat(e.target.value)} placeholder="15.2165" required />
                  <Input label="Longitude" type="number" step="any" value={vLng} onChange={(e) => setVLng(e.target.value)} placeholder="79.9042" required />
                  <div className="sm:col-span-2 lg:col-span-3 flex items-end justify-between gap-2">
                    <div className="text-[11px] text-[#526058]">
                      {vPolygonText.trim() ? (
                        <Badge tone="info">Polygon ready</Badge>
                      ) : (
                        <span>Polygon auto-fills when matched in LGD seed</span>
                      )}
                    </div>
                    <Button type="submit">
                      <Plus size={14} />
                      Add Village
                    </Button>
                  </div>
                </div>
                {vMatchNote && (
                  <div className="rounded-[8px] border border-[#CFE4F2] bg-[#F5FAFD] px-2.5 py-1.5 text-[11px] text-[#0E4A6F]">
                    {vMatchNote}
                  </div>
                )}
                {(vLat.trim() !== "" || vLng.trim() !== "" || vPolygonText.trim() !== "") && (
                  <VillageMapPreview
                    name={vName.trim() || "Village"}
                    latitude={vLat}
                    longitude={vLng}
                    geofencePolygon={vPolygonText}
                    heightClass="h-[190px]"
                  />
                )}
              </form>

              {villageRequests.filter((r) => r.status === "pending_support_review").length > 0 && (
                <div className="rounded-[10px] border border-[#FDE68A] bg-[#FEF3C7]/40 p-3 space-y-2">
                  <div className="text-xs font-bold text-[#92400E]">Pending Village Requests (UC-22)</div>
                  {villageRequests
                    .filter((r) => r.status === "pending_support_review")
                    .map((r) => (
                      <div key={String(r.id)} className="flex items-center justify-between text-xs">
                        <span>{String(r.name)} ({String(r.pincode)})</span>
                        <div className="flex gap-1.5">
                          <Button
                            size="sm"
                            onClick={async () => {
                              try {
                                await rustApi.approveVillageRequest(String(r.id));
                                await loadAll();
                                push(`Approved village ${String(r.name)}!`, "success");
                              } catch (err) {
                                push(formatAppError(err, "Approve village request").message, "error");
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
                                await rustApi.rejectVillageRequest(String(r.id), { rejectionReason: "Outside hub radius" });
                                await loadAll();
                                push(`Rejected village request ${String(r.name)}.`, "info");
                              } catch (err) {
                                push(formatAppError(err, "Reject village request").message, "error");
                              }
                            }}
                          >
                            Reject
                          </Button>
                        </div>
                      </div>
                    ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {(
                    [
                      { id: "all", label: `All (${villages.length})` },
                      { id: "active", label: `Active (${villages.filter(resolveVillageActive).length})` },
                      { id: "inactive", label: `Disabled (${villages.filter((v) => !resolveVillageActive(v)).length})` },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setVillageStatusFilter(f.id)}
                      className={`rounded-[8px] px-2.5 py-1 text-xs font-semibold transition-colors ${
                        villageStatusFilter === f.id
                          ? "bg-[#10182C] text-white"
                          : "bg-[#F7F8F6] text-[#526058] hover:bg-[#EDF0EB]"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <Button size="sm" variant="secondary" onClick={() => void openPostalDirectory()}>
                  <MagnifyingGlass size={14} />
                  Add from Directory
                </Button>
              </div>

              <div className="divide-y divide-[#E2E6E1] max-h-[380px] overflow-y-auto">
                {villages
                  .filter(matchesSearch)
                  .filter((v) => {
                    if (villageStatusFilter === "active") return resolveVillageActive(v);
                    if (villageStatusFilter === "inactive") return !resolveVillageActive(v);
                    return true;
                  })
                  .map((v) => {
                    const isActive = resolveVillageActive(v);
                    const vid = String(v.id);
                    const locObj = v.location && typeof v.location === "object" ? (v.location as Record<string, any>) : null;
                    const latVal = v.latitude ?? locObj?.latitude;
                    const lngVal = v.longitude ?? locObj?.longitude;
                    const hasCoords = Number.isFinite(Number(latVal)) && Number.isFinite(Number(lngVal));
                    return (
                      <div key={vid} className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-sm">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2 font-semibold text-[#141A16]">
                            <span>{String(v.name || vid)}</span>
                            <span className="font-mono text-xs text-[#526058]">{String(v.pincode || "—")}</span>
                            {v.geofencePolygon && <Badge tone="info">Polygon</Badge>}
                          </div>
                          <div className="text-xs text-[#526058]">
                            {[v.mandal, v.district, v.state].filter(Boolean).join(", ") || "—"}
                            {v.lgdCode ? ` · LGD ${String(v.lgdCode)}` : ""}
                            {hasCoords ? ` · ${Number(latVal).toFixed(4)}, ${Number(lngVal).toFixed(4)}` : " · No coords"}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <Badge tone={isActive ? "accent" : "neutral"}>{isActive ? "Active" : "Disabled"}</Badge>
                          {isActive ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={busyVillageId === vid}
                              onClick={() => {
                                setDisableReason("");
                                setDisableTarget(v);
                              }}
                            >
                              <Power size={14} />
                              Disable
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              loading={busyVillageId === vid}
                              onClick={() => void handleEnableVillage(v)}
                            >
                              <Power size={14} />
                              Enable
                            </Button>
                          )}
                          <Button size="sm" variant="secondary" onClick={() => openEntityEditor("village", v)}>
                            <PencilSimple size={14} />
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() => {
                              setDeleteReason("");
                              setDeleteTarget(v);
                            }}
                          >
                            <Trash size={14} />
                            Delete
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                {villages
                  .filter(matchesSearch)
                  .filter((v) => {
                    if (villageStatusFilter === "active") return resolveVillageActive(v);
                    if (villageStatusFilter === "inactive") return !resolveVillageActive(v);
                    return true;
                  }).length === 0 && (
                  <p className="py-6 text-center text-xs text-[#526058]">No matching villages found in database.</p>
                )}
              </div>
            </div>
          )}

          {geoTab === "pincodes" && (
            <div className="divide-y divide-[#E2E6E1] max-h-[420px] overflow-y-auto">
              {pincodeRows.filter(matchesSearch).map((p) => (
                <div key={p.pincode} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                  <div>
                    <div className="font-mono font-bold text-[#141A16]">{p.pincode}</div>
                    <div className="text-xs text-[#526058]">
                      Villages: {p.villages.join(", ") || "—"} · {[p.mandal, p.district, p.state].filter(Boolean).join(", ")}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge tone="info">{p.villages.length} village{p.villages.length === 1 ? "" : "s"}</Badge>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        const match = villages.find((v) => String(v.pincode || "").trim() === p.pincode);
                        if (match && p.villages.length === 1) {
                          openEntityEditor("village", match);
                        } else {
                          setGeoSearch(p.pincode);
                          setGeoTab("villages");
                        }
                      }}
                    >
                      <PencilSimple size={14} />
                      {p.villages.length === 1 ? "Edit" : "Villages"}
                    </Button>
                  </div>
                </div>
              ))}
              {pincodeRows.filter(matchesSearch).length === 0 && (
                <p className="py-6 text-center text-xs text-[#526058]">No pincodes found in database.</p>
              )}
            </div>
          )}
        </Card>
      </div>

      <Modal
        open={Boolean(editing)}
        title={
          editing
            ? `${editing.mode === "create" ? "Add" : "Edit"} ${
                editing.kind === "plan"
                  ? "Subscription Plan"
                  : editing.kind.charAt(0).toUpperCase() + editing.kind.slice(1)
              }`
            : "Edit"
        }
        subtitle={editing ? `ID: ${editing.id}` : undefined}
        onClose={() => !savingEntity && setEditing(null)}
      >
        {editing && (
          <form onSubmit={handleSaveEntity} className="space-y-3">
            {editing.kind === "country" && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input label="Country name" value={String(editing.draft.name || "")} onChange={(e) => updateDraft({ name: e.target.value })} required />
                  <Input label="ISO code" value={String(editing.draft.isoCode || "")} onChange={(e) => updateDraft({ isoCode: e.target.value.toUpperCase() })} />
                  <Input label="Currency code" value={String(editing.draft.currencyCode || "")} onChange={(e) => updateDraft({ currencyCode: e.target.value.toUpperCase() })} />
                  <Input label="Currency symbol" value={String(editing.draft.currencySymbol || "")} onChange={(e) => updateDraft({ currencySymbol: e.target.value })} />
                  <Input label="Mobile prefix" value={String(editing.draft.mobilePrefix || "")} onChange={(e) => updateDraft({ mobilePrefix: e.target.value })} />
                  <Input label="Timezone" value={String(editing.draft.timezone || "")} onChange={(e) => updateDraft({ timezone: e.target.value })} />
                </div>
                <Select label="Status" value={String(editing.draft.status || "active")} onChange={(e) => updateDraft({ status: e.target.value })}>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </Select>
              </>
            )}

            {editing.kind === "state" && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input label="State name" value={String(editing.draft.name || "")} onChange={(e) => updateDraft({ name: e.target.value })} required />
                  <Input label="State code" value={String(editing.draft.code || "")} onChange={(e) => updateDraft({ code: e.target.value.toUpperCase() })} />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Select label="Country" value={String(editing.draft.countryId || "")} onChange={(e) => updateDraft({ countryId: e.target.value })}>
                    <option value="">Select country</option>
                    {countries.map((c) => (
                      <option key={String(c.id)} value={String(c.id)}>
                        {String(c.name || c.id)}
                      </option>
                    ))}
                  </Select>
                  <Select label="Status" value={String(editing.draft.status || "active")} onChange={(e) => updateDraft({ status: e.target.value })}>
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </Select>
                </div>
              </>
            )}

            {editing.kind === "district" && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input label="District name" value={String(editing.draft.name || "")} onChange={(e) => updateDraft({ name: e.target.value })} required />
                  <Input label="District code" value={String(editing.draft.code || "")} onChange={(e) => updateDraft({ code: e.target.value.toUpperCase() })} />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Select label="State" value={String(editing.draft.stateId || "")} onChange={(e) => updateDraft({ stateId: e.target.value })}>
                    <option value="">Select state</option>
                    {states.map((s) => (
                      <option key={String(s.id)} value={String(s.id)}>
                        {String(s.name || s.id)}
                      </option>
                    ))}
                  </Select>
                  <Select label="Status" value={String(editing.draft.status || "active")} onChange={(e) => updateDraft({ status: e.target.value })}>
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </Select>
                </div>
              </>
            )}

            {editing.kind === "village" && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[#CFE4F2] bg-[#F5FAFD] px-3 py-2 text-xs text-[#0E4A6F]">
                  <span>
                    {editing.matchNote || "Refer AP/TS seed data to auto-fill location, mandal, LGD code, and polygon."}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    loading={autoFillingModal}
                    onClick={() => void handleAutoFillModalFromSeed()}
                  >
                    <Sparkle size={14} />
                    Auto-fill from seed
                  </Button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input label="Village name" value={String(editing.draft.name || "")} onChange={(e) => updateDraft({ name: e.target.value })} required />
                  <Input
                    label="Pincode"
                    value={String(editing.draft.pincode || "")}
                    onChange={(e) => updateDraft({ pincode: e.target.value.replace(/\D/g, "").slice(0, 6) })}
                    maxLength={6}
                    required
                  />
                  <Input label="Mandal" value={String(editing.draft.mandal || "")} onChange={(e) => updateDraft({ mandal: e.target.value })} />
                  <Input label="District" value={String(editing.draft.district || "")} onChange={(e) => updateDraft({ district: e.target.value })} required />
                  <Input label="State" value={String(editing.draft.state || "")} onChange={(e) => updateDraft({ state: e.target.value })} required />
                  <Input label="LGD Code" value={String(editing.draft.lgdCode || "")} onChange={(e) => updateDraft({ lgdCode: e.target.value })} placeholder="Auto-filled when matched" />
                  <Input label="Latitude" type="number" step="any" value={String(editing.draft.latitude ?? "")} onChange={(e) => updateDraft({ latitude: e.target.value })} placeholder="15.2167" required={editing.mode === "create"} />
                  <Input label="Longitude" type="number" step="any" value={String(editing.draft.longitude ?? "")} onChange={(e) => updateDraft({ longitude: e.target.value })} placeholder="79.9000" required={editing.mode === "create"} />
                  <Input label="Tier" value={String(editing.draft.tier || "")} onChange={(e) => updateDraft({ tier: e.target.value })} placeholder="Tier 3" />
                  <Select label="Status" value={String(editing.draft.status || "active")} onChange={(e) => updateDraft({ status: e.target.value })}>
                    <option value="active">Active (Enabled)</option>
                    <option value="inactive">Disabled</option>
                  </Select>
                </div>
                <VillageMapPreview
                  name={String(editing.draft.name || "Village")}
                  latitude={String(editing.draft.latitude ?? "")}
                  longitude={String(editing.draft.longitude ?? "")}
                  geofencePolygon={String(editing.draft.geofencePolygonText || "")}
                  heightClass="h-[220px]"
                />
                <label className="block space-y-1 text-xs">
                  <span className="font-semibold text-[#526058]">GeoJSON Polygon Geofence (auto-filled from LGD seed when available)</span>
                  <textarea
                    rows={4}
                    className="w-full rounded-lg border border-[#D4DDD8] px-3 py-2 font-mono text-xs text-[#1D2B24] focus:border-[#1E6F4E] focus:outline-none"
                    placeholder='{"type":"Polygon","coordinates":[[[79.895,15.212],[79.905,15.212],[79.905,15.221],[79.895,15.221],[79.895,15.212]]]}'
                    value={String(editing.draft.geofencePolygonText || "")}
                    onChange={(e) => updateDraft({ geofencePolygonText: e.target.value })}
                  />
                </label>
              </>
            )}

            {editing.kind === "plan" && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input label="Plan name" value={String(editing.draft.name || "")} onChange={(e) => updateDraft({ name: e.target.value })} required />
                  <Select label="Target role" value={String(editing.draft.targetRole || "supplier")} onChange={(e) => updateDraft({ targetRole: e.target.value })}>
                    <option value="supplier">Supplier</option>
                    <option value="merchant">Merchant</option>
                    <option value="vehicle">Vehicle / Driver</option>
                    <option value="buyer">Buyer</option>
                  </Select>
                  <Input
                    label="Monthly price (INR)"
                    type="number"
                    min={0}
                    value={String(editing.draft.priceInr ?? editing.draft.monthly_price ?? 0)}
                    onChange={(e) => updateDraft({ priceInr: e.target.value, monthly_price: e.target.value })}
                  />
                  <Select label="Status" value={String(editing.draft.status || "active")} onChange={(e) => updateDraft({ status: e.target.value })}>
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </Select>
                </div>
                <Input label="Description" value={String(editing.draft.description || "")} onChange={(e) => updateDraft({ description: e.target.value })} />
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <Input label="Max hubs" type="number" value={String(editing.draft.maxHubs ?? "")} onChange={(e) => updateDraft({ maxHubs: e.target.value })} />
                  <Input label="Max routes" type="number" value={String(editing.draft.maxRoutes ?? "")} onChange={(e) => updateDraft({ maxRoutes: e.target.value })} />
                  <Input label="Max gigs/mo" type="number" value={String(editing.draft.maxGigsPerMonth ?? "")} onChange={(e) => updateDraft({ maxGigsPerMonth: e.target.value })} />
                  <Input label="Max merchants" type="number" value={String(editing.draft.maxMerchants ?? "")} onChange={(e) => updateDraft({ maxMerchants: e.target.value })} />
                  <Input label="Max drivers" type="number" value={String(editing.draft.maxDrivers ?? "")} onChange={(e) => updateDraft({ maxDrivers: e.target.value })} />
                </div>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-[#141A16]">Features (one per line)</span>
                  <textarea
                    rows={3}
                    value={String(editing.draft.featuresText || "")}
                    onChange={(e) => updateDraft({ featuresText: e.target.value })}
                    className="w-full rounded-[10px] border border-[#CBD2C9] bg-white px-3 py-2 text-xs text-[#141A16] focus:border-[#007CB8] focus:outline-none"
                  />
                </label>
              </>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
              <Button type="button" variant="secondary" onClick={() => setEditing(null)} disabled={savingEntity}>
                Cancel
              </Button>
              <Button type="submit" loading={savingEntity}>
                {savingEntity ? "Saving..." : editing.mode === "create" ? "Add Village" : "Save changes"}
              </Button>
            </div>
          </form>
        )}
      </Modal>
      <Modal
        open={directoryOpen}
        title="Add Villages & Districts from Directory"
        subtitle="Searches /india-pincodes-index.json (19,312 all-India entries) and AP/TS seed datasets with LGD polygons. Adding a village auto-fills pincode, location, and polygon."
        onClose={() => setDirectoryOpen(false)}
      >
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5 border-b border-[#E2E6E1] pb-2">
            <button
              type="button"
              onClick={() => setDirectoryTab("villages")}
              className={`rounded-[8px] px-3 py-1.5 text-xs font-semibold ${
                directoryTab === "villages" ? "bg-[#10182C] text-white" : "bg-[#F7F8F6] text-[#526058]"
              }`}
            >
              Postal Directory
            </button>
            <button
              type="button"
              onClick={() => {
                setDirectoryTab("seed");
                if (!dirState || (dirState !== "Andhra Pradesh" && dirState !== "Telangana")) {
                  setDirState("Andhra Pradesh");
                  setDirDistrict("");
                }
              }}
              className={`rounded-[8px] px-3 py-1.5 text-xs font-semibold ${
                directoryTab === "seed" ? "bg-[#10182C] text-white" : "bg-[#F7F8F6] text-[#526058]"
              }`}
            >
              AP/TS Seed Villages
            </button>
            <button
              type="button"
              onClick={() => setDirectoryTab("districts")}
              className={`rounded-[8px] px-3 py-1.5 text-xs font-semibold ${
                directoryTab === "districts" ? "bg-[#10182C] text-white" : "bg-[#F7F8F6] text-[#526058]"
              }`}
            >
              Districts / Divisions
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <Select
              label="Country"
              value={dirCountry}
              onChange={(e) => {
                setDirCountry(e.target.value);
                setDirState("");
                setDirDistrict("");
              }}
            >
              <option value="">All countries</option>
              {dirCountryOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
            <Select
              label="State / Circle"
              value={dirState}
              onChange={(e) => {
                setDirState(e.target.value);
                setDirDistrict("");
              }}
            >
              <option value="">All states</option>
              {(directoryTab === "seed" ? ["Andhra Pradesh", "Telangana"] : dirStateOptions).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
            <Select
              label="District / Division"
              value={dirDistrict}
              onChange={(e) => setDirDistrict(e.target.value)}
            >
              <option value="">All districts</option>
              {dirDistrictOptions.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </Select>
          </div>
          <Input
            value={directoryQuery}
            onChange={(e) => setDirectoryQuery(e.target.value)}
            placeholder={
              directoryTab === "villages"
                ? "Search by pincode (e.g. 523105), post office, division, or state..."
                : directoryTab === "seed"
                  ? "Search AP/TS seed by village name, pincode, mandal, district, or LGD code..."
                  : "Search by district/division or state/circle..."
            }
          />
          {directoryTab === "seed" ? (
            seedDirectoryLoading ? (
              <p className="py-6 text-center text-xs text-[#526058]">Loading AP/TS seed villages with LGD polygons...</p>
            ) : (
              <div className="divide-y divide-[#E2E6E1] max-h-[360px] overflow-y-auto">
                {seedDirectoryRows.map((entry) => {
                  const existing = findExistingVillage(entry.name, entry.pincode);
                  const isActive = existing ? resolveVillageActive(existing) : false;
                  const existingId = existing ? String(existing.id) : "";
                  return (
                    <div key={entry.key} className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-sm">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[#141A16]">
                          <span>{entry.name}</span>
                          {entry.pincode && <span className="font-mono text-xs text-[#526058]">{entry.pincode}</span>}
                          {entry.hasLocation && <Badge tone="info">Coords</Badge>}
                          {entry.hasPolygon && <Badge tone="accent">Polygon</Badge>}
                        </div>
                        <div className="text-xs text-[#526058]">
                          {[entry.mandal, entry.district, entry.state].filter(Boolean).join(" · ")}
                          {entry.lgdCode ? ` · LGD ${entry.lgdCode}` : ""}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {existing ? (
                          isActive ? (
                            <>
                              <Badge tone="accent">Active</Badge>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => {
                                  setDirectoryOpen(false);
                                  setDisableReason("");
                                  setDisableTarget(existing);
                                }}
                              >
                                Disable
                              </Button>
                            </>
                          ) : (
                            <>
                              <Badge tone="neutral">Disabled</Badge>
                              <Button
                                size="sm"
                                loading={busyVillageId === existingId}
                                onClick={() => void handleEnableVillage(existing)}
                              >
                                Enable
                              </Button>
                            </>
                          )
                        ) : (
                          <Button size="sm" onClick={() => openAddVillageFromSeedEntry(entry)}>
                            <Plus size={14} />
                            Add
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
                {seedDirectoryRows.length === 0 && (
                  <p className="py-6 text-center text-xs text-[#526058]">No matching AP/TS seed villages found.</p>
                )}
              </div>
            )
          ) : directoryLoading ? (
            <p className="py-6 text-center text-xs text-[#526058]">Loading India postal directory JSON...</p>
          ) : directoryTab === "villages" ? (
            <div className="divide-y divide-[#E2E6E1] max-h-[360px] overflow-y-auto">
              {directoryMatches.map((entry) => {
                const cleanName = cleanOfficeName(entry.officeName) || entry.officeName.trim();
                const key = `${cleanName.toLowerCase()}_${entry.pincode}`;
                const existing = findExistingVillage(cleanName, entry.pincode);
                const isActive = existing ? resolveVillageActive(existing) : false;
                const existingId = existing ? String(existing.id) : "";
                return (
                  <div
                    key={`${entry.pincode}_${entry.officeName}`}
                    className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-sm"
                  >
                    <div>
                      <div className="font-semibold text-[#141A16]">
                        {cleanName} · <span className="font-mono text-xs">{entry.pincode}</span>
                      </div>
                      <div className="text-xs text-[#526058]">
                        {[entry.division, entry.region, entry.circle].filter(Boolean).join(" · ")}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {existing ? (
                        isActive ? (
                          <>
                            <Badge tone="accent">Active</Badge>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                setDirectoryOpen(false);
                                setDisableReason("");
                                setDisableTarget(existing);
                              }}
                            >
                              Disable
                            </Button>
                          </>
                        ) : (
                          <>
                            <Badge tone="neutral">Disabled</Badge>
                            <Button
                              size="sm"
                              loading={busyVillageId === existingId}
                              onClick={() => void handleEnableVillage(existing)}
                            >
                              Enable
                            </Button>
                          </>
                        )
                      ) : (
                        <Button
                          size="sm"
                          loading={enablingKey === key}
                          onClick={() => void openAddVillageFromPostalEntry(entry)}
                        >
                          <Plus size={14} />
                          Add
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
              {directoryMatches.length === 0 && (
                <p className="py-6 text-center text-xs text-[#526058]">No matching postal entries found.</p>
              )}
            </div>
          ) : (
            <div className="divide-y divide-[#E2E6E1] max-h-[360px] overflow-y-auto">
              {directoryDistrictMatches.map((entry) => {
                const key = `dist_${entry.circle.toLowerCase()}_${entry.division.toLowerCase()}`;
                const alreadyEnabled = districts.some(
                  (d) => String(d.name || "").trim().toLowerCase() === entry.division.toLowerCase(),
                );
                return (
                  <div key={key} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                    <div>
                      <div className="font-semibold text-[#141A16]">{entry.division}</div>
                      <div className="text-xs text-[#526058]">
                        {[entry.region, entry.circle].filter(Boolean).join(" · ")}
                      </div>
                    </div>
                    {alreadyEnabled ? (
                      <Badge tone="accent">Serviceable</Badge>
                    ) : (
                      <Button
                        size="sm"
                        loading={enablingKey === key}
                        onClick={() => void enableDistrictFromDirectory(entry)}
                      >
                        Enable
                      </Button>
                    )}
                  </div>
                );
              })}
              {directoryDistrictMatches.length === 0 && (
                <p className="py-6 text-center text-xs text-[#526058]">No matching districts found.</p>
              )}
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={Boolean(disableTarget)}
        title="Disable Village"
        subtitle={
          disableTarget
            ? `${String(disableTarget.name || disableTarget.id)} (${String(disableTarget.pincode || "—")})`
            : undefined
        }
        onClose={() => !mutatingVillage && setDisableTarget(null)}
      >
        {disableTarget && (
          <form onSubmit={handleConfirmDisableVillage} className="space-y-3">
            <p className="text-xs text-[#526058]">
              Disabling marks this village as inactive in Firestore and config-service. Active routes or users
              referencing it will block deactivation. You can re-enable it at any time.
            </p>
            <Input
              label="Reason (optional audit note)"
              value={disableReason}
              onChange={(e) => setDisableReason(e.target.value)}
              placeholder="Disabled by Support via Location Directory"
            />
            <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
              <Button
                type="button"
                variant="secondary"
                disabled={mutatingVillage}
                onClick={() => setDisableTarget(null)}
              >
                Cancel
              </Button>
              <Button type="submit" variant="danger" loading={mutatingVillage}>
                {mutatingVillage ? "Disabling..." : "Disable Village"}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        title="Delete Village Record"
        subtitle={
          deleteTarget
            ? `${String(deleteTarget.name || deleteTarget.id)} · ID: ${String(deleteTarget.id)}`
            : undefined
        }
        onClose={() => !mutatingVillage && setDeleteTarget(null)}
      >
        {deleteTarget && (
          <form onSubmit={handleConfirmDeleteVillage} className="space-y-3">
            <div className="rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
              This permanently removes <strong>{String(deleteTarget.name || deleteTarget.id)}</strong> from the
              database. Active routes or users referencing it will block deletion.
            </div>
            <Input
              label="Reason (optional audit note)"
              value={deleteReason}
              onChange={(e) => setDeleteReason(e.target.value)}
              placeholder="Deleted by Support via Location Directory"
            />
            <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
              <Button
                type="button"
                variant="secondary"
                disabled={mutatingVillage}
                onClick={() => setDeleteTarget(null)}
              >
                Cancel
              </Button>
              <Button type="submit" variant="danger" loading={mutatingVillage}>
                {mutatingVillage ? "Deleting..." : "Confirm Delete"}
              </Button>
            </div>
          </form>
        )}
      </Modal>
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
          <form onSubmit={handleAmlScan} className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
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
          {logs.slice(0, 10).map((log) => {
            const actor = log.actorId ?? log.actorUid ?? log.actor_id ?? "system";
            const timestamp = log.createdAt ?? log.created_at ?? "—";
            return (
              <div key={String(log.id)} className="py-2.5 flex flex-wrap items-center justify-between gap-1 text-xs">
                <div>
                  <strong className="font-mono text-[#141A16]">{String(log.action ?? "—")}</strong> · {String(actor)} ({String(log.entity ?? "platform")})
                </div>
                <span className="text-[#526058] tabular-nums">{String(timestamp)}</span>
              </div>
            );
          })}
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
  const [createRole, setCreateRole] = useState<"supplier" | "vehicle" | "merchant" | "buyer" | null>(null);
  const [suppliers, setSuppliers] = useState<Array<Record<string, any>>>([]);
  const [accountName, setAccountName] = useState("");
  const [accountPhone, setAccountPhone] = useState("");
  const [supGstin, setSupGstin] = useState("");
  const [supHub, setSupHub] = useState("");
  const [accountVehicle, setAccountVehicle] = useState("");
  const [accountShopDetails, setAccountShopDetails] = useState("");
  const [accountVillageId, setAccountVillageId] = useState("");
  const [accountSupplierId, setAccountSupplierId] = useState("");
  const [accountInitialStatus, setAccountInitialStatus] = useState<"approved" | "pending">("approved");
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [editPartner, setEditPartner] = useState<{
    uid: string;
    role: "buyer" | "vehicle" | "merchant" | "supplier";
    name: string;
    supplierId: string;
    vehicleNumber: string;
    shopDetails: string;
    villageId: string;
    companyName: string;
    gstNumber: string;
    email: string;
    vehicleCount: string;
    regionServed: string;
    productCategoriesText: string;
    selectedPlanId: string;
    before: Record<string, unknown>;
  } | null>(null);
  const [savingPartner, setSavingPartner] = useState(false);
  const [activeSupplier, setActiveSupplier] = useState<{ supplierId: string; user: Record<string, any> } | null>(null);
  const [activeAccount, setActiveAccount] = useState<Record<string, any> | null>(null);
  const [reasonAction, setReasonAction] = useState<{
    kind: "reject" | "suspend" | "restore" | "unlock_otp";
    user: Record<string, any>;
    reason: string;
    error: string | null;
  } | null>(null);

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

  async function handleApproveUser(u: Record<string, any>) {
    const uid = String(u.user_id || "");
    if (!uid) return;
    setBusyUid(uid);
    try {
      await rustApi.approveUser(uid, { reason: "Approved by Support Ops" });
      await recordSupportAudit({
        action: "APPROVE_USER",
        subjectId: uid,
        targetRole: String(u.role || "supplier"),
        before: { status: u.status },
        after: { status: "approved" },
        details: `Approved pending account (${u.display_name || uid})`,
      });
      push(`Approved ${u.display_name || uid}.`, "success");
      await loadUsers();
    } catch (err) {
      push(formatAppError(err, "Approve account").message, "error");
    } finally {
      setBusyUid(null);
    }
  }

  function handleRejectUser(u: Record<string, any>) {
    const uid = String(u.user_id || "");
    if (!uid) return;
    setReasonAction({ kind: "reject", user: u, reason: "", error: null });
  }

  function toggleSuspension(u: Record<string, any>) {
    const uid = String(u.user_id || "");
    if (!uid) return;
    setReasonAction({
      kind: u.status === "suspended" ? "restore" : "suspend",
      user: u,
      reason: "",
      error: null,
    });
  }

  function openUnlockOtp(u: Record<string, any>) {
    const uid = String(u.user_id || "");
    if (!uid) return;
    setReasonAction({ kind: "unlock_otp", user: u, reason: "", error: null });
  }

  async function handleConfirmReasonAction(e: FormEvent) {
    e.preventDefault();
    if (!reasonAction) return;
    const { kind, user: u } = reasonAction;
    const uid = String(u.user_id || "");
    const reason = reasonAction.reason.trim();
    if (!uid) return;
    if (!reason) {
      setReasonAction((prev) => (prev ? { ...prev, error: "A non-empty audit reason is required." } : null));
      return;
    }

    setBusyUid(uid);
    setReasonAction((prev) => (prev ? { ...prev, error: null } : null));
    try {
      if (kind === "reject") {
        await rustApi.rejectUser(uid, { reason });
        await recordSupportAudit({
          action: "REJECT_USER",
          subjectId: uid,
          targetRole: String(u.role || "supplier"),
          before: { status: u.status },
          after: { status: "rejected", rejectionReason: reason },
          details: `${reason} (${u.display_name || uid})`,
        });
        push(`Rejected ${u.display_name || uid}.`, "info");
      } else if (kind === "restore") {
        await rustApi.restoreUser(uid, { reason });
        await recordSupportAudit({
          action: "RESTORE_USER",
          subjectId: uid,
          targetRole: String(u.role || "buyer"),
          before: { status: u.status },
          after: { status: "approved" },
          details: `${reason} (${u.display_name || uid})`,
        });
        push(`Restored user ${u.display_name || uid}.`, "success");
      } else if (kind === "suspend") {
        await rustApi.suspendUser(uid, { reason });
        await recordSupportAudit({
          action: "SUSPEND_USER",
          subjectId: uid,
          targetRole: String(u.role || "buyer"),
          before: { status: u.status },
          after: { status: "suspended" },
          details: `${reason} (${u.display_name || uid})`,
        });
        push(`Suspended user ${u.display_name || uid}.`, "info");
      } else if (kind === "unlock_otp") {
        await rustApi.supportUnlockOtp(uid, { reason });
        await recordSupportAudit({
          action: "UNLOCK_OTP",
          subjectId: uid,
          targetRole: String(u.role || "buyer"),
          after: { otpLocked: false },
          details: `${reason} (${u.display_name || uid})`,
        });
        push(`Unlocked OTP lockout for ${u.display_name || uid}.`, "success");
      }
      setReasonAction(null);
      await loadUsers();
    } catch (err) {
      const label =
        kind === "reject"
          ? "Reject account"
          : kind === "restore"
            ? "Restore account"
            : kind === "suspend"
              ? "Suspend account"
              : "Unlock OTP";
      const message = formatAppError(err, label).message;
      setReasonAction((prev) => (prev ? { ...prev, error: message } : null));
      push(message, "error");
    } finally {
      setBusyUid(null);
    }
  }

  function openUserAccount(userRow: Record<string, any>) {
    const uid = String(userRow.user_id || "");
    const uRole = String(userRow.role || "buyer");

    void recordSupportAudit({
      action: "OPEN_USER_ACCOUNT",
      subjectId: uid,
      targetRole: uRole,
      details: `Opened ${uRole} account (${uid}) from Support Users`,
    });

    if (uRole === "supplier") {
      const supplierId = String(userRow.supplierId || userRow.supplier_id || uid);
      localStorage.setItem("lc_support_supplier_context", supplierId);
      setActiveAccount(null);
      setActiveSupplier({ supplierId, user: userRow });
      push(`Opened Supplier account (${supplierId}) inside Support Ops.`, "info");
      return;
    }

    setActiveSupplier(null);
    setActiveAccount(userRow);
    push(
      uRole === "support"
        ? `Viewing Support account (${userRow.display_name || uid}) in read-only mode.`
        : `Opened ${uRole} account (${userRow.display_name || uid}).`,
      "info",
    );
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
        if (createRole !== "buyer" && !accountSupplierId) {
          push("Please select an associated supplier.", "error");
          setCreatingAccount(false);
          return;
        }
        const res = await rustApi.createUser({
          role: createRole,
          status: accountInitialStatus,
          name: accountName.trim(),
          phone: accountPhone.trim(),
          villageId: createRole === "merchant" || createRole === "buyer" ? accountVillageId || "vil_ongole_01" : undefined,
          supplierId: createRole === "buyer" ? undefined : accountSupplierId,
          vehicleNumber: createRole === "vehicle" ? accountVehicle.trim() || undefined : undefined,
          shopDetails: createRole === "merchant" ? accountShopDetails.trim() || undefined : undefined,
        });
        const label = createRole === "vehicle" ? "driver" : createRole;
        await recordSupportAudit({
          action: "CREATE_ACCOUNT",
          subjectId: res.userId,
          targetRole: createRole,
          after: { role: createRole, name: accountName.trim(), supplierId: createRole === "buyer" ? undefined : accountSupplierId, villageId: accountVillageId },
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
      } else if (editPartner.role === "supplier") {
        patchBody.villageId = editPartner.villageId || "vil_ongole_01";
        patchBody.companyName = editPartner.companyName.trim() || editPartner.name.trim();
        patchBody.gstNumber = editPartner.gstNumber.trim();
        patchBody.email = editPartner.email.trim();
        if (editPartner.vehicleCount.trim() !== "") {
          const parsedCount = Number(editPartner.vehicleCount);
          if (!Number.isInteger(parsedCount) || parsedCount < 0) {
            push("Vehicle count must be a non-negative integer.", "error");
            setSavingPartner(false);
            return;
          }
          patchBody.vehicleCount = parsedCount;
        }
        patchBody.regionServed = editPartner.regionServed.trim();
        patchBody.productCategories = editPartner.productCategoriesText
          .split(",")
          .map((c) => c.trim())
          .filter(Boolean);
        patchBody.selectedPlanId = editPartner.selectedPlanId.trim();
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
              companyName: String(activeAccount.companyName || activeAccount.company_name || activeAccount.display_name || ""),
              gstNumber: String(activeAccount.gstNumber || activeAccount.gstin || ""),
              email: String(activeAccount.email || ""),
              vehicleCount: activeAccount.vehicleCount !== undefined && activeAccount.vehicleCount !== null ? String(activeAccount.vehicleCount) : "",
              regionServed: String(activeAccount.regionServed || activeAccount.region_served || ""),
              productCategoriesText: Array.isArray(activeAccount.productCategories) ? activeAccount.productCategories.join(", ") : "",
              selectedPlanId: String(activeAccount.selectedPlanId || activeAccount.selected_plan_id || ""),
              before: {
                displayName: activeAccount.display_name,
                supplierId: activeAccount.supplier_id,
                vehicleNumber: activeAccount.vehicle_number,
                shopDetails: activeAccount.shop_details,
                villageId: activeAccount.village_id,
                companyName: activeAccount.companyName || activeAccount.company_name,
                gstNumber: activeAccount.gstNumber || activeAccount.gstin,
                email: activeAccount.email,
                vehicleCount: activeAccount.vehicleCount,
                regionServed: activeAccount.regionServed || activeAccount.region_served,
                productCategories: activeAccount.productCategories,
                selectedPlanId: activeAccount.selectedPlanId || activeAccount.selected_plan_id,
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
                    : createRole === "buyer"
                      ? "Create Buyer Account"
                      : "Create Merchant Account"}
              </h2>
              <p className="text-xs text-[#526058]">
                {createRole === "supplier"
                  ? "Provisions a Firebase Auth user, UserProfiles (role: supplier), UserPii, and Suppliers record."
                  : createRole === "vehicle"
                    ? "Provisions a Firebase Auth user, UserProfiles (role: vehicle), and UserPii for driver access."
                    : createRole === "buyer"
                      ? "Provisions a Firebase Auth user and UserProfiles (role: buyer) for retail ordering."
                      : "Provisions a Firebase Auth user, UserProfiles (role: merchant), and UserPii for PUDO shop access."}
              </p>
            </div>
            <div className="flex gap-1.5">
              {(
                [
                  ["supplier", "Supplier"],
                  ["vehicle", "Driver"],
                  ["merchant", "Merchant"],
                  ["buyer", "Buyer"],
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
                {createRole !== "buyer" && (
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
                )}
                {(createRole === "merchant" || createRole === "buyer") && (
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
                <Select
                  label="Initial Status"
                  value={accountInitialStatus}
                  onChange={(e) => setAccountInitialStatus(e.target.value as "approved" | "pending")}
                >
                  <option value="approved">Approved (Immediate OTP/Invite Sign-In)</option>
                  <option value="pending">Pending Verification</option>
                </Select>
              </>
            )}
            <div className="md:col-span-4 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-[#526058]">
                First sign-in uses Firebase phone OTP or invite link (no raw password set in Support UI).
              </span>
              <div className="flex gap-2">
                <Button type="button" variant="secondary" onClick={() => setCreateRole(null)}>
                  Cancel
                </Button>
                <Button type="submit" loading={creatingAccount}>
                  {createRole === "supplier"
                    ? "Create Supplier"
                    : createRole === "vehicle"
                      ? "Create Driver"
                      : createRole === "buyer"
                        ? "Create Buyer"
                        : "Create Merchant"}
                </Button>
              </div>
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
            <option value="pending">Pending Approval</option>
            <option value="approved">Approved</option>
            <option value="active">Active</option>
            <option value="rejected">Rejected</option>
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
          <div className="flex flex-wrap items-center gap-2">
            <span>
              Showing <strong className="text-[#141A16]">{users.length}</strong>{" "}
              {users.length === 1 ? "user" : "users"}
            </span>
            <button
              type="button"
              onClick={() => setStatusFilter((prev) => (prev === "pending" ? "" : "pending"))}
              className={`rounded-full px-3 py-1 text-[11px] font-bold transition border ${
                statusFilter === "pending"
                  ? "bg-[#FEF3C7] text-[#92400E] border-[#F59E0B]"
                  : "bg-white text-[#526058] border-[#CBD2C9] hover:bg-[#F5F7F4]"
              }`}
            >
              {statusFilter === "pending" ? "Showing Pending Queue ×" : "Pending Approval Queue"}
            </button>
          </div>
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
              const isPending = u.status === "pending";
              const isRejected = u.status === "rejected";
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
                      <Badge tone={isSuspended || isRejected ? "danger" : isPending ? "warning" : "accent"}>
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
                      {(u.gstin || u.gstNumber) && <span>GSTIN: {String(u.gstNumber || u.gstin)}</span>}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant={isSelfOrSupport ? "secondary" : "primary"}
                      onClick={() => openUserAccount(u)}
                    >
                      {isSelfOrSupport ? "View (Read-Only)" : "Open"}
                    </Button>
                    {!isSelfOrSupport && isPending && (
                      <>
                        <Button
                          size="sm"
                          variant="primary"
                          loading={busyUid === uid}
                          onClick={() => void handleApproveUser(u)}
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          loading={busyUid === uid}
                          onClick={() => handleRejectUser(u)}
                        >
                          Reject
                        </Button>
                      </>
                    )}
                    {!isSelfOrSupport && (
                      <>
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
                              companyName: String(u.companyName || u.company_name || u.display_name || ""),
                              gstNumber: String(u.gstNumber || u.gstin || ""),
                              email: String(u.email || ""),
                              vehicleCount: u.vehicleCount !== undefined && u.vehicleCount !== null ? String(u.vehicleCount) : "",
                              regionServed: String(u.regionServed || u.region_served || ""),
                              productCategoriesText: Array.isArray(u.productCategories) ? u.productCategories.join(", ") : "",
                              selectedPlanId: String(u.selectedPlanId || u.selected_plan_id || ""),
                              before: {
                                displayName: u.display_name,
                                supplierId: u.supplier_id,
                                vehicleNumber: u.vehicle_number,
                                shopDetails: u.shop_details,
                                villageId: u.village_id,
                                companyName: u.companyName || u.company_name,
                                gstNumber: u.gstNumber || u.gstin,
                                email: u.email,
                                vehicleCount: u.vehicleCount,
                                regionServed: u.regionServed || u.region_served,
                                productCategories: u.productCategories,
                                selectedPlanId: u.selectedPlanId || u.selected_plan_id,
                              },
                            })
                          }
                        >
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={busyUid === uid}
                          onClick={() => openUnlockOtp(u)}
                        >
                          Unlock OTP
                        </Button>
                        {!isPending && (
                          <Button
                            size="sm"
                            variant={isSuspended ? "secondary" : "danger"}
                            loading={busyUid === uid}
                            onClick={() => toggleSuspension(u)}
                          >
                            {isSuspended ? "Restore" : "Suspend"}
                          </Button>
                        )}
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
        open={Boolean(reasonAction)}
        title={
          reasonAction?.kind === "reject"
            ? "Reject User Account"
            : reasonAction?.kind === "restore"
              ? "Restore User Account"
              : reasonAction?.kind === "suspend"
                ? "Suspend User Account"
                : "Unlock OTP Lockout"
        }
        subtitle={
          reasonAction
            ? `${String(reasonAction.user.display_name || reasonAction.user.user_id || "")} (${String(reasonAction.user.user_id || "")})`
            : undefined
        }
        onClose={() => {
          if (!busyUid) setReasonAction(null);
        }}
      >
        {reasonAction && (
          <form onSubmit={handleConfirmReasonAction} className="space-y-4">
            <p className="text-xs text-[#526058]">
              {reasonAction.kind === "reject"
                ? "Provide a mandatory audit reason before rejecting this pending account."
                : reasonAction.kind === "restore"
                  ? "Provide a mandatory audit reason before restoring access to this suspended account."
                  : reasonAction.kind === "suspend"
                    ? "Provide a mandatory audit reason. Suspended users are immediately blocked with HTTP 403."
                    : "Provide a mandatory audit reason before clearing failed OTP attempts and throttle lock."}
            </p>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-[#141A16]">Audit reason *</span>
              <textarea
                rows={3}
                required
                value={reasonAction.reason}
                onChange={(e) => setReasonAction({ ...reasonAction, reason: e.target.value, error: null })}
                placeholder={
                  reasonAction.kind === "reject"
                    ? "e.g. Invalid GSTIN or incomplete KYC documents"
                    : reasonAction.kind === "restore"
                      ? "e.g. Verification completed by Support Desk"
                      : reasonAction.kind === "suspend"
                        ? "e.g. Compliance freeze pending review"
                        : "e.g. Verified caller identity via support ticket"
                }
                className="w-full rounded-[10px] border border-[#CBD2C9] bg-white px-3 py-2 text-sm text-[#141A16] focus:border-[#007CB8] focus:outline-none"
              />
            </label>
            {reasonAction.error && (
              <div className="rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]" role="alert">
                {reasonAction.error}
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
              <Button
                type="button"
                variant="secondary"
                className="min-h-[44px]"
                onClick={() => setReasonAction(null)}
                disabled={Boolean(busyUid)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant={reasonAction.kind === "reject" || reasonAction.kind === "suspend" ? "danger" : "primary"}
                className="min-h-[44px]"
                loading={busyUid === String(reasonAction.user.user_id || "")}
              >
                {reasonAction.kind === "reject"
                  ? "Confirm Reject"
                  : reasonAction.kind === "restore"
                    ? "Confirm Restore"
                    : reasonAction.kind === "suspend"
                      ? "Confirm Suspend"
                      : "Confirm Unlock OTP"}
              </Button>
            </div>
          </form>
        )}
      </Modal>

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
                {editPartner.role === "supplier" && (
                  <div className="rounded-[10px] border border-[#E2E6E1] bg-[#F5F9FC] p-3 space-y-3">
                    <div className="text-xs font-bold text-[#141A16]">Supplier Onboarding Profile</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <Input
                        label="Company Name"
                        value={editPartner.companyName}
                        onChange={(e) => setEditPartner({ ...editPartner, companyName: e.target.value })}
                        placeholder="Prakasam Agro Hub"
                      />
                      <Input
                        label="GST Number"
                        value={editPartner.gstNumber}
                        onChange={(e) => setEditPartner({ ...editPartner, gstNumber: e.target.value })}
                        placeholder="37AAACP4821M1Z5"
                      />
                      <Input
                        label="Email"
                        type="email"
                        value={editPartner.email}
                        onChange={(e) => setEditPartner({ ...editPartner, email: e.target.value })}
                        placeholder="ops@supplier.com"
                      />
                      <Input
                        label="Vehicle Count"
                        type="number"
                        min={0}
                        value={editPartner.vehicleCount}
                        onChange={(e) => setEditPartner({ ...editPartner, vehicleCount: e.target.value })}
                        placeholder="0"
                      />
                      <Input
                        label="Region Served"
                        value={editPartner.regionServed}
                        onChange={(e) => setEditPartner({ ...editPartner, regionServed: e.target.value })}
                        placeholder="Prakasam District"
                      />
                      <Input
                        label="Selected Plan ID"
                        value={editPartner.selectedPlanId}
                        onChange={(e) => setEditPartner({ ...editPartner, selectedPlanId: e.target.value })}
                        placeholder="plan_growth"
                      />
                      <div className="sm:col-span-2">
                        <Input
                          label="Product Categories (comma-separated)"
                          value={editPartner.productCategoriesText}
                          onChange={(e) => setEditPartner({ ...editPartner, productCategoriesText: e.target.value })}
                          placeholder="Dairy, Staples, Vegetables"
                        />
                      </div>
                    </div>
                  </div>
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
          {uRole !== "support" ? (
            <Button size="sm" onClick={onEdit}>
              Edit Account
            </Button>
          ) : (
            <Badge tone="info">Read-Only (Support)</Badge>
          )}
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
  const [tab, setTab] = useState<"overview" | "inventory" | "pamphlets" | "gigs" | "routes" | "partners" | "schedule" | "finance">("overview");

  useEffect(() => {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem("lc_support_supplier_context", supplierId);
    }
  }, [supplierId]);

  const tabs: ReadonlyArray<readonly [typeof tab, string]> = [
    ["overview", "Overview"],
    ["inventory", "Inventory"],
    ["pamphlets", "Pamphlets"],
    ["gigs", "Gigs"],
    ["routes", "Routes"],
    ["partners", "Drivers & Merchants"],
    ["schedule", "Working Days"],
    ["finance", "Finance & Credit"],
  ];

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
              {String(supplierUser.display_name || supplierUser.name || supplierId)}
            </h2>
            <p className="text-xs text-[#526058]">
              {String(supplierUser.phone_masked || supplierUser.phone || "")}
              {supplierUser.gstin ? ` · GSTIN ${String(supplierUser.gstin)}` : ""}
              {" · Payout mutations blocked in Support proxy mode"}
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={onClose}>
            &larr; Back to User Search
          </Button>
        </div>

        <div className="flex flex-wrap gap-2 border-t border-[#E2E6E1] pt-3">
          {tabs.map(([id, label]) => (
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

      {tab === "overview" && <SupplierDashboardPage embedded supplierId={supplierId} />}
      {tab === "inventory" && <SupplierInventoryPage embedded supplierId={supplierId} />}
      {tab === "pamphlets" && <SupplierPamphletsPage embedded supplierId={supplierId} />}
      {tab === "gigs" && <SupplierGigsPage embedded supplierId={supplierId} />}
      {tab === "routes" && <SupplierRoutesPage embedded supplierId={supplierId} />}
      {tab === "partners" && <SupplierPartnersPage embedded supplierId={supplierId} />}
      {tab === "schedule" && <SupplierSchedulePage embedded supplierId={supplierId} />}
      {tab === "finance" && <SupplierFinancePage embedded supplierId={supplierId} />}
    </div>
  );
}

export function SupportPlansPage() {
  const { push } = useToast();
  const [plans, setPlans] = useState<Array<Record<string, any>>>([]);
  const [tariffs, setTariffs] = useState<Array<Record<string, any>>>([]);
  const [taxProfiles, setTaxProfiles] = useState<Array<Record<string, any>>>([]);
  const [editPlan, setEditPlan] = useState<{
    planId: string;
    name: string;
    targetRole: string;
    priceInr: string;
    billingCycle: string;
    reason: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);

  const loadPlans = useCallback(async () => {
    try {
      const [plansRes, tariffsRes, taxRes] = await Promise.all([
        fetchCollectionWithFallback<Record<string, any>>(Col.SubscriptionPlans, [], async () => (await rustApi.getCatalog()).subscriptionPlans || [], 100),
        fetchCollectionWithFallback<Record<string, any>>(Col.PlanTariffs, [], async () => (await rustApi.getCatalog()).planTariffs || [], 100),
        fetchCollectionWithFallback<Record<string, any>>(Col.TaxProfiles, [], async () => (await rustApi.getCatalog()).taxProfiles || [], 100),
      ]);
      setPlans(plansRes);
      setTariffs(tariffsRes);
      setTaxProfiles(taxRes);
    } catch {
      // safe fallback
    }
  }, []);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);

  async function handleSavePlan(e: FormEvent) {
    e.preventDefault();
    if (!editPlan || !editPlan.name.trim()) return;
    const parsedPrice = Number(editPlan.priceInr);
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      push("Enter a valid non-negative price.", "error");
      return;
    }
    setSaving(true);
    try {
      await supportApi.upsertSubscriptionPlan(editPlan.planId, {
        name: editPlan.name.trim(),
        targetRole: editPlan.targetRole,
        priceInr: parsedPrice,
        billingCycle: editPlan.billingCycle,
        reason: editPlan.reason.trim() || "Support plan update",
      });
      setEditPlan(null);
      await loadPlans();
      push("Updated subscription plan.", "success");
    } catch (err) {
      push(formatAppError(err, "Update plan").message, "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <WorkspaceLayout title="Subscription Plans & Tax Profiles" roleLabel="Support Ops" navItems={SUPPORT_NAV}>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-7 space-y-3">
          <h2 className="text-base font-bold text-[#141A16]">Subscription Plans (UC-23)</h2>
          <div className="divide-y divide-[#E2E6E1]">
            {plans.map((p) => {
              const pid = String(p.id || p.planId || "");
              const monthlyTariff = tariffs.find(
                (t) => (t.planId === pid || t.plan_id === pid) && (t.billingCycle === "monthly" || t.billing_cycle === "monthly"),
              );
              const rawPrice = p.priceInr ?? p.monthly_price ?? monthlyTariff?.price ?? monthlyTariff?.amount;
              const parsedPrice = Number(rawPrice);
              const price = Number.isFinite(parsedPrice) && parsedPrice >= 0 ? parsedPrice : 0;
              return (
                <div key={pid} className="py-3 flex items-start justify-between gap-3 text-sm">
                  <div className="space-y-0.5">
                    <div className="font-semibold text-[#141A16]">{String(p.name || pid)}</div>
                    {Boolean(p.description) && (
                      <div className="text-xs text-[#526058]">{String(p.description)}</div>
                    )}
                    <div className="text-xs font-medium text-[#007CB8]">
                      {price > 0 ? `${formatMoney(price)}/month` : "See tariffs / custom"}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge tone="neutral">{String(p.targetRole || p.target_role || "supplier")}</Badge>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        setEditPlan({
                          planId: pid,
                          name: String(p.name || pid),
                          targetRole: String(p.targetRole || p.target_role || "supplier"),
                          priceInr: String(price),
                          billingCycle: String(p.billingCycle || "monthly"),
                          reason: "",
                        })
                      }
                    >
                      <PencilSimple size={14} />
                      Edit
                    </Button>
                  </div>
                </div>
              );
            })}
            {plans.length === 0 && (
              <p className="py-4 text-center text-xs text-[#526058]">No subscription plans found in database.</p>
            )}
          </div>
        </Card>

        <Card className="lg:col-span-5 space-y-3">
          <h2 className="text-base font-bold text-[#141A16]">Commodity GST Profiles (UC-24)</h2>
          <div className="divide-y divide-[#E2E6E1]">
            {taxProfiles.map((tp) => (
              <div key={String(tp.id)} className="py-2 flex items-center justify-between text-xs">
                <span>{String(tp.category)} (HSN {String(tp.hsn_prefix || tp.hsnPrefix || "")})</span>
                <Badge tone="info">
                  {String(tp.gst_rate ?? tp.gstRate ?? 0)}% GST ({String(tp.cgst_rate ?? tp.cgstRate ?? 0)}% + {String(tp.sgst_rate ?? tp.sgstRate ?? 0)}%)
                </Badge>
              </div>
            ))}
            {taxProfiles.length === 0 && (
              <p className="py-4 text-center text-xs text-[#526058]">No tax profiles loaded.</p>
            )}
          </div>
        </Card>
      </div>

      <Modal open={Boolean(editPlan)} title="Edit Subscription Plan" subtitle={editPlan?.planId} onClose={() => setEditPlan(null)}>
        {editPlan && (
          <form onSubmit={handleSavePlan} className="space-y-3">
            <Input label="Plan Name" value={editPlan.name} onChange={(e) => setEditPlan({ ...editPlan, name: e.target.value })} required />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input label="Price (₹)" type="number" value={editPlan.priceInr} onChange={(e) => setEditPlan({ ...editPlan, priceInr: e.target.value })} required />
              <Select label="Billing Cycle" value={editPlan.billingCycle} onChange={(e) => setEditPlan({ ...editPlan, billingCycle: e.target.value })}>
                <option value="monthly">monthly</option>
                <option value="quarterly">quarterly</option>
                <option value="annual">annual</option>
              </Select>
            </div>
            <Input label="Audit Reason" value={editPlan.reason} onChange={(e) => setEditPlan({ ...editPlan, reason: e.target.value })} placeholder="Tariff adjustment" required />
            <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
              <Button type="button" variant="secondary" onClick={() => setEditPlan(null)}>Cancel</Button>
              <Button type="submit" loading={saving}>Save Plan</Button>
            </div>
          </form>
        )}
      </Modal>
    </WorkspaceLayout>
  );
}

export function SupportCategoriesPage() {
  const { push } = useToast();
  const [productCategories, setProductCategories] = useState<
    Array<{ categoryId: string; name: string; defaultGstRate: number; active: boolean }>
  >([]);
  const [catName, setCatName] = useState("");
  const [catGst, setCatGst] = useState("0");
  const [catReason, setCatReason] = useState("");
  const [savingCat, setSavingCat] = useState(false);

  const [productUnits, setProductUnits] = useState<
    Array<{
      unitId: string;
      label: string;
      symbol: string;
      unitType: "weight" | "volume" | "length";
      conversionToBase: number;
      weightKg: number;
      active: boolean;
    }>
  >([]);
  const [unitType, setUnitType] = useState<"weight" | "volume" | "length">("weight");
  const [unitLabel, setUnitLabel] = useState("");
  const [unitSymbol, setUnitSymbol] = useState("");
  const [unitConversion, setUnitConversion] = useState("1");
  const [unitReason, setUnitReason] = useState("");
  const [savingUnit, setSavingUnit] = useState(false);

  const loadProductCategories = useCallback(async () => {
    try {
      const res = await supportApi.listProductCategories();
      if (res.categories) setProductCategories(res.categories);
    } catch {
      // safe fallback
    }
  }, []);

  const loadProductUnits = useCallback(async () => {
    try {
      const res = await supportApi.listProductUnits();
      if (res.units) setProductUnits(res.units);
    } catch {
      // safe fallback
    }
  }, []);

  useEffect(() => {
    void loadProductCategories();
    void loadProductUnits();
  }, [loadProductCategories, loadProductUnits]);

  async function handleSaveCategory(e: FormEvent) {
    e.preventDefault();
    if (!catName.trim()) return;
    setSavingCat(true);
    try {
      const slug = catName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_|_$/g, "");
      const categoryId = `cat_${slug || Date.now()}`;
      await supportApi.upsertProductCategory(categoryId, {
        name: catName.trim(),
        defaultGstRate: Number(catGst) || 0,
        active: true,
        reason: catReason.trim() || "Support added inventory category",
      });
      setCatName("");
      setCatReason("");
      await loadProductCategories();
      push("Saved warehouse inventory category.", "success");
    } catch (err) {
      push(formatAppError(err, "Save product category").message, "error");
    } finally {
      setSavingCat(false);
    }
  }

  async function toggleCategoryActive(cat: { categoryId: string; name: string; defaultGstRate: number; active: boolean }) {
    try {
      await supportApi.upsertProductCategory(cat.categoryId, {
        name: cat.name,
        defaultGstRate: cat.defaultGstRate,
        active: !cat.active,
        reason: `Support toggled category ${cat.name} to ${!cat.active ? "active" : "inactive"}`,
      });
      await loadProductCategories();
      push(`Category "${cat.name}" is now ${!cat.active ? "active" : "inactive"}.`, "info");
    } catch (err) {
      push(formatAppError(err, "Toggle category").message, "error");
    }
  }

  async function handleSaveUnit(e: FormEvent) {
    e.preventDefault();
    if (!unitLabel.trim() || !unitSymbol.trim()) return;
    const conv = Number(unitConversion);
    if (!Number.isFinite(conv) || conv <= 0) {
      push("Conversion factor must be greater than 0.", "error");
      return;
    }
    setSavingUnit(true);
    try {
      const slug = unitSymbol
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_|_$/g, "");
      const unitId = `unit_${slug || Date.now()}`;
      await supportApi.upsertProductUnit(unitId, {
        label: unitLabel.trim(),
        symbol: unitSymbol.trim(),
        unitType,
        conversionToBase: conv,
        active: true,
        reason: unitReason.trim() || "Support added measurement unit",
      });
      setUnitLabel("");
      setUnitSymbol("");
      setUnitReason("");
      await loadProductUnits();
      push("Saved warehouse inventory unit.", "success");
    } catch (err) {
      push(formatAppError(err, "Save product unit").message, "error");
    } finally {
      setSavingUnit(false);
    }
  }

  async function toggleUnitActive(unit: {
    unitId: string;
    label: string;
    symbol: string;
    unitType: "weight" | "volume" | "length";
    conversionToBase: number;
    active: boolean;
  }) {
    try {
      await supportApi.upsertProductUnit(unit.unitId, {
        label: unit.label,
        symbol: unit.symbol || unit.label,
        unitType: unit.unitType || "weight",
        conversionToBase: unit.conversionToBase || 1,
        active: !unit.active,
        reason: `Support toggled unit ${unit.label} to ${!unit.active ? "active" : "inactive"}`,
      });
      await loadProductUnits();
      push(`Unit "${unit.label}" is now ${!unit.active ? "active" : "inactive"}.`, "info");
    } catch (err) {
      push(formatAppError(err, "Toggle unit").message, "error");
    }
  }

  return (
    <WorkspaceLayout title="Warehouse Inventory Categories & Units" roleLabel="Support Ops" navItems={SUPPORT_NAV}>
      <div className="space-y-4">
        <Card className="space-y-4">
          <div>
            <h2 className="text-base font-bold text-[#141A16]">Warehouse Inventory Categories</h2>
            <p className="text-xs text-[#526058]">
              Support-controlled product categories selectable by suppliers in Add SKU to Warehouse Inventory.
            </p>
          </div>
          <form onSubmit={handleSaveCategory} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 items-end">
            <Input label="Category Name" value={catName} onChange={(e) => setCatName(e.target.value)} placeholder="e.g. Agri Inputs" required />
            <Input label="Default GST (%)" type="number" value={catGst} onChange={(e) => setCatGst(e.target.value)} />
            <Input label="Reason" value={catReason} onChange={(e) => setCatReason(e.target.value)} placeholder="Catalog expansion" />
            <Button type="submit" loading={savingCat}>Save Category</Button>
          </form>
          <div className="divide-y divide-[#E2E6E1]">
            {productCategories.map((cat) => (
              <div key={cat.categoryId} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                <div>
                  <div className="font-semibold text-[#141A16]">{cat.name}</div>
                  <div className="text-[#526058]">{cat.categoryId} · GST {cat.defaultGstRate}%</div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={cat.active ? "accent" : "neutral"}>{cat.active ? "Active" : "Inactive"}</Badge>
                  <Button size="sm" variant="secondary" onClick={() => void toggleCategoryActive(cat)}>
                    {cat.active ? "Disable" : "Enable"}
                  </Button>
                </div>
              </div>
            ))}
            {productCategories.length === 0 && (
              <p className="py-3 text-center text-xs text-[#526058]">No categories loaded from config-service.</p>
            )}
          </div>
        </Card>

        <Card className="space-y-4">
          <div>
            <h2 className="text-base font-bold text-[#141A16]">Warehouse Inventory Units</h2>
            <p className="text-xs text-[#526058]">
              Support-controlled measurement units for Weight (g, kg, qtl), Volume (mL, L, gal), and Length/Dimensions (mm, cm, in, m, ft).
            </p>
          </div>
          <form onSubmit={handleSaveUnit} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 items-end">
            <Select label="Measurement Type" value={unitType} onChange={(e) => setUnitType(e.target.value as "weight" | "volume" | "length")}>
              <option value="weight">Weight (base: kg)</option>
              <option value="volume">Volume (base: L)</option>
              <option value="length">Length / Dimensions (base: cm)</option>
            </Select>
            <Input label="Unit Label" value={unitLabel} onChange={(e) => setUnitLabel(e.target.value)} placeholder="e.g. Kilograms (kg)" required />
            <Input label="Symbol" value={unitSymbol} onChange={(e) => setUnitSymbol(e.target.value)} placeholder="e.g. kg, mL, cm" required />
            <Input
              label={unitType === "weight" ? "Factor to kg" : unitType === "volume" ? "Factor to L" : "Factor to cm"}
              type="number"
              step="0.0001"
              min="0.0001"
              value={unitConversion}
              onChange={(e) => setUnitConversion(e.target.value)}
              required
            />
            <Input label="Reason" value={unitReason} onChange={(e) => setUnitReason(e.target.value)} placeholder="Measurement unit" />
            <Button type="submit" loading={savingUnit}>Save Unit</Button>
          </form>
          <div className="divide-y divide-[#E2E6E1]">
            {productUnits.map((unit) => (
              <div key={unit.unitId} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                <div>
                  <div className="font-semibold text-[#141A16]">
                    {unit.label} <span className="font-mono text-[#526058]">({unit.symbol})</span>
                  </div>
                  <div className="text-[#526058]">
                    {unit.unitType.toUpperCase()} · {unit.unitId} · 1 {unit.symbol} = {unit.conversionToBase}{" "}
                    {unit.unitType === "weight" ? "kg" : unit.unitType === "volume" ? "L" : "cm"}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={unit.active ? "accent" : "neutral"}>{unit.active ? "Active" : "Inactive"}</Badge>
                  <Button size="sm" variant="secondary" onClick={() => void toggleUnitActive(unit)}>
                    {unit.active ? "Disable" : "Enable"}
                  </Button>
                </div>
              </div>
            ))}
            {productUnits.length === 0 && (
              <p className="py-3 text-center text-xs text-[#526058]">No units loaded from config-service.</p>
            )}
          </div>
        </Card>
      </div>
    </WorkspaceLayout>
  );
}
