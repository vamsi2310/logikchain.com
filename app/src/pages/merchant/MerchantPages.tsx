import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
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
import { Badge, Button, Card, ErrorBanner, Input, Modal, Select, StatTile } from "@/ui/primitives";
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

export const MERCHANT_NAV: NavItem[] = [
  { to: "/gigs", label: "Gigs", icon: <Storefront size={18} />, end: true },
  { to: "/pickups", label: "Buyer Pickups", icon: <Package size={18} /> },
  { to: "/wholesale", label: "Wholesale", icon: <ShoppingCart size={18} /> },
  { to: "/credit", label: "Credit & Cash", icon: <CreditCard size={18} /> },
  { to: "/schedule", label: "Working Days", icon: <CalendarBlank size={18} /> },
  { to: "/shop-profile", label: "Shop Profile", icon: <Storefront size={18} /> },
];

function formatArrivalTime(raw: unknown): string {
  if (!raw) return "";
  const text = String(raw).trim();
  if (!text) return "";
  if (/^\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}/.test(text)) {
    const parsed = new Date(text.includes("T") ? text : text.replace(" ", "T"));
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    }
    return text.slice(11, 16);
  }
  return text;
}

interface ResolvedRouteStop {
  id: string;
  name: string;
  arrival: string;
}

function resolveMerchantGigRouteInfo(
  gig: Record<string, unknown>,
  routesById: Record<string, Record<string, unknown>>,
  villageNameById: Record<string, string>,
): { routeName: string; stops: ResolvedRouteStop[] } {
  const routeId = String(gig.routeId || gig.route_id || "").trim();
  const route = routeId ? routesById[routeId] : undefined;
  const routeName = String(
    gig.routeName || gig.route_name || route?.name || route?.title || routeId || "",
  ).trim();

  const arrivingMap: Record<string, unknown> = {
    ...(route?.arrivingTimes && typeof route.arrivingTimes === "object"
      ? (route.arrivingTimes as Record<string, unknown>)
      : {}),
    ...(gig.arrivingTimes && typeof gig.arrivingTimes === "object"
      ? (gig.arrivingTimes as Record<string, unknown>)
      : {}),
    ...(gig.arriving_times && typeof gig.arriving_times === "object"
      ? (gig.arriving_times as Record<string, unknown>)
      : {}),
  };

  const startRaw = String(gig.scheduledStartAt || gig.startDatetime || gig.start_datetime || "");
  const startMs = startRaw ? new Date(startRaw).getTime() : Number.NaN;

  const normalizeRawStops = (list: unknown): ResolvedRouteStop[] => {
    if (!Array.isArray(list)) return [];
    const seen = new Set<string>();
    const out: ResolvedRouteStop[] = [];
    for (const entry of list) {
      let id = "";
      let name = "";
      let arrival = "";
      if (typeof entry === "string") {
        id = entry.trim();
        name = villageNameById[id] || id;
      } else if (entry && typeof entry === "object") {
        const obj = entry as Record<string, unknown>;
        id = String(obj.villageId || obj.village_id || obj.id || "").trim();
        name = String(obj.villageName || obj.village_name || obj.name || villageNameById[id] || id).trim();
        arrival = formatArrivalTime(
          obj.arrivalTime || obj.arrival_time || obj.arrivingTime || obj.arriving_time || obj.estimatedArrival || obj.scheduledArrival || obj.eta,
        );
        if (!arrival && Number.isFinite(startMs)) {
          const offsetMin = Number(obj.etaOffsetMinutes ?? obj.eta_offset_minutes ?? obj.offsetMinutes ?? obj.minutesFromStart ?? Number.NaN);
          if (Number.isFinite(offsetMin) && offsetMin >= 0) {
            arrival = formatArrivalTime(new Date(startMs + offsetMin * 60_000).toISOString());
          }
        }
      }
      if (!name && !id) continue;
      const dedupeKey = (id || name).toLowerCase();
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      if (!arrival) {
        arrival = formatArrivalTime(arrivingMap[id] ?? arrivingMap[name]);
      }
      out.push({ id: id || name, name: name || id, arrival });
    }
    return out;
  };

  const gigStops = normalizeRawStops(gig.stops);
  const routeStops = normalizeRawStops(route?.stops);
  const routeVillageIds = normalizeRawStops(route?.villageIds ?? route?.village_ids);

  const candidates = [routeStops, gigStops, routeVillageIds];
  let best = gigStops;
  for (const c of candidates) {
    if (c.length > best.length) best = c;
  }

  const arrivalLookup = new Map<string, string>();
  for (const s of [...gigStops, ...routeStops, ...routeVillageIds]) {
    if (s.arrival) {
      arrivalLookup.set(s.id.toLowerCase(), s.arrival);
      arrivalLookup.set(s.name.toLowerCase(), s.arrival);
    }
  }
  const merged = best.map((s) => ({
    ...s,
    arrival: s.arrival || arrivalLookup.get(s.id.toLowerCase()) || arrivalLookup.get(s.name.toLowerCase()) || "",
  }));

  return { routeName, stops: merged };
}

function formatCountdown(rawIso: string, nowMs: number, pastLabel: string): { text: string; isPast: boolean; isUrgent: boolean } {
  const normalized = rawIso.includes("T") ? rawIso : rawIso.replace(" ", "T");
  const targetMs = new Date(normalized).getTime();
  if (!Number.isFinite(targetMs)) return { text: "", isPast: false, isUrgent: false };
  const diffSec = Math.floor((targetMs - nowMs) / 1000);
  if (diffSec <= 0) return { text: pastLabel, isPast: true, isUrgent: false };
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (days > 0 || hours > 0) parts.push(`${hours}h`);
  parts.push(`${mins}m`);
  if (days === 0) parts.push(`${secs}s`);
  return { text: parts.join(" "), isPast: false, isUrgent: diffSec < 3600 };
}

export function MerchantGigsPage() {
  const { profile } = useSession();
  const { push } = useToast();
  const merchantId = profile?.id?.startsWith("merch_") ? profile.id : "merch_sri_lakshmi";

  const [gigs, setGigs] = useState<ApiGig[]>([]);
  const [orders, setOrders] = useState<ApiOrder[]>([]);
  const [villages, setVillages] = useState<Array<{ id: string; name: string }>>([]);
  const [routesById, setRoutesById] = useState<Record<string, Record<string, unknown>>>({});
  const [merchantVillageId, setMerchantVillageId] = useState<string>(profile?.villageId || "");
  const [homeDelivery, setHomeDelivery] = useState(true);
  const [deliveryFee, setDeliveryFee] = useState("20");
  const [savingSettings, setSavingSettings] = useState(false);
  const [upcomingGigs, setUpcomingGigs] = useState<Array<Record<string, unknown>>>([]);
  const [statusFilter, setStatusFilter] = useState<"all" | "scheduled" | "running">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [hasOrdersOnly, setHasOrdersOnly] = useState(false);
  const [dateFilter, setDateFilter] = useState("");
  const [activeStopsGig, setActiveStopsGig] = useState<(ApiGig & Record<string, unknown>) | null>(null);
  const [activeOrder, setActiveOrder] = useState<ApiOrder | null>(null);
  const [handoverOtp, setHandoverOtp] = useState("");
  const [handoverBusy, setHandoverBusy] = useState(false);
  const [handoverError, setHandoverError] = useState<FormattedError | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const [activePamphlet, setActivePamphlet] = useState<{
    gigId: string;
    status: "scheduled" | "running";
    items: Array<Record<string, unknown>>;
  } | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [gigsRows, ordersRows, uRes, upRes, villagesRows, routesRows] = await Promise.all([
        fetchCollectionWithFallback<ApiGig>(Col.Gigs, [], async () => (await rustApi.listGigs()).gigs || [], 50),
        fetchCollectionWithFallback<ApiOrder>(Col.Orders, [], async () => (await rustApi.listOrders()).orders || [], 100),
        rustApi.getUser(merchantId).catch(() => ({ user: null as Record<string, unknown> | null })),
        rustApi.listMerchantUpcomingGigs().catch(() => ({ gigs: [] as Array<Record<string, unknown>> })),
        fetchCollectionWithFallback<Record<string, unknown>>(
          Col.Villages,
          [],
          async () => (await rustApi.getHierarchy()).villages || [],
          150,
        ).catch(() => []),
        fetchCollectionWithFallback<Record<string, unknown>>(
          Col.Routes,
          [],
          async () => (await rustApi.listRoutes()).routes || [],
          100,
        ).catch(() => []),
      ]);
      setGigs(gigsRows);
      setUpcomingGigs(upRes.gigs || []);
      setOrders(ordersRows);
      setVillages(
        villagesRows
          .map((v) => ({ id: String(v.id || v.villageId || ""), name: String(v.name || "") }))
          .filter((v) => v.id && v.name),
      );
      const nextRoutes: Record<string, Record<string, unknown>> = {};
      for (const r of routesRows || []) {
        for (const key of [r.id, r.routeId, r.route_id]) {
          if (key) nextRoutes[String(key)] = r;
        }
      }
      setRoutesById(nextRoutes);
      if (uRes.user) {
        setHomeDelivery(Boolean(uRes.user.home_delivery_enabled ?? true));
        setDeliveryFee(String(uRes.user.home_delivery_fee ?? 20));
        const v = String(uRes.user.villageId || uRes.user.village_id || profile?.villageId || "");
        if (v) setMerchantVillageId(v);
      } else if (profile?.villageId) {
        setMerchantVillageId(profile.villageId);
      }
    } catch {
      // Fallback safely
    }
  }, [merchantId, profile?.villageId]);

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

  async function handleOrderModalCollectCash(order: ApiOrder) {
    setHandoverBusy(true);
    setHandoverError(null);
    try {
      await rustApi.collectRetailOrderCash(order.order_id, {
        idempotencyKey: crypto.randomUUID(),
        collectedAmount: Number(order.total_amount || 0),
      });
      setOrders((prev) =>
        prev.map((o) => (o.order_id === order.order_id ? { ...o, payment_status: "paid" } : o)),
      );
      setActiveOrder((prev) => (prev?.order_id === order.order_id ? { ...prev, payment_status: "paid" } : prev));
      push(`Cash ${formatMoney(order.total_amount)} collected.`, "success");
    } catch (err) {
      const formatted = formatAppError(err, "Collect cash");
      setHandoverError(formatted);
      push(formatted.message, "error");
    } finally {
      setHandoverBusy(false);
    }
  }

  async function handleOrderModalResendOtp(orderId: string, channel: "sms" | "whatsapp") {
    setHandoverBusy(true);
    setHandoverError(null);
    try {
      await rustApi.resendRetailOrderOtp(orderId, {
        idempotencyKey: crypto.randomUUID(),
        channel,
      });
      push(`Pickup OTP resent to buyer via ${channel.toUpperCase()}.`, "info");
    } catch (err) {
      const formatted = formatAppError(err, "Resend OTP");
      setHandoverError(formatted);
      push(formatted.message, "error");
    } finally {
      setHandoverBusy(false);
    }
  }

  async function handleOrderModalHandover(e: FormEvent) {
    e.preventDefault();
    if (!activeOrder) return;
    const otp = handoverOtp.trim();
    if (!otp) {
      push("Enter the buyer's 6-digit Pickup OTP.", "error");
      return;
    }
    const payStatus = String(activeOrder.payment_status || "").toLowerCase();
    if (payStatus === "unpaid") {
      push("Collect cash before completing handover.", "error");
      return;
    }
    setHandoverBusy(true);
    setHandoverError(null);
    try {
      await rustApi.completeRetailOrderPickup(activeOrder.order_id, {
        idempotencyKey: crypto.randomUUID(),
        otp,
      });
      setOrders((prev) =>
        prev.map((o) => (o.order_id === activeOrder.order_id ? { ...o, status: "completed" } : o)),
      );
      setActiveOrder((prev) =>
        prev?.order_id === activeOrder.order_id ? { ...prev, status: "completed" } : prev,
      );
      setHandoverOtp("");
      push(`Order ${activeOrder.order_id} handed over.`, "success");
    } catch (err) {
      const formatted = formatAppError(err, "Verify OTP & handover");
      setHandoverError(formatted);
      push(formatted.message, "error");
    } finally {
      setHandoverBusy(false);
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

  const villageNameById: Record<string, string> = {};
  for (const v of villages) villageNameById[v.id] = v.name;
  const merchantVillageName = (merchantVillageId && villageNameById[merchantVillageId]) || merchantVillageId || "Your village";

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
        const routeInfo = resolveMerchantGigRouteInfo(gig, routesById, villageNameById);
        const hay = `${gigId} ${String(gig.title || "")} ${routeInfo.routeName} ${routeInfo.stops.map((s) => s.name).join(" ")}`.toLowerCase();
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
          const routeInfo = resolveMerchantGigRouteInfo(gig, routesById, villageNameById);
          const displayRoute = routeInfo.routeName || String(gig.title || "Delivery Route");
          const showDistinctTitle =
            Boolean(gig.title) && String(gig.title).trim().toLowerCase() !== displayRoute.trim().toLowerCase();
          const merchantStop = routeInfo.stops.find(
            (s) =>
              (merchantVillageId && s.id.toLowerCase() === merchantVillageId.toLowerCase()) ||
              (merchantVillageName && s.name.toLowerCase() === merchantVillageName.toLowerCase()),
          );
          const driverName = String(gig.driverName || gig.driver_name || "").trim();
          const vehicleNum = String(gig.vehicleNumber || gig.vehicle_number || "").trim();
          const driverId = String(gig.driverId || gig.driver_id || "").trim();
          const driverLabel =
            driverName && vehicleNum
              ? `${driverName} (${vehicleNum})`
              : driverName || vehicleNum || driverId || "Not assigned yet";

          return (
            <Card key={gigId} className="space-y-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-0.5">
                  <div className="text-xs font-semibold text-[#526058] tabular-nums break-all">
                    Gig: <strong className="text-[#141A16]">{gigId}</strong>
                  </div>
                  <h2 className="text-sm font-bold text-[#141A16]">
                    <span className="font-semibold text-[#526058]">Route: </span>
                    {displayRoute}
                  </h2>
                  {showDistinctTitle && (
                    <div className="text-xs text-[#526058]">
                      Title: <strong className="text-[#141A16]">{String(gig.title)}</strong>
                    </div>
                  )}
                </div>
                <Badge tone={normStatus === "running" ? "info" : "neutral"}>
                  {normStatus}
                </Badge>
              </div>
              <div className="text-xs text-[#526058] space-y-1.5">
                {schedStart && (() => {
                  const cd = formatCountdown(schedStart, nowMs, "Departed");
                  const formatted = schedStart.slice(0, 16).replace("T", " ");
                  return (
                    <div className="tabular-nums">
                      Departure:{" "}
                      {cd.text ? (
                        <>
                          <strong className={cd.isPast ? "text-[#526058]" : cd.isUrgent ? "text-[#D85604]" : "text-[#0A7B71]"}>
                            {cd.text}
                          </strong>{" "}
                          <span className="text-[#526058]">({formatted})</span>
                        </>
                      ) : (
                        <strong className="text-[#141A16]">{formatted}</strong>
                      )}
                    </div>
                  );
                })()}
                {cutoffAt && (() => {
                  const cd = formatCountdown(cutoffAt, nowMs, "Cutoff passed");
                  const formatted = cutoffAt.slice(0, 16).replace("T", " ");
                  return (
                    <div className="tabular-nums">
                      Order Before (Cutoff):{" "}
                      {cd.text ? (
                        <>
                          <strong className={cd.isPast ? "text-[#B42318]" : cd.isUrgent ? "text-[#D85604]" : "text-[#0A7B71]"}>
                            {cd.text}
                          </strong>{" "}
                          <span className="text-[#526058]">({formatted})</span>
                        </>
                      ) : (
                        <strong className="text-[#141A16]">{formatted}</strong>
                      )}
                    </div>
                  );
                })()}
                <div>
                  Driver: <strong className="text-[#141A16]">{driverLabel}</strong>
                </div>
                <div>
                  Tracking: <strong className="text-[#141A16]">Stop #{Number(gig.currentVillageIndex ?? 0) + 1} ({String(gig.currentVillageStatus || "none")})</strong>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[#E2E6E1] bg-[#F7F8F6] px-2.5 py-2 tabular-nums">
                  <div className="min-w-0">
                    <span className="text-[#526058]">Your stop: </span>
                    <strong className="text-[#141A16]">{merchantStop?.name || merchantVillageName}</strong>
                    <span className="mx-1.5 text-[#CBD2C9]" aria-hidden="true">&middot;</span>
                    <span className="text-[#0A7B71] font-semibold">
                      {merchantStop?.arrival || "ETA TBD"}
                    </span>
                  </div>
                  {routeInfo.stops.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveStopsGig(gig)}
                      className="min-h-[44px] shrink-0 rounded-[8px] border border-[#CBD2C9] bg-white px-3 text-xs font-bold text-[#0A7B71] hover:border-[#0A7B71]"
                    >
                      All stops ({routeInfo.stops.length})
                    </button>
                  )}
                </div>
              </div>

              <div className="rounded-[8px] border border-[#E2E6E1] bg-[#F7F8F6] px-3 py-2 text-xs space-y-1.5">
                <div className="font-semibold text-[#141A16]">
                  Linked Orders ({linkedOrders.length})
                </div>
                {linkedOrders.length > 0 && (
                  <div className="max-h-48 overflow-y-auto space-y-1.5">
                    {linkedOrders.map((o) => {
                      const rawO = o as unknown as Record<string, unknown>;
                      const addr = rawO.delivery_address && typeof rawO.delivery_address === "object"
                        ? (rawO.delivery_address as Record<string, unknown>)
                        : undefined;
                      const buyerLabel = String(
                        rawO.buyerName || rawO.buyer_name || addr?.recipientName || o.buyer_id || "",
                      ).trim();
                      return (
                        <button
                          key={o.order_id}
                          type="button"
                          onClick={() => {
                            setHandoverOtp("");
                            setHandoverError(null);
                            setActiveOrder(o);
                          }}
                          className="w-full min-h-[44px] flex items-center justify-between gap-2 rounded-[8px] border border-[#E2E6E1] bg-white px-2.5 py-2 text-left tabular-nums hover:border-[#0A7B71] transition-colors"
                        >
                          <span className="min-w-0 flex flex-col">
                            <span className="font-semibold text-[#0A7B71] truncate">{o.order_id}</span>
                            {buyerLabel && (
                              <span className="text-[11px] text-[#526058] truncate">Buyer: {buyerLabel}</span>
                            )}
                          </span>
                          <span className="text-[#526058] shrink-0">
                            {o.status.replace(/_/g, " ")} &middot; <strong className="text-[#141A16]">{formatMoney(o.total_amount)}</strong>
                          </span>
                        </button>
                      );
                    })}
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

      <Modal
        open={Boolean(activeStopsGig)}
        onClose={() => setActiveStopsGig(null)}
        title={
          activeStopsGig
            ? resolveMerchantGigRouteInfo(activeStopsGig, routesById, villageNameById).routeName ||
              String(activeStopsGig.title || "Route Stops")
            : "Route Stops"
        }
        subtitle={
          activeStopsGig
            ? `${resolveMerchantGigRouteInfo(activeStopsGig, routesById, villageNameById).stops.length} village stop(s)`
            : undefined
        }
      >
        {activeStopsGig && (() => {
          const info = resolveMerchantGigRouteInfo(activeStopsGig, routesById, villageNameById);
          return info.stops.length === 0 ? (
            <p className="text-xs text-[#526058] py-4 text-center">No stops listed for this route.</p>
          ) : (
            <div className="max-h-[60vh] overflow-y-auto divide-y divide-[#E2E6E1] rounded-xl border border-[#E2E6E1]">
              {info.stops.map((stop, idx) => {
                const isYours =
                  (merchantVillageId && stop.id.toLowerCase() === merchantVillageId.toLowerCase()) ||
                  (merchantVillageName && stop.name.toLowerCase() === merchantVillageName.toLowerCase());
                return (
                  <div
                    key={`${stop.id}-${idx}`}
                    className={`flex items-center justify-between gap-3 px-3.5 py-3 text-xs tabular-nums ${
                      isYours ? "bg-[#E6F4F2]" : "bg-white"
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="font-bold text-[#526058] shrink-0">{idx + 1}.</span>
                      <span className="font-semibold text-[#141A16]">{stop.name}</span>
                      {isYours && <Badge tone="accent">Your village</Badge>}
                    </div>
                    <span className={`shrink-0 font-semibold ${isYours ? "text-[#0A7B71]" : "text-[#526058]"}`}>
                      {stop.arrival || "ETA TBD"}
                    </span>
                  </div>
                );
              })}
            </div>
          );
        })()}
        <div className="flex justify-end pt-3">
          <Button type="button" variant="secondary" className="min-h-[44px]" onClick={() => setActiveStopsGig(null)}>
            Close
          </Button>
        </div>
      </Modal>

      <Modal
        open={Boolean(activeOrder)}
        onClose={() => {
          setActiveOrder(null);
          setHandoverOtp("");
          setHandoverError(null);
        }}
        title={activeOrder ? `Order ${activeOrder.order_id}` : "Order Details"}
        subtitle={activeOrder ? `Gig: ${activeOrder.gig_id}` : undefined}
      >
        {activeOrder && (() => {
          const normOrderStatus = String(activeOrder.status || "").toLowerCase();
          const isFinalized = normOrderStatus === "completed" || normOrderStatus === "delivered" || normOrderStatus === "cancelled";
          const isUnpaid = String(activeOrder.payment_status || "").toLowerCase() === "unpaid";
          return (
            <div className="space-y-3 text-xs">
              {handoverError && (
                <ErrorBanner
                  title={handoverError.title}
                  code={handoverError.code}
                  message={handoverError.message}
                  hint={handoverError.hint}
                  onDismiss={() => setHandoverError(null)}
                />
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E6E1] bg-[#F7F8F6] px-3 py-2.5 tabular-nums">
                <div className="space-y-0.5">
                  <div className="text-[#526058]">
                    Buyer: <strong className="text-[#141A16]">
                      {(() => {
                        const rawO = activeOrder as unknown as Record<string, unknown>;
                        const addr = rawO.delivery_address && typeof rawO.delivery_address === "object"
                          ? (rawO.delivery_address as Record<string, unknown>)
                          : undefined;
                        return String(
                          rawO.buyerName || rawO.buyer_name || addr?.recipientName || activeOrder.buyer_id || "Unknown buyer",
                        ).trim();
                      })()}
                    </strong>
                  </div>
                  <div className="text-[#526058]">Status: <strong className="text-[#141A16] capitalize">{activeOrder.status.replace(/_/g, " ")}</strong></div>
                  <div className="text-[#526058]">
                    Payment: <strong className="text-[#141A16]">{activeOrder.payment_type || "cash"}</strong> ({activeOrder.payment_status || "pending"})
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[#526058]">Total</div>
                  <div className="text-sm font-bold text-[#141A16]">{formatMoney(activeOrder.total_amount)}</div>
                </div>
              </div>

              {(activeOrder.items || []).length > 0 && (
                <div className="divide-y divide-[#E2E6E1] rounded-xl border border-[#E2E6E1]">
                  {(activeOrder.items || []).map((it, idx) => (
                    <div key={`${it.skuId}-${idx}`} className="flex items-center justify-between gap-2 px-3 py-2 tabular-nums">
                      <span className="font-semibold text-[#141A16]">{it.name || it.skuId}</span>
                      <span className="text-[#526058] shrink-0">
                        {it.qty} &times; {formatMoney(it.unitPrice ?? 0)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {!isFinalized ? (
                <form onSubmit={handleOrderModalHandover} className="space-y-2.5 rounded-xl border border-[#BAE0DB] bg-[#F2FAF9] p-3">
                  <div className="flex items-center gap-1.5 font-bold text-[#141A16]">
                    <Key size={15} className="text-[#0A7B71]" />
                    Pickup OTP &amp; Handover
                  </div>
                  {isUnpaid && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#F59E0B] bg-[#FFFBEB] px-2.5 py-2 text-[#92400E]">
                      <span className="font-semibold">Unpaid — collect cash first</span>
                      <Button
                        type="button"
                        size="sm"
                        className="min-h-[44px]"
                        loading={handoverBusy}
                        onClick={() => void handleOrderModalCollectCash(activeOrder)}
                      >
                        Collect Cash ({formatMoney(activeOrder.total_amount)})
                      </Button>
                    </div>
                  )}
                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="flex-1 min-w-0">
                      <Input
                        label="Buyer Pickup OTP"
                        inputMode="numeric"
                        maxLength={6}
                        placeholder="Enter 6-digit OTP"
                        value={handoverOtp}
                        onChange={(e) => setHandoverOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      />
                    </div>
                    <Button
                      type="submit"
                      loading={handoverBusy}
                      disabled={isUnpaid || handoverOtp.trim().length < 4}
                      className="min-h-[44px] sm:self-end shrink-0"
                    >
                      <CheckCircle size={15} />
                      Verify &amp; Hand Over
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="min-h-[44px]"
                      disabled={handoverBusy}
                      onClick={() => void handleOrderModalResendOtp(activeOrder.order_id, "sms")}
                    >
                      Resend OTP (SMS)
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="min-h-[44px]"
                      disabled={handoverBusy}
                      onClick={() => void handleOrderModalResendOtp(activeOrder.order_id, "whatsapp")}
                    >
                      Resend OTP (WhatsApp)
                    </Button>
                  </div>
                </form>
              ) : (
                <div className="flex items-center gap-2 rounded-xl border border-[#E2E6E1] bg-[#F7F8F6] px-3 py-2.5 font-semibold text-[#0A7B71]">
                  <CheckCircle size={16} />
                  Order is {activeOrder.status.replace(/_/g, " ")} — no OTP handover needed.
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
                <Link
                  to="/pickups"
                  onClick={() => setActiveOrder(null)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-[#CBD2C9] bg-white px-3 text-xs font-bold text-[#141A16] hover:border-[#0A7B71]"
                >
                  <Package size={15} />
                  All Pickups
                </Link>
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-[44px]"
                  onClick={() => {
                    setActiveOrder(null);
                    setHandoverOtp("");
                    setHandoverError(null);
                  }}
                >
                  Close
                </Button>
              </div>
            </div>
          );
        })()}
      </Modal>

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
            <Link
              to="/wholesale"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-[8px] bg-[#0A7B71] px-4 text-xs font-semibold text-white hover:bg-[#085C54]"
            >
              <ShoppingCart size={15} />
              Place Wholesale Order
            </Link>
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
                        label="Enter 6-digit buyer pickup OTP"
                        inputMode="numeric"
                        maxLength={6}
                        value={codeInput[order.order_id] || ""}
                        error={codeError[order.order_id]}
                        onChange={(e) => setCodeInput((p) => ({ ...p, [order.order_id]: e.target.value }))}
                        placeholder="6-digit code"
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
      push(
        res.handoverOtp
          ? `Bulk order ${res.merchantOrderId} placed! Receipt OTP: ${res.handoverOtp}`
          : `Bulk order ${res.merchantOrderId} placed!`,
        "success",
      );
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
                    {String(mo.payment_mode).toUpperCase()} · Total {formatMoney(Number(mo.total_amount))}
                  </div>
                </div>
                {st !== "DELIVERED" && st !== "CANCELLED" && (
                  <form onSubmit={(e) => void confirmReceipt(mo, e)} className="flex items-center gap-2">
                    <Input
                      placeholder="6-digit OTP"
                      inputMode="numeric"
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
    const amount = Number(repayAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      push("Enter a repayment amount greater than ₹0.", "error");
      return;
    }
    try {
      await rustApi.repayCredit({
        merchantId,
        supplierId: "sup_ongole_01",
        amount,
        repaymentChannel: repayChannel,
        notes: `Repayment via ${repayChannel}`,
      });
      await loadAll();
      push(`Repayment of ${formatMoney(amount)} confirmed & credit headroom restored!`, "success");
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
    const code = (otpConfirm[id] || "").trim();
    if (!/^[0-9]{6}$/.test(code)) {
      push("Enter the 6-digit OTP presented verbally by the counterparty.", "error");
      return;
    }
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
            <Input label="Amount (₹)" type="number" min={1} step="any" required value={repayAmount} onChange={(e) => setRepayAmount(e.target.value)} />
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
                    {id} &middot; Gig {String(item.gig_id)} &middot; Ask counterparty for 6-digit OTP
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
                        placeholder="6-digit OTP"
                        inputMode="numeric"
                        maxLength={6}
                        value={otpConfirm[id] ?? ""}
                        onChange={(e) => setOtpConfirm((p) => ({ ...p, [id]: e.target.value }))}
                        className="w-28"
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
