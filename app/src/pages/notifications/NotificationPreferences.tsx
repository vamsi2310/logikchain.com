import { useEffect, useState } from "react";
import { ArrowRight, Bell, Lock, Sliders, UserCircle, WifiSlash } from "@phosphor-icons/react";
import { WorkspaceLayout } from "@/ui/Layout";
import { Badge, Button, Card, ErrorBanner } from "@/ui/primitives";
import { rustApi } from "@/api/microservices";
import { formatAppError } from "@/api/errors";
import { useToast } from "@/state/toast";
import { useOnline } from "@/state/offline";
import { roleHome, useSession } from "@/state/session";

export function NotificationPreferencesPage() {
  const { role } = useSession();
  const { online } = useOnline();
  const { push } = useToast();
  const [prefs, setPrefs] = useState({ push: true, sms: true, whatsapp: true });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void rustApi
      .getNotificationPreferences()
      .then((res) => {
        const p = res.preferences || {};
        setPrefs({
          push: p.push !== false,
          sms: p.sms !== false,
          whatsapp: p.whatsapp !== false,
        });
      })
      .catch(() => {
        // Keep safe defaults
      })
      .finally(() => setLoading(false));
  }, []);

  async function handleSave() {
    if (!online) {
      push("Internet connection required to save notification preferences.", "error");
      return;
    }
    setSaving(true);
    try {
      await rustApi.updateNotificationPreferences(prefs);
      push("Notification preferences saved to Cloud Firestore.", "success");
    } catch (err) {
      push(formatAppError(err, "Save preferences").message, "error");
    } finally {
      setSaving(false);
    }
  }

  const navItems = [
    { to: roleHome(role ?? "buyer"), label: "Back to workspace", icon: <ArrowRight size={18} /> },
    { to: "/profile", label: "Profile", icon: <UserCircle size={18} /> },
    { to: "/alerts", label: "Alerts & Chat", icon: <Bell size={18} /> },
    { to: "/notifications/preferences", label: "Preferences", icon: <Sliders size={18} />, end: true },
  ];

  return (
    <WorkspaceLayout title="Notification Preferences" roleLabel={role || "Account"} navItems={navItems}>
      {!online && (
        <ErrorBanner
          tone="warning"
          title="Offline — Read Only"
          message="You can view your cached preferences offline, but saving changes requires an active connection."
        />
      )}

      <Card className="max-w-xl space-y-5">
        <div className="flex items-center gap-2.5">
          <Bell size={20} className="text-[#007CB8]" />
          <div>
            <h2 className="text-base font-bold text-[#141A16]">Non-Critical Channel Preferences</h2>
            <p className="text-xs text-[#526058]">
              Stored directly in Cloud Firestore across all your devices.
            </p>
          </div>
        </div>

        {loading ? (
          <p className="text-sm text-[#526058]">Loading preferences...</p>
        ) : (
          <div className="space-y-3">
            {(
              [
                { key: "push", label: "Web Push Alerts", desc: "Gig schedules, arrivals, and campaign updates" },
                { key: "sms", label: "SMS Updates", desc: "Non-critical order and announcement SMS" },
                { key: "whatsapp", label: "WhatsApp Updates", desc: "Non-critical WhatsApp updates and announcements" },
              ] as const
            ).map((item) => (
              <label
                key={item.key}
                className="flex min-h-[56px] items-center justify-between gap-3 rounded-[10px] border border-[#E2E6E1] bg-white px-4 py-3 cursor-pointer"
              >
                <div>
                  <div className="text-sm font-semibold text-[#141A16]">{item.label}</div>
                  <div className="text-xs text-[#526058]">{item.desc}</div>
                </div>
                <input
                  type="checkbox"
                  checked={prefs[item.key]}
                  disabled={!online}
                  onChange={(e) => setPrefs((prev) => ({ ...prev, [item.key]: e.target.checked }))}
                  className="h-5 w-5 accent-[#007CB8]"
                />
              </label>
            ))}

            <div className="rounded-[10px] border border-[#BAE0F5] bg-[#EBF6FC]/60 p-3.5 flex items-start gap-2.5">
              <Lock size={18} className="text-[#007CB8] shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs text-[#141A16]">
                <div className="flex items-center gap-2 font-bold">
                  <span>Critical Transactional Alerts</span>
                  <Badge tone="info">Always On</Badge>
                </div>
                <p className="text-[#526058]">
                  Pickup OTP resends, account suspension notices, and Gig suspension/reassignment alerts are always delivered on enabled platform channels.
                </p>
              </div>
            </div>

            <Button className="w-full min-h-[48px]" loading={saving} disabled={!online} onClick={() => void handleSave()}>
              {!online && <WifiSlash size={16} />}
              Save Preferences
            </Button>
          </div>
        )}
      </Card>
    </WorkspaceLayout>
  );
}
