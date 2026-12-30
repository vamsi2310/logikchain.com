import { useEffect, useState, type FormEvent } from "react";
import { doc, updateDoc } from "firebase/firestore";
import { CalendarBlank, CheckCircle, Clock } from "@phosphor-icons/react";
import { Badge, Button, Card, Input, Select } from "@/ui/primitives";
import { getDb } from "@/firebase/app";
import { Col } from "@/data/collections";
import { getDocument } from "@/data/firestore";
import { useSession } from "@/state/session";
import { useToast } from "@/state/toast";
import { formatAppError } from "@/api/errors";

const WEEK_DAYS = [
  { id: "mon", label: "Mon" },
  { id: "tue", label: "Tue" },
  { id: "wed", label: "Wed" },
  { id: "thu", label: "Thu" },
  { id: "fri", label: "Fri" },
  { id: "sat", label: "Sat" },
  { id: "sun", label: "Sun" },
] as const;

type DayId = (typeof WEEK_DAYS)[number]["id"];

export interface ShiftSchedule {
  shiftStatus: "on_shift" | "break" | "off_shift";
  shiftWindow: "morning" | "afternoon" | "full_day" | "custom";
  startTime: string;
  endTime: string;
  activeDays: DayId[];
  notes?: string;
  updatedAt?: string;
}

export interface WorkingDaysSchedule {
  operatingDays: DayId[];
  openTime: string;
  closeTime: string;
  dispatchCutoffTime?: string;
  temporarilyClosed: boolean;
  holidayNote?: string;
  updatedAt?: string;
}

const DEFAULT_SHIFT: ShiftSchedule = {
  shiftStatus: "on_shift",
  shiftWindow: "morning",
  startTime: "06:00",
  endTime: "14:00",
  activeDays: ["mon", "tue", "wed", "thu", "fri", "sat"],
  notes: "",
};

const DEFAULT_WORKING_DAYS: WorkingDaysSchedule = {
  operatingDays: ["mon", "tue", "wed", "thu", "fri", "sat"],
  openTime: "07:00",
  closeTime: "20:00",
  dispatchCutoffTime: "06:00",
  temporarilyClosed: false,
  holidayNote: "",
};

function DayToggleRow({
  selected,
  onToggle,
}: {
  selected: DayId[];
  onToggle: (day: DayId) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Select days of the week">
      {WEEK_DAYS.map((d) => {
        const active = selected.includes(d.id);
        return (
          <button
            key={d.id}
            type="button"
            onClick={() => onToggle(d.id)}
            aria-pressed={active}
            className={`min-h-[44px] min-w-[54px] rounded-[10px] border px-3 text-xs font-bold transition-colors ${
              active
                ? "bg-[var(--accent)] text-white border-[var(--accent)]"
                : "bg-white text-[#475569] border-[#CBD5E1] hover:bg-[#F5F9FC]"
            }`}
          >
            {d.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Driver shift management panel backed by UserProfiles/{uid}.shiftSchedule.
 */
export function DriverShiftSchedulePanel() {
  const { profile } = useSession();
  const { push } = useToast();
  const [shift, setShift] = useState<ShiftSchedule>(DEFAULT_SHIFT);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!profile?.id) return;
    setLoading(true);
    void getDocument<Record<string, unknown>>(Col.UserProfiles, profile.id)
      .then((res) => {
        const raw = res.data?.shiftSchedule as Partial<ShiftSchedule> | undefined;
        if (raw) {
          setShift({
            shiftStatus: raw.shiftStatus || "on_shift",
            shiftWindow: raw.shiftWindow || "morning",
            startTime: raw.startTime || "06:00",
            endTime: raw.endTime || "14:00",
            activeDays: Array.isArray(raw.activeDays) && raw.activeDays.length > 0 ? raw.activeDays : DEFAULT_SHIFT.activeDays,
            notes: raw.notes || "",
            updatedAt: raw.updatedAt,
          });
        }
      })
      .catch((err) => {
        push(formatAppError(err, "Load shift schedule").message, "error");
      })
      .finally(() => setLoading(false));
  }, [profile?.id, push]);

  function handleWindowChange(win: ShiftSchedule["shiftWindow"]) {
    const presets: Record<ShiftSchedule["shiftWindow"], { start: string; end: string }> = {
      morning: { start: "06:00", end: "14:00" },
      afternoon: { start: "14:00", end: "22:00" },
      full_day: { start: "07:00", end: "19:00" },
      custom: { start: shift.startTime, end: shift.endTime },
    };
    setShift((prev) => ({
      ...prev,
      shiftWindow: win,
      startTime: presets[win].start,
      endTime: presets[win].end,
    }));
  }

  function toggleDay(day: DayId) {
    setShift((prev) => {
      const exists = prev.activeDays.includes(day);
      const next = exists ? prev.activeDays.filter((d) => d !== day) : [...prev.activeDays, day];
      return { ...prev, activeDays: next };
    });
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!profile?.id) {
      push("Sign in again to save your shift schedule.", "error");
      return;
    }
    if (shift.activeDays.length === 0) {
      push("Select at least one active shift day.", "error");
      return;
    }
    if (!shift.startTime || !shift.endTime || shift.startTime >= shift.endTime) {
      push("Shift start time must be earlier than shift end time.", "error");
      return;
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      push("An active internet connection is required to save your shift schedule.", "error");
      return;
    }
    setSaving(true);
    try {
      const payload: ShiftSchedule = {
        ...shift,
        updatedAt: new Date().toISOString(),
      };
      await updateDoc(doc(getDb(), Col.UserProfiles, profile.id), { shiftSchedule: payload });
      setShift(payload);
      push("Driver shift schedule saved.", "success");
    } catch (err) {
      push(formatAppError(err, "Save shift schedule").message, "error");
    } finally {
      setSaving(false);
    }
  }

  const statusTone =
    shift.shiftStatus === "on_shift" ? "accent" : shift.shiftStatus === "break" ? "warning" : "neutral";

  return (
    <Card className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Clock size={18} className="text-[#D85604]" />
          <h2 className="text-base font-bold text-[#10182C]">Driver Shift Management</h2>
        </div>
        <Badge tone={statusTone}>
          {shift.shiftStatus === "on_shift"
            ? "On Shift"
            : shift.shiftStatus === "break"
              ? "On Break"
              : "Off Shift"}
        </Badge>
      </div>

      {loading ? (
        <p className="text-xs text-[#475569]">Loading shift schedule...</p>
      ) : (
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Select
              label="Current shift status"
              value={shift.shiftStatus}
              onChange={(e) => setShift((p) => ({ ...p, shiftStatus: e.target.value as ShiftSchedule["shiftStatus"] }))}
            >
              <option value="on_shift">On Shift (Available for Dispatch)</option>
              <option value="break">On Break</option>
              <option value="off_shift">Off Shift</option>
            </Select>

            <Select
              label="Shift window"
              value={shift.shiftWindow}
              onChange={(e) => handleWindowChange(e.target.value as ShiftSchedule["shiftWindow"])}
            >
              <option value="morning">Morning (06:00 – 14:00)</option>
              <option value="afternoon">Afternoon (14:00 – 22:00)</option>
              <option value="full_day">Full Day (07:00 – 19:00)</option>
              <option value="custom">Custom Hours</option>
            </Select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Shift start time"
              type="time"
              value={shift.startTime}
              onChange={(e) => setShift((p) => ({ ...p, shiftWindow: "custom", startTime: e.target.value }))}
            />
            <Input
              label="Shift end time"
              type="time"
              value={shift.endTime}
              onChange={(e) => setShift((p) => ({ ...p, shiftWindow: "custom", endTime: e.target.value }))}
            />
          </div>

          <div className="space-y-2">
            <label className="text-xs font-semibold text-[#10182C] block">Weekly shift days</label>
            <DayToggleRow selected={shift.activeDays} onToggle={toggleDay} />
          </div>

          <Input
            label="Vehicle / availability note"
            value={shift.notes || ""}
            onChange={(e) => setShift((p) => ({ ...p, notes: e.target.value }))}
            placeholder="e.g., Available for Ongole–Maddipadu morning loop"
          />

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#DCE4EC]">
            <span className="text-xs text-[#64748B]">
              {shift.updatedAt ? `Last updated: ${new Date(shift.updatedAt).toLocaleString()}` : "Not saved yet"}
            </span>
            <Button type="submit" loading={saving}>
              <CheckCircle size={16} />
              {saving ? "Saving..." : "Save Shift Schedule"}
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}

/**
 * Working-day schedule panel for Merchants (PUDO shops) and Suppliers (wholesale hubs).
 */
export function WorkingDaysSchedulePanel({ roleKind }: { roleKind: "merchant" | "supplier" }) {
  const { profile } = useSession();
  const { push } = useToast();
  const [schedule, setSchedule] = useState<WorkingDaysSchedule>(DEFAULT_WORKING_DAYS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!profile?.id) return;
    setLoading(true);
    void getDocument<Record<string, unknown>>(Col.UserProfiles, profile.id)
      .then((res) => {
        const raw = res.data?.workingDays as Partial<WorkingDaysSchedule> | undefined;
        if (raw) {
          setSchedule({
            operatingDays:
              Array.isArray(raw.operatingDays) && raw.operatingDays.length > 0
                ? raw.operatingDays
                : DEFAULT_WORKING_DAYS.operatingDays,
            openTime: raw.openTime || "07:00",
            closeTime: raw.closeTime || "20:00",
            dispatchCutoffTime: raw.dispatchCutoffTime || "06:00",
            temporarilyClosed: Boolean(raw.temporarilyClosed),
            holidayNote: raw.holidayNote || "",
            updatedAt: raw.updatedAt,
          });
        }
      })
      .catch((err) => {
        push(formatAppError(err, "Load working schedule").message, "error");
      })
      .finally(() => setLoading(false));
  }, [profile?.id, push]);

  function toggleDay(day: DayId) {
    setSchedule((prev) => {
      const exists = prev.operatingDays.includes(day);
      const next = exists ? prev.operatingDays.filter((d) => d !== day) : [...prev.operatingDays, day];
      return { ...prev, operatingDays: next };
    });
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!profile?.id) {
      push("Sign in again to save your working schedule.", "error");
      return;
    }
    if (schedule.operatingDays.length === 0 && !schedule.temporarilyClosed) {
      push("Select at least one working day or mark temporarily closed.", "error");
      return;
    }
    if (!schedule.temporarilyClosed) {
      if (!schedule.openTime || !schedule.closeTime || schedule.openTime >= schedule.closeTime) {
        push("Opening time must be earlier than closing time.", "error");
        return;
      }
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      push("An active internet connection is required to save your working schedule.", "error");
      return;
    }
    setSaving(true);
    try {
      const payload: WorkingDaysSchedule = {
        ...schedule,
        updatedAt: new Date().toISOString(),
      };
      await updateDoc(doc(getDb(), Col.UserProfiles, profile.id), { workingDays: payload });
      setSchedule(payload);
      push(
        roleKind === "supplier" ? "Hub working-day schedule saved." : "Shop working-day schedule saved.",
        "success",
      );
    } catch (err) {
      push(formatAppError(err, "Save working schedule").message, "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CalendarBlank size={18} className="text-[var(--accent)]" />
          <h2 className="text-base font-bold text-[#10182C]">
            {roleKind === "supplier" ? "Hub Working Days & Dispatch Hours" : "Village Shop Working Days & Hours"}
          </h2>
        </div>
        <Badge tone={schedule.temporarilyClosed ? "warning" : "accent"}>
          {schedule.temporarilyClosed ? "Temporarily Closed" : `${schedule.operatingDays.length} days / week`}
        </Badge>
      </div>

      {loading ? (
        <p className="text-xs text-[#475569]">Loading working schedule...</p>
      ) : (
        <form onSubmit={handleSave} className="space-y-4">
          <div className="space-y-2">
            <label className="text-xs font-semibold text-[#10182C] block">Operating days</label>
            <DayToggleRow selected={schedule.operatingDays} onToggle={toggleDay} />
          </div>

          <div className={`grid grid-cols-1 gap-4 ${roleKind === "supplier" ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
            <Input
              label={roleKind === "supplier" ? "Hub open time" : "Shop open time"}
              type="time"
              value={schedule.openTime}
              onChange={(e) => setSchedule((p) => ({ ...p, openTime: e.target.value }))}
            />
            <Input
              label={roleKind === "supplier" ? "Hub close time" : "Shop close time"}
              type="time"
              value={schedule.closeTime}
              onChange={(e) => setSchedule((p) => ({ ...p, closeTime: e.target.value }))}
            />
            {roleKind === "supplier" && (
              <Input
                label="Morning truck dispatch cutoff"
                type="time"
                value={schedule.dispatchCutoffTime || "06:00"}
                onChange={(e) => setSchedule((p) => ({ ...p, dispatchCutoffTime: e.target.value }))}
              />
            )}
          </div>

          <label className="flex items-center gap-2.5 text-sm font-medium text-[#10182C] cursor-pointer">
            <input
              type="checkbox"
              checked={schedule.temporarilyClosed}
              onChange={(e) => setSchedule((p) => ({ ...p, temporarilyClosed: e.target.checked }))}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>
              {roleKind === "supplier"
                ? "Mark hub temporarily closed (pause new route dispatches)"
                : "Mark shop temporarily closed (holiday / unavailable for PUDO pickups)"}
            </span>
          </label>

          <Input
            label="Holiday / schedule note"
            value={schedule.holidayNote || ""}
            onChange={(e) => setSchedule((p) => ({ ...p, holidayNote: e.target.value }))}
            placeholder="e.g., Closed Sunday afternoon · Festival hours 07:00–13:00"
          />

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#DCE4EC]">
            <span className="text-xs text-[#64748B]">
              {schedule.updatedAt ? `Last updated: ${new Date(schedule.updatedAt).toLocaleString()}` : "Not saved yet"}
            </span>
            <Button type="submit" loading={saving}>
              <CheckCircle size={16} />
              {saving ? "Saving..." : "Save Working Days"}
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}
