import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  CheckCircle,
  ClipboardText,
  Lock,
  MapPinLine,
  Package,
  PencilSimple,
  Plus,
  ShoppingCart,
  Tag,
  Trash,
  Truck,
  UserCheck,
  WarningCircle,
} from "@phosphor-icons/react";
import { Badge, Button, Card, Input, Select } from "@/ui/primitives";
import { formatMoney } from "@/format";

export interface GigEstimate {
  weightKg: number;
  valueInr: number;
  requiresTemp: boolean;
  requiresFragile: boolean;
  items: Array<Record<string, unknown>>;
}

export interface GigFormValues {
  gigId: string;
  status?: string;
  targetDate: string;
  orderCutoffAt: string;
  routeId: string;
  pamphletId: string;
  vehicle: string;
  driverId: string;
}

export function normalizeGigStatus(rawStatus: string | undefined | null): string {
  const norm = String(rawStatus || "draft").toLowerCase();
  if (norm === "created" || norm === "started" || norm === "in_transit" || norm === "open") {
    return "running";
  }
  return norm || "draft";
}

function toLocalDatetimeInput(raw: string | undefined | null): string {
  const s = String(raw || "").trim();
  if (!s) return "";
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s.slice(0, 16);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatShortDt(val: string): string {
  if (!val) return "Not set";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function resolveDriverDisplayName(
  driver: Record<string, unknown> | undefined,
  fallback = "",
): string {
  if (!driver) return fallback;
  const idCandidates = new Set(
    [driver.user_id, driver.uid, driver.id].map((v) => String(v || "").trim()).filter(Boolean),
  );
  const first = String(driver.firstName ?? driver.first_name ?? "").trim();
  const last = String(driver.lastName ?? driver.last_name ?? "").trim();
  const joined = [first, last].filter(Boolean).join(" ").trim();
  if (joined) return joined;

  for (const candidate of [
    driver.name,
    driver.displayName,
    driver.display_name,
    driver.fullName,
    driver.full_name,
  ]) {
    const val = String(candidate || "").trim();
    if (val && !idCandidates.has(val)) return val;
  }

  for (const contact of [driver.phone, driver.phoneNumber, driver.email]) {
    const val = String(contact || "").trim();
    if (val) return val;
  }

  return fallback;
}

export function extractRouteStops(route: Record<string, unknown> | undefined, fallbackStops?: string[]): string[] {
  if (route) {
    const rawStops = route.stops ?? route.villages;
    if (Array.isArray(rawStops) && rawStops.length > 0) {
      const parsed = rawStops
        .map((s) => {
          if (typeof s === "string") return s;
          if (s && typeof s === "object") {
            const obj = s as Record<string, unknown>;
            return String(obj.name || obj.villageName || obj.villageId || obj.id || "");
          }
          return "";
        })
        .filter(Boolean);
      if (parsed.length > 0) return parsed;
    }
    const origin = String(route.origin || "").trim();
    const dest = String(route.destination || "").trim();
    const pair = [origin, dest].filter(Boolean);
    if (pair.length > 0) return pair;
  }
  return (fallbackStops || []).filter(Boolean);
}

function LifecycleStepper({
  activeStatus,
  onSelectStatus,
}: {
  activeStatus: string;
  onSelectStatus?: (nextStatus: string) => void;
}) {
  const norm = normalizeGigStatus(activeStatus);
  const steps = [
    { num: 1, key: "draft", label: "Draft" },
    { num: 2, key: "scheduled", label: "Scheduled" },
    { num: 3, key: "running", label: "Running" },
    { num: 4, key: "completed", label: "Completed" },
  ];
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      {steps.map((st, idx) => {
        const isActive = norm === st.key;
        return (
          <div key={st.key} className="flex items-center gap-1.5">
            {onSelectStatus ? (
              <button
                type="button"
                onClick={() => onSelectStatus(st.key)}
                className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-3 py-1 font-semibold transition-colors cursor-pointer ${
                  isActive
                    ? "bg-[#0A7B71] text-white"
                    : "bg-white border border-[#E2E6E1] text-[#526058] hover:border-[#0A7B71] hover:text-[#0A7B71]"
                }`}
              >
                <span className="opacity-75">{st.num}</span>
                {st.label}
              </button>
            ) : (
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-semibold ${
                  isActive ? "bg-[#0A7B71] text-white" : "bg-white border border-[#E2E6E1] text-[#526058]"
                }`}
              >
                <span className="opacity-75">{st.num}</span>
                {st.label}
              </span>
            )}
            {idx < steps.length - 1 && <span className="text-[#CBD5CE]">&mdash;</span>}
          </div>
        );
      })}
      {onSelectStatus ? (
        <button
          type="button"
          onClick={() => onSelectStatus("suspended")}
          className={`inline-flex min-h-[32px] items-center rounded-full px-3 py-1 font-semibold transition-colors cursor-pointer ${
            norm === "suspended"
              ? "bg-[#B91C1C] text-white"
              : "bg-white border border-[#E2E6E1] text-[#526058] hover:border-[#B91C1C] hover:text-[#B91C1C]"
          }`}
        >
          Suspended
        </button>
      ) : (
        norm === "suspended" && <Badge tone="danger">Suspended</Badge>
      )}
    </div>
  );
}

function TimelineAndRouteStrip({
  startVal,
  cutoffVal,
  stops,
  onChangeStart,
  onChangeCutoff,
}: {
  startVal: string;
  cutoffVal: string;
  stops: string[];
  onChangeStart?: (val: string) => void;
  onChangeCutoff?: (val: string) => void;
}) {
  const nowMs = Date.now();
  const startMs = startVal ? new Date(startVal).getTime() : NaN;
  const cutoffMs = cutoffVal ? new Date(cutoffVal).getTime() : NaN;
  const leadHours = Number.isFinite(startMs) ? (startMs - nowMs) / 3600_000 : 0;
  const meets24h = Number.isFinite(startMs) && leadHours >= 24;
  const validCutoff = Number.isFinite(cutoffMs) && Number.isFinite(startMs) && cutoffMs < startMs;
  const [editingField, setEditingField] = useState<"cutoff" | "departure" | null>(null);

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-xl border border-[#E2E6E1] bg-[#F7F8F6] p-2.5 text-xs">
        <div
          className={`flex items-center gap-2 rounded-lg p-1.5 transition-colors ${
            onChangeCutoff ? "cursor-pointer hover:bg-white" : ""
          }`}
          onClick={() => {
            if (onChangeCutoff && editingField !== "cutoff") setEditingField("cutoff");
          }}
        >
          <div
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border ${
              validCutoff ? "border-[#D97706]/40 bg-[#FEF3C7] text-[#92400E]" : "border-[#E2E6E1] bg-white text-[#526058]"
            }`}
          >
            <Lock size={14} />
          </div>
          <div className="min-w-0 flex-1">
            {onChangeCutoff && editingField === "cutoff" ? (
              <input
                type="datetime-local"
                autoFocus
                value={cutoffVal}
                onChange={(e) => onChangeCutoff(e.target.value)}
                onBlur={() => setEditingField(null)}
                onClick={(e) => e.stopPropagation()}
                className="w-full min-h-[34px] rounded-[6px] border border-[#0A7B71] bg-white px-2 text-xs text-[#141A16]"
              />
            ) : (
              <>
                <div className="font-bold text-[#141A16] truncate">
                  Cutoff: {formatShortDt(cutoffVal)}
                </div>
                <div className="text-[11px] text-[#526058]">
                  {onChangeCutoff ? "Click to change · Order before" : "Order before"}
                </div>
              </>
            )}
          </div>
        </div>

        <div
          className={`flex items-center gap-2 rounded-lg p-1.5 transition-colors ${
            onChangeStart ? "cursor-pointer hover:bg-white" : ""
          }`}
          onClick={() => {
            if (onChangeStart && editingField !== "departure") setEditingField("departure");
          }}
        >
          <div
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border ${
              meets24h ? "border-[#0A7B71]/40 bg-[#E6F4F1] text-[#0A7B71]" : "border-[#D97706]/40 bg-[#FEF3C7] text-[#92400E]"
            }`}
          >
            <Truck size={14} />
          </div>
          <div className="min-w-0 flex-1">
            {onChangeStart && editingField === "departure" ? (
              <input
                type="datetime-local"
                autoFocus
                value={startVal}
                onChange={(e) => onChangeStart(e.target.value)}
                onBlur={() => setEditingField(null)}
                onClick={(e) => e.stopPropagation()}
                className="w-full min-h-[34px] rounded-[6px] border border-[#0A7B71] bg-white px-2 text-xs text-[#141A16]"
              />
            ) : (
              <>
                <div className="font-bold text-[#141A16] truncate">
                  Departure: {formatShortDt(startVal)}
                </div>
                <div className="text-[11px] text-[#526058]">
                  {onChangeStart
                    ? `Click to change · ${meets24h ? `${leadHours.toFixed(0)}h+ lead ✓` : "Hub dispatch"}`
                    : meets24h ? `${leadHours.toFixed(0)}h+ lead ✓` : "Hub dispatch"}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {stops.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {stops.map((stop, idx) => (
            <div key={`${stop}-${idx}`} className="flex items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full border border-[#E2E6E1] bg-white px-2 py-0.5 text-[11px] font-medium text-[#141A16]">
                <span className={`h-1.5 w-1.5 rounded-full ${idx === 0 ? "bg-[#0A7B71]" : "border border-[#0A7B71] bg-white"}`} />
                {stop}
              </span>
              {idx < stops.length - 1 && <span className="text-[#CBD5CE] text-[10px]">&rarr;</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Shared template used identically by both Create New Gig and Edit Gig popups. */
function GigCardFormTemplate({
  formId,
  mode,
  status,
  values,
  setValues,
  routes,
  pamphlets,
  drivers,
  estimate,
  onSubmit,
}: {
  formId: string;
  mode: "create" | "edit";
  status: string;
  values: GigFormValues;
  setValues: (next: GigFormValues) => void;
  routes: Array<Record<string, unknown>>;
  pamphlets: Array<Record<string, unknown>>;
  drivers: Array<Record<string, unknown>>;
  estimate: GigEstimate;
  onSubmit: (e: FormEvent) => void;
}) {
  const nowMs = Date.now();
  const startMs = values.targetDate ? new Date(values.targetDate).getTime() : NaN;
  const cutoffMs = values.orderCutoffAt ? new Date(values.orderCutoffAt).getTime() : NaN;
  const leadHours = Number.isFinite(startMs) ? (startMs - nowMs) / 3600_000 : 0;
  const meets24h = Number.isFinite(startMs) && leadHours >= 24;
  const validCutoff = Number.isFinite(cutoffMs) && Number.isFinite(startMs) && cutoffMs < startMs;
  const cutoffRemainingHrs = Number.isFinite(cutoffMs) ? Math.max(0, (cutoffMs - nowMs) / 3600_000) : 0;

  const selectedRoute = routes.find((r) => String(r.id || r.routeId) === values.routeId);
  const stops = extractRouteStops(selectedRoute);
  const matchedDriver = values.driverId
    ? drivers.find((d) => String(d.user_id || d.uid || d.id) === values.driverId)
    : undefined;
  const driverLabel = matchedDriver
    ? String(matchedDriver.display_name || matchedDriver.name || matchedDriver.user_id)
    : "Unassigned";

  return (
    <div className="space-y-4">
      <LifecycleStepper
        activeStatus={values.status || status}
        onSelectStatus={(nextStatus) => setValues({ ...values, status: nextStatus })}
      />

      <TimelineAndRouteStrip
        startVal={values.targetDate}
        cutoffVal={values.orderCutoffAt}
        stops={stops}
        onChangeStart={(val) => setValues({ ...values, targetDate: val })}
        onChangeCutoff={(val) => setValues({ ...values, orderCutoffAt: val })}
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <form id={formId} onSubmit={onSubmit} className="lg:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-3">
          {mode === "create" && (
            <div className="md:col-span-2 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#141A16]">
                <Tag size={14} className="text-[#0A7B71]" />
                <span>Gig Title</span>
              </div>
              <Input
                value={values.gigId}
                onChange={(e) => setValues({ ...values, gigId: e.target.value })}
                placeholder="Auto-assigned if empty"
              />
            </div>
          )}

          <div className="md:col-span-2 space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#141A16]">
              <MapPinLine size={14} className="text-[#0A7B71]" />
              <span>Route <span className="text-[#B91C1C]">*</span></span>
            </div>
            <Select value={values.routeId} onChange={(e) => setValues({ ...values, routeId: e.target.value })}>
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

          <div className="md:col-span-2 space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#141A16]">
              <ClipboardText size={14} className="text-[#0A7B71]" />
              <span>Pamphlet <span className="text-[#B91C1C]">*</span></span>
            </div>
            <Select value={values.pamphletId} onChange={(e) => setValues({ ...values, pamphletId: e.target.value })} required>
              <option value="">Select a pamphlet manifest...</option>
              {pamphlets.map((p) => (
                <option key={String(p.id || p.pamphletId)} value={String(p.id || p.pamphletId)}>
                  {String(p.title || p.id || p.pamphletId)}
                </option>
              ))}
            </Select>
          </div>

          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#141A16]">
              <Truck size={14} className="text-[#0A7B71]" />
              <span>Vehicle Registration</span>
            </div>
            <Input
              value={values.vehicle}
              onChange={(e) => setValues({ ...values, vehicle: e.target.value })}
              placeholder="AP 27 Z 4821"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#141A16]">
              <UserCheck size={14} className="text-[#0A7B71]" />
              <span>Assigned Driver</span>
            </div>
            <Select value={values.driverId} onChange={(e) => setValues({ ...values, driverId: e.target.value })}>
              <option value="">Unassigned (Draft)</option>
              {drivers.map((d) => {
                const id = String(d.user_id || d.uid || d.id || "");
                const label = resolveDriverDisplayName(d, id);
                const st = String(d.status || "pending").toLowerCase();
                return (
                  <option key={id} value={id}>
                    {label} ({st})
                  </option>
                );
              })}
            </Select>
            {(() => {
              if (!values.driverId) return null;
              const selected = drivers.find(
                (d) =>
                  String(d.user_id || "") === values.driverId ||
                  String(d.uid || "") === values.driverId ||
                  String(d.id || "") === values.driverId,
              );
              const st = selected ? String(selected.status || "pending").toLowerCase() : "";
              if (!selected || st === "approved" || st === "active") return null;
              return (
                <p className="text-[11px] font-medium text-[#92400E]">
                  This driver is currently <strong>{st}</strong>. Approve them under{" "}
                  <strong>Drivers &amp; Merchants</strong> before assigning to a gig.
                </p>
              );
            })()}
          </div>
        </form>

        <div className="flex flex-col justify-between space-y-3 rounded-xl border border-[#E2E6E1] bg-[#F7F8F6] p-3.5 text-xs">
          <div className="space-y-2.5">
            <div className="font-bold text-sm text-[#141A16]">Order &amp; Load Summary</div>
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 text-[#526058]"><Package size={14} /> Weight</span>
              <span className="font-bold text-[#141A16] tabular-nums">{estimate.weightKg.toFixed(1)} kg</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 text-[#526058]"><ClipboardText size={14} /> Value</span>
              <span className="font-bold text-[#141A16] tabular-nums">{formatMoney(estimate.valueInr)} ({estimate.items.length} SKUs)</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 text-[#526058]"><ShoppingCart size={14} /> Window</span>
              <span className="font-semibold text-[#141A16]">{validCutoff ? `${cutoffRemainingHrs.toFixed(1)}h left` : "Invalid cutoff"}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 text-[#526058]"><UserCheck size={14} /> Driver</span>
              <Badge tone={values.driverId ? "info" : "neutral"}>{driverLabel}</Badge>
            </div>
          </div>

          {(!meets24h || !validCutoff || !values.pamphletId) && (
            <div className="flex items-start gap-1.5 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-2 text-[11px] text-[#92400E]">
              <WarningCircle size={14} className="shrink-0 mt-0.5" />
              <span>
                {!values.pamphletId
                  ? "Pamphlet manifest is required."
                  : !meets24h
                    ? "Start must be >= 24h from now."
                    : "Cutoff must be < start."}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface UnifiedGigCardProps {
  gigId: string;
  title: string;
  status: string;
  startVal: string;
  cutoffVal: string;
  routeId: string;
  pamphletId: string;
  vehicleNumber: string;
  driverId: string;
  driverName: string;
  driverAcknowledgedAt?: string | null;
  currentVillageIndex?: number;
  currentVillageStatus?: string;
  fallbackStops?: string[];
  estWeightKg: number;
  estValueInr: number;
  skuCount: number;
  routes: Array<Record<string, unknown>>;
  pamphlets: Array<Record<string, unknown>>;
  drivers: Array<Record<string, unknown>>;
  estimateForPamphlet: (pamphletId: string) => GigEstimate;
  onSaveEdit: (patch: {
    newGigId?: string;
    status?: string;
    targetDate?: string;
    startDatetime?: string;
    wholesaleOrderCutoffAt?: string;
    routeId: string;
    pamphletId: string;
    vehicleNumber: string;
    driverId: string;
    driverName?: string;
  }) => Promise<void>;
  onPublishScheduled?: (startVal: string, cutoffVal: string) => Promise<void>;
  onSuspend?: () => Promise<void>;
  onResume?: () => Promise<void>;
  onDelete?: () => Promise<void>;
  footerActions?: ReactNode;
}

export function UnifiedGigCard(props: UnifiedGigCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const originRectRef = useRef<DOMRect | null>(null);
  const formId = `gig-edit-${props.gigId}`;

  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [values, setValues] = useState<GigFormValues>({
    gigId: props.gigId,
    targetDate: props.startVal ? props.startVal.slice(0, 16) : "",
    orderCutoffAt: props.cutoffVal ? props.cutoffVal.slice(0, 16) : "",
    routeId: props.routeId,
    pamphletId: props.pamphletId,
    vehicle: props.vehicleNumber,
    driverId: props.driverId,
  });

  const activeRoute = props.routes.find((r) => String(r.id || r.routeId) === props.routeId);
  const activePamphlet = props.pamphlets.find((p) => String(p.id || p.pamphletId) === props.pamphletId);
  const pamphletTitle = activePamphlet ? String(activePamphlet.title || activePamphlet.id || activePamphlet.pamphletId) : props.pamphletId || "No pamphlet";
  const stops = extractRouteStops(activeRoute, props.fallbackStops);
  const cutoffMs = props.cutoffVal ? new Date(props.cutoffVal).getTime() : NaN;
  const cutoffHrs = Number.isFinite(cutoffMs) ? Math.max(0, (cutoffMs - Date.now()) / 3600_000) : 0;

  function openEditPopup() {
    setSaveError(null);
    setValues({
      gigId: props.gigId,
      status: normalizeGigStatus(props.status),
      targetDate: toLocalDatetimeInput(props.startVal),
      orderCutoffAt: toLocalDatetimeInput(props.cutoffVal),
      routeId: props.routeId,
      pamphletId: props.pamphletId,
      vehicle: props.vehicleNumber,
      driverId: props.driverId,
    });
    originRectRef.current = cardRef.current?.getBoundingClientRect() ?? null;
    setEditing(true);
  }

  async function closeEditPopup() {
    const popupEl = popupRef.current;
    const origin = originRectRef.current ?? cardRef.current?.getBoundingClientRect() ?? null;
    if (popupEl && origin) {
      const target = popupEl.getBoundingClientRect();
      const dx = origin.left + origin.width / 2 - (target.left + target.width / 2);
      const dy = origin.top + origin.height / 2 - (target.top + target.height / 2);
      const sx = Math.max(0.25, origin.width / Math.max(1, target.width));
      const sy = Math.max(0.25, origin.height / Math.max(1, target.height));
      try {
        await popupEl.animate(
          [
            { transform: "translate(0px, 0px) scale(1, 1)", opacity: 1 },
            { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: 0 },
          ],
          { duration: 220, easing: "cubic-bezier(0.4, 0, 1, 1)", fill: "forwards" },
        ).finished;
      } catch {
        // Ignore if unmounted mid-animation
      }
    }
    setEditing(false);
  }

  useLayoutEffect(() => {
    if (!editing) return;
    const popupEl = popupRef.current;
    const origin = originRectRef.current;
    if (!popupEl || !origin) return;
    const target = popupEl.getBoundingClientRect();
    const dx = origin.left + origin.width / 2 - (target.left + target.width / 2);
    const dy = origin.top + origin.height / 2 - (target.top + target.height / 2);
    const sx = Math.max(0.25, origin.width / Math.max(1, target.width));
    const sy = Math.max(0.25, origin.height / Math.max(1, target.height));
    popupEl.animate(
      [
        { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`, opacity: 0.7 },
        { transform: "translate(0px, 0px) scale(1, 1)", opacity: 1 },
      ],
      { duration: 260, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "both" },
    );
  }, [editing]);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaveError(null);
    if (!values.routeId) {
      setSaveError("Please select a route before saving.");
      return;
    }
    if (!values.pamphletId) {
      setSaveError("Please select a pamphlet manifest before saving.");
      return;
    }
    if (values.targetDate && values.orderCutoffAt) {
      const startMs = new Date(values.targetDate).getTime();
      const cutoffMs = new Date(values.orderCutoffAt).getTime();
      if (Number.isFinite(startMs) && Number.isFinite(cutoffMs) && cutoffMs >= startMs) {
        setSaveError("Wholesale order cutoff must be earlier than the scheduled start time.");
        return;
      }
    }
    setSaving(true);
    try {
      const matched = values.driverId
        ? props.drivers.find((d) => String(d.user_id || d.uid || d.id) === values.driverId)
        : undefined;
      await props.onSaveEdit({
        newGigId: values.gigId.trim() && values.gigId.trim() !== props.gigId ? values.gigId.trim() : undefined,
        status: values.status,
        targetDate: values.targetDate ? values.targetDate.slice(0, 10) : undefined,
        startDatetime: values.targetDate ? new Date(values.targetDate).toISOString() : undefined,
        wholesaleOrderCutoffAt: values.orderCutoffAt ? new Date(values.orderCutoffAt).toISOString() : undefined,
        routeId: values.routeId,
        pamphletId: values.pamphletId,
        vehicleNumber: values.vehicle.trim().toUpperCase(),
        driverId: values.driverId,
        driverName: matched ? resolveDriverDisplayName(matched, values.driverId) : undefined,
      });
      await closeEditPopup();
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "Could not save gig. Please check all required fields and try again.";
      setSaveError(msg);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div ref={cardRef}>
        <Card padding="p-3.5" className="space-y-2.5 transition-colors hover:border-[#0A7B71]/50">
          {/* Compact Header */}
          {(() => {
            const rawTitle = String(props.title || "").trim();
            const isLegacyPlaceholder = rawTitle.toLowerCase() === "logistics courier delivery";
            const displayTitle = isLegacyPlaceholder ? "" : rawTitle;
            const heading = displayTitle || props.gigId;
            return (
              <div
                className="flex items-start justify-between gap-2 cursor-pointer"
                onClick={openEditPopup}
                title="Click to edit gig"
              >
                <div className="min-w-0 space-y-0.5">
                  <h3 className="text-base font-extrabold tracking-tight text-[#10182C] truncate">
                    {heading}
                  </h3>
                  {(displayTitle || props.vehicleNumber) && (
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#526058] tabular-nums truncate">
                      <Tag size={12} className="text-[#0A7B71] shrink-0" />
                      {displayTitle && <span className="truncate">{props.gigId}</span>}
                      {props.vehicleNumber && (
                        <span>{displayTitle ? "· " : ""}{props.vehicleNumber}</span>
                      )}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                  {(() => {
                    const displayStatus = normalizeGigStatus(props.status);
                    const tone =
                      displayStatus === "running"
                        ? "info"
                        : displayStatus === "completed"
                          ? "accent"
                          : displayStatus === "scheduled"
                            ? "warning"
                            : displayStatus === "suspended"
                              ? "danger"
                              : "neutral";
                    return <Badge tone={tone}>{displayStatus.replace(/_/g, " ")}</Badge>;
                  })()}
                  <Button size="sm" variant="secondary" onClick={openEditPopup}>
                    <PencilSimple size={14} />
                    Edit
                  </Button>
                </div>
              </div>
            );
          })()}

          <LifecycleStepper activeStatus={props.status} />

          <TimelineAndRouteStrip startVal={props.startVal} cutoffVal={props.cutoffVal} stops={stops} />

          {/* Compact 4-Metric Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-lg border border-[#E2E6E1] bg-white px-2.5 py-2 text-[11px]">
            <div>
              <div className="text-[#526058]">Load</div>
              <div className="font-bold text-[#141A16] tabular-nums">{props.estWeightKg.toFixed(1)} kg</div>
            </div>
            <div className="min-w-0">
              <div className="text-[#526058]">Pamphlet</div>
              <div className="font-bold text-[#141A16] truncate" title={pamphletTitle}>
                {formatMoney(props.estValueInr)} &middot; {props.skuCount} SKUs
              </div>
            </div>
            <div>
              <div className="text-[#526058]">Window</div>
              <div className="font-bold text-[#141A16] tabular-nums">
                {Number.isFinite(cutoffMs) ? `${cutoffHrs.toFixed(1)}h left` : "—"}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[#526058]">Driver</div>
              <div className="font-bold text-[#141A16] truncate">
                {(() => {
                  const matched = props.driverId
                    ? props.drivers.find(
                        (d) =>
                          String(d.user_id || "") === props.driverId ||
                          String(d.uid || "") === props.driverId ||
                          String(d.id || "") === props.driverId,
                      )
                    : undefined;
                  const profileName = resolveDriverDisplayName(matched);
                  if (profileName) return profileName;
                  const rawName = String(props.driverName || "").trim();
                  if (rawName && rawName !== props.driverId) return rawName;
                  return props.driverId || "Unassigned";
                })()}
              </div>
            </div>
          </div>

          {/* Compact Action Bar */}
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#E2E6E1]">
            {(props.status === "draft" || props.status === "running" || props.status === "created") && props.onPublishScheduled && (
              <Button size="sm" onClick={() => void props.onPublishScheduled?.(props.startVal, props.cutoffVal)}>
                <CheckCircle size={13} />
                Publish Scheduled
              </Button>
            )}
            {props.status !== "completed" && props.status !== "suspended" && props.onSuspend && (
              <Button size="sm" variant="secondary" onClick={() => void props.onSuspend?.()}>
                Suspend
              </Button>
            )}
            {props.status === "suspended" && props.onResume && (
              <Button size="sm" variant="secondary" onClick={() => void props.onResume?.()}>
                Resume
              </Button>
            )}
            {!["running", "started", "in_transit", "completed"].includes(props.status) && props.onDelete && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  if (window.confirm(`Delete gig ${props.gigId}? This cannot be undone.`)) {
                    void props.onDelete?.();
                  }
                }}
              >
                <Trash size={13} />
                Delete
              </Button>
            )}
          </div>

          {props.footerActions}
        </Card>
      </div>

      {editing && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 backdrop-blur-[2px] p-4"
          onClick={() => void closeEditPopup()}
        >
          <div
            ref={popupRef}
            className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl border border-[#E2E6E1] bg-white p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <input
                type="text"
                aria-label="Gig Title"
                value={values.gigId}
                onChange={(e) => setValues({ ...values, gigId: e.target.value })}
                placeholder="Gig Title"
                className="flex-1 min-w-0 min-h-[40px] rounded-[8px] border border-transparent hover:border-[#CBD2C9] focus:border-[#0A7B71] focus:outline-none bg-transparent px-2 text-lg font-bold text-[#141A16]"
              />
              <div className="flex items-center gap-2 shrink-0">
                <Button type="button" size="sm" variant="secondary" onClick={() => void closeEditPopup()}>
                  Cancel
                </Button>
                <Button type="submit" form={formId} size="sm" loading={saving}>
                  Save
                </Button>
              </div>
            </div>

            {saveError && (
              <div
                role="alert"
                className="rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#991B1B]"
              >
                {saveError}
              </div>
            )}

            <GigCardFormTemplate
              formId={formId}
              mode="edit"
              status={props.status}
              values={values}
              setValues={setValues}
              routes={props.routes}
              pamphlets={props.pamphlets}
              drivers={props.drivers}
              estimate={props.estimateForPamphlet(values.pamphletId)}
              onSubmit={handleSave}
            />
          </div>
        </div>
      )}
    </>
  );
}

interface GigDepartureComposerProps {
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

export function GigDepartureComposer({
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
}: GigDepartureComposerProps) {
  const nowMs = Date.now();
  const startMs = targetDate ? new Date(targetDate).getTime() : NaN;
  const cutoffMs = orderCutoffAt ? new Date(orderCutoffAt).getTime() : NaN;
  const meets24h = Number.isFinite(startMs) && (startMs - nowMs) / 3600_000 >= 24;
  const validCutoff = Number.isFinite(cutoffMs) && Number.isFinite(startMs) && cutoffMs < startMs;

  return (
    <div className="space-y-4">
      <GigCardFormTemplate
        formId="gig-composer-form"
        mode="create"
        status="draft"
        values={{
          gigId: gigIdInput,
          targetDate,
          orderCutoffAt,
          routeId,
          pamphletId,
          vehicle,
          driverId,
        }}
        setValues={(next) => {
          setGigIdInput(next.gigId);
          setTargetDate(next.targetDate);
          setOrderCutoffAt(next.orderCutoffAt);
          setRouteId(next.routeId);
          setPamphletId(next.pamphletId);
          setVehicle(next.vehicle);
          setDriverId(next.driverId);
        }}
        routes={routes}
        pamphlets={pamphlets}
        drivers={drivers}
        estimate={estimate}
        onSubmit={onSubmitDraftOrCreate}
      />

      <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
        <Button type="submit" form="gig-composer-form" variant="secondary" disabled={creating || !pamphletId} loading={creating}>
          <Plus size={15} />
          {creating ? "Saving..." : driverId ? "Create Gig" : "Save Draft Gig"}
        </Button>
        <Button type="button" disabled={creating || !meets24h || !validCutoff || !pamphletId} onClick={onPublishScheduled}>
          <CheckCircle size={15} />
          Publish Scheduled Gig
        </Button>
      </div>
    </div>
  );
}
