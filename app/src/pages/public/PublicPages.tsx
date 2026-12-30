import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  ArrowRight,
  CheckCircle,
  ClipboardText,
  CurrencyInr,
  DeviceMobile,
  MapPin,
  Package,
  PhoneCall,
  ShieldCheck,
  Truck,
} from "@phosphor-icons/react";
import { PublicLayout } from "@/ui/Layout";
import { Badge, Card } from "@/ui/primitives";
import { rustApi } from "@/api/microservices";
import { useI18n } from "@/state/locale";
import { roleHome, useSession } from "@/state/session";
import { ROLE_THEMES } from "@/ui/roleTheme";
import type { UserRole } from "@/types/domain";

interface PublicStats {
  suppliersCount: number;
  districtsServedCount: number;
  merchantsCount: number;
  ordersServedCount: number;
}

interface PublicPlan {
  planId: string;
  name: string;
  priceInr: number | null;
  billingCycle: string;
  highlights: string[];
  targetRole: string;
  description?: string;
}

const ROLE_ORDER: UserRole[] = ["supplier", "merchant", "vehicle", "buyer"];

const CARD_META: Record<
  Exclude<UserRole, "support">,
  { titleKey: string; descKey: string; btnKey: string; buttonBg: string; to: string; primary?: boolean }
> = {
  supplier: {
    titleKey: "supplierTitle",
    descKey: "supplierDesc",
    btnKey: "supplierBtn",
    buttonBg: "bg-[#10182C] hover:bg-[#1E293B] text-white",
    to: "/suppliers",
    primary: true,
  },
  merchant: {
    titleKey: "shopTitle",
    descKey: "shopDesc",
    btnKey: "shopBtn",
    buttonBg: "bg-[#0A7B71] hover:bg-[#085C54] text-white",
    to: "/login",
  },
  vehicle: {
    titleKey: "driverTitle",
    descKey: "driverDesc",
    btnKey: "driverBtn",
    buttonBg: "bg-[#D85604] hover:bg-[#B84602] text-white",
    to: "/login",
  },
  buyer: {
    titleKey: "buyGoodsTitle",
    descKey: "buyGoodsDesc",
    btnKey: "buyGoodsBtn",
    buttonBg: "bg-[#007CB8] hover:bg-[#006396] text-white",
    to: "/login",
  },
};

function formatStat(val: number, fallback: string): string {
  return val > 0 ? val.toLocaleString("en-IN") : fallback;
}

export function PublicHomePage() {
  const [stats, setStats] = useState<PublicStats>({
    suppliersCount: 0,
    districtsServedCount: 0,
    merchantsCount: 0,
    ordersServedCount: 0,
  });
  const [plans, setPlans] = useState<PublicPlan[]>([]);
  const navigate = useNavigate();
  const location = useLocation();
  const { user, role } = useSession();
  const { t } = useI18n();

  useEffect(() => {
    if (location.hash) {
      const target = document.querySelector(location.hash);
      if (target) target.scrollIntoView({ behavior: "smooth" });
    }
  }, [location.hash]);

  useEffect(() => {
    void Promise.allSettled([rustApi.getPublicStats(), rustApi.listSupplierPlans()]).then(([sRes, pRes]) => {
      if (sRes.status === "fulfilled" && sRes.value) {
        setStats({
          suppliersCount: Number(sRes.value.suppliersCount ?? 0),
          districtsServedCount: Number(sRes.value.districtsServedCount ?? 0),
          merchantsCount: Number(sRes.value.merchantsCount ?? 0),
          ordersServedCount: Number(sRes.value.ordersServedCount ?? 0),
        });
      }
      if (pRes.status === "fulfilled" && Array.isArray(pRes.value.plans)) {
        const parsePrice = (val: unknown): number | null => {
          if (typeof val === "number" && Number.isFinite(val)) return val;
          if (val !== undefined && val !== null && val !== "") {
            const n = Number(val);
            if (Number.isFinite(n)) return n;
          }
          return null;
        };
        setPlans(
          pRes.value.plans
            .map((p: Record<string, unknown>) => {
              const rawPrice = p.monthly_price ?? p.priceInr ?? p.monthlyPrice;
              const rawFeatures = Array.isArray(p.features)
                ? p.features
                : Array.isArray(p.highlights)
                  ? p.highlights
                  : [];
              return {
                planId: String(p.planId || p.id || ""),
                name: String(p.name || ""),
                priceInr: parsePrice(rawPrice),
                billingCycle: String(p.billingCycle || p.billing_cycle || "monthly"),
                highlights: rawFeatures.map(String).filter((s) => s.trim().length > 0),
                targetRole: String(p.targetRole || p.target_role || "supplier"),
                description: p.description ? String(p.description) : undefined,
              };
            })
            .filter((p) => p.planId && p.name)
            .sort((a, b) => (a.priceInr ?? Number.MAX_SAFE_INTEGER) - (b.priceInr ?? Number.MAX_SAFE_INTEGER)),
        );
      }
    });
  }, []);

  const statItems = [
    { label: t("statSuppliers"), value: formatStat(stats.suppliersCount, t("statGrowing")) },
    { label: t("statDistricts"), value: formatStat(stats.districtsServedCount, t("statLaunching")) },
    { label: t("statMerchants"), value: formatStat(stats.merchantsCount, t("statGrowing")) },
    { label: t("statOrders"), value: formatStat(stats.ordersServedCount, t("statLaunching")) },
  ];

  const glossaryTerms = [
    { term: "Inventory", def: "Your product catalog, prices, stock quantities, and handling rules." },
    { term: "Pamphlet", def: "A reusable SKU allocation and daily price list attached to a Gig." },
    { term: "Route", def: "An ordered list of village stops covered by a delivery run." },
    { term: "Gig", def: "A scheduled delivery run connecting a Route, Pamphlet, Driver, and Vehicle." },
    { term: "Order Cutoff", def: "The deadline before Gig departure for placing wholesale or advance orders." },
    { term: "Pickup Code", def: "A 6-digit code confirming safe parcel handover between Driver, Merchant, and Buyer." },
  ];

  const benefits = [
    {
      icon: Package,
      title: "Full Inventory & Pamphlet Control",
      body: "Manage SKUs once, allocate stock into reusable Pamphlets, and prevent over-allocation automatically.",
    },
    {
      icon: Truck,
      title: "Predictable Scheduled Gigs",
      body: "Plan Routes in advance, schedule Gigs at least 24 hours ahead, and enforce a clear Order Cutoff.",
    },
    {
      icon: CurrencyInr,
      title: "Protected Cash, Credit & Payouts",
      body: "Every rupee, Merchant Credit limit, and verified Payout is recorded cleanly with an audit trail.",
    },
    {
      icon: DeviceMobile,
      title: "One Web App for Everyone",
      body: "Suppliers, Merchants, Drivers, and Buyers all use the same fast Web App in any browser.",
    },
  ];

  const trustPoints = [
    "24-hour advance Gig scheduling with clear Order Cutoff",
    "6-digit Pickup Code verification for every parcel handover",
    "Support approval gating before active Gig publishing",
    "Immutable audit record for operational and financial changes",
    "GST and TDS ready records for clean daily accounting",
    "Zero vehicle numbers or private business data shown publicly",
  ];

  const faqs = [
    {
      q: "Who pays to use Logikchain?",
      a: "Regional wholesale Suppliers are our paying customers. Buyers sign in free to order from scheduled Gigs and collect at their local Merchant shop.",
    },
    {
      q: "What do I need to create a Supplier account?",
      a: "Only your Company / Supplier Name and an OTP-verified Phone Number are mandatory. GST Number, Email ID, Number of Vehicles, Region Served, and Product Categories are optional.",
    },
    {
      q: "What happens right after I sign up as a Supplier?",
      a: "Your account starts in pending status. You can preview the Supplier Portal and add draft Inventory and Routes right away, while Support approves your account for active Gig publishing.",
    },
    {
      q: "What is the difference between a Pamphlet, a Route, and a Gig?",
      a: "A Pamphlet is your list of products and prices. A Route is your ordered sequence of village stops. A Gig combines a Pamphlet, a Route, a Driver, and a Vehicle into one scheduled delivery run.",
    },
    {
      q: "Do my Drivers or Merchants need to install a separate native app?",
      a: "No. Logikchain runs as a single lightweight Web App accessible on desktop and mobile browsers.",
    },
  ];

  return (
    <PublicLayout title="Logikchain — Supply Villages on Schedule">
      {/* 1. Hero Section (single language selector lives in PublicLayout header) */}
      <section className="border-b border-[#E2E6E1] bg-white">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 pt-10 pb-12 lg:pt-14 lg:pb-16 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7 space-y-5">
            <Badge tone="accent">{t("heroBadge")}</Badge>

            <h1 className="text-4xl md:text-5xl lg:text-[56px] font-bold tracking-tight leading-[1.08] text-[#141A16]">
              {t("heroTitle")}
            </h1>

            <p className="text-base md:text-lg text-[#526058] leading-relaxed max-w-[58ch]">
              {t("heroSubtitle")}
            </p>

            {!user && (
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  to="/login"
                  className="inline-flex min-h-[52px] items-center gap-2.5 rounded-[12px] bg-[#007CB8] px-6 text-base font-bold text-white whitespace-nowrap shadow-xs transition-colors hover:bg-[#006396]"
                >
                  <span>{t("buyerSignIn")}</span>
                  <ArrowRight size={18} weight="bold" />
                </Link>

                <Link
                  to="/suppliers"
                  className="inline-flex min-h-[52px] items-center gap-2.5 rounded-[12px] bg-[#10182C] px-6 text-base font-bold text-white whitespace-nowrap shadow-xs transition-colors hover:bg-[#1E293B]"
                >
                  <span>{t("iAmSupplier")}</span>
                  <ArrowRight size={18} weight="bold" />
                </Link>
              </div>
            )}
          </div>

          {/* Aggregate-only Platform Snapshot Card */}
          <div className="lg:col-span-5">
            <Card className="space-y-4 bg-[#F5F9FC] border-[#C3CFD9]">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-[#526058]">
                    Platform Snapshot
                  </p>
                  <p className="text-base font-bold text-[#141A16]">
                    Logikchain Network Reach
                  </p>
                </div>
                <Badge tone="accent">Live Aggregate</Badge>
              </div>

              <div className="grid grid-cols-2 gap-3">
                {statItems.map((item) => (
                  <div
                    key={item.label}
                    className="rounded-[12px] border border-[#E2E6E1] bg-white p-4 space-y-1"
                  >
                    <div className="text-xs text-[#526058]">{item.label}</div>
                    <div className="text-xl font-bold text-[#141A16] tabular-nums">
                      {item.value}
                    </div>
                  </div>
                ))}
              </div>

              <p className="text-xs text-[#526058] leading-snug">
                Public summary shows totals only — no vehicle numbers, Gig details, Supplier info, or Merchant info.
              </p>
            </Card>
          </div>
        </div>
      </section>

      {/* 2. Why Suppliers Choose Logikchain */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 py-12 space-y-6">
        <div className="space-y-1.5">
          <Badge tone="neutral">For Wholesale Suppliers</Badge>
          <h2 className="text-2xl md:text-3xl font-bold tracking-tight text-[#141A16]">
            Why Suppliers Choose Logikchain
          </h2>
          <p className="text-sm md:text-base text-[#526058] max-w-[62ch]">
            Built to help regional Suppliers grow their online presence, serve more village shops, and keep every delivery and rupee accurate.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {benefits.map((b) => {
            const Icon = b.icon;
            return (
              <Card key={b.title} className="space-y-2.5">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-[10px] bg-[#E6F4F1] text-[#0A7B71]">
                  <Icon size={20} weight="duotone" />
                </span>
                <h3 className="text-base font-bold text-[#141A16]">{b.title}</h3>
                <p className="text-sm text-[#526058] leading-relaxed">{b.body}</p>
              </Card>
            );
          })}
        </div>
      </section>

      {/* 3. How Logikchain Works (4 Steps) */}
      <section id="how-it-works" className="border-y border-[#E2E6E1] bg-white">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 py-12 space-y-6">
          <div className="space-y-1.5">
            <h2 className="text-2xl md:text-3xl font-bold tracking-tight text-[#141A16]">
              {t("howItWorksTitle")}
            </h2>
            <p className="text-sm md:text-base text-[#526058] max-w-[62ch]">
              The same simple workflow and exact same terms inside both this website and your workspace.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { step: "1", title: t("step1Title"), body: t("step1Body") },
              { step: "2", title: t("step2Title"), body: t("step2Body") },
              { step: "3", title: t("step3Title"), body: t("step3Body") },
              { step: "4", title: t("step4Title"), body: t("step4Body") },
            ].map((item) => (
              <div key={item.step} className="rounded-[14px] border border-[#DCE4EC] bg-[#F5F9FC] p-5 space-y-2.5">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#10182C] text-sm font-bold text-white">
                  {item.step}
                </span>
                <h3 className="text-base font-bold text-[#141A16]">{item.title}</h3>
                <p className="text-sm text-[#526058] leading-relaxed">{item.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 4. Key Terms at a Glance */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 py-12 space-y-6">
        <div className="space-y-1.5">
          <h2 className="text-2xl md:text-3xl font-bold tracking-tight text-[#141A16]">
            Key Terms at a Glance
          </h2>
          <p className="text-sm md:text-base text-[#526058] max-w-[62ch]">
            One clear word for every feature — so Suppliers, Merchants, Drivers, and Buyers stay aligned.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {glossaryTerms.map((g) => (
            <Card key={g.term} className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 text-sm font-bold text-[#10182C]">
                <ClipboardText size={16} className="text-[#0A7B71]" />
                {g.term}
              </div>
              <p className="text-sm text-[#526058] leading-snug">{g.def}</p>
            </Card>
          ))}
        </div>
      </section>

      {/* 5. Who Uses Logikchain (Supplier primary) */}
      <section className="border-y border-[#E2E6E1] bg-white">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 py-12 space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1.5">
              <h2 className="text-2xl md:text-3xl font-bold tracking-tight text-[#141A16]">
                {t("whatToDo")}
              </h2>
              <p className="text-sm md:text-base text-[#526058] max-w-[60ch]">
                {t("whatToDoSub")}
              </p>
            </div>
            <Link
              to="/login"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-[#CBD2C9] bg-white px-4 text-xs font-semibold text-[#141A16] hover:bg-[#F7F8F6]"
            >
              Support Sign In &rarr;
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {ROLE_ORDER.map((rKey) => {
              if (rKey === "support") return null;
              const theme = ROLE_THEMES[rKey];
              const meta = CARD_META[rKey];
              return (
                <div
                  key={rKey}
                  className={`rounded-[16px] border-2 overflow-hidden flex flex-col justify-between transition-all shadow-xs ${theme.cardSurfaceClass}`}
                >
                  <div>
                    <div className="aspect-[16/9] w-full overflow-hidden bg-white border-b border-black/5">
                      <img
                        src={theme.image}
                        alt={t(meta.titleKey)}
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <div className="p-4 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-lg font-bold text-[#141A16]">{t(meta.titleKey)}</h3>
                        {meta.primary && <Badge tone="accent">Primary</Badge>}
                      </div>
                      <p className="text-sm text-[#526058] leading-snug">{t(meta.descKey)}</p>
                    </div>
                  </div>

                  <div className="p-4 pt-0">
                    <button
                      type="button"
                      onClick={() => navigate(user && role ? roleHome(role) : meta.to)}
                      className={`flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[10px] px-4 text-sm font-bold transition-colors ${meta.buttonBg}`}
                    >
                      <span>{t(meta.btnKey)}</span>
                      <ArrowRight size={16} weight="bold" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 6. Public Supplier Plans & Pricing */}
      <section id="plans" className="mx-auto max-w-7xl px-4 sm:px-6 py-12 space-y-6">
        <div className="space-y-1.5">
          <h2 className="text-2xl md:text-3xl font-bold tracking-tight text-[#141A16]">
            {t("plansTitle")}
          </h2>
          <p className="text-sm md:text-base text-[#526058] max-w-[62ch]">
            Transparent pricing for Suppliers. Choose a plan to start your account in pending status while we review and activate it.
          </p>
        </div>

        {plans.length === 0 ? (
          <Card className="p-6 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-sm font-bold text-[#141A16]">Flexible Supplier Plans</div>
              <p className="text-xs text-[#526058]">
                Plan rates are configured live for each region. Create your Supplier account or call onboarding support to get started.
              </p>
            </div>
            <Link
              to="/signup/supplier"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] bg-[#10182C] px-4 text-sm font-bold text-white hover:bg-[#1E293B]"
            >
              {t("createSupplierAccount")}
              <ArrowRight size={16} />
            </Link>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {plans.map((plan) => (
              <Card key={plan.planId} className="flex flex-col justify-between space-y-4">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-lg font-bold text-[#141A16]">{plan.name}</h3>
                    <Badge tone="neutral">{plan.billingCycle}</Badge>
                  </div>
                  {plan.description && (
                    <p className="text-xs text-[#526058] leading-snug">{plan.description}</p>
                  )}
                  <div className="text-3xl font-bold text-[#141A16] tabular-nums">
                    {plan.priceInr !== null ? `₹${plan.priceInr.toLocaleString("en-IN")}` : "Custom"}
                    {plan.priceInr !== null && (
                      <span className="text-sm font-normal text-[#526058]"> / {plan.billingCycle}</span>
                    )}
                  </div>
                  {plan.highlights.length > 0 && (
                    <ul className="space-y-1.5 text-sm text-[#526058]">
                      {plan.highlights.map((h) => (
                        <li key={h} className="flex items-start gap-2">
                          <CheckCircle size={16} weight="fill" className="mt-0.5 shrink-0 text-[#0A7B71]" />
                          <span>{h}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <Link
                  to={`/signup/supplier?plan=${encodeURIComponent(plan.planId)}`}
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[10px] bg-[#10182C] px-4 text-sm font-bold text-white hover:bg-[#1E293B]"
                >
                  <span>{t("createSupplierAccount")}</span>
                  <ArrowRight size={16} />
                </Link>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* 7. Platform Coverage & Scale (Aggregate Only) */}
      <section id="coverage" className="border-y border-[#E2E6E1] bg-white">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 py-12 space-y-6">
          <div className="space-y-1.5">
            <h2 className="text-2xl md:text-3xl font-bold tracking-tight text-[#141A16]">
              {t("villagesTitle")}
            </h2>
            <p className="text-sm md:text-base text-[#526058] max-w-[62ch]">
              High-level totals only — protecting Supplier, Merchant, Driver, and Buyer privacy.
            </p>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {statItems.map((item) => (
              <Card key={item.label} className="space-y-1 bg-[#F5F9FC] border-[#DCE4EC]">
                <div className="text-xs font-semibold text-[#526058] flex items-center gap-1">
                  <MapPin size={14} className="text-[#007CB8]" />
                  {item.label}
                </div>
                <div className="text-2xl md:text-3xl font-bold text-[#141A16] tabular-nums">
                  {item.value}
                </div>
              </Card>
            ))}
          </div>
        </div>
      </section>

      {/* 8. Trust & Financial Safety + 9. FAQ */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 py-12 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card className="lg:col-span-5 space-y-4">
          <div className="flex items-center gap-2">
            <ShieldCheck size={22} weight="fill" className="text-[#0A7B71]" />
            <h2 className="text-lg font-bold text-[#141A16]">Trust &amp; Financial Safety</h2>
          </div>
          <ul className="space-y-2.5 text-sm text-[#526058]">
            {trustPoints.map((pt) => (
              <li key={pt} className="flex items-start gap-2">
                <CheckCircle size={16} weight="fill" className="mt-0.5 shrink-0 text-[#0A7B71]" />
                <span>{pt}</span>
              </li>
            ))}
          </ul>
        </Card>

        <Card className="lg:col-span-7 space-y-4">
          <h2 className="text-lg font-bold text-[#141A16]">Frequently Asked Questions</h2>
          <div className="divide-y divide-[#E2E6E1]">
            {faqs.map((item) => (
              <details key={item.q} className="py-3 group">
                <summary className="min-h-[44px] flex items-center justify-between gap-3 cursor-pointer text-sm font-bold text-[#141A16] list-none">
                  <span>{item.q}</span>
                  <span className="text-[#007CB8] text-xs font-semibold shrink-0 group-open:rotate-45 transition-transform">+</span>
                </summary>
                <p className="mt-1.5 text-sm text-[#526058] leading-relaxed">{item.a}</p>
              </details>
            ))}
          </div>
        </Card>
      </section>

      {/* 10. Assisted Support & Closing Conversion Banner */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 pb-14 grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <Card className="lg:col-span-7 flex flex-col justify-between space-y-5 bg-[#10182C] text-white border-[#10182C]">
          <div className="space-y-2">
            <Badge tone="accent">For Regional Wholesale Suppliers</Badge>
            <h2 className="text-2xl md:text-3xl font-bold tracking-tight text-white">
              Ready to Grow Your Village Distribution?
            </h2>
            <p className="text-sm md:text-base text-white/80 max-w-[56ch]">
              Check if your business qualifies and create your Supplier account with just your Company Name and verified Phone Number.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link
              to="/suppliers"
              className="inline-flex min-h-[48px] items-center gap-2 rounded-[10px] bg-white px-5 text-sm font-bold text-[#10182C] hover:bg-[#F5F9FC]"
            >
              <span>{t("iAmSupplier")}</span>
              <ArrowRight size={16} />
            </Link>
            <Link
              to="/signup/supplier"
              className="inline-flex min-h-[48px] items-center gap-2 rounded-[10px] bg-[#0A7B71] px-5 text-sm font-bold text-white hover:bg-[#085C54]"
            >
              <span>{t("createSupplierAccount")}</span>
              <ArrowRight size={16} />
            </Link>
          </div>
        </Card>

        <Card className="lg:col-span-5 flex flex-col justify-between space-y-4 bg-[#EBF6FC]/70 border-[#BAE0F5]">
          <div className="space-y-1.5">
            <Badge tone="accent">Assisted Onboarding</Badge>
            <h2 className="text-lg font-bold text-[#10182C]">{t("callHelper")}</h2>
            <p className="text-sm text-[#475569]">{t("helperBanner")}</p>
          </div>
          <div className="space-y-3">
            <a
              href="tel:+918001234567"
              className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-[10px] bg-[#10182C] px-5 text-sm font-bold text-white hover:bg-[#1E293B]"
            >
              <PhoneCall size={18} weight="fill" />
              Call Support: 1800-123-4567
            </a>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <Link to="/contact" className="min-h-[44px] inline-flex items-center font-bold text-[#007CB8] hover:underline">
                Contact Support &rarr;
              </Link>
              <Link to="/status" className="min-h-[44px] inline-flex items-center text-[#526058] hover:text-[#141A16] hover:underline">
                System Status
              </Link>
            </div>
          </div>
        </Card>
      </section>
    </PublicLayout>
  );
}

export function SupplierQualificationPage() {
  const { t } = useI18n();
  const requirements = [t("qual1"), t("qual2"), t("qual3"), t("qual4")];
  const included = [
    { icon: Package, title: "Inventory", body: "Manage SKUs, prices, stock quantities, and handling rules in one place." },
    { icon: ClipboardText, title: "Pamphlets", body: "Group SKUs into reusable daily price lists and prevent over-allocation." },
    { icon: MapPin, title: "Routes", body: "Select ordered village stops from a dropdown and arrange delivery order." },
    { icon: Truck, title: "Gigs", body: "Schedule Gigs 24+ hours ahead with a clear Order Cutoff and Driver assignment." },
    { icon: CurrencyInr, title: "Credit", body: "Review Merchant Credit requests and control approved limits safely." },
    { icon: ShieldCheck, title: "Payouts", body: "Track verified bank/UPI Payouts, GST/TDS records, and immutable audit logs." },
  ];

  return (
    <PublicLayout title="I am a Supplier">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 py-10 space-y-8">
        <div className="space-y-2">
          <Badge tone="accent">Primary Platform Customer</Badge>
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-[#141A16]">
            {t("qualTitle")}
          </h1>
          <p className="text-base text-[#526058] max-w-[62ch]">
            {t("qualSubtitle")}
          </p>
        </div>

        <Card className="space-y-4">
          <h2 className="text-lg font-bold text-[#141A16]">
            Who Should Create a Supplier Account?
          </h2>
          <ul className="space-y-3">
            {requirements.map((req) => (
              <li
                key={req}
                className="flex items-start gap-3 rounded-[12px] border border-[#E2E6E1] bg-[#F5F9FC] p-4 text-sm font-semibold text-[#141A16]"
              >
                <CheckCircle size={20} weight="fill" className="mt-0.5 shrink-0 text-[#0A7B71]" />
                <span>{req}</span>
              </li>
            ))}
          </ul>

          <div className="pt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E6E1]">
            <p className="text-xs text-[#526058]">
              Only Company Name and OTP-verified Phone Number are mandatory. GST, Email, Vehicles, Region, and Categories are optional.
            </p>
            <Link
              to="/signup/supplier"
              className="inline-flex min-h-[50px] items-center gap-2 rounded-[10px] bg-[#10182C] px-6 text-sm font-bold text-white hover:bg-[#1E293B]"
            >
              <span>{t("createSupplierAccount")}</span>
              <ArrowRight size={16} weight="bold" />
            </Link>
          </div>
        </Card>

        <div className="space-y-4">
          <h2 className="text-xl font-bold text-[#141A16]">What You Get After Signing Up</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {included.map((item) => {
              const Icon = item.icon;
              return (
                <Card key={item.title} className="space-y-2">
                  <span className="inline-flex h-9 w-9 items-center justify-center rounded-[10px] bg-[#E6F4F1] text-[#0A7B71]">
                    <Icon size={18} weight="duotone" />
                  </span>
                  <h3 className="text-base font-bold text-[#141A16]">{item.title}</h3>
                  <p className="text-sm text-[#526058] leading-snug">{item.body}</p>
                </Card>
              );
            })}
          </div>
        </div>

        <Card className="flex flex-wrap items-center justify-between gap-4 bg-[#10182C] text-white border-[#10182C]">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-white">Ready to start?</h2>
            <p className="text-xs text-white/80">
              Preview the Supplier Portal and add draft Inventory &amp; Routes immediately while Support approves your account.
            </p>
          </div>
          <Link
            to="/signup/supplier"
            className="inline-flex min-h-[48px] items-center gap-2 rounded-[10px] bg-[#0A7B71] px-5 text-sm font-bold text-white hover:bg-[#085C54]"
          >
            <span>{t("createSupplierAccount")}</span>
            <ArrowRight size={16} />
          </Link>
        </Card>
      </div>
    </PublicLayout>
  );
}

export function MerchantInfoPage() {
  const benefits = [
    { icon: MapPin, title: "More Buyer Footfall", body: "Buyers in your village visit your shop regularly to collect orders from scheduled Gigs." },
    { icon: CurrencyInr, title: "Wholesale Credit Restocking", body: "Order staples directly from your Supplier's Pamphlet using your approved Credit limit." },
    { icon: ShieldCheck, title: "6-Digit Pickup Code Protection", body: "Every Buyer handover and Driver delivery is confirmed with a Pickup Code so accounts stay clean." },
  ];
  const daySteps = [
    { step: "1", title: "Browse Upcoming Gigs", body: "See scheduled Gigs reaching your village and place wholesale orders before the Order Cutoff." },
    { step: "2", title: "Receive & Acknowledge Delivery", body: "Confirm items delivered by the Driver when the Gig arrives at your shop." },
    { step: "3", title: "Hand Over Buyer Orders", body: "Check the Buyer's 6-digit Pickup Code before releasing each order and keep your Credit on track." },
  ];

  return (
    <PublicLayout title="Merchants">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 py-10 space-y-8">
        <div className="space-y-2">
          <Badge tone="accent">Merchants (Village Shops)</Badge>
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-[#141A16]">
            Grow Your Shop as a Merchant
          </h1>
          <p className="text-base text-[#526058] max-w-[62ch]">
            Connect your village shop to regional Suppliers, restock on Credit, and serve Buyer pickups with zero paperwork.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {benefits.map((b) => {
            const Icon = b.icon;
            return (
              <Card key={b.title} className="space-y-2">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-[10px] bg-[#E6F4F1] text-[#0A7B71]">
                  <Icon size={20} weight="duotone" />
                </span>
                <h2 className="text-base font-bold text-[#141A16]">{b.title}</h2>
                <p className="text-sm text-[#526058] leading-snug">{b.body}</p>
              </Card>
            );
          })}
        </div>

        <Card className="space-y-4">
          <h2 className="text-lg font-bold text-[#141A16]">A Typical Day for a Merchant</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {daySteps.map((s) => (
              <div key={s.step} className="rounded-[12px] border border-[#E2E6E1] bg-[#F5F9FC] p-4 space-y-1.5">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#0A7B71] text-xs font-bold text-white">
                  {s.step}
                </span>
                <h3 className="text-sm font-bold text-[#141A16]">{s.title}</h3>
                <p className="text-xs text-[#526058] leading-relaxed">{s.body}</p>
              </div>
            ))}
          </div>
        </Card>

        <Card className="flex flex-wrap items-center justify-between gap-4 bg-[#E6F4F1]/60 border-[#0A7B71]/25">
          <div className="space-y-1 max-w-[54ch]">
            <h2 className="text-lg font-bold text-[#141A16]">How Do I Join as a Merchant?</h2>
            <p className="text-sm text-[#526058]">
              Merchant accounts are linked by a regional Supplier (or Support). Ask your Supplier to add your phone number, or call us for help getting connected.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <Link
              to="/login"
              className="inline-flex min-h-[48px] items-center gap-2 rounded-[10px] bg-[#0A7B71] px-5 text-sm font-bold text-white hover:bg-[#085C54]"
            >
              <span>Merchant Sign In</span>
              <ArrowRight size={16} />
            </Link>
            <a
              href="tel:+918001234567"
              className="inline-flex min-h-[48px] items-center gap-2 rounded-[10px] border border-[#0A7B71]/40 bg-white px-4 text-sm font-bold text-[#0A7B71] hover:bg-[#F5F9FC]"
            >
              <PhoneCall size={16} weight="fill" />
              Call Support
            </a>
          </div>
        </Card>
      </div>
    </PublicLayout>
  );
}

export function DriverInfoPage() {
  const highlights = [
    { icon: MapPin, title: "Clear Route Stops", body: "See your assigned Gig and ordered village stops right inside your mobile browser." },
    { icon: ShieldCheck, title: "Pickup Code Confirmations", body: "Confirm every Merchant handover with a 6-digit Pickup Code so cash and stock stay clear." },
    { icon: CurrencyInr, title: "Transparent Payout Tracking", body: "View cash handovers and trip earnings before receiving verified bank/UPI Payouts." },
  ];
  const gigFlow = [
    { step: "1", title: "Acknowledge Assigned Gig", body: "Review the Route, Pamphlet load, and Vehicle registration assigned by your Supplier." },
    { step: "2", title: "Deliver Along the Route", body: "Visit each ordered village stop and confirm deliveries with Merchants using Pickup Codes." },
    { step: "3", title: "Reconcile & Get Paid", body: "Close cash custody and unsold stock cleanly to unlock your Payout." },
  ];

  return (
    <PublicLayout title="Drivers">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 py-10 space-y-8">
        <div className="space-y-2">
          <Badge tone="warning">Drivers</Badge>
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-[#141A16]">
            Deliver on Scheduled Routes
          </h1>
          <p className="text-base text-[#526058] max-w-[62ch]">
            Logikchain runs in one lightweight Web App so Drivers can follow assigned Gigs, confirm handovers, and track Payouts without complex tools.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {highlights.map((h) => {
            const Icon = h.icon;
            return (
              <Card key={h.title} className="space-y-2">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-[10px] bg-[#FFF4ED] text-[#D85604]">
                  <Icon size={20} weight="duotone" />
                </span>
                <h2 className="text-base font-bold text-[#141A16]">{h.title}</h2>
                <p className="text-sm text-[#526058] leading-snug">{h.body}</p>
              </Card>
            );
          })}
        </div>

        <Card className="space-y-4">
          <h2 className="text-lg font-bold text-[#141A16]">What a Daily Gig Looks Like</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {gigFlow.map((s) => (
              <div key={s.step} className="rounded-[12px] border border-[#E2E6E1] bg-[#FFF8F3] p-4 space-y-1.5">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[#D85604] text-xs font-bold text-white">
                  {s.step}
                </span>
                <h3 className="text-sm font-bold text-[#141A16]">{s.title}</h3>
                <p className="text-xs text-[#526058] leading-relaxed">{s.body}</p>
              </div>
            ))}
          </div>
        </Card>

        <Card className="flex flex-wrap items-center justify-between gap-4 bg-[#FFF4ED]/70 border-[#D85604]/25">
          <div className="space-y-1 max-w-[54ch]">
            <h2 className="text-lg font-bold text-[#141A16]">How Do I Join as a Driver?</h2>
            <p className="text-sm text-[#526058]">
              Driver accounts are linked by a regional Supplier with your Vehicle details and approved by Support. Once added, sign in with your phone number.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <Link
              to="/login"
              className="inline-flex min-h-[48px] items-center gap-2 rounded-[10px] bg-[#D85604] px-5 text-sm font-bold text-white hover:bg-[#B84602]"
            >
              <span>Driver Sign In</span>
              <ArrowRight size={16} />
            </Link>
            <a
              href="tel:+918001234567"
              className="inline-flex min-h-[48px] items-center gap-2 rounded-[10px] border border-[#D85604]/40 bg-white px-4 text-sm font-bold text-[#D85604] hover:bg-[#FFF8F3]"
            >
              <PhoneCall size={16} weight="fill" />
              Call Support
            </a>
          </div>
        </Card>
      </div>
    </PublicLayout>
  );
}

export function PublicInfoPage({
  title,
  eyebrow,
  summary,
  points,
}: {
  title: string;
  eyebrow: string;
  summary: string;
  points: Array<{ heading: string; detail: string }>;
}) {
  return (
    <PublicLayout title={title}>
      <div className="mx-auto max-w-4xl px-4 sm:px-6 py-10 space-y-6">
        <div className="space-y-2">
          <Badge tone="neutral">{eyebrow}</Badge>
          <h1 className="text-3xl font-bold tracking-tight text-[#141A16]">{title}</h1>
          <p className="text-base text-[#526058] max-w-[62ch]">{summary}</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {points.map((pt) => (
            <Card key={pt.heading} className="space-y-1.5">
              <h2 className="text-base font-bold text-[#141A16]">{pt.heading}</h2>
              <p className="text-sm text-[#526058] leading-relaxed">{pt.detail}</p>
            </Card>
          ))}
        </div>

        <div className="flex flex-wrap gap-3 pt-2">
          <Link
            to="/suppliers"
            className="inline-flex min-h-[48px] items-center gap-2 rounded-[10px] bg-[#10182C] px-5 text-sm font-bold text-white hover:bg-[#1E293B]"
          >
            <span>I am a Supplier</span>
            <ArrowRight size={16} />
          </Link>
          <Link
            to="/login"
            className="inline-flex min-h-[48px] items-center gap-2 rounded-[10px] border border-[#CBD2C9] bg-white px-5 text-sm font-bold text-[#141A16] hover:bg-[#F5F9FC]"
          >
            <span>Sign In</span>
          </Link>
        </div>
      </div>
    </PublicLayout>
  );
}
