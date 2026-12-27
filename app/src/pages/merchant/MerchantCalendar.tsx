import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CalendarBlank, Plus, Trash } from "@phosphor-icons/react";
import { Badge, Button, Card, ErrorBanner, Input } from "@/ui/primitives";
import { useToast } from "@/state/toast";
import { rustApi } from "@/api/microservices";
import { formatAppError, type FormattedError } from "@/api/errors";
import type { ShopCalendar, ShopWeekdayHours } from "@/types/merchant";

const DAYS: Array<{ key: keyof ShopCalendar["weekdayHours"]; label: string }> = [
  { key: "mon", label: "Monday" },
  { key: "tue", label: "Tuesday" },
  { key: "wed", label: "Wednesday" },
  { key: "thu", label: "Thursday" },
  { key: "fri", label: "Friday" },
  { key: "sat", label: "Saturday" },
  { key: "sun", label: "Sunday" },
];

const DEFAULT_WEEK: ShopCalendar["weekdayHours"] = {
  mon: { isOpen: true, openTime: "08:00", closeTime: "20:00" },
  tue: { isOpen: true, openTime: "08:00", closeTime: "20:00" },
  wed: { isOpen: true, openTime: "08:00", closeTime: "20:00" },
  thu: { isOpen: true, openTime: "08:00", closeTime: "20:00" },
  fri: { isOpen: true, openTime: "08:00", closeTime: "20:00" },
  sat: { isOpen: true, openTime: "08:00", closeTime: "20:00" },
  sun: { isOpen: false, openTime: "09:00", closeTime: "14:00" },
};

export function MerchantCalendarPanel() {
  const { push } = useToast();
  const [weekdayHours, setWeekdayHours] = useState<ShopCalendar["weekdayHours"]>(DEFAULT_WEEK);
  const [dateOverrides, setDateOverrides] = useState<ShopCalendar["dateOverrides"]>({});
  const [overrideDate, setOverrideDate] = useState("");
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [overrideStart, setOverrideStart] = useState("09:00");
  const [overrideEnd, setOverrideEnd] = useState("18:00");
  const [overrideReason, setOverrideReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [bannerError, setBannerError] = useState<FormattedError | null>(null);

  const loadCalendar = useCallback(async () => {
    try {
      const res = await rustApi.getMerchantCalendar();
      const cal = res.calendar as Partial<ShopCalendar> | undefined;
      if (cal?.weekdayHours && Object.keys(cal.weekdayHours).length > 0) {
        setWeekdayHours({ ...DEFAULT_WEEK, ...cal.weekdayHours });
      }
      if (cal?.dateOverrides) {
        setDateOverrides(cal.dateOverrides);
      }
    } catch {
      // Fallback to default schedule
    }
  }, []);

  useEffect(() => {
    void loadCalendar();
  }, [loadCalendar]);

  function updateDay(day: keyof ShopCalendar["weekdayHours"], patch: Partial<ShopWeekdayHours>) {
    setWeekdayHours((prev) => ({ ...prev, [day]: { ...prev[day], ...patch } }));
  }

  function handleAddOverride(e: FormEvent) {
    e.preventDefault();
    if (!overrideDate) return;
    if (overrideOpen && overrideStart >= overrideEnd) {
      push("Closing time must be later than opening time.", "error");
      return;
    }
    setDateOverrides((prev) => ({
      ...prev,
      [overrideDate]: {
        isOpen: overrideOpen,
        openTime: overrideOpen ? overrideStart : undefined,
        closeTime: overrideOpen ? overrideEnd : undefined,
        reason: overrideReason.trim() || undefined,
      },
    }));
    setOverrideDate("");
    setOverrideReason("");
  }

  async function handleSaveCalendar() {
    for (const d of DAYS) {
      const cfg = weekdayHours[d.key];
      if (cfg.isOpen && cfg.openTime >= cfg.closeTime) {
        push(`${d.label}: closing time must be later than opening time.`, "error");
        return;
      }
    }
    setSaving(true);
    setBannerError(null);
    try {
      const res = await rustApi.updateMerchantCalendar({
        idempotencyKey: crypto.randomUUID(),
        weekdayHours,
        dateOverrides,
      });
      if (res.warnings && res.warnings.length > 0) {
        push(res.warnings[0] || "Shop calendar saved with warnings.", "info");
      } else {
        push("Shop open/closed calendar and operating timings saved.", "success");
      }
    } catch (err) {
      const formatted = formatAppError(err, "Save shop calendar");
      setBannerError(formatted);
      push(formatted.message, "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {bannerError && (
        <ErrorBanner
          title={bannerError.title}
          code={bannerError.code}
          message={bannerError.message}
          onDismiss={() => setBannerError(null)}
        />
      )}

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-[#141A16] flex items-center gap-2">
              <CalendarBlank size={18} />
              Shop Open/Closed Calendar &amp; Daily Timings
            </h2>
            <p className="text-xs text-[#526058]">
              Set regular weekly open/close hours and date-specific holiday closures or custom timings.
            </p>
          </div>
          <Button onClick={() => void handleSaveCalendar()} loading={saving}>
            Save Shop Calendar
          </Button>
        </div>

        <div className="divide-y divide-[#E2E6E1]">
          {DAYS.map((d) => {
            const cfg = weekdayHours[d.key];
            return (
              <div key={d.key} className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                <label className="flex items-center gap-2 min-w-[140px] font-semibold text-[#141A16]">
                  <input
                    type="checkbox"
                    checked={cfg.isOpen}
                    onChange={(e) => updateDay(d.key, { isOpen: e.target.checked })}
                    className="accent-[#0A7B71]"
                  />
                  {d.label}
                </label>
                {cfg.isOpen ? (
                  <div className="flex items-center gap-2">
                    <Input
                      type="time"
                      value={cfg.openTime}
                      onChange={(e) => updateDay(d.key, { openTime: e.target.value })}
                      className="w-32"
                    />
                    <span className="text-[#526058]">to</span>
                    <Input
                      type="time"
                      value={cfg.closeTime}
                      onChange={(e) => updateDay(d.key, { closeTime: e.target.value })}
                      className="w-32"
                    />
                  </div>
                ) : (
                  <Badge tone="neutral">Closed</Badge>
                )}
              </div>
            );
          })}
        </div>
      </Card>

      <Card className="space-y-3">
        <h3 className="text-sm font-bold text-[#141A16]">Date-Specific Closures / Custom Timings</h3>
        <form onSubmit={handleAddOverride} className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
          <Input label="Date" type="date" value={overrideDate} onChange={(e) => setOverrideDate(e.target.value)} required />
          <label className="flex items-center gap-2 text-xs font-medium text-[#141A16] min-h-[40px]">
            <input
              type="checkbox"
              checked={overrideOpen}
              onChange={(e) => setOverrideOpen(e.target.checked)}
              className="accent-[#0A7B71]"
            />
            Open with custom hours
          </label>
          {overrideOpen && (
            <>
              <Input label="Open" type="time" value={overrideStart} onChange={(e) => setOverrideStart(e.target.value)} />
              <Input label="Close" type="time" value={overrideEnd} onChange={(e) => setOverrideEnd(e.target.value)} />
            </>
          )}
          <Input label="Reason (optional)" value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} placeholder="Festival / Holiday" />
          <Button type="submit" size="sm">
            <Plus size={14} />
            Add Date Override
          </Button>
        </form>

        {Object.keys(dateOverrides).length > 0 && (
          <div className="divide-y divide-[#E2E6E1] pt-2">
            {Object.entries(dateOverrides).map(([date, ov]) => (
              <div key={date} className="py-2 flex items-center justify-between text-xs">
                <div>
                  <strong className="text-[#141A16]">{date}</strong> &middot;{" "}
                  {ov.isOpen ? `Open ${ov.openTime}–${ov.closeTime}` : "Closed"}{" "}
                  {ov.reason ? `(${ov.reason})` : ""}
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setDateOverrides((prev) => {
                      const next = { ...prev };
                      delete next[date];
                      return next;
                    })
                  }
                >
                  <Trash size={14} />
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
