import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Truck, CurrencyInr, Bell, MapPin, Bank, ShieldCheck, WarningCircle, Clock, NavigationArrow, CheckCircle, FolderOpen, WifiSlash } from "@phosphor-icons/react";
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
import { registerWebPushToken, subscribeForegroundMessages } from "@/firebase/messaging";
import type { DriverGig, DriverNotification, DriverOrder, VillageStop } from "@/types/driver";
import { DriverActiveJourney } from "./DriverActiveJourney";
import { DriverVillageOrders } from "./DriverVillageOrders";

export const DRIVER_NAV: NavItem[] = [
  { to: "/gigs", label: "Assigned Gigs", icon: <Truck size={18} />, end: true },
  { to: "/shifts", label: "Shifts", icon: <Clock size={18} /> },
  { to: "/custody", label: "Cash Custody", icon: <CurrencyInr size={18} /> },
  { to: "/earnings", label: "Earnings & Payouts", icon: <Bank size={18} /> },
  { to: "/vehicle-profile", label: "Vehicle Profile", icon: <Truck size={18} /> },
];

function normalizeDriverGig(raw: ApiGig | Record<string, any>): DriverGig {
  const rawStops = Array.isArray((raw as any).stops) ? (raw as any).stops : [];
  const stops: VillageStop[] = rawStops.map((s: any, idx: number) => {
    if (typeof s === "string") {
      return {
        villageId: `vil_${idx}_${s.toLowerCase().replace(/[^a-z0-9]/g, "")}`,
        villageName: s,
        sequenceIndex: idx,
        location: { lat: 15.2167 + idx * 0.03, lng: 79.9 + idx * 0.02 },
        status: idx < Number((raw as any).current_stop_index ?? 0) ? "completed" : "pending",
        totalOrders: 0,
        pendingOrders: 0,
      };
    }
    return {
      villageId: String(s.villageId || `vil_${idx}`),
      villageName: String(s.villageName || s.name || `Stop ${idx + 1}`),
      sequenceIndex: Number(s.sequenceIndex ?? idx),
      location: s.location && typeof s.location.lat === "number" ? s.location : { lat: 15.2167, lng: 79.9 },
      geofencePolygon: s.geofencePolygon,
      status: (s.status as VillageStop["status"]) || "pending",
      arrivedAt: s.arrivedAt,
      completedAt: s.completedAt,
      totalOrders: Number(s.totalOrders ?? 0),
      pendingOrders: Number(s.pendingOrders ?? 0),
    };
  });
  const rawStatus = String((raw as any).status || "assigned");
  const ackAt = (raw as any).acknowledgedAt || (raw as any).driver_acknowledged_at || (raw as any).driverAcknowledgedAt;
  const curVillageStatus = String((raw as any).currentVillageStatus || (raw as any).current_village_status || "none");
  const status: DriverGig["status"] =
    rawStatus === "scheduled"
      ? "assigned"
      : rawStatus === "loading"
        ? "loading"
        : rawStatus === "running" || rawStatus === "created" || rawStatus === "started"
          ? curVillageStatus !== "none" || (raw as any).startedAt
            ? "in_transit"
            : ackAt
              ? "acknowledged"
              : "assigned"
          : (rawStatus as DriverGig["status"]);
  return {
    id: String((raw as any).id || ""),
    routeId: String((raw as any).routeId || (raw as any).route_id || ""),
    routeName: String((raw as any).routeName || (raw as any).title || "Assigned Route"),
    supplierId: String((raw as any).supplierId || (raw as any).supplier_id || ""),
    vehicleId: String((raw as any).vehicleId || (raw as any).driver_id || ""),
    hubId: String((raw as any).hubId || "Hub"),
    status,
    suspensionReason: (raw as any).suspensionReason,
    suspendedBy: (raw as any).suspendedBy,
    suspendedByRole: (raw as any).suspendedByRole,
    scheduledDepartureAt: String((raw as any).scheduledDepartureAt || (raw as any).start_datetime || ""),
    assignedAt: String((raw as any).assignedAt || (raw as any).created_at || ""),
    acknowledgedAt: (raw as any).acknowledgedAt || (raw as any).driver_acknowledged_at,
    startedAt: (raw as any).startedAt,
    completedAt: (raw as any).completedAt,
    activeVillageIndex: Number((raw as any).activeVillageIndex ?? (raw as any).current_stop_index ?? 0),
    stops,
  };
}

function normalizeDriverOrder(raw: ApiOrder | Record<string, any>): DriverOrder {
  const r = raw as any;
  const rawDeliveryStatus = String(r.deliveryStatus || r.status || "pending").toLowerCase();
  const maskedStatus = rawDeliveryStatus === "disputed" ? "submitted" : rawDeliveryStatus;
  return {
    id: String(r.id || r.order_id || ""),
    gigId: String(r.gigId || r.gig_id || ""),
    villageId: String(r.villageId || r.village_id || ""),
    merchantId: String(r.merchantId || r.merchant_id || "mer_default"),
    merchantName: String(r.merchantName || r.merchant_name || "Village Merchant"),
    recipientName: String(r.recipientName || r.buyer_name || r.buyer_id || "Customer"),
    recipientPhone: r.recipientPhone,
    items: Array.isArray(r.items) ? r.items : [],
    collectionAmount: Number(r.collectionAmount ?? r.total_amount ?? 0),
    currency: String(r.currency || "INR"),
    deliveryStatus: maskedStatus as DriverOrder["deliveryStatus"],
    undeliveredReasonCode: r.undeliveredReasonCode,
    undeliveredReasonText: r.undeliveredReasonText,
    submissionId: r.submissionId,
  };
}

function DriverOfflineBanner() {
  const [isOnline, setIsOnline] = useState<boolean>(typeof navigator !== "undefined" ? navigator.onLine : true);
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);
  if (isOnline) return null;
  return (
    <div
      role="status"
      className="flex items-center gap-2 rounded-xl border border-[#FCD9BD] bg-[#FFF6EE] px-4 py-2.5 text-xs font-semibold text-[#D85604]"
    >
      <WifiSlash size={16} className="shrink-0" />
      <span>Offline mode: viewing cached driver data. Reconnect to submit updates, handovers, or payouts.</span>
    </div>
  );
}

export function DriverGigsPage() {
  const { user } = useSession();
  const { push } = useToast();
  const [gigs, setGigs] = useState<DriverGig[]>([]);
  const [orders, setOrders] = useState<DriverOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<FormattedError | null>(null);
  const [notifications, setNotifications] = useState<DriverNotification[]>([]);
  const [showNotifications, setShowNotifications] = useState(false);
  const [openedGigId, setOpenedGigId] = useState<string | null>(null);
  const [activeJourneyGigId, setActiveJourneyGigId] = useState<string | null>(null);
  const [busyGigId, setBusyGigId] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setLoadError(null);
    void Promise.all([
      fetchCollectionWithFallback<ApiGig>(Col.Gigs, [], async () => (await rustApi.listGigs()).gigs || [], 50),
      fetchCollectionWithFallback<ApiOrder>(Col.Orders, [], async () => (await rustApi.listOrders()).orders || [], 100),
    ])
      .then(([gigsRows, ordersRows]) => {
        setGigs(gigsRows.map(normalizeDriverGig));
        setOrders(ordersRows.map(normalizeDriverOrder));
      })
      .catch((err) => {
        setLoadError(formatAppError(err, "Load assigned gigs"));
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  // Register Web Push & load driver notifications via /v1/notifications (avoids unfiltered Firestore dispute-rule denial)
  useEffect(() => {
    if (!user) return;
    void registerWebPushToken();
    let cancelled = false;
    let unsubFg: (() => void) | undefined;

    const loadDriverNotifications = () => {
      void rustApi
        .listMyNotifications()
        .then((res) => {
          if (cancelled) return;
          const rows = (res.notifications || [])
            .filter((raw) => {
              const r = raw as Record<string, any>;
              const cat = String(r.category || "").toLowerCase();
              const src = String(r.sourceType || "").toLowerCase();
              return (
                Boolean(r.id || r.notificationId) &&
                cat !== "delivery_disputed" &&
                cat !== "dispute" &&
                cat !== "delivery_dispute" &&
                src !== "merchant.delivery_dispute"
              );
            })
            .map((raw): DriverNotification => {
              const r = raw as Record<string, any>;
              const rawCat = String(r.category || "gig_updated");
              const category: DriverNotification["category"] =
                rawCat === "gig_assigned" ||
                rawCat === "gig_updated" ||
                rawCat === "gig_suspended" ||
                rawCat === "gig_reassigned"
                  ? rawCat
                  : "gig_updated";
              return {
                id: String(r.id || r.notificationId || ""),
                recipientUid: String(r.recipientUid || r.recipientId || user.uid),
                category,
                title: String(r.title || r.titleEn || "Update"),
                body: String(r.body || r.bodyEn || r.message || ""),
                read: Boolean(r.read || r.viewedAt),
                createdAt: String(r.createdAt || ""),
                gigId: r.gigId ? String(r.gigId) : undefined,
                submissionId: r.submissionId ? String(r.submissionId) : undefined,
              };
            });
          rows.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
          setNotifications(rows);
        })
        .catch(() => {});
    };

    loadDriverNotifications();
    void subscribeForegroundMessages((msg) => {
      const cat = String(msg.data?.category || "").toLowerCase();
      if (cat === "delivery_disputed" || cat === "dispute" || cat === "delivery_dispute") return;
      push(msg.notification?.title ? `${msg.notification.title}: ${msg.notification.body || ""}` : "New gig update received", "info");
      loadDriverNotifications();
    }).then((fn) => {
      unsubFg = fn;
    });

    return () => {
      cancelled = true;
      unsubFg?.();
    };
  }, [user, push]);

  const unreadCount = useMemo(() => notifications.filter((n) => !n.read).length, [notifications]);
  const openedGig = useMemo(() => gigs.find((g) => g.id === openedGigId) || null, [gigs, openedGigId]);
  const activeJourneyGig = useMemo(() => gigs.find((g) => g.id === activeJourneyGigId) || null, [gigs, activeJourneyGigId]);

  async function handleAcknowledge(gigId: string) {
    setBusyGigId(gigId);
    try {
      await rustApi.postGigAction(gigId, { action: "acknowledge", idempotencyKey: crypto.randomUUID() });
      setGigs((prev) =>
        prev.map((g) =>
          g.id === gigId ? { ...g, status: "acknowledged", acknowledgedAt: new Date().toISOString() } : g,
        ),
      );
      push("Gig acknowledged. You can now start your journey.", "success");
    } catch (err) {
      push(formatAppError(err, "Acknowledge gig").message, "error");
    } finally {
      setBusyGigId(null);
    }
  }

  async function handleStartLoading(gigId: string) {
    setBusyGigId(gigId);
    try {
      await rustApi.postGigAction(gigId, { action: "start_loading", idempotencyKey: crypto.randomUUID() });
      setGigs((prev) => prev.map((g) => (g.id === gigId ? { ...g, status: "loading" } : g)));
      push("Gig marked as Loading.", "success");
    } catch (err) {
      push(formatAppError(err, "Start loading").message, "error");
    } finally {
      setBusyGigId(null);
    }
  }

  async function handleSuspendGig(gigId: string) {
    const reason = window.prompt("Enter reason for suspending this gig (required):");
    if (!reason || !reason.trim()) return;
    setBusyGigId(gigId);
    try {
      await rustApi.postGigAction(gigId, {
        action: "suspend",
        reason: reason.trim(),
        suspensionReason: reason.trim(),
        idempotencyKey: crypto.randomUUID(),
      });
      setGigs((prev) =>
        prev.map((g) =>
          g.id === gigId
            ? {
                ...g,
                status: "suspended",
                suspensionReason: reason.trim(),
                suspendedBy: user?.uid,
                suspendedByRole: "vehicle",
              }
            : g,
        ),
      );
      push("Gig suspended. Supplier and Support have been notified.", "success");
    } catch (err) {
      push(formatAppError(err, "Suspend gig").message, "error");
    } finally {
      setBusyGigId(null);
    }
  }

  async function handleResumeGig(gigId: string) {
    setBusyGigId(gigId);
    try {
      await rustApi.postGigAction(gigId, { action: "resume", idempotencyKey: crypto.randomUUID() });
      setGigs((prev) =>
        prev.map((g) =>
          g.id === gigId
            ? { ...g, status: "in_transit", suspensionReason: undefined, suspendedBy: undefined, suspendedByRole: undefined }
            : g,
        ),
      );
      push("Gig resumed.", "success");
    } catch (err) {
      push(formatAppError(err, "Resume gig").message, "error");
    } finally {
      setBusyGigId(null);
    }
  }

  async function handleStartJourney(gigId: string) {
    setBusyGigId(gigId);
    try {
      await rustApi.postGigAction(gigId, { action: "start_journey", idempotencyKey: crypto.randomUUID() });
      setGigs((prev) =>
        prev.map((g) =>
          g.id === gigId ? { ...g, status: "in_transit", startedAt: new Date().toISOString() } : g,
        ),
      );
      setActiveJourneyGigId(gigId);
      setOpenedGigId(null);
      push("Journey started! Navigating to first village.", "success");
    } catch (err) {
      push(formatAppError(err, "Start journey").message, "error");
    } finally {
      setBusyGigId(null);
    }
  }

  async function handleMarkNotificationRead(notif: DriverNotification) {
    if (!notif.read) {
      setNotifications((prev) => prev.map((n) => (n.id === notif.id ? { ...n, read: true } : n)));
      await rustApi.markNotificationRead(notif.id).catch(() => {});
    }
    if (notif.gigId) {
      setOpenedGigId(notif.gigId);
      setShowNotifications(false);
    }
  }

  if (activeJourneyGig) {
    return (
      <WorkspaceLayout title={`Active Journey · ${activeJourneyGig.routeName}`} roleLabel="Fleet Driver" navItems={DRIVER_NAV}>
        <div className="mb-3">
          <Button type="button" variant="secondary" size="sm" onClick={() => setActiveJourneyGigId(null)}>
            ← Back to Assigned Gigs
          </Button>
        </div>
        <DriverActiveJourney
          gig={activeJourneyGig}
          orders={orders.filter((o) => o.gigId === activeJourneyGig.id)}
          onGigUpdated={(updated) => setGigs((prev) => prev.map((g) => (g.id === updated.id ? updated : g)))}
          onOrdersUpdated={(updatedSubset) =>
            setOrders((prev) => {
              const map = new Map(updatedSubset.map((o) => [o.id, o]));
              return prev.map((o) => map.get(o.id) || o);
            })
          }
          onExit={() => setActiveJourneyGigId(null)}
        />
      </WorkspaceLayout>
    );
  }

  return (
    <WorkspaceLayout title="Assigned Vehicle Gigs" roleLabel="Fleet Driver" navItems={DRIVER_NAV}>
      <DriverOfflineBanner />
      {loadError && (
        <ErrorBanner
          title={loadError.title}
          code={loadError.code}
          message={loadError.message}
          onDismiss={() => setLoadError(null)}
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-[#526058]">
          Acknowledge assigned gigs, open route manifests, and start village-by-village navigation.
        </div>
        <Button type="button" variant="secondary" size="sm" onClick={() => setShowNotifications((v) => !v)}>
          <Bell size={16} />
          Notifications {unreadCount > 0 ? `(${unreadCount})` : ""}
        </Button>
      </div>

      {showNotifications && (
        <Card className="p-4 space-y-2">
          <div className="text-xs font-bold uppercase tracking-wide text-[#526058]">Driver Alerts</div>
          {notifications.length === 0 ? (
            <p className="text-xs text-[#526058]">No notifications yet.</p>
          ) : (
            <div className="divide-y divide-[#E7EDE9]">
              {notifications.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => void handleMarkNotificationRead(n)}
                  className="w-full text-left py-2 flex items-start justify-between gap-2 text-xs hover:bg-[#F5F7F5] rounded px-2"
                >
                  <div>
                    <div className="font-semibold text-[#1D2B24]">{n.title}</div>
                    <div className="text-[#526058]">{n.body}</div>
                  </div>
                  {!n.read && <Badge tone="accent">New</Badge>}
                </button>
              ))}
            </div>
          )}
        </Card>
      )}

      {openedGig && (
        <Card className="p-4 space-y-3 border-[#1E6F4E]/40">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="text-xs font-mono text-[#526058]">{openedGig.id} · Hub: {openedGig.hubId}</div>
              <h2 className="text-base font-bold text-[#1D2B24]">{openedGig.routeName}</h2>
            </div>
            <div className="flex items-center gap-2">
              {openedGig.status === "assigned" && (
                <Button type="button" size="sm" disabled={busyGigId === openedGig.id} onClick={() => void handleAcknowledge(openedGig.id)}>
                  <CheckCircle size={15} /> Acknowledge
                </Button>
              )}
              {(openedGig.status === "assigned" || openedGig.status === "acknowledged") && (
                <Button type="button" variant="secondary" size="sm" disabled={busyGigId === openedGig.id} onClick={() => void handleStartLoading(openedGig.id)}>
                  <Truck size={15} /> Start Loading
                </Button>
              )}
              {(openedGig.status === "acknowledged" || openedGig.status === "loading") && (
                <Button type="button" size="sm" disabled={busyGigId === openedGig.id} onClick={() => void handleStartJourney(openedGig.id)}>
                  <NavigationArrow size={15} /> Start Journey
                </Button>
              )}
              {openedGig.status === "in_transit" && (
                <Button type="button" size="sm" onClick={() => setActiveJourneyGigId(openedGig.id)}>
                  <NavigationArrow size={15} /> Resume Navigation
                </Button>
              )}
              {(openedGig.status === "loading" || openedGig.status === "in_transit") && (
                <Button type="button" variant="danger" size="sm" disabled={busyGigId === openedGig.id} onClick={() => void handleSuspendGig(openedGig.id)}>
                  <WarningCircle size={15} /> Suspend
                </Button>
              )}
              {openedGig.status === "suspended" && openedGig.suspendedByRole === "vehicle" && openedGig.suspendedBy === user?.uid && (
                <Button type="button" size="sm" disabled={busyGigId === openedGig.id} onClick={() => void handleResumeGig(openedGig.id)}>
                  <NavigationArrow size={15} /> Resume Gig
                </Button>
              )}
              <Button type="button" variant="secondary" size="sm" onClick={() => setOpenedGigId(null)}>
                Close
              </Button>
            </div>
          </div>
          {openedGig.status === "suspended" && (
            <div className="rounded-lg bg-[#FDF2F2] px-3 py-2 text-xs text-[#B3261E]">
              Suspended: {openedGig.suspensionReason || "Contact Support or Supplier."}
            </div>
          )}
          <div className="space-y-3">
            {openedGig.stops.map((s) => (
              <div key={s.villageId} className="space-y-2">
                <div className="text-xs font-bold text-[#1D2B24]">
                  Stop {s.sequenceIndex + 1}: {s.villageName}
                </div>
                <DriverVillageOrders
                  gigId={openedGig.id}
                  villageId={s.villageId}
                  villageName={s.villageName}
                  orders={orders.filter((o) => o.gigId === openedGig.id)}
                  isOnline={typeof navigator !== "undefined" ? navigator.onLine : true}
                  canSubmit={false}
                  onSubmitted={() => {}}
                />
              </div>
            ))}
          </div>
        </Card>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {loading ? (
          <Card className="p-6 text-sm text-[#526058] md:col-span-2">
            Loading assigned gigs…
          </Card>
        ) : gigs.length === 0 ? (
          <Card className="p-6 text-sm text-[#526058] md:col-span-2">
            No gigs assigned yet. Check back soon or contact your supplier dispatcher.
          </Card>
        ) : (
          gigs.map((g) => {
          const gigOrders = orders.filter((o) => o.gigId === g.id);
          return (
            <Card key={g.id} className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[#526058] tabular-nums">{g.id}</div>
                  <h2 className="text-base font-bold text-[#141A16]">{g.routeName}</h2>
                </div>
                <Badge
                  tone={
                    g.status === "in_transit"
                      ? "info"
                      : g.status === "completed"
                        ? "accent"
                        : g.status === "suspended"
                          ? "danger"
                          : "neutral"
                  }
                >
                  {g.status.replace(/_/g, " ")}
                </Badge>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {g.stops.map((s, idx) => (
                  <span
                    key={s.villageId}
                    className={`inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-xs ${
                      idx === g.activeVillageIndex
                        ? "bg-[#FFF6EE] text-[#D85604] font-semibold border border-[#FCD9BD]"
                        : "bg-[#F0F2EF] text-[#141A16]"
                    }`}
                  >
                    <MapPin size={12} className="text-[#D85604]" />
                    {s.villageName}
                  </span>
                ))}
              </div>
              <div className="pt-2 border-t border-[#E2E6E1] flex flex-wrap items-center justify-between gap-2 text-xs text-[#526058] tabular-nums">
                <span>Stops: {g.stops.length} · Orders: {gigOrders.length}</span>
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" variant="secondary" size="sm" onClick={() => setOpenedGigId(g.id)}>
                    <FolderOpen size={14} /> Open Gig
                  </Button>
                  {g.status === "assigned" && (
                    <Button type="button" size="sm" disabled={busyGigId === g.id} onClick={() => void handleAcknowledge(g.id)}>
                      <CheckCircle size={14} /> Acknowledge
                    </Button>
                  )}
                  {g.status === "acknowledged" && (
                    <Button type="button" size="sm" disabled={busyGigId === g.id} onClick={() => void handleStartJourney(g.id)}>
                      <NavigationArrow size={14} /> Start Journey
                    </Button>
                  )}
                  {g.status === "in_transit" && (
                    <Button type="button" size="sm" onClick={() => setActiveJourneyGigId(g.id)}>
                      <NavigationArrow size={14} /> Active Navigation
                    </Button>
                  )}
                </div>
              </div>
            </Card>
          );
        })
        )}
      </div>
    </WorkspaceLayout>
  );
}

export function DriverCustodyPage() {
  const { profile } = useSession();
  const { push } = useToast();
  const driverId = profile?.id || "";

  const [summary, setSummary] = useState({
    activeBalance: 0,
    totalCollected: 0,
    totalTurnedIn: 0,
    dailyLimit: 50000,
    remainingHeadroom: 50000,
    unresolvedDiscrepancyCount: 0,
    isLocked: false,
  });
  const [handovers, setHandovers] = useState<Array<Record<string, any>>>([]);
  const [collectAmt, setCollectAmt] = useState("2500");
  const [turnInAmt, setTurnInAmt] = useState("6450");
  const [bannerError, setBannerError] = useState<FormattedError | null>(null);

  const loadAll = useCallback(async () => {
    if (!driverId) return;
    try {
      const [sumRes, custRes] = await Promise.all([
        rustApi.getDriverCashSummary(driverId),
        rustApi.getCashCustody(driverId),
      ]);
      setSummary(sumRes);
      setHandovers(custRes.handovers || []);
      if (sumRes.activeBalance > 0) setTurnInAmt(String(sumRes.activeBalance));
    } catch (err) {
      setBannerError(formatAppError(err, "Load cash custody"));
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
        recipientId: "Supplier Depot Cashier",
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
      <DriverOfflineBanner />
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
  const driverId = profile?.id || "";

  const [beneficiaries, setBeneficiaries] = useState<Array<Record<string, any>>>([]);
  const [requests, setRequests] = useState<Array<Record<string, any>>>([]);
  const [benType, setBenType] = useState<"bank" | "upi">("bank");
  const [acctOrVpa, setAcctOrVpa] = useState("");
  const [ifsc, setIfsc] = useState("HDFC0001204");
  const [payoutAmt, setPayoutAmt] = useState("");
  const [bannerError, setBannerError] = useState<FormattedError | null>(null);

  const loadAll = useCallback(async () => {
    if (!driverId) return;
    try {
      const [bRes, pRes] = await Promise.all([
        rustApi.listBeneficiaries(driverId),
        rustApi.listPayouts(driverId),
      ]);
      setBeneficiaries(bRes.beneficiaries || []);
      setRequests(pRes.requests || []);
    } catch (err) {
      setBannerError(formatAppError(err, "Load earnings & payouts"));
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
    const trimmed = payoutAmt.trim();
    const parsedAmount = Number(trimmed);
    if (!trimmed || !Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      const msg = "Enter a valid positive withdrawal amount.";
      setBannerError({ title: "Invalid Amount", code: "INVALID_ARGUMENT", message: msg });
      push(msg, "error");
      return;
    }
    try {
      await rustApi.requestPayout({
        driverId,
        amount: parsedAmount,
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
      <DriverOfflineBanner />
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
              <Input
                label="Withdrawal amount (₹)"
                type="number"
                min="1"
                step="0.01"
                placeholder="Enter amount"
                required
                value={payoutAmt}
                onChange={(e) => setPayoutAmt(e.target.value)}
              />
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
