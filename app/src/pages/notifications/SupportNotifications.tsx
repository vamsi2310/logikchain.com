import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Broadcast,
  ChartBar,
  CurrencyInr,
  GlobeHemisphereEast,
  MagnifyingGlass,
  Megaphone,
  Package,
  Scales,
  ShieldCheck,
  Sliders,
  Tag,
  Warning,
} from "@phosphor-icons/react";
import { WorkspaceLayout, type NavItem } from "@/ui/Layout";
import { Badge, Button, Card, ErrorBanner, Input } from "@/ui/primitives";
import { rustApi } from "@/api/microservices";
import { formatAppError } from "@/api/errors";
import { useToast } from "@/state/toast";
import { useOnline } from "@/state/offline";
import { LOCALES } from "@/state/locale";
import type { NotificationCampaign, NotificationChannelConfig, NotificationChannelId } from "@/types/notifications";

const SUPPORT_NAV: NavItem[] = [
  { to: "/ops", label: "Ops & Disputes", icon: <ShieldCheck size={18} /> },
  { to: "/users", label: "Search Users", icon: <MagnifyingGlass size={18} /> },
  { to: "/cash", label: "Cash & Recon", icon: <CurrencyInr size={18} /> },
  { to: "/config", label: "Location Directory", icon: <GlobeHemisphereEast size={18} /> },
  { to: "/plans", label: "Subscription Plans", icon: <Package size={18} /> },
  { to: "/categories", label: "Inventory Categories", icon: <Tag size={18} /> },
  { to: "/audit", label: "TPAP, AML & Audit", icon: <Scales size={18} /> },
  { to: "/support/notifications", label: "Notifications", icon: <Megaphone size={18} />, end: true },
];

const CHANNELS: Array<{ id: NotificationChannelId; label: string }> = [
  { id: "inApp", label: "In-App" },
  { id: "webPush", label: "Web Push" },
  { id: "sms", label: "SMS" },
  { id: "whatsapp", label: "WhatsApp" },
];

export function SupportNotificationsPage() {
  const { online } = useOnline();
  const { push } = useToast();

  const [channels, setChannels] = useState<NotificationChannelConfig[]>([]);
  const [campaigns, setCampaigns] = useState<NotificationCampaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [toggleReason, setToggleReason] = useState<Record<string, string>>({});
  const [busyChannel, setBusyChannel] = useState<string | null>(null);
  const [confirmingChannelId, setConfirmingChannelId] = useState<string | null>(null);

  // Mass campaign form
  const [titleEn, setTitleEn] = useState("");
  const [bodyEn, setBodyEn] = useState("");
  const [titleTe, setTitleTe] = useState("");
  const [bodyTe, setBodyTe] = useState("");
  const [deepLink, setDeepLink] = useState("");
  const [selectedChannels, setSelectedChannels] = useState<NotificationChannelId[]>(["inApp", "webPush"]);
  const [filterRole, setFilterRole] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [filterLocale, setFilterLocale] = useState("");
  const [scheduledFor, setScheduledFor] = useState("");
  const [estimatedCount, setEstimatedCount] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const [resumingCampaignId, setResumingCampaignId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [chRes, campRes] = await Promise.all([
        rustApi.listSupportNotificationChannels().catch(() => ({ channels: [] })),
        rustApi.listNotificationCampaigns().catch(() => ({ campaigns: [] })),
      ]);
      if (chRes.channels?.length) {
        setChannels(chRes.channels as unknown as NotificationChannelConfig[]);
      } else {
        setChannels(
          CHANNELS.map((c) => ({
            channelId: c.id,
            enabled: true,
            isTransactionalCapable: c.id === "sms" || c.id === "whatsapp" || c.id === "inApp",
          })),
        );
      }
      setCampaigns((campRes.campaigns || []) as unknown as NotificationCampaign[]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function executeToggleChannel(ch: NotificationChannelConfig) {
    const reason = (toggleReason[ch.channelId] || "").trim();
    if (!reason) {
      push("Enter a mandatory audit reason before toggling a channel.", "error");
      return;
    }
    const nextEnabled = !ch.enabled;
    setConfirmingChannelId(null);
    setBusyChannel(ch.channelId);
    try {
      const res = await rustApi.toggleSupportNotificationChannel(ch.channelId, {
        enabled: nextEnabled,
        reason,
      });
      setToggleReason((prev) => ({ ...prev, [ch.channelId]: "" }));
      push(
        res.pausedCampaigns
          ? `${ch.channelId} turned ${nextEnabled ? "ON" : "OFF"}. ${res.pausedCampaigns} scheduled campaign(s) paused.`
          : `${ch.channelId} turned ${nextEnabled ? "ON" : "OFF"} in Cloud Firestore.`,
        "success",
      );
      await loadData();
    } catch (err) {
      push(formatAppError(err, "Toggle channel").message, "error");
    } finally {
      setBusyChannel(null);
    }
  }

  function handleToggleChannelClick(ch: NotificationChannelConfig) {
    if (!online) {
      push("Internet connection required to toggle notification channels.", "error");
      return;
    }
    const reason = (toggleReason[ch.channelId] || "").trim();
    if (!reason) {
      push("Enter a mandatory audit reason before toggling a channel.", "error");
      return;
    }
    const nextEnabled = !ch.enabled;
    if (ch.isTransactionalCapable && !nextEnabled) {
      setConfirmingChannelId(ch.channelId);
      return;
    }
    void executeToggleChannel(ch);
  }

  function buildFilters() {
    const f: Record<string, unknown> = {};
    if (filterRole) f.roles = [filterRole];
    if (filterStatus) f.accountStatus = filterStatus;
    if (filterLocale) f.locales = [filterLocale];
    return f;
  }

  async function handlePreviewAudience() {
    if (!online) {
      push("Internet connection required to preview audience count.", "error");
      return;
    }
    try {
      const res = await rustApi.previewNotificationCampaign({
        filters: buildFilters(),
        channels: selectedChannels,
      });
      setEstimatedCount(res.estimatedCount);
    } catch (err) {
      push(formatAppError(err, "Preview audience").message, "error");
    }
  }

  async function handleSendCampaign(e: FormEvent) {
    e.preventDefault();
    if (!online) {
      push("Internet connection required to send campaigns.", "error");
      return;
    }
    if (!titleEn.trim() || !bodyEn.trim()) {
      push("English title and message are required.", "error");
      return;
    }
    if (selectedChannels.length === 0) {
      push("Select at least one delivery channel.", "error");
      return;
    }
    if (estimatedCount === null) {
      push("Preview audience count before sending or scheduling a campaign.", "error");
      return;
    }
    if (estimatedCount === 0) {
      push("Audience matches 0 recipients. Broaden filters before sending.", "error");
      return;
    }
    setSending(true);
    try {
      await rustApi.createNotificationCampaign({
        titleEn: titleEn.trim(),
        bodyEn: bodyEn.trim(),
        titleTe: titleTe.trim() || undefined,
        bodyTe: bodyTe.trim() || undefined,
        deepLink: deepLink.trim() || undefined,
        channels: selectedChannels,
        filters: buildFilters(),
        scheduledFor: scheduledFor || undefined,
      });
      setTitleEn("");
      setBodyEn("");
      setTitleTe("");
      setBodyTe("");
      setDeepLink("");
      setScheduledFor("");
      setEstimatedCount(null);
      push(scheduledFor ? "Campaign scheduled directly in Cloud Firestore." : "Campaign sent directly in Cloud Firestore.", "success");
      await loadData();
    } catch (err) {
      push(formatAppError(err, "Send campaign").message, "error");
    } finally {
      setSending(false);
    }
  }

  async function handleResumeCampaign(camp: NotificationCampaign) {
    if (!online) {
      push("Internet connection required to resume campaigns.", "error");
      return;
    }
    const resumeChannels = camp.channels?.length ? camp.channels : CHANNELS.map((c) => c.id);
    const disabledChannels = resumeChannels.filter((cid) => {
      const cfg = channels.find((x) => x.channelId === cid);
      return cfg ? !cfg.enabled : false;
    });
    if (disabledChannels.length > 0) {
      push(
        `Cannot resume yet: ${disabledChannels.join(", ")} ${disabledChannels.length === 1 ? "is" : "are"} turned OFF globally. Turn ${disabledChannels.length === 1 ? "it" : "them"} ON first.`,
        "error",
      );
      return;
    }
    setResumingCampaignId(camp.campaignId);
    try {
      await rustApi.resumeNotificationCampaign(camp.campaignId, { channels: resumeChannels });
      push(`Campaign "${camp.titleEn}" resumed.`, "success");
      await loadData();
    } catch (err) {
      push(formatAppError(err, "Resume campaign").message, "error");
    } finally {
      setResumingCampaignId(null);
    }
  }

  return (
    <WorkspaceLayout title="Notifications & Campaigns" roleLabel="Support" navItems={SUPPORT_NAV}>
      {!online && (
        <ErrorBanner
          tone="danger"
          title="Online Connection Required"
          message="Support channel switches and mass campaigns are strictly online-only and write directly to Cloud Firestore."
        />
      )}

      <Card className="space-y-4">
        <div className="flex items-center gap-2">
          <Sliders size={20} className="text-[#007CB8]" />
          <div>
            <h2 className="text-base font-bold text-[#141A16]">Global Channel Controls (Online-Only)</h2>
            <p className="text-xs text-[#526058]">
              Turn WhatsApp, SMS, Web Push, or In-App ON/OFF platform-wide directly in Cloud Firestore.
            </p>
          </div>
        </div>

        {loading ? (
          <p className="text-sm text-[#526058]">Loading channels...</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {channels.map((ch) => (
              <div key={ch.channelId} className="rounded-[12px] border border-[#E2E6E1] bg-white p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Broadcast size={18} className={ch.enabled ? "text-[#0C9488]" : "text-[#B91C1C]"} />
                    <span className="text-sm font-bold uppercase text-[#141A16]">{ch.channelId}</span>
                  </div>
                  <Badge tone={ch.enabled ? "accent" : "danger"}>{ch.enabled ? "ON" : "OFF"}</Badge>
                </div>
                {ch.isTransactionalCapable && (
                  <p className="text-[11px] text-[#92400E] flex items-center gap-1">
                    <Warning size={13} /> Used for transactional alerts (e.g., Pickup OTP resend).
                  </p>
                )}
                <Input
                  label="Audit reason"
                  placeholder="e.g., Provider outage / cost pause"
                  value={toggleReason[ch.channelId] || ""}
                  onChange={(e) => setToggleReason((prev) => ({ ...prev, [ch.channelId]: e.target.value }))}
                />
                {confirmingChannelId === ch.channelId ? (
                  <div className="rounded-[8px] border border-[#F59E0B] bg-[#FFFBEB] p-3 space-y-2.5">
                    <p className="text-xs font-medium text-[#92400E]">
                      Disabling <strong>{ch.channelId}</strong> affects transactional alerts (e.g., Pickup OTP resend) and will pause scheduled campaigns using this channel. Continue?
                    </p>
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="danger"
                        className="flex-1 min-h-[44px]"
                        loading={busyChannel === ch.channelId}
                        disabled={!online}
                        onClick={() => void executeToggleChannel(ch)}
                      >
                        Confirm Turn OFF
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="min-h-[44px]"
                        onClick={() => setConfirmingChannelId(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    size="sm"
                    variant={ch.enabled ? "danger" : "primary"}
                    className="w-full min-h-[44px]"
                    loading={busyChannel === ch.channelId}
                    disabled={!online}
                    onClick={() => handleToggleChannelClick(ch)}
                  >
                    Turn {ch.enabled ? "OFF" : "ON"}
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card className="space-y-4">
        <div className="flex items-center gap-2">
          <Megaphone size={20} className="text-[#007CB8]" />
          <div>
            <h2 className="text-base font-bold text-[#141A16]">Mass Notification Campaign</h2>
            <p className="text-xs text-[#526058]">
              Any Support agent can send or schedule directly after previewing audience count. English copy serves as the fallback for all 6 supported locales (EN, HI, TE, KN, TA, MR), with optional Telugu override below. Aggregate metrics are retained indefinitely in Cloud Firestore.
            </p>
          </div>
        </div>

        <form onSubmit={handleSendCampaign} className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Input label="Title (English) *" value={titleEn} onChange={(e) => setTitleEn(e.target.value)} />
            <Input label="Title (తెలుగు)" value={titleTe} onChange={(e) => setTitleTe(e.target.value)} />
            <Input label="Message (English) *" value={bodyEn} onChange={(e) => setBodyEn(e.target.value)} />
            <Input label="Message (తెలుగు)" value={bodyTe} onChange={(e) => setBodyTe(e.target.value)} />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select
              aria-label="Filter role"
              value={filterRole}
              onChange={(e) => {
                setFilterRole(e.target.value);
                setEstimatedCount(null);
              }}
              className="min-h-[44px] rounded-[8px] border border-[#CBD2C9] bg-white px-3 text-sm"
            >
              <option value="">All Roles</option>
              <option value="buyer">Buyers</option>
              <option value="merchant">Merchants</option>
              <option value="vehicle">Drivers</option>
              <option value="supplier">Suppliers</option>
            </select>
            <select
              aria-label="Filter status"
              value={filterStatus}
              onChange={(e) => {
                setFilterStatus(e.target.value);
                setEstimatedCount(null);
              }}
              className="min-h-[44px] rounded-[8px] border border-[#CBD2C9] bg-white px-3 text-sm"
            >
              <option value="">All Statuses</option>
              <option value="approved">Approved</option>
              <option value="pending">Pending</option>
            </select>
            <select
              aria-label="Filter language"
              value={filterLocale}
              onChange={(e) => {
                setFilterLocale(e.target.value);
                setEstimatedCount(null);
              }}
              className="min-h-[44px] rounded-[8px] border border-[#CBD2C9] bg-white px-3 text-sm"
            >
              <option value="">All Languages</option>
              {LOCALES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.endonym} ({l.english})
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap gap-3">
            {CHANNELS.map((c) => {
              const chCfg = channels.find((x) => x.channelId === c.id);
              const disabledGlobally = chCfg ? !chCfg.enabled : false;
              const checked = selectedChannels.includes(c.id);
              return (
                <label key={c.id} className="inline-flex items-center gap-2 text-xs font-semibold min-h-[44px]">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={disabledGlobally}
                    onChange={(e) => {
                      setSelectedChannels((prev) =>
                        e.target.checked ? [...prev, c.id] : prev.filter((x) => x !== c.id),
                      );
                      setEstimatedCount(null);
                    }}
                    className="h-4 w-4 accent-[#007CB8]"
                  />
                  <span>{c.label}{disabledGlobally ? " (OFF globally)" : ""}</span>
                </label>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input label="Deep link (optional)" placeholder="/shop or /orders" value={deepLink} onChange={(e) => setDeepLink(e.target.value)} />
            <Input label="Schedule for (optional)" type="datetime-local" value={scheduledFor} onChange={(e) => setScheduledFor(e.target.value)} />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="secondary" className="min-h-[44px]" disabled={!online} onClick={() => void handlePreviewAudience()}>
              Preview Audience Count
            </Button>
            {estimatedCount !== null && (
              <Badge tone={estimatedCount > 0 ? "accent" : "danger"}>
                Estimated recipients: {estimatedCount}
              </Badge>
            )}
            <Button
              type="submit"
              className="min-h-[44px]"
              loading={sending}
              disabled={!online || estimatedCount === null || estimatedCount === 0}
            >
              {scheduledFor ? "Schedule Campaign" : "Send Campaign Now"}
            </Button>
          </div>
        </form>
      </Card>

      <Card className="space-y-3">
        <div className="flex items-center gap-2">
          <ChartBar size={20} className="text-[#007CB8]" />
          <h2 className="text-base font-bold text-[#141A16]">Campaign Engagement Metrics (Indefinite Retention)</h2>
        </div>
        {campaigns.length === 0 ? (
          <p className="text-sm text-[#526058]">No campaigns sent yet.</p>
        ) : (
          <div className="space-y-2.5">
            {campaigns.map((camp) => (
              <div key={camp.campaignId} className="rounded-[10px] border border-[#E2E6E1] p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-bold text-[#141A16]">{camp.titleEn}</span>
                  <div className="flex items-center gap-2">
                    <Badge tone={camp.status === "paused" ? "warning" : camp.status === "sent" ? "accent" : "info"}>
                      {camp.status}
                    </Badge>
                    {camp.status === "paused" && (
                      <Button
                        size="sm"
                        variant="secondary"
                        className="min-h-[44px]"
                        loading={resumingCampaignId === camp.campaignId}
                        disabled={!online}
                        onClick={() => void handleResumeCampaign(camp)}
                      >
                        Resume Campaign
                      </Button>
                    )}
                  </div>
                </div>
                {camp.pausedReason && <p className="text-xs text-[#92400E]">Paused: {camp.pausedReason}</p>}
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2 text-[11px] text-[#526058] tabular-nums">
                  <div>Sent: <strong className="text-[#141A16]">{camp.metrics?.sent ?? 0}</strong></div>
                  <div>Delivered: <strong className="text-[#141A16]">{camp.metrics?.delivered ?? 0}</strong></div>
                  <div>Viewed: <strong className="text-[#141A16]">{camp.metrics?.viewed ?? 0}</strong></div>
                  <div>Clicked: <strong className="text-[#141A16]">{camp.metrics?.clicked ?? 0}</strong></div>
                  <div>Skipped: <strong className="text-[#141A16]">{camp.metrics?.skipped ?? 0}</strong></div>
                  <div>Failed: <strong className="text-[#141A16]">{camp.metrics?.failed ?? 0}</strong></div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </WorkspaceLayout>
  );
}
