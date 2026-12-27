import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle,
  FlagCheckered,
  ListChecks,
  MapPin,
  NavigationArrow,
  SkipForward,
  WarningCircle,
  WifiSlash,
} from "@phosphor-icons/react";
import { rustApi } from "@/api/microservices";
import { formatAppError } from "@/api/errors";
import { useToast } from "@/state/toast";
import type { DriverGig, DriverOrder, VillageStop } from "@/types/driver";
import { hasArrivedAtVillage, type LatLng } from "@/utils/geofence";
import { Badge, Button, Card } from "@/ui/primitives";
import { DriverMapView } from "./DriverMapView";
import { DriverVillageOrders } from "./DriverVillageOrders";

interface DriverActiveJourneyProps {
  gig: DriverGig;
  orders: DriverOrder[];
  onGigUpdated: (gig: DriverGig) => void;
  onOrdersUpdated: (orders: DriverOrder[]) => void;
  onExit: () => void;
}

export function DriverActiveJourney({
  gig,
  orders,
  onGigUpdated,
  onOrdersUpdated,
  onExit,
}: DriverActiveJourneyProps) {
  const { push } = useToast();
  const [isOnline, setIsOnline] = useState<boolean>(typeof navigator !== "undefined" ? navigator.onLine : true);
  const [driverLocation, setDriverLocation] = useState<LatLng | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [arrivedBanner, setArrivedBanner] = useState<boolean>(false);
  const [showTimeline, setShowTimeline] = useState<boolean>(false);
  const [busyAction, setBusyAction] = useState<boolean>(false);
  const [routeMetrics, setRouteMetrics] = useState<{ distanceText: string; durationText: string } | null>(null);
  const reportedArrivalRef = useRef<Set<string>>(new Set());
  const latestLocationRef = useRef<{ lat: number; lng: number; accuracyMeters?: number; heading?: number } | null>(null);

  const stops = gig.stops || [];
  const activeIdx = Math.min(Math.max(gig.activeVillageIndex ?? 0, 0), Math.max(stops.length - 1, 0));
  const activeStop: VillageStop | undefined = stops[activeIdx];
  const allStopsDone = stops.length > 0 && stops.every((s) => s.status === "completed" || s.status === "skipped");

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

  // Live GPS watch for dynamic map & point-in-polygon arrival detection
  useEffect(() => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setGpsError("GPS is not supported on this device.");
      return;
    }
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setGpsError(null);
        const loc = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        latestLocationRef.current = {
          ...loc,
          accuracyMeters: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : undefined,
          heading: pos.coords.heading !== null && Number.isFinite(pos.coords.heading) ? pos.coords.heading : undefined,
        };
        setDriverLocation(loc);
      },
      (err) => {
        setGpsError(err.message || "Location permission denied. Manual stop controls remain available.");
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, []);

  // Point-in-polygon arrival check against active target village
  useEffect(() => {
    if (!driverLocation || !activeStop || gig.status !== "in_transit") return;
    const arrived = hasArrivedAtVillage(driverLocation, activeStop.location, activeStop.geofencePolygon);
    setArrivedBanner(arrived);
    if (arrived && !reportedArrivalRef.current.has(activeStop.villageId) && isOnline) {
      reportedArrivalRef.current.add(activeStop.villageId);
      void rustApi
        .postGeofenceEvent(gig.id, {
          villageId: activeStop.villageId,
          eventType: "enter",
          driverLocation,
          idempotencyKey: crypto.randomUUID(),
        })
        .catch(() => {});
    }
  }, [driverLocation, activeStop, gig.id, gig.status, isOnline]);

  // Continuous periodic GPS location tracking during active in_transit gigs
  // (best-effort background updates where the browser permits; stops on completed/suspended)
  useEffect(() => {
    if (gig.status !== "in_transit" || !isOnline) return;
    const sendPing = () => {
      const sample = latestLocationRef.current;
      if (!sample) return;
      void rustApi
        .postGigLocation(gig.id, {
          lat: sample.lat,
          lng: sample.lng,
          accuracyMeters: sample.accuracyMeters,
          heading: sample.heading,
          recordedAt: new Date().toISOString(),
        })
        .catch(() => {});
    };
    sendPing();
    const intervalId = window.setInterval(sendPing, 15_000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") sendPing();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [gig.id, gig.status, isOnline]);

  const advanceStop = useCallback(
    async (action: "complete" | "skip" | "select_target", targetIdx?: number, villageIdOverride?: string) => {
      if (!activeStop) return;
      if (!isOnline) {
        push("Active internet connection is required to update stop progress.", "error");
        return;
      }
      setBusyAction(true);
      try {
        const nextIdx =
          targetIdx !== undefined
            ? targetIdx
            : Math.min(activeIdx + 1, Math.max(stops.length - 1, 0));
        await rustApi.patchStopProgress(gig.id, {
          villageId: villageIdOverride || activeStop.villageId,
          action,
          activeVillageIndex: nextIdx,
          driverLocation: driverLocation ?? undefined,
          idempotencyKey: crypto.randomUUID(),
        });
        const nextStops = stops.map((s, idx) => {
          if (action === "select_target") return s;
          if (idx === activeIdx) {
            return {
              ...s,
              status: action === "skip" ? ("skipped" as const) : ("completed" as const),
              completedAt: new Date().toISOString(),
            };
          }
          return s;
        });
        onGigUpdated({ ...gig, stops: nextStops, activeVillageIndex: nextIdx });
        setArrivedBanner(false);
        if (action === "select_target") {
          setShowTimeline(false);
          push(`Switched navigation target to ${stops[nextIdx]?.villageName}.`, "info");
        }
      } catch (err) {
        push(formatAppError(err, "Update stop progress").message, "error");
      } finally {
        setBusyAction(false);
      }
    },
    [activeStop, activeIdx, driverLocation, gig, isOnline, onGigUpdated, push, stops],
  );

  async function handleCompleteJourney() {
    if (!isOnline) {
      push("Active internet connection is required to complete the journey.", "error");
      return;
    }
    const pendingTotal = orders.filter((o) => o.deliveryStatus === "pending").length;
    if (pendingTotal > 0) {
      push(
        `Cannot complete journey: ${pendingTotal} order(s) are still pending. Deliver or mark them Failed/Undelivered first.`,
        "error",
      );
      return;
    }
    setBusyAction(true);
    try {
      await rustApi.postGigAction(gig.id, {
        action: "complete",
        idempotencyKey: crypto.randomUUID(),
        pendingOrdersCount: pendingTotal,
      });
      onGigUpdated({ ...gig, status: "completed", completedAt: new Date().toISOString() });
      push("Journey completed! Proceeding to gig summary.", "success");
      onExit();
    } catch (err) {
      push(formatAppError(err, "Complete journey").message, "error");
    } finally {
      setBusyAction(false);
    }
  }

  function applyVillageOrdersUpdate(nextOrders: DriverOrder[]) {
    onOrdersUpdated(nextOrders);
    if (!activeStop) return;
    const remaining = nextOrders.filter(
      (o) => o.villageId === activeStop.villageId && o.deliveryStatus === "pending",
    ).length;
    const nextStops = stops.map((s, idx) =>
      idx === activeIdx ? { ...s, pendingOrders: remaining } : s,
    );
    onGigUpdated({ ...gig, stops: nextStops });
    if (remaining === 0 && activeIdx < stops.length - 1) {
      void advanceStop("complete");
    }
  }

  function handleOrdersSubmitted(submittedIds: string[]) {
    const nextOrders = orders.map((o) =>
      submittedIds.includes(o.id) ? { ...o, deliveryStatus: "submitted" as const } : o,
    );
    applyVillageOrdersUpdate(nextOrders);
  }

  function handleOrdersDispositioned(
    orderIds: string[],
    reasonCode: NonNullable<DriverOrder["undeliveredReasonCode"]>,
    reasonText?: string,
  ) {
    const nextOrders = orders.map((o) =>
      orderIds.includes(o.id)
        ? {
            ...o,
            deliveryStatus: "failed_undelivered" as const,
            undeliveredReasonCode: reasonCode,
            undeliveredReasonText: reasonText,
          }
        : o,
    );
    applyVillageOrdersUpdate(nextOrders);
  }

  if (!activeStop) {
    return (
      <Card className="p-4 space-y-3">
        <p className="text-sm text-[#526058]">This gig has no village stops configured.</p>
        <Button type="button" variant="secondary" onClick={onExit}>
          Back to Gigs
        </Button>
      </Card>
    );
  }

  const activeVillagePending = useMemo(
    () => orders.filter((o) => o.villageId === activeStop.villageId && o.deliveryStatus === "pending").length,
    [orders, activeStop.villageId],
  );

  return (
    <div className="space-y-4">
      {!isOnline && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[#FCD9BD] bg-[#FFF6EE] px-4 py-2.5 text-xs text-[#D85604]">
          <div className="flex items-center gap-2 font-semibold">
            <WifiSlash size={16} />
            <span>Offline Mode: Viewing cached route &amp; order details. Connection required to submit updates.</span>
          </div>
        </div>
      )}

      {gpsError && (
        <div className="flex items-center gap-2 rounded-xl border border-[#FCD9BD] bg-[#FFF6EE] px-4 py-2.5 text-xs text-[#D85604]">
          <WarningCircle size={16} />
          <span>{gpsError}</span>
        </div>
      )}

      {gig.status === "suspended" && (
        <div className="flex items-center gap-2 rounded-xl border border-[#F4C7C3] bg-[#FDF2F2] px-4 py-3 text-xs text-[#B3261E]">
          <WarningCircle size={16} />
          <span>
            Gig suspended: {gig.suspensionReason || "Contact Support or Supplier."} Navigation halted.
          </span>
        </div>
      )}

      {/* Dynamic Next-Village Header Card */}
      <Card className="p-4 space-y-3 border-[#B7D8C9] bg-[#F4FAF7]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Badge tone="accent">
                Next Village · Stop {activeIdx + 1} of {stops.length}
              </Badge>
              {arrivedBanner && <Badge tone="accent">Arrived at {activeStop.villageName}</Badge>}
            </div>
            <h2 className="text-lg font-bold text-[#1D2B24] flex items-center gap-2">
              <MapPin size={20} className="text-[#1E6F4E]" />
              {activeStop.villageName}
            </h2>
            <p className="text-xs text-[#526058]">
              {activeVillagePending} pending order(s) at this stop
              {routeMetrics ? ` · ${routeMetrics.distanceText} (${routeMetrics.durationText})` : ""}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setShowTimeline((v) => !v)}>
              <ListChecks size={15} />
              {showTimeline ? "Hide Timeline" : "Route Timeline"}
            </Button>
            {activeStop.totalOrders === 0 && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!isOnline || busyAction || gig.status !== "in_transit"}
                onClick={() => void advanceStop("skip")}
              >
                <SkipForward size={15} />
                Skip Empty Stop
              </Button>
            )}
            {activeIdx < stops.length - 1 ? (
              <Button
                type="button"
                size="sm"
                disabled={!isOnline || busyAction || gig.status !== "in_transit"}
                onClick={() => void advanceStop("complete")}
              >
                <NavigationArrow size={15} />
                Next Village
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                disabled={!isOnline || busyAction || gig.status !== "in_transit"}
                onClick={() => void handleCompleteJourney()}
              >
                <FlagCheckered size={15} />
                {allStopsDone ? "Finish Journey" : "Complete Final Stop"}
              </Button>
            )}
          </div>
        </div>
      </Card>

      {/* Route Timeline Drawer */}
      {showTimeline && (
        <Card className="p-4 space-y-2">
          <div className="text-xs font-bold uppercase tracking-wide text-[#526058]">
            Multi-Village Route Sequence (Tap any pending stop to override target)
          </div>
          <div className="divide-y divide-[#E7EDE9]">
            {stops.map((stop, idx) => {
              const isCurrent = idx === activeIdx;
              return (
                <div key={stop.villageId} className="flex items-center justify-between gap-2 py-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-[#526058]">{idx + 1}.</span>
                    <span className="font-semibold text-[#1D2B24]">{stop.villageName}</span>
                    {isCurrent && <Badge tone="accent">Current/Next</Badge>}
                    {stop.status === "completed" && (
                      <Badge tone="accent">
                        <CheckCircle size={12} /> Completed
                      </Badge>
                    )}
                    {stop.status === "skipped" && <Badge tone="neutral">Skipped</Badge>}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[#526058] tabular-nums">{stop.pendingOrders} pending</span>
                    {!isCurrent && stop.status === "pending" && gig.status === "in_transit" && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={!isOnline || busyAction}
                        onClick={() => void advanceStop("select_target", idx, stop.villageId)}
                      >
                        Set Target
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* Embedded In-App Google Maps View */}
      <DriverMapView
        driverLocation={driverLocation}
        stops={stops}
        activeStop={activeStop}
        isOnline={isOnline}
        onRouteMetrics={setRouteMetrics}
      />

      {/* Village Orders grouped by Merchant */}
      <DriverVillageOrders
        gigId={gig.id}
        villageId={activeStop.villageId}
        villageName={activeStop.villageName}
        orders={orders}
        isOnline={isOnline}
        canSubmit={gig.status === "in_transit"}
        onSubmitted={handleOrdersSubmitted}
        onDispositioned={handleOrdersDispositioned}
      />
    </div>
  );
}
