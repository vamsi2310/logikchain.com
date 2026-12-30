import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { RecaptchaVerifier } from "firebase/auth";
import { doc, updateDoc } from "firebase/firestore";
import {
  ShieldCheck,
  Phone,
  UserCircle,
  Bell,
  ArrowRight,
  DownloadSimple,
  CheckCircle,
  MapPin,
  Camera,
  Trash,
} from "@phosphor-icons/react";
import { PublicLayout, WorkspaceLayout } from "@/ui/Layout";
import { Badge, Button, Card, ErrorBanner, Input, Select } from "@/ui/primitives";
import { useSession, roleHome } from "@/state/session";
import { useToast } from "@/state/toast";
import { useOnline } from "@/state/offline";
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

function normalizeE164Phone(countryCode: string, rawPhone: string): string | null {
  const rawDigits = rawPhone.replace(/[\s\-()]/g, "");
  const ccDigits = countryCode.replace("+", "");
  const digits = rawDigits.startsWith(countryCode)
    ? rawDigits.slice(countryCode.length)
    : rawDigits.startsWith(ccDigits) && rawDigits.length > 10
      ? rawDigits.slice(ccDigits.length)
      : rawDigits.replace(/^0+/, "");

  if (countryCode === "+91") {
    if (!/^[0-9]{10}$/.test(digits)) return null;
  } else if (!/^[0-9]{7,15}$/.test(digits)) {
    return null;
  }
  return `${countryCode}${digits}`;
}

function isNetworkUnavailableError(err: unknown): boolean {
  return err instanceof TypeError || (err instanceof DOMException && err.name === "AbortError");
}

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

  if (user && profile?.role) {
    return <Navigate to={roleHome(profile.role)} replace />;
  }

  async function handleSendOtp(e: FormEvent) {
    e.preventDefault();
    setFieldError("");
    setApiBanner(null);
    const fullPhone = normalizeE164Phone(countryCode, phone);
    if (!fullPhone) {
      setFieldError(
        countryCode === "+91"
          ? "Enter a valid 10-digit mobile number."
          : "Enter a valid mobile number.",
      );
      return;
    }

    setLoading(true);
    try {
      let check: { allowed: boolean; cooldownRemainingSec?: number; locked?: boolean; reason?: string };
      try {
        check = await rustApi.otpCheck({ phone: fullPhone });
      } catch (checkErr) {
        if (!isNetworkUnavailableError(checkErr)) {
          setApiBanner(formatAppError(checkErr, "OTP security check"));
          return;
        }
        check = { allowed: true, cooldownRemainingSec: 0, locked: false };
      }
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
      if (check.allowed === false) {
        setFieldError(check.reason || "OTP requests are currently blocked for this number.");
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
    const normalizedPhone = normalizeE164Phone(countryCode, phone) ?? `${countryCode}${phone.replace(/[\s\-()]/g, "")}`;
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
      const attempt = await rustApi.otpFailedAttempt({ phone: normalizedPhone }).catch(() => ({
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
        setFieldError(`${formatted.message} (${Math.max(0, 3 - attempt.failedAttempts)} attempt(s) left)`);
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
          <h1 className="text-xl font-bold tracking-tight text-[#10182C]">Sign in</h1>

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
  const { user, profile, role, updateLocalProfile, logout } = useSession();
  const { locale, setLocale } = useI18n();
  const { push } = useToast();
  const nav = useNavigate();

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

    if (profile?.id) {
      void rustApi.getConsentStatus(profile.id).then((c) => {
        setConsentVersion(c.latestConsent ? String(c.latestConsent.terms_version) : null);
      }).catch(() => {});
    }
  }, [profile?.id]);

  const navItems = [
    { to: roleHome(role ?? "buyer"), label: "Back to workspace", icon: <ArrowRight size={18} /> },
    { to: "/profile", label: "Profile & Onboarding", icon: <UserCircle size={18} />, end: true },
    { to: "/alerts", label: "Alerts", icon: <Bell size={18} /> },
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
      push("Village addition request submitted for Support review.", "success");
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
      push("Partner role upgrade submitted to Operations Desk.", "success");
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

            {(role === "merchant" || role === "vehicle" || role === "supplier") && (
              <div className="rounded-xl border border-[#E2E6E1] bg-[#F7F8F6] px-3.5 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-bold text-[#141A16]">
                    {role === "merchant"
                      ? "Shop Profile (multiple shops supported)"
                      : role === "vehicle"
                        ? "Vehicle Profile (multiple vehicles supported)"
                        : "Company Profile"}
                  </div>
                  <div className="text-[#526058]">
                    Managed separately from your Personal Profile.
                  </div>
                </div>
                <Link
                  to={
                    role === "merchant"
                      ? "/shop-profile"
                      : role === "vehicle"
                        ? "/vehicle-profile"
                        : "/company-profile"
                  }
                  className="inline-flex min-h-[44px] items-center rounded-[10px] border border-[#CBD2C9] bg-white px-3 font-bold text-[#0A7B71] hover:border-[#0A7B71] whitespace-nowrap"
                >
                  Open{" "}
                  {role === "merchant"
                    ? "Shop Profile"
                    : role === "vehicle"
                      ? "Vehicle Profile"
                      : "Company Profile"}
                  &nbsp;&rarr;
                </Link>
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
                      .then(async () => {
                        await logout();
                        push("Your Buyer account has been deactivated.", "success");
                        nav("/", { replace: true });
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
  const { online } = useOnline();
  const { push } = useToast();
  const nav = useNavigate();
  const [notifications, setNotifications] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const apiRes = await rustApi.listMyNotifications().catch(() => null);
      if (apiRes && Array.isArray(apiRes.notifications) && apiRes.notifications.length > 0) {
        setNotifications(apiRes.notifications);
        return;
      }
      if (profile?.id) {
        const fsRes = await queryDocuments<Record<string, unknown>>(
          Col.Notifications,
          [where("userId", "==", profile.id)],
          50,
        ).catch(() => ({ rows: [] as Record<string, unknown>[] }));
        if (fsRes.rows.length > 0) {
          setNotifications(fsRes.rows);
          return;
        }
      }
      setNotifications(apiRes?.notifications || []);
    } catch (err) {
      setNotifications([]);
      push(formatAppError(err, "Load alerts").message, "error");
    } finally {
      setLoading(false);
    }
  }, [profile?.id, push]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function markAllRead() {
    if (!online) {
      push("Internet connection required to update notifications.", "error");
      return;
    }
    try {
      await rustApi.markAllNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1, read: true, status: "viewed" })));
      window.dispatchEvent(new Event("lc:notifications-updated"));
      push("All notifications marked as read.", "success");
    } catch (err) {
      push(formatAppError(err, "Mark notifications read").message, "error");
    }
  }

  function handleNotificationClick(n: Record<string, unknown>) {
    const id = String(n.id || n.notificationId || "");
    const rawLink = typeof n.deepLink === "string"
      ? n.deepLink
      : typeof n.deep_link === "string"
        ? n.deep_link
        : "";
    if (id) {
      if (!n.is_read && !n.read) {
        setNotifications((prev) =>
          prev.map((item) =>
            String(item.id || item.notificationId || "") === id
              ? { ...item, is_read: 1, read: true, status: "clicked" }
              : item,
          ),
        );
      }
      if (online) {
        void rustApi.markNotificationClicked(id).catch(() => {});
        void rustApi.markNotificationRead(id).catch(() => {});
        window.dispatchEvent(new Event("lc:notifications-updated"));
      }
    }
    if (rawLink && rawLink.startsWith("/") && !rawLink.startsWith("//")) {
      nav(rawLink);
    }
  }

  const navItems = [
    { to: roleHome(role ?? "buyer"), label: "Workspace", icon: <ArrowRight size={18} /> },
    { to: "/profile", label: "Profile", icon: <UserCircle size={18} /> },
    { to: "/alerts", label: "Alerts", icon: <Bell size={18} />, end: true },
  ];

  const unreadCount = notifications.filter((n) => !n.is_read && !n.read && n.status !== "viewed" && n.status !== "clicked").length;

  return (
    <WorkspaceLayout
      title="Notifications"
      roleLabel={role ?? "buyer"}
      navItems={navItems}
      actions={
        <Button size="sm" variant="secondary" disabled={!online || unreadCount === 0} onClick={() => void markAllRead()}>
          Mark all read
        </Button>
      }
    >
      <div className="max-w-3xl space-y-4">
        {!online && (
          <ErrorBanner
            tone="warning"
            title="Offline — Read Only"
            message="You can view cached alerts offline, but marking alerts as read requires an active connection."
          />
        )}

        <Card padding="p-0" className="divide-y divide-[#E2E6E1]">
          <div className="p-4 flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#141A16]">Platform Alerts</h2>
            <Badge tone="neutral">{unreadCount} unread</Badge>
          </div>
          {loading ? (
            <div className="p-6 text-center text-xs text-[#526058]">Loading alerts...</div>
          ) : notifications.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#526058]">
              No alerts yet. Order, dispatch, and account updates will appear here.
            </div>
          ) : (
            notifications.map((n, idx) => {
              const isRead = Boolean(n.is_read || n.read || n.status === "viewed" || n.status === "clicked");
              const rawLink = typeof n.deepLink === "string"
                ? n.deepLink
                : typeof n.deep_link === "string"
                  ? n.deep_link
                  : "";
              const hasSafeLink = Boolean(rawLink && rawLink.startsWith("/") && !rawLink.startsWith("//"));
              return (
                <button
                  key={String(n.id || n.notificationId || `notif-${idx}`)}
                  type="button"
                  onClick={() => handleNotificationClick(n)}
                  className="w-full min-h-[44px] p-4 flex items-start justify-between gap-3 text-left transition-colors hover:bg-[#F5F9FC]"
                >
                  <div className="space-y-0.5">
                    <div className={`text-sm font-semibold ${isRead ? "text-[#526058]" : "text-[#141A16]"}`}>
                      {String(n.title || "Notification")}
                    </div>
                    {Boolean(n.body) && <div className="text-xs text-[#526058]">{String(n.body)}</div>}
                    {hasSafeLink && <div className="text-[11px] font-semibold text-[#007CB8]">Open details →</div>}
                  </div>
                  <Badge tone={isRead ? "neutral" : "accent"}>{String(n.category || "alert").replace(/_/g, " ")}</Badge>
                </button>
              );
            })
          )}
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
