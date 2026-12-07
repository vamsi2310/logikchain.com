import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  ShieldCheck,
  Phone,
  UserCircle,
  Bell,
  SignOut,
  ArrowRight,
  ChatCircleText,
  DownloadSimple,
  CheckCircle,
  PaperPlaneRight,
  MapPin,
  SpeakerHigh,
} from "@phosphor-icons/react";
import { PublicLayout, WorkspaceLayout } from "@/ui/Layout";
import { Badge, Button, Card, ErrorBanner, Input, Select } from "@/ui/primitives";
import { useSession, roleHome } from "@/state/session";
import { useToast } from "@/state/toast";
import { useI18n, LOCALES, type Locale } from "@/state/locale";
import type { UserRole } from "@/types/domain";
import { rustApi } from "@/api/microservices";
import { formatAppError, type FormattedError } from "@/api/errors";
import { VILLAGES } from "@/data/domainData";
import { ROLE_THEMES } from "@/ui/roleTheme";
import { speakCue } from "@/utils/voice";

const ROLE_OPTIONS: { role: UserRole; label: string; summary: string }[] = [
  { role: "buyer", label: "Buy Daily Goods (Buyer)", summary: "See today's truck items, order in 2 taps, and pick up with your 6-digit code" },
  { role: "merchant", label: "Run a Village Shop (PUDO Merchant)", summary: "Hand out customer bags by code and restock staples on 14-day credit" },
  { role: "supplier", label: "Supply Wholesale Stock (Regional Supplier)", summary: "Load village trucks, approve shop credit limits, and track daily accounts" },
  { role: "vehicle", label: "Drive Delivery Truck (Fleet Driver)", summary: "Follow your village stops, track cash collected, and claim trip payouts" },
  { role: "support", label: "Help & Support Desk (Support Ops)", summary: "Approve shop/village requests, fix cash mismatches, and assist callers" },
];

export function LoginPage() {
  const [searchParams] = useSearchParams();
  const initialTask = searchParams.get("task");
  const validInitialRole: UserRole =
    initialTask === "merchant" || initialTask === "vehicle" || initialTask === "supplier" || initialTask === "support"
      ? initialTask
      : "buyer";

  const [phone, setPhone] = useState("+918977848501");
  const [fullName, setFullName] = useState("Kalyan Chakravarthy");
  const [villageId, setVillageId] = useState("vil_ongole_01");
  const [intentRole, setIntentRole] = useState<UserRole>(validInitialRole);
  const [otpSent, setOtpSent] = useState(false);
  const [otp, setOtp] = useState("123123");
  const [debugOtpHint, setDebugOtpHint] = useState<string>("123123");
  const [loading, setLoading] = useState(false);
  const [fieldError, setFieldError] = useState("");
  const [apiBanner, setApiBanner] = useState<FormattedError | null>(null);
  const [villages, setVillages] = useState<Array<{ id: string; name: string; pincode: string }>>(
    VILLAGES.map((v) => ({ id: v.id, name: v.name, pincode: v.pincode })),
  );
  const nav = useNavigate();
  const { push } = useToast();
  const { applyServerUser, switchDemoRole } = useSession();
  const { locale, setLocale } = useI18n();

  useEffect(() => {
    void rustApi
      .getHierarchy()
      .then((res) => {
        if (Array.isArray(res.villages) && res.villages.length > 0) {
          setVillages(
            res.villages.map((v) => ({
              id: String(v.id),
              name: String(v.name),
              pincode: String(v.pincode || ""),
            })),
          );
        }
      })
      .catch(() => {});
  }, []);

  async function handleSendOtp(e: FormEvent) {
    e.preventDefault();
    setFieldError("");
    setApiBanner(null);
    const normalized = phone.replace(/\s+/g, "");
    if (!/^\+91[0-9]{10}$/.test(normalized)) {
      setFieldError("Enter a valid Indian mobile number in +91XXXXXXXXXX format.");
      return;
    }
    setLoading(true);
    try {
      const res = await rustApi.sendOtp({ phone: normalized });
      if (res.debugCode) {
        setDebugOtpHint(res.debugCode);
        setOtp(res.debugCode);
      }
      setOtpSent(true);
      push("Verification code dispatched via Identity Service (:4001).", "success");
    } catch (err) {
      const formatted = formatAppError(err, "OTP dispatch");
      if (formatted.code === "NETWORK_ERROR" || formatted.code === "BAD_GATEWAY" || formatted.code === "TIMEOUT") {
        setApiBanner({
          ...formatted,
          hint: "Identity Service (:4001) is offline — continuing in local demo OTP mode (use 123123 or any 6 digits).",
        });
        setOtpSent(true);
      } else {
        setApiBanner(formatted);
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(e: FormEvent) {
    e.preventDefault();
    setFieldError("");
    setApiBanner(null);
    const normalized = phone.replace(/\s+/g, "");
    const code = otp.trim();
    if (!/^[0-9]{6}$/.test(code)) {
      setFieldError("Enter the 6-digit numeric verification code.");
      return;
    }
    setLoading(true);
    try {
      const res = await rustApi.verifyOtp({
        phone: normalized,
        code,
        fullName: fullName.trim() || undefined,
        villageId,
        role: intentRole,
      });
      const userObj = res.user || {
        user_id: res.userId,
        phone_number: normalized,
        display_name: fullName.trim() || "Kalyan Chakravarthy",
        role: intentRole,
        village_id: villageId,
        status: "active",
      };
      const profile = applyServerUser(userObj, res.token);
      push(`Signed in as ${profile.name} (${profile.role}).`, "success");
      nav(roleHome(profile.role));
    } catch (err) {
      const formatted = formatAppError(err, "OTP verification");
      if (formatted.code === "NETWORK_ERROR" || formatted.code === "BAD_GATEWAY" || formatted.code === "TIMEOUT") {
        const digits = normalized.replace(/\D/g, "").slice(-10) || "8977848501";
        const uid = digits === "8977848501" ? "usr_8977848501" : `usr_${digits}`;
        const profile = applyServerUser(
          {
            user_id: uid,
            phone_number: normalized,
            display_name: fullName.trim() || "Kalyan Chakravarthy",
            role: intentRole,
            village_id: villageId,
            status: "active",
          },
          `dev-token:${uid}:${intentRole}`,
        );
        push("Signed in using offline local session.", "info");
        nav(roleHome(profile.role));
      } else {
        setApiBanner(formatted);
        setFieldError(formatted.message);
      }
    } finally {
      setLoading(false);
    }
  }

  async function signInAsRole(role: UserRole) {
    const theme = ROLE_THEMES[role];
    speakCue(theme.voiceCue[locale] || theme.modeLabel, locale);
    const profile = await switchDemoRole(role);
    nav(roleHome(profile.role));
  }

  const activeTheme = ROLE_THEMES[intentRole];

  return (
    <PublicLayout title="Sign in">
      <section className="mx-auto max-w-5xl px-4 sm:px-6 py-8 sm:py-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-6">
          <Card className="space-y-5">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1">
                <Badge tone="accent">Fast Phone Login &middot; No Password Needed</Badge>
                <h1 className="text-2xl font-bold tracking-tight text-[#141A16]">
                  Sign in with Mobile Number
                </h1>
              </div>
              <select
                aria-label="Language"
                value={locale}
                onChange={(e) => setLocale(e.target.value as Locale)}
                className="min-h-[40px] rounded-[10px] border border-[#CBD2C9] bg-white px-2.5 text-xs font-semibold"
              >
                {LOCALES.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.endonym}
                  </option>
                ))}
              </select>
            </div>

            <div className={`rounded-[12px] border p-3 flex items-center gap-3 ${activeTheme.headerBgClass} ${activeTheme.borderClass}`}>
              <img src={activeTheme.image} alt={activeTheme.taskTitle} className="h-14 w-20 rounded-[8px] object-cover shrink-0 border border-white" />
              <div className="flex-1 min-w-0">
                <div className="text-xs font-semibold text-[#526058]">You selected</div>
                <div className="text-sm font-bold text-[#141A16] truncate">{activeTheme.taskTitle}</div>
              </div>
              <button
                type="button"
                aria-label="Listen to selected role guide"
                onClick={() => speakCue(activeTheme.voiceCue[locale], locale, true)}
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full border border-[#CBD2C9] bg-white text-[#166534]"
              >
                <SpeakerHigh size={18} />
              </button>
            </div>

            <p className="text-sm text-[#526058]">
              Enter your 10-digit phone number and confirm the 6-digit SMS code to open your account.
            </p>

            {apiBanner && (
              <ErrorBanner
                tone={apiBanner.code === "NETWORK_ERROR" || apiBanner.code === "BAD_GATEWAY" ? "warning" : "danger"}
                title={apiBanner.title}
                code={apiBanner.code}
                message={apiBanner.message}
                hint={apiBanner.hint}
                onDismiss={() => setApiBanner(null)}
              />
            )}

            {!otpSent ? (
              <form onSubmit={handleSendOtp} className="space-y-4">
                <Input
                  label="Mobile number"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 89778 48501"
                  error={fieldError}
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    label="Full name (onboarding)"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Ramesh Kumar"
                  />
                  <Select
                    label="Your Village"
                    value={villageId}
                    onChange={(e) => setVillageId(e.target.value)}
                  >
                    {villages.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} ({v.pincode})
                      </option>
                    ))}
                  </Select>
                </div>
                <Select
                  label="What job do you want to do?"
                  value={intentRole}
                  onChange={(e) => setIntentRole(e.target.value as UserRole)}
                >
                  <option value="buyer">Buy Daily Goods (Buyer)</option>
                  <option value="merchant">Run a Village Shop (PUDO Merchant)</option>
                  <option value="vehicle">Drive Delivery Truck (Driver)</option>
                  <option value="supplier">Supply Wholesale Stock (Supplier)</option>
                </Select>
                <Button type="submit" size="lg" className="w-full" loading={loading}>
                  <Phone size={16} />
                  {loading ? "Sending code..." : "Send OTP"}
                </Button>
              </form>
            ) : (
              <form onSubmit={handleVerifyOtp} className="space-y-4">
                <Input
                  label="6-digit verification code"
                  inputMode="numeric"
                  maxLength={6}
                  value={otp}
                  onChange={(e) => setOtp(e.target.value)}
                  hint={`Sent to ${phone} (demo code: ${debugOtpHint})`}
                  error={fieldError}
                />
                <div className="flex gap-2">
                  <Button type="submit" size="lg" className="flex-1" loading={loading}>
                    {loading ? "Verifying..." : "Verify & continue"}
                  </Button>
                  <Button
                    variant="secondary"
                    size="lg"
                    onClick={() => {
                      setOtpSent(false);
                      setFieldError("");
                      setApiBanner(null);
                    }}
                  >
                    Change number
                  </Button>
                </div>
              </form>
            )}
          </Card>
        </div>

        <div className="lg:col-span-6 space-y-4">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-[#141A16]">Instant Picture Login (Demo Mode)</h2>
            <p className="text-sm text-[#526058]">
              Tap any picture card to open that workspace right away without entering OTP.
            </p>
          </div>
          <div className="space-y-3">
            {ROLE_OPTIONS.map((opt) => {
              const rTheme = ROLE_THEMES[opt.role];
              return (
                <button
                  key={opt.role}
                  type="button"
                  onClick={() => void signInAsRole(opt.role)}
                  className={`w-full text-left rounded-[14px] border-2 p-3 transition-all flex items-center justify-between gap-3.5 min-h-[76px] active:scale-[0.99] ${rTheme.cardSurfaceClass}`}
                >
                  <img
                    src={rTheme.image}
                    alt={opt.label}
                    className="h-14 w-20 rounded-[10px] object-cover shrink-0 border border-white"
                  />
                  <div className="space-y-0.5 flex-1 min-w-0">
                    <div className="text-sm font-bold text-[#141A16]">{opt.label}</div>
                    <div className="text-xs text-[#526058]">{opt.summary}</div>
                  </div>
                  <ArrowRight size={18} weight="bold" className="shrink-0 text-[#166534]" />
                </button>
              );
            })}
          </div>
          <div className="text-xs text-[#526058]">
            Technical monitoring:{" "}
            <button
              type="button"
              onClick={() => nav("/status")}
              className="font-semibold text-[#166534] hover:underline"
            >
              View system health
            </button>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}

export function ProfilePage() {
  const { profile, role, logout, refreshProfile } = useSession();
  const { locale, setLocale } = useI18n();
  const { push } = useToast();

  const [name, setName] = useState(profile?.name || "");
  const [villageId, setVillageId] = useState(profile?.villageId || "vil_ongole_01");
  const [shopDetails, setShopDetails] = useState(profile?.shopDetails || "");
  const [vehicleNumber, setVehicleNumber] = useState(profile?.vehicleNumber || "");
  const [saving, setSaving] = useState(false);

  // Request new village (UC-22)
  const [newVillageName, setNewVillageName] = useState("");
  const [newVillagePin, setNewVillagePin] = useState("");

  // Role Elevation Request (UC-01H)
  const [targetRole, setTargetRole] = useState<"merchant" | "vehicle">("merchant");
  const [upgradeOrg, setUpgradeOrg] = useState("");
  const [upgradeReason, setUpgradeReason] = useState("");

  // Policy Consent v2.1 (UC-17)
  const [consentVersion, setConsentVersion] = useState<string | null>(null);
  const [villages, setVillages] = useState<Array<{ id: string; name: string; pincode: string }>>(
    VILLAGES.map((v) => ({ id: v.id, name: v.name, pincode: v.pincode })),
  );

  useEffect(() => {
    setName(profile?.name || "");
    setVillageId(profile?.villageId || "vil_ongole_01");
    setShopDetails(profile?.shopDetails || "");
    setVehicleNumber(profile?.vehicleNumber || "");
  }, [profile]);

  useEffect(() => {
    void rustApi.getHierarchy().then((r) => {
      if (Array.isArray(r.villages) && r.villages.length > 0) {
        setVillages(r.villages.map((v) => ({ id: String(v.id), name: String(v.name), pincode: String(v.pincode || "") })));
      }
    }).catch(() => {});
    if (profile?.id) {
      void rustApi.getConsentStatus(profile.id).then((c) => {
        setConsentVersion(c.latestConsent ? String(c.latestConsent.terms_version) : null);
      }).catch(() => {});
    }
  }, [profile?.id]);

  const navItems = [
    { to: roleHome(role ?? "buyer"), label: "Back to workspace", icon: <ArrowRight size={18} /> },
    { to: "/profile", label: "Profile & Onboarding", icon: <UserCircle size={18} />, end: true },
    { to: "/notifications", label: "Alerts & Chat", icon: <Bell size={18} /> },
  ];

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    if (!profile?.id) return;
    setSaving(true);
    try {
      await rustApi.updateUser(profile.id, {
        name: name.trim(),
        villageId,
        locale,
        shopDetails: shopDetails.trim() || undefined,
        vehicleNumber: vehicleNumber.trim() || undefined,
      });
      await refreshProfile();
      push("Profile & village preferences saved to Identity Service (:4001).", "success");
    } catch (err) {
      push(formatAppError(err, "Save profile").message, "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleRequestVillage(e: FormEvent) {
    e.preventDefault();
    if (!newVillageName.trim() || !/^\d{6}$/.test(newVillagePin.trim())) {
      push("Enter village name and a valid 6-digit pincode.", "error");
      return;
    }
    try {
      await rustApi.requestVillage({
        name: newVillageName.trim(),
        pincode: newVillagePin.trim(),
        district: "Prakasam",
        state: "Andhra Pradesh",
      });
      setNewVillageName("");
      setNewVillagePin("");
      push("Village addition request submitted for Support review (/x/config).", "success");
    } catch (err) {
      push(formatAppError(err, "Village request").message, "error");
    }
  }

  async function handleRoleUpgrade(e: FormEvent) {
    e.preventDefault();
    if (!profile?.id) return;
    try {
      await rustApi.submitRoleRequest({
        userId: profile.id,
        currentRole: role,
        targetRole,
        businessName: upgradeOrg.trim() || `${profile.name} Partner`,
        villageId,
        vehicleNumber: targetRole === "vehicle" ? upgradeOrg.trim() : undefined,
        reason: upgradeReason.trim() || "Applying for rural partner onboarding",
      });
      setUpgradeOrg("");
      setUpgradeReason("");
      push("Partner role upgrade submitted to Operations Desk (/x/ops).", "success");
    } catch (err) {
      push(formatAppError(err, "Role upgrade request").message, "error");
    }
  }

  async function handleAcceptConsent() {
    if (!profile?.id) return;
    try {
      await rustApi.acceptConsent({ userId: profile.id, role, termsVersion: "v2.1" });
      setConsentVersion("v2.1");
      push("Accepted Platform Policy & Clickwrap Agreement v2.1.", "success");
    } catch (err) {
      push(formatAppError(err, "Policy consent").message, "error");
    }
  }

  async function handleExportData() {
    try {
      const res = await rustApi.requestDataExport();
      const blob = new Blob([JSON.stringify(res.snapshot ?? res, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `logikchain-export-${profile?.id || "user"}.json`;
      a.click();
      URL.revokeObjectURL(url);
      push(`Privacy data export ${res.requestId} downloaded.`, "success");
    } catch (err) {
      push(formatAppError(err, "Data export").message, "error");
    }
  }

  return (
    <WorkspaceLayout title="Account, Onboarding & Preferences" roleLabel={role ?? "buyer"} navItems={navItems}>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card className="lg:col-span-7 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-[#141A16]">Identity & Village Profile</h2>
              <p className="text-xs text-[#526058]">UID: {profile?.id} · Phone: {profile?.phone}</p>
            </div>
            <Badge tone="accent">{profile?.status ?? "approved"} · {role}</Badge>
          </div>

          <form onSubmit={saveProfile} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input label="Display name" value={name} onChange={(e) => setName(e.target.value)} />
              <Select
                label="Regional dialect (6 languages)"
                value={locale}
                onChange={(e) => setLocale(e.target.value as Locale)}
              >
                {LOCALES.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.endonym} ({l.english})
                  </option>
                ))}
              </Select>
            </div>

            <Select label="Assigned village hub" value={villageId} onChange={(e) => setVillageId(e.target.value)}>
              {villages.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.pincode})
                </option>
              ))}
            </Select>

            {(role === "merchant" || role === "supplier") && (
              <Input
                label="Shop / Depot address"
                value={shopDetails}
                onChange={(e) => setShopDetails(e.target.value)}
                placeholder="Main Bazaar Road, Maddipadu"
              />
            )}

            {role === "vehicle" && (
              <Input
                label="Vehicle registration number"
                value={vehicleNumber}
                onChange={(e) => setVehicleNumber(e.target.value)}
                placeholder="AP 27 Z 4821"
              />
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E2E6E1]">
              <Button type="submit" loading={saving}>
                <CheckCircle size={16} />
                {saving ? "Saving..." : "Save profile & language"}
              </Button>
              <Button variant="danger" size="sm" onClick={() => void logout()}>
                <SignOut size={15} />
                Sign out
              </Button>
            </div>
          </form>
        </Card>

        <div className="lg:col-span-5 space-y-4">
          <Card className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[#166534]">
                <ShieldCheck size={18} />
                <h2 className="text-sm font-bold text-[#141A16]">Clickwrap Policy Consent (UC-17)</h2>
              </div>
              <Badge tone={consentVersion === "v2.1" ? "accent" : "warning"}>
                {consentVersion === "v2.1" ? "v2.1 Accepted" : "Re-consent Due"}
              </Badge>
            </div>
            <p className="text-xs text-[#526058] leading-relaxed">
              Logikchain Rural Commerce Charter &amp; NPCI TPAP Privacy Terms (v2.1).
            </p>
            {consentVersion !== "v2.1" && (
              <Button size="sm" onClick={() => void handleAcceptConsent()}>
                Accept Terms v2.1
              </Button>
            )}
          </Card>

          <Card className="space-y-3">
            <div className="flex items-center gap-2 text-[#166534]">
              <MapPin size={18} />
              <h2 className="text-sm font-bold text-[#141A16]">Request Unlisted Village (UC-22)</h2>
            </div>
            <form onSubmit={handleRequestVillage} className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2">
                <Input
                  placeholder="Village name"
                  value={newVillageName}
                  onChange={(e) => setNewVillageName(e.target.value)}
                />
                <Input
                  placeholder="523273"
                  maxLength={6}
                  value={newVillagePin}
                  onChange={(e) => setNewVillagePin(e.target.value)}
                />
              </div>
              <Button type="submit" variant="secondary" size="sm" className="w-full">
                Submit village request
              </Button>
            </form>
          </Card>

          {role === "buyer" && (
            <Card className="space-y-3">
              <h2 className="text-sm font-bold text-[#141A16]">Become a PUDO Merchant or Driver (UC-01H)</h2>
              <form onSubmit={handleRoleUpgrade} className="space-y-2.5">
                <Select value={targetRole} onChange={(e) => setTargetRole(e.target.value as "merchant" | "vehicle")}>
                  <option value="merchant">Kirana Merchant / PUDO Hub</option>
                  <option value="vehicle">Fleet Transporter / Driver</option>
                </Select>
                <Input
                  placeholder={targetRole === "merchant" ? "Kirana shop name" : "Vehicle reg (e.g. AP 27 Z 9981)"}
                  value={upgradeOrg}
                  onChange={(e) => setUpgradeOrg(e.target.value)}
                />
                <Input
                  placeholder="Reason / corridor details"
                  value={upgradeReason}
                  onChange={(e) => setUpgradeReason(e.target.value)}
                />
                <Button type="submit" size="sm" className="w-full">
                  Apply for role elevation
                </Button>
              </form>
            </Card>
          )}

          <Card className="space-y-3">
            <h2 className="text-sm font-bold text-[#141A16]">Privacy &amp; Data Rights</h2>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => void handleExportData()}>
                <DownloadSimple size={15} />
                Export my data (JSON)
              </Button>
            </div>
          </Card>
        </div>
      </div>
    </WorkspaceLayout>
  );
}

export function NotificationsPage() {
  const { role, profile } = useSession();
  const { push } = useToast();
  const [notifications, setNotifications] = useState<Array<Record<string, unknown>>>([]);
  const [conversations, setConversations] = useState<Array<Record<string, unknown>>>([]);
  const [messages, setMessages] = useState<Array<Record<string, unknown>>>([]);
  const [activeConv, setActiveConv] = useState<string>("conv_01");
  const [replyText, setReplyText] = useState("");
  const [sending, setSending] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [nRes, cRes] = await Promise.all([
        rustApi.listNotifications(),
        rustApi.listConversations(),
      ]);
      setNotifications(nRes.notifications || []);
      setConversations(cRes.conversations || []);
      setMessages(cRes.messages || []);
      if (cRes.conversations?.[0]?.id && !activeConv) {
        setActiveConv(String(cRes.conversations[0].id));
      }
    } catch {
      setNotifications([
        { id: "n1", title: "Gig AP27Z4821_20261207_0630 departed Ongole Hub", body: "ETA Maddipadu PUDO: 04:30 PM", category: "gig_arrival", is_read: 0 },
        { id: "n2", title: "Order ORD-2026-8841 ready for pickup", body: "Pickup code 482915", category: "order_status", is_read: 0 },
      ]);
    }
  }, [activeConv]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function markAllRead() {
    try {
      await rustApi.markAllNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
      push("All notifications marked as read.", "success");
    } catch {
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
    }
  }

  async function sendReply(e: FormEvent) {
    e.preventDefault();
    if (!replyText.trim()) return;
    setSending(true);
    try {
      await rustApi.sendMessage(activeConv, { body: replyText.trim(), senderId: profile?.id });
      setReplyText("");
      await loadAll();
      push("Message sent via Social Connect Service (:4012).", "success");
    } catch (err) {
      push(formatAppError(err, "Send message").message, "error");
    } finally {
      setSending(false);
    }
  }

  const navItems = [
    { to: roleHome(role ?? "buyer"), label: "Workspace", icon: <ArrowRight size={18} /> },
    { to: "/profile", label: "Profile", icon: <UserCircle size={18} /> },
    { to: "/notifications", label: "Alerts & Chat", icon: <Bell size={18} />, end: true },
  ];

  const activeMessages = messages.filter((m) => m.conversation_id === activeConv);

  return (
    <WorkspaceLayout
      title="Notifications & Coordination Chat"
      roleLabel={role ?? "buyer"}
      navItems={navItems}
      actions={
        <Button size="sm" variant="secondary" onClick={() => void markAllRead()}>
          Mark all read
        </Button>
      }
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card padding="p-0" className="lg:col-span-6 divide-y divide-[#E2E6E1]">
          <div className="p-4 flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#141A16]">Platform Alerts (Social Connect :4012)</h2>
            <Badge tone="neutral">{notifications.filter((n) => !n.is_read).length} unread</Badge>
          </div>
          {notifications.map((n) => (
            <div key={String(n.id)} className="p-4 flex items-start justify-between gap-3">
              <div className="space-y-0.5">
                <div className={`text-sm font-semibold ${n.is_read ? "text-[#526058]" : "text-[#141A16]"}`}>
                  {String(n.title)}
                </div>
                {Boolean(n.body) && <div className="text-xs text-[#526058]">{String(n.body)}</div>}
              </div>
              <Badge tone={n.is_read ? "neutral" : "accent"}>{String(n.category || "alert").replace(/_/g, " ")}</Badge>
            </div>
          ))}
        </Card>

        <Card className="lg:col-span-6 space-y-4">
          <div className="flex items-center gap-2">
            <ChatCircleText size={18} className="text-[#166534]" />
            <h2 className="text-sm font-bold text-[#141A16]">Corridor Conversations</h2>
          </div>

          <div className="flex flex-wrap gap-2">
            {conversations.map((c) => (
              <button
                key={String(c.id)}
                type="button"
                onClick={() => setActiveConv(String(c.id))}
                className={`rounded-[8px] border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeConv === c.id
                    ? "border-[#166534] bg-[#ECFDF3] text-[#166534]"
                    : "border-[#E2E6E1] bg-white text-[#526058]"
                }`}
              >
                {String(c.title)}
              </button>
            ))}
          </div>

          <div className="rounded-[10px] border border-[#E2E6E1] bg-[#F7F8F6] p-3 space-y-2.5 max-h-64 overflow-y-auto">
            {activeMessages.length === 0 ? (
              <p className="text-xs text-[#526058]">No messages in this thread yet.</p>
            ) : (
              activeMessages.map((m) => (
                <div key={String(m.id)} className="rounded-[8px] bg-white border border-[#E2E6E1] p-2.5 space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[#526058]">
                    <span className="font-semibold capitalize">{String(m.sender_role)} ({String(m.sender_id)})</span>
                    <span>{String(m.created_at || "").slice(11, 16)}</span>
                  </div>
                  <p className="text-xs text-[#141A16]">{String(m.body)}</p>
                </div>
              ))
            )}
          </div>

          <form onSubmit={sendReply} className="flex gap-2">
            <div className="flex-1">
              <Input
                placeholder="Write a coordination message or pickup note..."
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
              />
            </div>
            <Button type="submit" loading={sending}>
              <PaperPlaneRight size={15} />
              Send
            </Button>
          </form>
        </Card>
      </div>
    </WorkspaceLayout>
  );
}

export function UnauthorizedPage() {
  const { logout } = useSession();
  return (
    <PublicLayout title="Access Restricted">
      <div className="mx-auto max-w-lg px-4 py-16">
        <Card className="space-y-4 text-center">
          <Badge tone="danger">Account Restricted</Badge>
          <h1 className="text-2xl font-bold text-[#141A16]">Access requires approval</h1>
          <p className="text-sm text-[#526058]">
            Your account is currently unauthorized or suspended pending settlement review. Contact Support or sign in with an approved role.
          </p>
          <div className="flex justify-center gap-3 pt-2">
            <Button variant="secondary" onClick={() => void logout()}>
              Sign out
            </Button>
          </div>
        </Card>
      </div>
    </PublicLayout>
  );
}
