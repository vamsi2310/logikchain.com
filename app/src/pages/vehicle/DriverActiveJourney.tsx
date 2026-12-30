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
import { api } from "@/api/client";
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
  const [showProblemForm, setShowProblemForm] = useState<boolean>(false);
  const [problemType, setProblemType] = useState<string>("vehicle_breakdown");
  const [problemReason, setProblemReason] = useState<string>("");
  const [suspendOnProblem, setSuspendOnProblem] = useState<boolean>(true);
  const [problemError, setProblemError] = useState<string | null>(null);
  const [submittingProblem, setSubmittingProblem] = useState<boolean>(false);
  const [routeMetrics, setRouteMetrics] = useState<{ distanceText: string; durationText: string } | null>(null);
  const reportedArrivalRef = useRef<Set<string>>(new Set());
  const geofenceStageRef = useRef<Map<string, "arriving" | "reached" | "left">>(new Map());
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
    if (!isOnline) return;

    const villageId = activeStop.villageId;
    const stage = geofenceStageRef.current.get(villageId);

    if (arrived && !reportedArrivalRef.current.has(villageId)) {
      reportedArrivalRef.current.add(villageId);
      const sendEvent = async (event: "arriving" | "reached") => {
        await api.post(`/v1/gigs/${encodeURIComponent(gig.id)}/geofence-event`, {
          villageId,
          event,
          driverLocation,
          idempotencyKey: crypto.randomUUID(),
        });
        geofenceStageRef.current.set(villageId, event);
      };

      void (async () => {
        try {
          if (!stage) {
            await sendEvent("arriving");
          }
          if (geofenceStageRef.current.get(villageId) === "arriving") {
            await sendEvent("reached");
          }
        } catch (err) {
          push(formatAppError(err, "Geofence update").message, "error");
        }
      })();
    } else if (!arrived && stage === "reached") {
      geofenceStageRef.current.set(villageId, "left");
      void api
        .post(`/v1/gigs/${encodeURIComponent(gig.id)}/geofence-event`, {
          villageId,
          event: "left",
          driverLocation,
          idempotencyKey: crypto.randomUUID(),
        })
        .catch((err) => {
          geofenceStageRef.current.set(villageId, "reached");
          push(formatAppError(err, "Geofence departure update").message, "error");
        });
    }
  }, [driverLocation, activeStop, gig.id, gig.status, isOnline, push]);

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

  async function handleReportProblemSubmit(e: React.FormEvent) {
    e.preventDefault();
    setProblemError(null);
    const trimmed = problemReason.trim();
    if (!trimmed) {
      setProblemError("Please describe the breakdown or problem before submitting.");
      return;
    }
    if (!isOnline) {
      setProblemError("Active internet connection is required to report a problem.");
      return;
    }
    setSubmittingProblem(true);
    try {
      await rustApi.reportGigProblem(gig.id, {
        problemType,
        description: trimmed,
        reason: trimmed,
        suspendGig: suspendOnProblem,
        driverLocation: driverLocation ?? undefined,
        idempotencyKey: crypto.randomUUID(),
      });
      if (suspendOnProblem) {
        onGigUpdated({
          ...gig,
          status: "suspended",
          suspensionReason: trimmed,
          suspendedByRole: "vehicle",
        });
      }
      setShowProblemForm(false);
      setProblemReason("");
      push(
        suspendOnProblem
          ? "Problem reported and gig suspended. Supplier and Support have been notified."
          : "Problem reported. Supplier and Support have been notified.",
        "success",
      );
    } catch (err) {
      const msg = formatAppError(err, "Report problem").message;
      setProblemError(msg);
      push(msg, "error");
    } finally {
      setSubmittingProblem(false);
    }
  }

  const activeVillagePending = useMemo(
    () =>
      activeStop
        ? orders.filter((o) => o.villageId === activeStop.villageId && o.deliveryStatus === "pending").length
        : 0,
    [orders, activeStop],
  );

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
            <Button
              type="button"
              variant="danger"
              size="sm"
              className="min-h-[44px]"
              disabled={!isOnline || gig.status === "completed"}
              onClick={() => {
                setProblemError(null);
                setShowProblemForm((v) => !v);
              }}
            >
              <WarningCircle size={15} />
              Report Problem
            </Button>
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

      {/* Inline Breakdown / Problem Report Modal */}
      {showProblemForm && (
        <Card className="p-4 space-y-3 border-[#F4C7C3] bg-[#FDF2F2]">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#B3261E] flex items-center gap-1.5">
                <WarningCircle size={16} />
                Report Breakdown / Journey Problem
              </h3>
              <p className="text-xs text-[#7A271A]">
                Notifies your Supplier and Support team immediately. A reason is required.
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="min-h-[44px]"
              onClick={() => {
                setProblemError(null);
                setShowProblemForm(false);
              }}
            >
              Close
            </Button>
          </div>
          {problemError && (
            <div
              role="alert"
              className="rounded-lg border border-[#F4C7C3] bg-white px-3 py-2 text-xs font-medium text-[#B3261E]"
            >
              {problemError}
            </div>
          )}
          <form onSubmit={(e) => void handleReportProblemSubmit(e)} className="space-y-3 text-xs">
            <div className="space-y-1">
              <label htmlFor="driver-problem-type" className="block font-semibold text-[#1D2B24]">
                Problem Type
              </label>
              <select
                id="driver-problem-type"
                value={problemType}
                onChange={(e) => setProblemType(e.target.value)}
                className="min-h-[44px] w-full sm:w-72 rounded-md border border-[#E0B8B4] bg-white px-3 py-2 text-xs text-[#1D2B24]"
              >
                <option value="vehicle_breakdown">Vehicle Breakdown</option>
                <option value="traffic_delay">Traffic / Route Delay</option>
                <option value="road_blocked">Road Blocked / Weather</option>
                <option value="cargo_damage">Cargo / Item Issue</option>
                <option value="medical_emergency">Medical Emergency</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="driver-problem-reason" className="block font-semibold text-[#1D2B24]">
                Reason / Description *
              </label>
              <textarea
                id="driver-problem-reason"
                required
                rows={3}
                value={problemReason}
                onChange={(e) => setProblemReason(e.target.value)}
                placeholder="Describe what happened, your approximate location, and whether backup is needed..."
                className="w-full rounded-md border border-[#E0B8B4] bg-white px-3 py-2 text-xs text-[#1D2B24]"
              />
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-[#1D2B24] cursor-pointer min-h-[44px]">
              <input
                type="checkbox"
                checked={suspendOnProblem}
                onChange={(e) => setSuspendOnProblem(e.target.checked)}
                className="h-4 w-4 accent-[#B3261E]"
              />
              <span>Pause / suspend this gig until resolved</span>
            </label>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="min-h-[44px]"
                onClick={() => {
                  setProblemError(null);
                  setShowProblemForm(false);
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="danger"
                size="sm"
                className="min-h-[44px]"
                loading={submittingProblem}
                disabled={!isOnline || !problemReason.trim()}
              >
                Submit Report
              </Button>
            </div>
          </form>
        </Card>
      )}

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
