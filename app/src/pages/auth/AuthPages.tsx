import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { RecaptchaVerifier } from "firebase/auth";
import { doc, updateDoc } from "firebase/firestore";
import {
  ShieldCheck,
  Phone,
  UserCircle,
  Bell,
  ArrowRight,
  ChatCircleText,
  DownloadSimple,
  CheckCircle,
  PaperPlaneRight,
  MapPin,
  Camera,
  Trash,
} from "@phosphor-icons/react";
import { PublicLayout, WorkspaceLayout } from "@/ui/Layout";
import { Badge, Button, Card, ErrorBanner, Input, Select } from "@/ui/primitives";
import { useSession, roleHome } from "@/state/session";
import { useToast } from "@/state/toast";
import { useI18n, LOCALES, type Locale } from "@/state/locale";
import { rustApi } from "@/api/microservices";
import { formatAppError, type FormattedError } from "@/api/errors";
import { getDb, getFirebaseAuth } from "@/firebase/app";
import { Col } from "@/data/collections";
import { queryDocuments, where } from "@/data/firestore";
import { deleteProfilePicture, uploadProfilePicture } from "@/storage";

const COUNTRY_CODES = [
  { code: "+91", label: "IN +91" },
  { code: "+1", label: "US +1" },
  { code: "+44", label: "UK +44" },
  { code: "+971", label: "AE +971" },
  { code: "+65", label: "SG +65" },
  { code: "+61", label: "AU +61" },
] as const;

export function LoginPage() {
  const [countryCode, setCountryCode] = useState<string>("+91");
  const [phone, setPhone] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [otp, setOtp] = useState("");
  const [cooldownSec, setCooldownSec] = useState(0);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [otpLocked, setOtpLocked] = useState(false);
  const [needsBuyerOnboarding, setNeedsBuyerOnboarding] = useState(false);
  const [buyerName, setBuyerName] = useState("");
  const [buyerVillageId, setBuyerVillageId] = useState("");
  const [villages, setVillages] = useState<Array<{ id: string; name: string }>>([]);
  const [loading, setLoading] = useState(false);
  const [fieldError, setFieldError] = useState("");
  const [apiBanner, setApiBanner] = useState<FormattedError | null>(null);
  const recaptchaRef = useRef<RecaptchaVerifier | null>(null);
  const nav = useNavigate();
  const { push } = useToast();
  const { user, profile, sendOtp, confirmOtp, refreshProfile } = useSession();
  const { locale, setLocale } = useI18n();

  if (user && profile?.role) {
    return <Navigate to={roleHome(profile.role)} replace />;
  }

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const t = window.setTimeout(() => setCooldownSec((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [cooldownSec]);

  useEffect(() => {
    return () => {
      recaptchaRef.current?.clear();
      recaptchaRef.current = null;
    };
  }, []);

  async function handleSendOtp(e: FormEvent) {
    e.preventDefault();
    setFieldError("");
    setApiBanner(null);
    const rawDigits = phone.replace(/[\s\-()]/g, "");
    const ccDigits = countryCode.replace("+", "");
    const digits = rawDigits.startsWith(countryCode)
      ? rawDigits.slice(countryCode.length)
      : rawDigits.startsWith(ccDigits) && rawDigits.length > 10
        ? rawDigits.slice(ccDigits.length)
        : rawDigits.replace(/^0+/, "");

    if (countryCode === "+91") {
      if (!/^[0-9]{10}$/.test(digits)) {
        setFieldError("Enter a valid 10-digit mobile number.");
        return;
      }
    } else if (!/^[0-9]{7,15}$/.test(digits)) {
      setFieldError("Enter a valid mobile number.");
      return;
    }

    const fullPhone = `${countryCode}${digits}`;
    setLoading(true);
    try {
      const check = await rustApi.otpCheck({ phone: fullPhone }).catch(() => ({ allowed: true, cooldownRemainingSec: 0, locked: false }));
      if (check.locked) {
        setOtpLocked(true);
        setFieldError("This account is locked after 3 failed OTP attempts. Please contact Support to unlock.");
        return;
      }
      if (check.cooldownRemainingSec && check.cooldownRemainingSec > 0) {
        setCooldownSec(check.cooldownRemainingSec);
        setFieldError(`Please wait ${check.cooldownRemainingSec}s before requesting another OTP.`);
        return;
      }
      recaptchaRef.current?.clear();
      recaptchaRef.current = new RecaptchaVerifier(getFirebaseAuth(), "recaptcha-container", {
        size: "invisible",
      });
      await sendOtp(fullPhone, recaptchaRef.current);
      setOtpSent(true);
      setCooldownSec(60);
      push("Verification code sent.", "success");
    } catch (err) {
      recaptchaRef.current?.clear();
      recaptchaRef.current = null;
      setApiBanner(formatAppError(err, "OTP dispatch"));
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(e: FormEvent) {
    e.preventDefault();
    setFieldError("");
    setApiBanner(null);
    const code = otp.trim();
    if (!/^[0-9]{6}$/.test(code)) {
      setFieldError("Enter the 6-digit numeric verification code.");
      return;
    }
    setLoading(true);
    try {
      await confirmOtp(code);
      const profile = await refreshProfile();
      if (!profile?.role || (profile.role === "buyer" && !profile.villageId)) {
        const h = await rustApi.getHierarchy().catch(() => ({ villages: [] }));
        setVillages((h.villages || []).map((v) => ({ id: String(v.id), name: String(v.name) })));
        setBuyerName(profile?.name || "");
        setNeedsBuyerOnboarding(true);
        return;
      }
      push(
        `Signed in as ${profile.name || "Logikchain User"} (${profile.role}).`,
        "success",
      );
      let nextRoute = roleHome(profile.role);
      try {
        const returnTo = sessionStorage.getItem("lc.returnTo");
        if (returnTo && returnTo.startsWith("/") && !returnTo.startsWith("/login")) {
          sessionStorage.removeItem("lc.returnTo");
          nextRoute = returnTo;
        }
      } catch {
        // ignore storage errors
      }
      nav(nextRoute);
    } catch (err) {
      const attempt = await rustApi.otpFailedAttempt({ phone: `${countryCode}${phone.trim()}` }).catch(() => ({
        failedAttempts: failedAttempts + 1,
        locked: failedAttempts + 1 >= 3,
      }));
      setFailedAttempts(attempt.failedAttempts);
      if (attempt.locked) {
        setOtpLocked(true);
        setFieldError("Locked after 3 failed OTP attempts. Contact Support to unlock.");
      } else {
        const formatted = formatAppError(err, "OTP verification");
        setApiBanner(formatted);
        setFieldError(`${formatted.message} (${3 - attempt.failedAttempts} attempt(s) left)`);
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleCompleteBuyerSetup(e: FormEvent) {
    e.preventDefault();
    if (!buyerName.trim() || !buyerVillageId) {
      setFieldError("Enter your name and select your village to continue.");
      return;
    }
    setLoading(true);
    try {
      await rustApi.completeBuyerOnboarding({ name: buyerName.trim(), villageId: buyerVillageId });
      await refreshProfile();
      push("Welcome! Your Buyer account is ready.", "success");
      nav("/shop", { replace: true });
    } catch (err) {
      setApiBanner(formatAppError(err, "Buyer setup"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <PublicLayout title="Sign in">
      <section className="mx-auto max-w-md px-4 sm:px-6 py-10 sm:py-14">
        <Card className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-xl font-bold tracking-tight text-[#10182C]">Sign in</h1>
            <select
              aria-label="Language"
              value={locale}
              onChange={(e) => setLocale(e.target.value as Locale)}
              className="min-h-[38px] rounded-[8px] border border-[#C3CFD9] bg-white px-2.5 text-xs font-semibold text-[#10182C]"
            >
              {LOCALES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.endonym}
                </option>
              ))}
            </select>
          </div>

          {apiBanner && (
            <ErrorBanner
              tone="danger"
              title={apiBanner.title}
              code={apiBanner.code}
              message={apiBanner.message}
              hint={apiBanner.hint}
              onDismiss={() => setApiBanner(null)}
            />
          )}

          {needsBuyerOnboarding ? (
            <form onSubmit={handleCompleteBuyerSetup} className="space-y-3.5">
              <div className="space-y-1">
                <h2 className="text-base font-bold text-[#10182C]">Complete your Buyer setup</h2>
                <p className="text-xs text-[#526058]">Select your village so we can show upcoming Gigs and local Merchant pickup shops.</p>
              </div>
              <Input
                label="Full Name *"
                value={buyerName}
                onChange={(e) => setBuyerName(e.target.value)}
                placeholder="Enter your name"
              />
              <Select
                label="Village *"
                value={buyerVillageId}
                onChange={(e) => setBuyerVillageId(e.target.value)}
              >
                <option value="">Select your village</option>
                {villages.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </Select>
              {fieldError && <p role="alert" className="text-xs font-medium text-[#B91C1C]">{fieldError}</p>}
              <Button type="submit" size="lg" className="w-full min-h-[44px]" loading={loading}>
                Continue to Shop
              </Button>
            </form>
          ) : !otpSent ? (
            <form onSubmit={handleSendOtp} className="space-y-3.5">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="mobile-number" className="text-xs font-semibold text-[#10182C]">
                  Mobile number
                </label>
                <div className="flex gap-2">
                  <select
                    aria-label="Country code"
                    value={countryCode}
                    onChange={(e) => setCountryCode(e.target.value)}
                    className="min-h-[44px] shrink-0 rounded-[8px] border border-[#CBD2C9] bg-white px-2.5 text-sm font-semibold text-[#10182C] hover:border-[#9CA8A0]"
                  >
                    {COUNTRY_CODES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <input
                    id="mobile-number"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel-national"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="Enter mobile number"
                    className={`min-h-[44px] w-full rounded-[8px] border bg-white px-3.5 text-[#10182C] placeholder:text-[#64748B] transition-colors ${
                      fieldError ? "border-[#B91C1C]" : "border-[#CBD2C9] hover:border-[#9CA8A0]"
                    }`}
                  />
                </div>
                {fieldError && (
                  <p role="alert" className="text-xs font-medium text-[#B91C1C]">
                    {fieldError}
                  </p>
                )}
              </div>
              <Button type="submit" size="lg" className="w-full min-h-[44px]" loading={loading} disabled={otpLocked}>
                <Phone size={16} />
                {loading ? "Sending..." : otpLocked ? "Account locked — contact Support" : "Send OTP"}
              </Button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-3.5">
              <Input
                label="6-digit code"
                inputMode="numeric"
                maxLength={6}
                value={otp}
                onChange={(e) => setOtp(e.target.value)}
                hint={`Sent to ${countryCode} ${phone.trim()}`}
                error={fieldError}
              />
              <div className="flex flex-wrap gap-2">
                <Button type="submit" size="lg" className="flex-1 min-h-[44px]" loading={loading} disabled={otpLocked}>
                  {loading ? "Verifying..." : "Verify"}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="lg"
                  className="min-h-[44px]"
                  disabled={cooldownSec > 0 || otpLocked}
                  onClick={(e) => void handleSendOtp(e as unknown as FormEvent)}
                >
                  {cooldownSec > 0 ? `Resend (${cooldownSec}s)` : "Resend"}
                </Button>
                <Button
                  variant="secondary"
                  size="lg"
                  className="min-h-[44px]"
                  onClick={() => {
                    setOtpSent(false);
                    setFieldError("");
                    setApiBanner(null);
                  }}
                >
                  Change
                </Button>
              </div>
            </form>
          )}
          <div id="recaptcha-container" />
        </Card>
      </section>
    </PublicLayout>
  );
}

function splitFullName(fullName?: string): { first: string; last: string } {
  const parts = (fullName || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { first: "", last: "" };
  return { first: parts[0] ?? "", last: parts.slice(1).join(" ") };
}

export function ProfilePage() {
  const { user, profile, role, updateLocalProfile } = useSession();
  const { locale, setLocale } = useI18n();
  const { push } = useToast();

  const initialSplit = splitFullName(profile?.name);
  const [firstName, setFirstName] = useState(profile?.firstName || initialSplit.first);
  const [lastName, setLastName] = useState(profile?.lastName || initialSplit.last);
  const [photoUrl, setPhotoUrl] = useState(profile?.photoUrl || "");
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const photoInputRef = useRef<HTMLInputElement>(null);

  const [villageId, setVillageId] = useState(profile?.villageId || "");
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
  const [villages, setVillages] = useState<Array<{ id: string; name: string; pincode: string }>>([]);
  const [suppliers, setSuppliers] = useState<Array<{ id: string; name: string }>>([]);

  useEffect(() => {
    const split = splitFullName(profile?.name);
    setFirstName(profile?.firstName || split.first);
    setLastName(profile?.lastName || split.last);
    setPhotoUrl(profile?.photoUrl || "");
    setVillageId(profile?.villageId || "");
    setShopDetails(profile?.shopDetails || "");
    setVehicleNumber(profile?.vehicleNumber || "");
  }, [profile]);

  useEffect(() => {
    void queryDocuments<Record<string, unknown>>(Col.Villages, [], 100)
      .then((res) => {
        if (res.rows.length > 0) {
          setVillages(
            res.rows.map((v) => ({
              id: String(v.id || v.villageId || ""),
              name: String(v.name || ""),
              pincode: String(v.pincode || ""),
            })),
          );
          return;
        }
        return rustApi.getHierarchy().then((r) => {
          if (Array.isArray(r.villages) && r.villages.length > 0) {
            setVillages(
              r.villages.map((v) => ({
                id: String(v.id),
                name: String(v.name),
                pincode: String(v.pincode || ""),
              })),
            );
          }
        });
      })
      .catch(() => {});

    void queryDocuments<Record<string, unknown>>(Col.UserProfiles, [where("role", "==", "supplier")], 100)
      .then((res) => {
        if (res.rows.length > 0) {
          setSuppliers(
            res.rows
              .map((s) => ({
                id: String(s.supplierId || s.supplier_id || s.id || ""),
                name: String(s.businessName || s.business_name || s.display_name || s.name || s.id || "Supplier"),
              }))
              .filter((s) => s.id),
          );
          return;
        }
        return rustApi.listSuppliers().then((r) => {
          if (Array.isArray(r.suppliers)) {
            setSuppliers(
              r.suppliers
                .map((s) => ({
                  id: String(s.supplier_id || s.id || ""),
                  name: String(s.business_name || s.name || s.supplier_id || s.id || "Supplier"),
                }))
                .filter((s) => s.id),
            );
          }
        });
      })
      .catch(() => {});

    if (profile?.id) {
      void rustApi.getConsentStatus(profile.id).then((c) => {
        setConsentVersion(c.latestConsent ? String(c.latestConsent.terms_version) : null);
      }).catch(() => {});
    }
  }, [profile?.id]);

  const navItems = [
    { to: roleHome(role ?? "buyer"), label: "Back to workspace", icon: <ArrowRight size={18} /> },
    { to: "/profile", label: "Profile & Onboarding", icon: <UserCircle size={18} />, end: true },
    { to: "/alerts", label: "Alerts & Chat", icon: <Bell size={18} /> },
  ];

  async function handlePhotoSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !profile?.id) return;

    setUploadingPhoto(true);
    setUploadProgress(0);
    try {
      const storageUid = user?.uid || profile.id;
      const previousUrl = photoUrl;
      const { downloadUrl } = await uploadProfilePicture(storageUid, file, (p) => {
        setUploadProgress(Math.round(p.progressPercentage));
      });
      await updateDoc(doc(getDb(), Col.UserProfiles, profile.id), { photoUrl: downloadUrl });
      setPhotoUrl(downloadUrl);
      updateLocalProfile({ photoUrl: downloadUrl });
      if (previousUrl && previousUrl !== downloadUrl) {
        void deleteProfilePicture(previousUrl).catch(() => {});
      }
      push("Profile picture updated.", "success");
    } catch (err) {
      push(formatAppError(err, "Upload profile picture").message, "error");
    } finally {
      setUploadingPhoto(false);
      setUploadProgress(0);
    }
  }

  async function handleRemovePhoto() {
    if (!profile?.id || !photoUrl) return;
    setUploadingPhoto(true);
    try {
      const previousUrl = photoUrl;
      await updateDoc(doc(getDb(), Col.UserProfiles, profile.id), { photoUrl: "" });
      setPhotoUrl("");
      updateLocalProfile({ photoUrl: undefined });
      void deleteProfilePicture(previousUrl).catch(() => {});
      push("Profile picture removed.", "success");
    } catch (err) {
      push(formatAppError(err, "Remove profile picture").message, "error");
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    if (!profile?.id) return;
    setSaving(true);
    try {
      const trimmedFirst = firstName.trim();
      const trimmedLast = lastName.trim();
      const fullName = [trimmedFirst, trimmedLast].filter(Boolean).join(" ") || "Logikchain User";
      const firestorePatch: Record<string, unknown> = {
        firstName: trimmedFirst,
        lastName: trimmedLast,
        name: fullName,
        display_name: fullName,
      };
      if (villageId) firestorePatch.villageId = villageId;
      if (shopDetails.trim()) firestorePatch.shopDetails = shopDetails.trim();
      if (vehicleNumber.trim()) firestorePatch.vehicleNumber = vehicleNumber.trim();

      await updateDoc(doc(getDb(), Col.UserProfiles, profile.id), firestorePatch);
      updateLocalProfile({
        firstName: trimmedFirst || undefined,
        lastName: trimmedLast || undefined,
        name: fullName,
        villageId,
        locale,
        shopDetails: shopDetails.trim() || undefined,
        vehicleNumber: vehicleNumber.trim() || undefined,
      });
      push("Profile & language preferences saved.", "success");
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
              <p className="text-xs text-[#526058]">
                {role === "support" ? `UID: ${profile?.id} · ` : ""}
                Phone: {profile?.phone || "Not linked"}
              </p>
            </div>
            <Badge tone="accent">{profile?.status ?? "approved"} · {role}</Badge>
          </div>

          <form onSubmit={saveProfile} className="space-y-4">
            <div className="flex flex-wrap items-center gap-4 rounded-[12px] border border-[#E2E6E1] bg-[#F7F8F6] p-3.5">
              {photoUrl ? (
                <img
                  src={photoUrl}
                  alt={firstName || "Profile"}
                  className="h-16 w-16 rounded-full object-cover border border-[#CBD2C9] bg-white shrink-0"
                />
              ) : (
                <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border border-[#CBD2C9] bg-white text-[#526058]">
                  <UserCircle size={36} />
                </div>
              )}
              <div className="flex-1 min-w-[180px] space-y-1.5">
                <div className="text-xs font-bold text-[#141A16]">Profile Picture</div>
                <p className="text-[11px] text-[#526058]">
                  Shown in the top-right account menu. JPG, PNG, WebP or GIF up to 5 MB.
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    onChange={(e) => void handlePhotoSelect(e)}
                    className="hidden"
                    aria-label="Upload profile picture"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={uploadingPhoto}
                    onClick={() => photoInputRef.current?.click()}
                  >
                    <Camera size={14} />
                    {uploadingPhoto
                      ? `Uploading ${uploadProgress}%...`
                      : photoUrl
                        ? "Change photo"
                        : "Add photo"}
                  </Button>
                  {photoUrl && !uploadingPhoto && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => void handleRemovePhoto()}
                    >
                      <Trash size={14} />
                      Remove
                    </Button>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input
                label="First name"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                placeholder="Enter first name"
              />
              <Input
                label="Last name"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                placeholder="Enter last name"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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

              <Select label="Assigned village hub" value={villageId} onChange={(e) => setVillageId(e.target.value)}>
                {!villageId && <option value="">Select village hub</option>}
                {villageId && !villages.some((v) => v.id === villageId) && (
                  <option value={villageId}>{villageId}</option>
                )}
                {villages.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.pincode})
                  </option>
                ))}
              </Select>
            </div>

            {(role === "merchant" || role === "supplier") && (
              <Input
                label="Shop / Depot address"
                value={shopDetails}
                onChange={(e) => setShopDetails(e.target.value)}
                placeholder="Main Bazaar Road, Maddipadu"
              />
            )}

            {role === "vehicle" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label="Vehicle registration number"
                  value={vehicleNumber}
                  onChange={(e) => setVehicleNumber(e.target.value)}
                  placeholder="AP 27 Z 4821"
                />
                <Input
                  label="Associated supplier"
                  value={
                    profile?.supplierId
                      ? suppliers.find((s) => s.id === profile.supplierId)?.name ?? "Assigned supplier"
                      : "Not assigned"
                  }
                  disabled
                  readOnly
                  className="bg-[#EDF2F7] text-[#64748B] border-[#DCE4EC] cursor-not-allowed"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E2E6E1]">
              <Button type="submit" loading={saving} className="min-h-[44px]">
                <CheckCircle size={16} />
                {saving ? "Saving..." : "Save profile & language"}
              </Button>
              {role === "buyer" ? (
                <Button
                  type="button"
                  variant="danger"
                  className="min-h-[44px]"
                  onClick={() => {
                    if (!window.confirm("Deactivate your Buyer account? Active orders or open disputes will block deletion. Financial/audit history is retained.")) return;
                    void rustApi
                      .deleteBuyerAccount({ reason: "Self-service Buyer deactivation" })
                      .then(() => {
                        push("Your Buyer account has been deactivated.", "success");
                        window.location.assign("/");
                      })
                      .catch((err) => push(formatAppError(err, "Account deactivation").message, "error"));
                  }}
                >
                  <Trash size={16} />
                  Delete / Deactivate Account
                </Button>
              ) : (
                <span className="text-[11px] text-[#526058]">
                  Account deactivation for {role} roles requires Support review.
                </span>
              )}
            </div>
          </form>
        </Card>

        <div className="lg:col-span-5 space-y-4">
          <Card className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[#007CB8]">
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
            <div id="recaptcha-container" />
          </Card>

          <Card className="space-y-3">
            <div className="flex items-center gap-2 text-[#007CB8]">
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
              <h2 className="text-sm font-bold text-[#141A16]">Become a Merchant or Driver (UC-01H)</h2>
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
      const fsNotifsPromise = profile?.id
        ? queryDocuments<Record<string, unknown>>(Col.Notifications, [where("userId", "==", profile.id)], 50)
            .then((r) => r.rows)
            .catch(() => [] as Record<string, unknown>[])
        : Promise.resolve([] as Record<string, unknown>[]);

      const [fsNotifs, cRes] = await Promise.all([
        fsNotifsPromise,
        rustApi.listConversations().catch(() => ({ conversations: [], messages: [] })),
      ]);
      if (fsNotifs.length > 0) {
        setNotifications(fsNotifs);
      } else {
        const nRes = await rustApi.listNotifications().catch(() => ({ notifications: [] }));
        setNotifications(nRes.notifications || []);
      }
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
  }, [activeConv, profile?.id]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function markAllRead() {
    try {
      await rustApi.markAllNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1, read: true })));
      window.dispatchEvent(new Event("lc:notifications-updated"));
      push("All notifications marked as read.", "success");
    } catch {
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1, read: true })));
      window.dispatchEvent(new Event("lc:notifications-updated"));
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
    { to: "/alerts", label: "Alerts & Chat", icon: <Bell size={18} />, end: true },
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
            <Badge tone="neutral">{notifications.filter((n) => !n.is_read && !n.read).length} unread</Badge>
          </div>
          {notifications.map((n) => {
            const isRead = Boolean(n.is_read || n.read);
            return (
              <div key={String(n.id)} className="p-4 flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <div className={`text-sm font-semibold ${isRead ? "text-[#526058]" : "text-[#141A16]"}`}>
                    {String(n.title)}
                  </div>
                  {Boolean(n.body) && <div className="text-xs text-[#526058]">{String(n.body)}</div>}
                </div>
                <Badge tone={isRead ? "neutral" : "accent"}>{String(n.category || "alert").replace(/_/g, " ")}</Badge>
              </div>
            );
          })}
        </Card>

        <Card className="lg:col-span-6 space-y-4">
          <div className="flex items-center gap-2">
            <ChatCircleText size={18} className="text-[#007CB8]" />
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
                    ? "border-[#007CB8] bg-[#EBF6FC] text-[#007CB8]"
                    : "border-[#E2E6E1] bg-white text-[#526058]"
                }`}
              >
                {String(c.title)}
              </button>
            ))}
          </div>

          <div className="rounded-[10px] border border-[#DCE4EC] bg-[#F5F9FC] p-3 space-y-2.5 max-h-64 overflow-y-auto">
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
  const { logout, profile } = useSession();
  return (
    <PublicLayout title="Access Restricted">
      <div className="mx-auto max-w-lg px-4 py-16">
        <Card className="space-y-4 text-center">
          <Badge tone="danger">Account {profile?.status === "suspended" ? "Suspended" : "Restricted"}</Badge>
          <h1 className="text-2xl font-bold text-[#141A16]">Access requires approval</h1>
          <p className="text-sm text-[#526058]">
            {profile?.suspension?.reason
              ? `Reason: ${profile.suspension.reason}. Contact Support for assistance.`
              : "Your account is currently pending, unauthorized, or suspended. Contact Support or sign in with an approved account."}
          </p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <a
              href="tel:+918001234567"
              className="inline-flex min-h-[44px] items-center rounded-[8px] bg-[#007CB8] px-4 text-sm font-semibold text-white"
            >
              Call Support
            </a>
            <Button variant="secondary" className="min-h-[44px]" onClick={() => void logout()}>
              Sign out
            </Button>
          </div>
        </Card>
      </div>
    </PublicLayout>
  );
}
