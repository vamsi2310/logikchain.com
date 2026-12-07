import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowRight,
  ShieldCheck,
  CaretDown,
  MapPin,
  SpeakerHigh,
  StopCircle,
  PhoneCall,
  CheckCircle,
} from "@phosphor-icons/react";
import { PublicLayout } from "@/ui/Layout";
import { Badge, Card } from "@/ui/primitives";
import { GIG_RUNS, SUBSCRIPTION_PLANS, VILLAGES } from "@/data/domainData";
import { useI18n, LOCALES } from "@/state/locale";
import { roleHome, useSession } from "@/state/session";
import { PRIMARY_TASK_ROLES, ROLE_THEMES } from "@/ui/roleTheme";
import { speakCue, stopSpeaking } from "@/utils/voice";
import type { UserRole } from "@/types/domain";

const CARD_I18N: Record<UserRole, { titleKey: string; descKey: string; btnKey: string; buttonBg: string }> = {
  buyer: {
    titleKey: "buyGoodsTitle",
    descKey: "buyGoodsDesc",
    btnKey: "buyGoodsBtn",
    buttonBg: "bg-[#166534] hover:bg-[#14532D] text-white",
  },
  merchant: {
    titleKey: "shopTitle",
    descKey: "shopDesc",
    btnKey: "shopBtn",
    buttonBg: "bg-[#B45309] hover:bg-[#92400E] text-white",
  },
  vehicle: {
    titleKey: "driverTitle",
    descKey: "driverDesc",
    btnKey: "driverBtn",
    buttonBg: "bg-[#0369A1] hover:bg-[#075985] text-white",
  },
  supplier: {
    titleKey: "supplierTitle",
    descKey: "supplierDesc",
    btnKey: "supplierBtn",
    buttonBg: "bg-[#0F766E] hover:bg-[#115E59] text-white",
  },
  support: {
    titleKey: "callHelper",
    descKey: "helperBanner",
    btnKey: "callHelper",
    buttonBg: "bg-[#6D28D9] hover:bg-[#5B21B6] text-white",
  },
};

export function PublicHomePage() {
  const activeGig = GIG_RUNS[0]!;
  const navigate = useNavigate();
  const { user, role, switchDemoRole } = useSession();
  const { locale, setLocale, t } = useI18n();
  const [speaking, setSpeaking] = useState(false);

  const activeWorkspace = role ? roleHome(role) : "/home";

  function handleListenGuide() {
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    const ok = speakCue(t("welcomeSpeech"), locale, true);
    if (ok) {
      setSpeaking(true);
      window.setTimeout(() => setSpeaking(false), 9000);
    }
  }

  async function handleTaskCardTap(targetRole: UserRole) {
    const theme = ROLE_THEMES[targetRole];
    speakCue(theme.voiceCue[locale] || theme.modeLabel, locale);
    if (user) {
      const nextProfile = await switchDemoRole(targetRole);
      navigate(roleHome(nextProfile.role));
      return;
    }
    navigate(`/login?task=${targetRole}`);
  }

  return (
    <PublicLayout title="Village Goods & Daily Delivery">
      {/* Simple Top Hero with Language Buttons & Plain Copy */}
      <section className="border-b border-[#E2E6E1] bg-white">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 pt-8 pb-12 lg:pt-12 lg:pb-16 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7 space-y-5">
            {/* One-tap Visible Language Selector Bar */}
            <div className="flex flex-wrap items-center gap-1.5" aria-label="Choose your language">
              {LOCALES.map((loc) => (
                <button
                  key={loc.id}
                  type="button"
                  onClick={() => {
                    setLocale(loc.id);
                    speakCue(loc.sample, loc.id);
                  }}
                  className={`min-h-[38px] rounded-full border px-3 text-xs font-semibold transition-colors ${
                    locale === loc.id
                      ? "bg-[#166534] border-[#166534] text-white"
                      : "bg-[#F7F8F6] border-[#CBD2C9] text-[#141A16] hover:bg-[#ECFDF3]"
                  }`}
                >
                  {loc.endonym}
                </button>
              ))}
            </div>

            <Badge tone="accent">{t("heroBadge")}</Badge>

            <h1 className="text-4xl md:text-5xl lg:text-6xl font-bold tracking-tight leading-[1.08] text-[#141A16]">
              {t("heroTitle")}
            </h1>

            <p className="text-base md:text-lg text-[#526058] leading-relaxed max-w-[54ch]">
              {t("heroSubtitle")}
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                to={user ? activeWorkspace : "/login"}
                className="inline-flex min-h-[54px] items-center gap-2.5 rounded-[12px] bg-[#166534] px-6 text-base font-bold text-white whitespace-nowrap shadow-xs transition-colors hover:bg-[#14532D] active:scale-[0.98]"
              >
                <span>{user ? t("openWorkspace") : t("startWithPhone")}</span>
                <ArrowRight size={18} weight="bold" />
              </Link>

              <button
                type="button"
                onClick={handleListenGuide}
                className="inline-flex min-h-[54px] items-center gap-2 rounded-[12px] border-2 border-[#CBD2C9] bg-[#FFFBEB] px-5 text-sm font-bold text-[#141A16] whitespace-nowrap transition-colors hover:border-[#B45309] active:scale-[0.98]"
              >
                {speaking ? (
                  <>
                    <StopCircle size={20} weight="fill" className="text-[#B91C1C]" />
                    <span>{t("stopListening")}</span>
                  </>
                ) : (
                  <>
                    <SpeakerHigh size={20} weight="fill" className="text-[#B45309]" />
                    <span>{t("listenGuide")}</span>
                  </>
                )}
              </button>

              <a
                href="#villages"
                className="inline-flex min-h-[48px] items-center gap-1.5 px-2 text-sm font-semibold text-[#166534] hover:underline"
              >
                <MapPin size={16} />
                <span>{t("seeTruckTimes")}</span>
              </a>
            </div>
          </div>

          <div className="lg:col-span-5">
            <Card className="space-y-4 bg-[#F7F8F6] border-[#CBD2C9]">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-[#526058]">
                    Today&apos;s Village Delivery Truck
                  </p>
                  <p className="text-base font-bold text-[#141A16]">{activeGig.routeName}</p>
                </div>
                <Badge tone="accent">On Time Today</Badge>
              </div>

              <div className="rounded-[12px] border border-[#E2E6E1] bg-white p-4 space-y-3">
                <div className="flex items-center justify-between text-xs text-[#526058]">
                  <span className="font-semibold text-[#141A16]">Truck stops today</span>
                  <span className="tabular-nums font-medium">{activeGig.vehicleNumber}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {activeGig.stops.map((stop) => (
                    <span
                      key={stop}
                      className="inline-flex items-center gap-1 rounded-[8px] bg-[#ECFDF3] border border-[#BBF7D0] px-2.5 py-1 text-xs font-semibold text-[#166534]"
                    >
                      <MapPin size={12} weight="fill" />
                      {stop}
                    </span>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-3 pt-2.5 border-t border-[#E2E6E1] text-xs">
                  <div>
                    <div className="text-[#526058]">Orders Packed Today</div>
                    <div className="text-base font-bold text-[#141A16] tabular-nums">{activeGig.ordersCount} bags</div>
                  </div>
                  <div>
                    <div className="text-[#526058]">Truck Space Filled</div>
                    <div className="text-base font-bold text-[#166534] tabular-nums">{activeGig.loadPercent}% full</div>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs text-[#526058]">
                <span className="inline-flex items-center gap-1 font-medium text-[#141A16]">
                  <CheckCircle size={14} weight="fill" className="text-[#166534]" />
                  Safe 6-digit pickup code
                </span>
                <button
                  type="button"
                  onClick={() => void handleTaskCardTap("buyer")}
                  className="font-bold text-[#166534] hover:underline"
                >
                  Order items &rarr;
                </button>
              </div>
            </Card>
          </div>
        </div>
      </section>

      {/* Pattern A: Task-First Color-Coded Visual Cards */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 py-12 space-y-6">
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
            Support Desk Sign In &rarr;
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {PRIMARY_TASK_ROLES.map((rKey) => {
            const theme = ROLE_THEMES[rKey];
            const meta = CARD_I18N[rKey];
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
                      <button
                        type="button"
                        aria-label={`Listen to ${t(meta.titleKey)}`}
                        onClick={() => speakCue(theme.voiceCue[locale] || t(meta.descKey), locale, true)}
                        className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-full border border-[#CBD2C9] bg-white text-[#141A16] hover:bg-[#F7F8F6]"
                      >
                        <SpeakerHigh size={16} />
                      </button>
                    </div>
                    <p className="text-sm text-[#526058] leading-snug">{t(meta.descKey)}</p>
                  </div>
                </div>

                <div className="p-4 pt-0">
                  <button
                    type="button"
                    onClick={() => void handleTaskCardTap(rKey)}
                    className={`flex min-h-[50px] w-full items-center justify-center gap-2 rounded-[10px] px-4 text-sm font-bold transition-colors active:scale-[0.98] ${meta.buttonBg}`}
                  >
                    <span>{t(meta.btnKey)}</span>
                    <ArrowRight size={16} weight="bold" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Simple 3-Step Visual Story */}
      <section className="border-y border-[#E2E6E1] bg-white">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 py-12 space-y-6">
          <div className="space-y-1.5">
            <h2 className="text-2xl md:text-3xl font-bold tracking-tight text-[#141A16]">
              {t("howItWorksTitle")}
            </h2>
            <p className="text-sm md:text-base text-[#526058] max-w-[60ch]">
              Simple, clear rules so buyers, shopkeepers, and drivers always stay protected.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {[
              { step: "1", title: t("step1Title"), body: t("step1Body") },
              { step: "2", title: t("step2Title"), body: t("step2Body") },
              { step: "3", title: t("step3Title"), body: t("step3Body") },
            ].map((item) => (
              <div key={item.step} className="rounded-[14px] border border-[#E2E6E1] bg-[#F7F8F6] p-5 space-y-2.5">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#166534] text-sm font-bold text-white">
                  {item.step}
                </span>
                <h3 className="text-base font-bold text-[#141A16]">{item.title}</h3>
                <p className="text-sm text-[#526058] leading-relaxed">{item.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Active Villages + Prominent Call Helper Card */}
      <section id="villages" className="mx-auto max-w-7xl px-4 sm:px-6 py-12 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-[#141A16]">{t("villagesTitle")}</h2>
            <Badge tone="accent">{VILLAGES.length} active villages</Badge>
          </div>
          <div className="divide-y divide-[#E2E6E1]">
            {VILLAGES.map((v) => (
              <div key={v.id} className="py-3 flex items-center justify-between gap-3 text-sm">
                <div>
                  <div className="font-bold text-[#141A16]">
                    {v.name} <span className="text-xs font-normal text-[#526058]">({v.pincode})</span>
                  </div>
                  <div className="text-xs text-[#526058]">
                    {v.activeMerchants} pickup shops &middot; Next truck {v.nextGigEta}
                  </div>
                </div>
                <Badge tone="accent">Open</Badge>
              </div>
            ))}
          </div>
        </Card>

        <div className="lg:col-span-5 space-y-4">
          <Card className="space-y-4 bg-[#ECFDF3]/70 border-[#BBF7D0]">
            <div className="space-y-1.5">
              <Badge tone="accent">Free Phone Support</Badge>
              <h2 className="text-lg font-bold text-[#141A16]">Need Help Using the App?</h2>
              <p className="text-sm text-[#526058]">
                Our Ongole support team can place your order, set up your shop account, or check any cash code in your language.
              </p>
            </div>
            <a
              href="tel:+918001234567"
              className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-[10px] bg-[#166534] px-5 text-sm font-bold text-white hover:bg-[#14532D]"
            >
              <PhoneCall size={18} weight="fill" />
              Call Helper: 1800-123-4567
            </a>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1">
              <Link to="/login" className="font-bold text-[#166534] hover:underline">
                Go to Sign In &rarr;
              </Link>
              <Link to="/status" className="text-[#526058] hover:text-[#141A16] hover:underline">
                View System Status
              </Link>
            </div>
          </Card>

          <Card className="space-y-3">
            <h3 className="text-sm font-bold text-[#141A16]">{t("plansTitle")}</h3>
            <div className="divide-y divide-[#E2E6E1]">
              {SUBSCRIPTION_PLANS.slice(0, 2).map((plan) => (
                <div key={plan.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-semibold text-[#141A16]">{plan.name}</div>
                    <div className="text-[#526058]">{plan.highlights[0]}</div>
                  </div>
                  <Badge tone="neutral">{plan.targetRole}</Badge>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </section>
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
  points: { heading: string; detail: string }[];
}) {
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  return (
    <PublicLayout title={title}>
      <section className="mx-auto max-w-5xl px-4 sm:px-6 py-12 space-y-8">
        <div className="space-y-4">
          <Badge tone="accent">{eyebrow}</Badge>
          <h1 className="text-3xl md:text-5xl font-bold tracking-tight leading-none text-[#141A16]">
            {title}
          </h1>
          <p className="text-base text-[#526058] leading-relaxed max-w-[62ch]">{summary}</p>
          <div className="flex flex-wrap gap-3 pt-1">
            <Link
              to="/login"
              className="inline-flex min-h-[48px] items-center gap-2 rounded-[10px] bg-[#166534] px-5 text-sm font-bold text-white hover:bg-[#14532D]"
            >
              Start Now <ArrowRight size={16} />
            </Link>
            <a
              href="tel:+918001234567"
              className="inline-flex min-h-[48px] items-center gap-2 rounded-[10px] border border-[#CBD2C9] bg-white px-5 text-sm font-semibold text-[#141A16] hover:bg-[#F7F8F6]"
            >
              <PhoneCall size={16} className="text-[#166534]" />
              Call Helper: 1800-123-4567
            </a>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {points.map((pt) => (
            <Card key={pt.heading} className="space-y-2">
              <div className="flex items-center gap-2 text-[#166534]">
                <ShieldCheck size={18} />
                <h2 className="text-base font-bold text-[#141A16]">{pt.heading}</h2>
              </div>
              <p className="text-sm text-[#526058] leading-relaxed">{pt.detail}</p>
            </Card>
          ))}
        </div>

        <Card className="space-y-3">
          <h3 className="text-base font-bold text-[#141A16]">Common Questions</h3>
          {[
            {
              q: "Do I need a password to log in?",
              a: "No. Just enter your mobile number and type the 6-digit SMS code sent to your phone.",
            },
            {
              q: "Can one phone number shop and also run a village pickup shop?",
              a: "Yes. You can use the top Switch Job button anytime to move between Buying Goods and Shopkeeper Mode without making a second account.",
            },
          ].map((faq, idx) => (
            <div key={faq.q} className="border-t border-[#E2E6E1] pt-3">
              <button
                type="button"
                onClick={() => setOpenFaq(openFaq === idx ? null : idx)}
                className="flex w-full min-h-[44px] items-center justify-between text-left text-sm font-semibold text-[#141A16] py-1"
              >
                <span>{faq.q}</span>
                <CaretDown
                  size={16}
                  className={`transition-transform ${openFaq === idx ? "rotate-180" : ""}`}
                />
              </button>
              {openFaq === idx && (
                <p className="mt-2 text-sm text-[#526058] leading-relaxed">{faq.a}</p>
              )}
            </div>
          ))}
        </Card>
      </section>
    </PublicLayout>
  );
}
