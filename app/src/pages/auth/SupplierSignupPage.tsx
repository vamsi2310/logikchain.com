import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { RecaptchaVerifier } from "firebase/auth";
import { ArrowLeft, CheckCircle, Phone, ShieldCheck } from "@phosphor-icons/react";
import { PublicLayout } from "@/ui/Layout";
import { Badge, Button, Card, ErrorBanner, Input } from "@/ui/primitives";
import { useSession } from "@/state/session";
import { useToast } from "@/state/toast";
import { rustApi } from "@/api/microservices";
import { formatAppError, type FormattedError } from "@/api/errors";
import { getFirebaseAuth } from "@/firebase/app";

const FALLBACK_CATEGORIES = [
  "Grains & Pulses",
  "Cooking Oil",
  "Dairy & Staples",
  "Beverages & Snacks",
  "Personal Care",
  "Household Goods",
];

function isNetworkUnavailableError(err: unknown): boolean {
  return err instanceof TypeError || (err instanceof DOMException && err.name === "AbortError");
}

function normalizeIndianPhone(raw: string): string | null {
  const cleaned = raw.replace(/[\s\-()]/g, "");
  const digits = cleaned.startsWith("+91")
    ? cleaned.slice(3)
    : cleaned.startsWith("91") && cleaned.length === 12
      ? cleaned.slice(2)
      : cleaned.replace(/^0+/, "");
  if (!/^[0-9]{10}$/.test(digits)) return null;
  return `+91${digits}`;
}

export function SupplierSignupPage() {
  const [searchParams] = useSearchParams();
  const selectedPlanId = searchParams.get("plan") || "";
  const nav = useNavigate();
  const { push } = useToast();
  const { user, sendOtp, confirmOtp, refreshProfile } = useSession();

  const signedInPhone = user?.phoneNumber ? normalizeIndianPhone(user.phoneNumber) || user.phoneNumber : "";

  const [companyName, setCompanyName] = useState("");
  const [phone, setPhone] = useState(() => signedInPhone);
  const [gstNumber, setGstNumber] = useState("");
  const [email, setEmail] = useState("");
  const [vehicleCount, setVehicleCount] = useState("");
  const [regionServed, setRegionServed] = useState("");
  const [categories, setCategories] = useState<string[]>(FALLBACK_CATEGORIES);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);

  const [otpSent, setOtpSent] = useState(false);
  const [otp, setOtp] = useState("");
  const [otpVerified, setOtpVerified] = useState(false);
  const [cooldownSec, setCooldownSec] = useState(0);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [otpLocked, setOtpLocked] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState<FormattedError | null>(null);
  const [fieldError, setFieldError] = useState("");
  const recaptchaRef = useRef<RecaptchaVerifier | null>(null);

  useEffect(() => {
    if (signedInPhone) {
      setPhone(signedInPhone);
    }
  }, [signedInPhone]);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const t = window.setTimeout(() => setCooldownSec((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [cooldownSec]);

  useEffect(() => {
    void rustApi
      .listProductCategories(true)
      .then((res) => {
        const list = (res.categories || [])
          .map((c) => String((c as Record<string, unknown>).name || (c as Record<string, unknown>).categoryId || ""))
          .filter(Boolean);
        if (list.length > 0) setCategories(list);
      })
      .catch(() => {
        // keep fallback categories
      });
    return () => {
      recaptchaRef.current?.clear();
      recaptchaRef.current = null;
    };
  }, []);

  function toggleCategory(cat: string) {
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat],
    );
  }

  async function handleSendOtp() {
    setFieldError("");
    setErrorBanner(null);
    if (signedInPhone) {
      setPhone(signedInPhone);
      setFieldError("You are already signed in with a verified phone number.");
      return;
    }
    const fullPhone = normalizeIndianPhone(phone);
    if (!fullPhone) {
      setFieldError("Enter a valid 10-digit mobile number.");
      return;
    }
    setLoading(true);
    try {
      let check: { allowed: boolean; cooldownRemainingSec?: number; locked?: boolean; reason?: string };
      try {
        check = await rustApi.otpCheck({ phone: fullPhone });
      } catch (checkErr) {
        if (!isNetworkUnavailableError(checkErr)) {
          setErrorBanner(formatAppError(checkErr, "OTP security check"));
          return;
        }
        check = { allowed: true, cooldownRemainingSec: 0, locked: false };
      }
      if (check.locked) {
        setOtpLocked(true);
        setFieldError("This phone number is locked after 3 failed OTP attempts. Contact Support to unlock.");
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
      recaptchaRef.current = new RecaptchaVerifier(getFirebaseAuth(), "supplier-recaptcha-container", {
        size: "invisible",
      });
      await sendOtp(fullPhone, recaptchaRef.current);
      setOtpSent(true);
      setCooldownSec(60);
      push("OTP sent to your mobile number.", "success");
    } catch (err) {
      recaptchaRef.current?.clear();
      recaptchaRef.current = null;
      setErrorBanner(formatAppError(err, "OTP dispatch"));
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp() {
    setFieldError("");
    setErrorBanner(null);
    const fullPhone = normalizeIndianPhone(phone);
    if (!fullPhone) {
      setFieldError("Enter a valid 10-digit mobile number.");
      return;
    }
    const code = otp.trim();
    if (!/^[0-9]{6}$/.test(code)) {
      setFieldError("Enter the 6-digit OTP code.");
      return;
    }
    setLoading(true);
    try {
      await confirmOtp(code);
      setOtpVerified(true);
      setFailedAttempts(0);
      setOtpLocked(false);
      push("Phone number verified.", "success");
    } catch (err) {
      const attempt = await rustApi.otpFailedAttempt({ phone: fullPhone }).catch(() => ({
        failedAttempts: failedAttempts + 1,
        locked: failedAttempts + 1 >= 3,
      }));
      setFailedAttempts(attempt.failedAttempts);
      if (attempt.locked) {
        setOtpLocked(true);
        setFieldError("Locked after 3 failed OTP attempts. Contact Support to unlock.");
      } else {
        const formatted = formatAppError(err, "OTP verification");
        setErrorBanner(formatted);
        setFieldError(`${formatted.message} (${Math.max(0, 3 - attempt.failedAttempts)} attempt(s) left)`);
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFieldError("");
    setErrorBanner(null);
    if (!companyName.trim()) {
      setFieldError("Company / Supplier Name is required.");
      return;
    }
    const fullPhone = signedInPhone || normalizeIndianPhone(phone);
    if (!fullPhone) {
      setFieldError("Enter a valid 10-digit mobile number.");
      return;
    }
    const matchesSignedInPhone = Boolean(signedInPhone && fullPhone === signedInPhone);
    if (!otpVerified && !matchesSignedInPhone) {
      setFieldError("Verify your phone number with OTP before creating your account.");
      return;
    }
    setLoading(true);
    try {
      await rustApi.supplierSignup({
        companyName: companyName.trim(),
        phone: fullPhone,
        gstNumber: gstNumber.trim() || undefined,
        email: email.trim() || undefined,
        vehicleCount: vehicleCount.trim() ? Number(vehicleCount) : undefined,
        regionServed: regionServed.trim() || undefined,
        productCategories: selectedCategories.length > 0 ? selectedCategories : undefined,
        selectedPlanId: selectedPlanId || undefined,
        idempotencyKey: `sup_signup_${fullPhone}_${Date.now()}`,
      });
      await (user ?? getFirebaseAuth().currentUser)?.getIdToken(true);
      await refreshProfile();
      push("Supplier account created in pending status. You can preview the portal and draft Inventory & Routes while Support approves your account.", "success");
      nav("/dashboard", { replace: true });
    } catch (err) {
      setErrorBanner(formatAppError(err, "Create supplier account"));
    } finally {
      setLoading(false);
    }
  }

  const isPhoneVerified = otpVerified || Boolean(signedInPhone && normalizeIndianPhone(phone) === signedInPhone);

  return (
    <PublicLayout title="Create Supplier Account">
      <div className="mx-auto max-w-2xl px-4 sm:px-6 py-10 space-y-6">
        <Link
          to="/suppliers"
          className="inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-[#007CB8] hover:underline"
        >
          <ArrowLeft size={16} />
          Back to Supplier Requirements
        </Link>

        <Card className="space-y-6">
          <div className="space-y-2">
            <Badge tone="accent">Supplier Onboarding</Badge>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#141A16]">
              Create Supplier Account
            </h1>
            <p className="text-sm text-[#526058]">
              Only <strong>Company / Supplier Name</strong> and <strong>Phone Number</strong> (OTP verified) are mandatory. Your account starts in <strong>pending</strong> status so you can preview the portal and draft Inventory &amp; Routes while Support approves active Gig publishing.
            </p>
            {selectedPlanId && (
              <div className="inline-flex items-center gap-1.5 rounded-full bg-[#E6F4F1] px-3 py-1 text-xs font-semibold text-[#0A7B71]">
                <CheckCircle size={14} weight="fill" />
                Selected plan: {selectedPlanId}
              </div>
            )}
          </div>

          {errorBanner && (
            <ErrorBanner
              tone="danger"
              title={errorBanner.title}
              message={errorBanner.message}
              code={errorBanner.code}
              hint={errorBanner.hint}
              onDismiss={() => setErrorBanner(null)}
            />
          )}
          {fieldError && (
            <div className="rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-semibold text-[#B91C1C]">
              {fieldError}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <Input
                  label="Company / Supplier Name *"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="Sri Lakshmi Wholesale Distributors"
                  maxLength={120}
                  required
                />
              </div>

              <div className="sm:col-span-2 space-y-2">
                <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
                  <div className="flex-1">
                    <Input
                      label="Phone Number (+91) *"
                      type="tel"
                      value={phone}
                      onChange={(e) => {
                        if (signedInPhone) return;
                        setPhone(e.target.value);
                        setOtpVerified(false);
                        setOtpSent(false);
                        setOtp("");
                        setFailedAttempts(0);
                        setOtpLocked(false);
                        setCooldownSec(0);
                      }}
                      placeholder="9876543210"
                      required
                      disabled={isPhoneVerified}
                    />
                  </div>
                  {!isPhoneVerified && (
                    <Button
                      type="button"
                      variant="secondary"
                      loading={loading && !otpSent}
                      disabled={cooldownSec > 0 || otpLocked}
                      onClick={() => void handleSendOtp()}
                      className="min-h-[44px] shrink-0"
                    >
                      <Phone size={16} />
                      {otpLocked
                        ? "Locked"
                        : cooldownSec > 0
                          ? `Resend (${cooldownSec}s)`
                          : otpSent
                            ? "Resend OTP"
                            : "Send OTP"}
                    </Button>
                  )}
                </div>

                {otpSent && !isPhoneVerified && (
                  <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
                    <div className="flex-1">
                      <Input
                        label="6-Digit OTP Verification Code *"
                        value={otp}
                        onChange={(e) => setOtp(e.target.value)}
                        placeholder="123456"
                        maxLength={6}
                      />
                    </div>
                    <Button
                      type="button"
                      loading={loading}
                      disabled={otpLocked}
                      onClick={() => void handleVerifyOtp()}
                      className="min-h-[44px] shrink-0"
                    >
                      <ShieldCheck size={16} />
                      Verify OTP
                    </Button>
                  </div>
                )}

                {isPhoneVerified && (
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0A7B71]">
                    <CheckCircle size={15} weight="fill" />
                    {signedInPhone && !otpVerified
                      ? "Using your signed-in verified phone number"
                      : "Phone number verified via OTP"}
                  </div>
                )}
              </div>

              <Input
                label="GST Number (Optional)"
                value={gstNumber}
                onChange={(e) => setGstNumber(e.target.value)}
                placeholder="37ABCDE1234F1Z5"
                maxLength={20}
              />

              <Input
                label="Email ID (Optional)"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ops@yourcompany.com"
              />

              <Input
                label="Number of Vehicles (Optional)"
                type="number"
                min={0}
                value={vehicleCount}
                onChange={(e) => setVehicleCount(e.target.value)}
                placeholder="e.g. 3"
              />

              <Input
                label="Region Served (Optional)"
                value={regionServed}
                onChange={(e) => setRegionServed(e.target.value)}
                placeholder="e.g. Ongole & Maddipadu"
                maxLength={160}
              />
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-[#141A16]">
                Product Categories (Optional)
              </div>
              <div className="flex flex-wrap gap-2">
                {categories.map((cat) => {
                  const active = selectedCategories.includes(cat);
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => toggleCategory(cat)}
                      className={`min-h-[44px] rounded-full border px-3.5 text-xs font-semibold transition-colors ${
                        active
                          ? "bg-[#10182C] border-[#10182C] text-white"
                          : "bg-white border-[#CBD2C9] text-[#141A16] hover:bg-[#F5F9FC]"
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>
            </div>

            <div id="supplier-recaptcha-container" />

            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#E2E6E1]">
              <Link
                to="/login"
                className="inline-flex min-h-[44px] items-center text-xs font-semibold text-[#007CB8] hover:underline"
              >
                Already have an account? Sign In
              </Link>
              <Button
                type="submit"
                loading={loading}
                disabled={!companyName.trim() || !isPhoneVerified}
                className="min-h-[48px] px-6"
              >
                Create Supplier Account
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </PublicLayout>
  );
}
