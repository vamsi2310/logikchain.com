import { useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CalendarBlank,
  CheckCircle,
  ClipboardText,
  Eye,
  MapPinLine,
  Package,
  PencilSimple,
  Truck,
  UserCheck,
  WarningCircle,
} from "@phosphor-icons/react";
import { Badge, Button, Input, Select } from "@/ui/primitives";
import { formatMoney } from "@/format";
import { PamphletPreviewModal, type PamphletPreviewItem } from "@/shared/PamphletPreviewModal";
import {
  extractRouteStops,
  formatShortDt,
  type GigEstimate,
} from "./GigDepartureComposer";

interface GigScheduleWizardProps {
  gigIdInput: string;
  setGigIdInput: (v: string) => void;
  targetDate: string;
  setTargetDate: (v: string) => void;
  orderCutoffAt: string;
  setOrderCutoffAt: (v: string) => void;
  routeId: string;
  setRouteId: (v: string) => void;
  pamphletId: string;
  setPamphletId: (v: string) => void;
  vehicle: string;
  setVehicle: (v: string) => void;
  driverId: string;
  setDriverId: (v: string) => void;
  routes: Array<Record<string, unknown>>;
  pamphlets: Array<Record<string, unknown>>;
  drivers: Array<Record<string, unknown>>;
  estimate: GigEstimate;
  creating: boolean;
  onSubmitDraftOrCreate: (e: FormEvent) => void;
  onPublishScheduled: () => void;
}

const STEPS = [
  { id: 1, label: "Route & Title" },
  { id: 2, label: "Pamphlet & Load" },
  { id: 3, label: "Timing & Crew" },
  { id: 4, label: "Review" },
] as const;

function toLocalInput(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function GigScheduleWizard({
  gigIdInput,
  setGigIdInput,
  targetDate,
  setTargetDate,
  orderCutoffAt,
  setOrderCutoffAt,
  routeId,
  setRouteId,
  pamphletId,
  setPamphletId,
  vehicle,
  setVehicle,
  driverId,
  setDriverId,
  routes,
  pamphlets,
  drivers,
  estimate,
  creating,
  onSubmitDraftOrCreate,
  onPublishScheduled,
}: GigScheduleWizardProps) {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [previewOpen, setPreviewOpen] = useState(false);

  const selectedRoute = routes.find((r) => String(r.id || r.routeId) === routeId);
  const routeName = String(selectedRoute?.name || routeId || "Not selected");
  const stops = extractRouteStops(selectedRoute);

  const selectedPamphlet = pamphlets.find((p) => String(p.id || p.pamphletId) === pamphletId);
  const pamphletTitle = String(selectedPamphlet?.title || pamphletId || "Not selected");

  const matchedDriver = driverId
    ? drivers.find((d) => String(d.user_id || d.uid || d.id) === driverId)
    : undefined;
  const driverLabel = matchedDriver
    ? String(matchedDriver.display_name || matchedDriver.name || matchedDriver.user_id)
    : "Unassigned";

  const nowMs = Date.now();
  const startMs = targetDate ? new Date(targetDate).getTime() : NaN;
  const cutoffMs = orderCutoffAt ? new Date(orderCutoffAt).getTime() : NaN;
  const leadHours = Number.isFinite(startMs) ? (startMs - nowMs) / 3600_000 : 0;
  const meets24h = Number.isFinite(startMs) && leadHours >= 24;
  const validCutoff = Number.isFinite(cutoffMs) && Number.isFinite(startMs) && cutoffMs < startMs;

  function applyDefaultTiming() {
    const dep = Date.now() + 25 * 3600_000;
    const cut = dep - 4 * 3600_000;
    setTargetDate(toLocalInput(dep));
    setOrderCutoffAt(toLocalInput(cut));
  }

  function suggestTitle() {
    if (!selectedRoute) return;
    const dateLabel = targetDate
      ? new Date(targetDate).toLocaleDateString(undefined, { month: "short", day: "numeric" })
      : new Date(Date.now() + 25 * 3600_000).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    setGigIdInput(`${String(selectedRoute.name || "Run")} · ${dateLabel}`);
  }

  const canProceed =
    step === 1 ? Boolean(routeId) : step === 2 ? Boolean(pamphletId) : true;

  const previewItems: PamphletPreviewItem[] = estimate.items.map((it, idx) => ({
    skuId: String(it.skuId || it.id || idx),
    name: String(it.name || it.skuCode || it.skuId || "Item"),
    unit: it.unit ? String(it.unit) : undefined,
    allocatedQty: Number(it.allocatedQty ?? it.qty ?? 0),
    orderedQty: Number(it.orderedQty ?? 0),
    unitPriceInr: Number(it.unitPriceInr ?? it.priceInr ?? 0),
    mrpInr: it.mrpInr ? Number(it.mrpInr) : undefined,
  }));

  return (
    <div className="space-y-4">
      {/* Stepper */}
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        {STEPS.map((s, idx) => {
          const isCurrent = step === s.id;
          const isDone = step > s.id;
          return (
            <div key={s.id} className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  if (s.id < step || (s.id === 2 && routeId) || (s.id >= 3 && routeId && pamphletId)) {
                    setStep(s.id);
                  }
                }}
                className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-3 py-1 font-semibold transition-colors cursor-pointer ${
                  isCurrent
                    ? "bg-[#10182C] text-white"
                    : isDone
                      ? "bg-[#E6F4F1] text-[#0A7B71] border border-[#0A7B71]/30"
                      : "bg-white border border-[#E2E6E1] text-[#526058]"
                }`}
              >
                <span className="opacity-75">{isDone ? "✓" : s.id}</span>
                <span>{s.label}</span>
              </button>
              {idx < STEPS.length - 1 && <span className="text-[#CBD5CE]">&mdash;</span>}
            </div>
          );
        })}
      </div>

      <form id="gig-wizard-form" onSubmit={onSubmitDraftOrCreate} className="space-y-4">
        {/* Step 1: Route & Title */}
        {step === 1 && (
          <div className="space-y-4 rounded-xl border border-[#E2E6E1] bg-[#F7F8F6] p-4">
            <div>
              <h3 className="text-sm font-bold text-[#141A16]">Where is this Gig going?</h3>
              <p className="text-xs text-[#526058]">Pick a Route and optionally give this Gig a friendly title.</p>
            </div>

            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#141A16]">
                <MapPinLine size={14} className="text-[#0A7B71]" />
                <span>Route <span className="text-[#B91C1C]">*</span></span>
              </div>
              <Select value={routeId} onChange={(e) => setRouteId(e.target.value)} required>
                {routes.length > 0 ? (
                  routes.map((r) => (
                    <option key={String(r.id)} value={String(r.id)}>
                      {String(r.name)} ({String(r.length_km || r.lengthKm || 0)} km)
                    </option>
                  ))
                ) : (
                  <option value="">No routes configured</option>
                )}
              </Select>
            </div>

            {stops.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {stops.map((stop, idx) => (
                  <div key={`${stop}-${idx}`} className="flex items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 rounded-full border border-[#E2E6E1] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#141A16]">
                      <span className={`h-1.5 w-1.5 rounded-full ${idx === 0 ? "bg-[#0A7B71]" : "border border-[#0A7B71] bg-white"}`} />
                      {stop}
                    </span>
                    {idx < stops.length - 1 && <span className="text-[#CBD5CE] text-[10px]">&rarr;</span>}
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[#141A16]">
                <span>Gig Title</span>
                {selectedRoute && (
                  <button type="button" onClick={suggestTitle} className="text-[#0A7B71] hover:underline font-medium">
                    Auto-fill from Route
                  </button>
                )}
              </div>
              <Input
                value={gigIdInput}
                onChange={(e) => setGigIdInput(e.target.value)}
                placeholder="e.g., Maddipadu Morning Run"
              />
            </div>
          </div>
        )}

        {/* Step 2: Pamphlet & Load */}
        {step === 2 && (
          <div className="space-y-4 rounded-xl border border-[#E2E6E1] bg-[#F7F8F6] p-4">
            <div>
              <h3 className="text-sm font-bold text-[#141A16]">What are you sending?</h3>
              <p className="text-xs text-[#526058]">Choose a Pamphlet to calculate total weight, value, and required checks.</p>
            </div>

            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#141A16]">
                <ClipboardText size={14} className="text-[#0A7B71]" />
                <span>Pamphlet <span className="text-[#B91C1C]">*</span></span>
              </div>
              <Select value={pamphletId} onChange={(e) => setPamphletId(e.target.value)} required>
                <option value="">Select a pamphlet...</option>
                {pamphlets.map((p) => (
                  <option key={String(p.id || p.pamphletId)} value={String(p.id || p.pamphletId)}>
                    {String(p.title || p.id || p.pamphletId)}
                  </option>
                ))}
              </Select>
            </div>

            {pamphletId && (
              <div className="rounded-xl border border-[#E2E6E1] bg-white p-3.5 space-y-3 text-xs">
                <div className="grid grid-cols-3 gap-2 tabular-nums">
                  <div>
                    <div className="text-[#526058]">Value</div>
                    <div className="font-bold text-[#141A16]">{formatMoney(estimate.valueInr)}</div>
                  </div>
                  <div>
                    <div className="text-[#526058]">Weight</div>
                    <div className="font-bold text-[#141A16]">{estimate.weightKg.toFixed(1)} kg</div>
                  </div>
                  <div>
                    <div className="text-[#526058]">SKUs</div>
                    <div className="font-bold text-[#141A16]">{estimate.items.length}</div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E2E6E1]">
                  <div className="flex flex-wrap gap-1.5">
                    {estimate.requiresTemp && <Badge tone="warning">Temp Check Needed</Badge>}
                    {estimate.requiresFragile && <Badge tone="warning">Fragile Check Needed</Badge>}
                    {!estimate.requiresTemp && !estimate.requiresFragile && <Badge tone="neutral">Standard Load</Badge>}
                  </div>
                  <Button type="button" size="sm" variant="secondary" onClick={() => setPreviewOpen(true)}>
                    <Eye size={14} />
                    Preview
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Step 3: Timing & Crew */}
        {step === 3 && (
          <div className="space-y-4 rounded-xl border border-[#E2E6E1] bg-[#F7F8F6] p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[#141A16]">When does it leave &amp; who drives?</h3>
                <p className="text-xs text-[#526058]">Scheduled Gigs must depart at least 24h from now. Driver &amp; Vehicle can be added later.</p>
              </div>
              <Button type="button" size="sm" variant="secondary" onClick={applyDefaultTiming}>
                <CalendarBlank size={14} />
                Set +25h Default
              </Button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-[#141A16]">
                  Departure <span className="text-[#B91C1C]">*</span>
                </label>
                <Input
                  type="datetime-local"
                  value={targetDate}
                  onChange={(e) => {
                    const nextDep = e.target.value;
                    setTargetDate(nextDep);
                    if (nextDep && !orderCutoffAt) {
                      const depMs = new Date(nextDep).getTime();
                      if (Number.isFinite(depMs)) setOrderCutoffAt(toLocalInput(depMs - 4 * 3600_000));
                    }
                  }}
                />
                {targetDate && (
                  <p className={`text-[11px] ${meets24h ? "text-[#0A7B71]" : "text-[#92400E]"}`}>
                    {meets24h ? `${leadHours.toFixed(0)}h lead time — ready to publish` : "Less than 24h — save as Draft or move later"}
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-[#141A16]">
                  Order Cutoff <span className="text-[#B91C1C]">*</span>
                </label>
                <Input
                  type="datetime-local"
                  value={orderCutoffAt}
                  onChange={(e) => setOrderCutoffAt(e.target.value)}
                />
                {orderCutoffAt && targetDate && !validCutoff && (
                  <p className="text-[11px] text-[#B91C1C]">Cutoff must be strictly before Departure.</p>
                )}
              </div>

              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#141A16]">
                  <UserCheck size={14} className="text-[#0A7B71]" />
                  <span>Driver</span>
                </div>
                <Select value={driverId} onChange={(e) => setDriverId(e.target.value)}>
                  <option value="">Assign later</option>
                  {drivers.map((d) => {
                    const id = String(d.user_id || d.uid || d.id || "");
                    const label = String(d.display_name || d.name || id);
                    return (
                      <option key={id} value={id}>
                        {label} ({String(d.status || "approved")})
                      </option>
                    );
                  })}
                </Select>
              </div>

              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#141A16]">
                  <Truck size={14} className="text-[#0A7B71]" />
                  <span>Vehicle</span>
                </div>
                <Input
                  value={vehicle}
                  onChange={(e) => setVehicle(e.target.value)}
                  placeholder="AP 27 Z 4821"
                />
              </div>
            </div>
          </div>
        )}

        {/* Step 4: Review & Publish */}
        {step === 4 && (
          <div className="space-y-3 rounded-xl border border-[#E2E6E1] bg-[#F7F8F6] p-4">
            <div>
              <h3 className="text-sm font-bold text-[#141A16]">Review &amp; Publish</h3>
              <p className="text-xs text-[#526058]">Double-check everything before saving or notifying route villages.</p>
            </div>

            <div className="divide-y divide-[#E2E6E1] rounded-xl border border-[#E2E6E1] bg-white text-xs">
              <div className="p-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[#526058]">Route &amp; Title</div>
                  <div className="font-bold text-[#141A16] truncate">
                    {routeName} {gigIdInput.trim() ? `· ${gigIdInput.trim()}` : ""}
                  </div>
                  {stops.length > 0 && <div className="text-[#526058] truncate">{stops.join(" → ")}</div>}
                </div>
                <button type="button" onClick={() => setStep(1)} className="inline-flex items-center gap-1 text-[#0A7B71] font-semibold shrink-0 min-h-[36px]">
                  <PencilSimple size={13} /> Edit
                </button>
              </div>

              <div className="p-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[#526058]">Pamphlet &amp; Load</div>
                  <div className="font-bold text-[#141A16] truncate">{pamphletTitle}</div>
                  <div className="text-[#526058] tabular-nums flex items-center gap-1">
                    <Package size={12} /> {estimate.items.length} SKUs · {estimate.weightKg.toFixed(1)} kg · {formatMoney(estimate.valueInr)}
                  </div>
                </div>
                <button type="button" onClick={() => setStep(2)} className="inline-flex items-center gap-1 text-[#0A7B71] font-semibold shrink-0 min-h-[36px]">
                  <PencilSimple size={13} /> Edit
                </button>
              </div>

              <div className="p-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[#526058]">Timing &amp; Crew</div>
                  <div className="font-bold text-[#141A16]">
                    Departs {formatShortDt(targetDate)} · Cutoff {formatShortDt(orderCutoffAt)}
                  </div>
                  <div className="text-[#526058]">
                    Driver: {driverLabel}{vehicle.trim() ? ` · Vehicle: ${vehicle.trim().toUpperCase()}` : ""}
                  </div>
                </div>
                <button type="button" onClick={() => setStep(3)} className="inline-flex items-center gap-1 text-[#0A7B71] font-semibold shrink-0 min-h-[36px]">
                  <PencilSimple size={13} /> Edit
                </button>
              </div>
            </div>

            {(!meets24h || !validCutoff) && (
              <div className="flex items-start gap-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-2.5 text-xs text-[#92400E]">
                <WarningCircle size={16} className="shrink-0 mt-0.5" />
                <span>
                  To <strong>Publish Scheduled Gig</strong>, Departure must be at least 24 hours from now and Order Cutoff must be before Departure. You can still <strong>Save as Draft</strong> now.
                </span>
              </div>
            )}
          </div>
        )}
      </form>

      {/* Wizard Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E2E6E1]">
        <div>
          {step > 1 && (
            <Button
              type="button"
              variant="secondary"
              className="min-h-[44px]"
              onClick={() => setStep((s) => Math.max(1, s - 1) as 1 | 2 | 3 | 4)}
            >
              <ArrowLeft size={15} />
              Back
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {step < 4 ? (
            <Button
              type="button"
              className="min-h-[44px]"
              disabled={!canProceed}
              onClick={() => setStep((s) => Math.min(4, s + 1) as 1 | 2 | 3 | 4)}
            >
              Next
              <ArrowRight size={15} />
            </Button>
          ) : (
            <>
              <Button
                type="submit"
                form="gig-wizard-form"
                variant="secondary"
                className="min-h-[44px]"
                disabled={creating || !pamphletId}
                loading={creating}
              >
                {creating ? "Saving..." : "Save as Draft"}
              </Button>
              <Button
                type="button"
                className="min-h-[44px]"
                disabled={creating || !meets24h || !validCutoff || !pamphletId}
                onClick={onPublishScheduled}
              >
                <CheckCircle size={15} />
                Publish Scheduled Gig
              </Button>
            </>
          )}
        </div>
      </div>

      <PamphletPreviewModal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title={pamphletTitle}
        subtitle="Preview — identical to the view shown to Driver, Merchant, and Buyer"
        statusLabel="Preview"
        statusTone="accent"
        items={previewItems}
      />
    </div>
  );
}
