import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import {
  Bell,
  List,
  X,
  WifiSlash,
  ArrowClockwise,
  UserCircle,
  SignOut,
  CheckCircle,
  WarningCircle,
  Info,
  PhoneCall,
  SpeakerHigh,
  SpeakerSlash,
} from "@phosphor-icons/react";
import { useSession } from "@/state/session";
import { useOnline } from "@/state/offline";
import { useToast } from "@/state/toast";
import { useI18n, LOCALES, type Locale } from "@/state/locale";
import { subscribePwa, type PwaUpdate } from "@/pwa";
import type { UserRole } from "@/types/domain";
import { ROLE_THEMES } from "@/ui/roleTheme";
import { VILLAGES } from "@/data/domainData";
import { isVoiceEnabled, setVoiceEnabled, speakCue } from "@/utils/voice";
import { Badge, Button } from "./primitives";

export interface NavItem {
  to: string;
  label: string;
  icon?: ReactNode;
  end?: boolean;
}

export function BrandMark({ to = "/" }: { to?: string }) {
  return (
    <Link to={to} className="inline-flex items-center gap-2 text-[#10182C] no-underline shrink-0">
      <img
        src="/logo-mark.png"
        alt="Logikchain"
        className="h-9 w-9 object-contain"
      />
      <span className="text-base font-extrabold tracking-tight">
        <span className="text-[#10182C]">LOGIK</span>
        <span className="text-[#007CB8]">CHAIN</span>
      </span>
    </Link>
  );
}

export function ToastViewport() {
  const { toasts, dismiss } = useToast();
  if (toasts.length === 0) return null;
  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="fixed bottom-20 md:bottom-5 right-4 z-50 flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className="flex items-start gap-2.5 rounded-[12px] border border-[#E2E6E1] bg-white px-4 py-3.5 shadow-sm text-sm text-[#141A16]"
        >
          {t.kind === "error" ? (
            <WarningCircle size={18} weight="fill" className="mt-0.5 shrink-0 text-[#B91C1C]" />
          ) : t.kind === "success" ? (
            <CheckCircle size={18} weight="fill" className="mt-0.5 shrink-0 text-[#0C9488]" />
          ) : (
            <Info size={18} weight="fill" className="mt-0.5 shrink-0 text-[#007CB8]" />
          )}
          <span className="flex-1 leading-snug">{t.text}</span>
          <button
            type="button"
            onClick={() => dismiss(t.id)}
            aria-label="Dismiss notification"
            className="min-h-[28px] min-w-[28px] flex items-center justify-center rounded text-[#526058] hover:text-[#141A16]"
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

function HelplineModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Need Help? Call Helper"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
    >
      <div className="w-full max-w-md rounded-[16px] border border-[#E2E6E1] bg-white p-6 shadow-xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <Badge tone="accent">Ongole Village Help Desk</Badge>
            <h2 className="mt-2 text-lg font-bold text-[#141A16]">Need Help? Call a Helper</h2>
            <p className="mt-1 text-sm text-[#526058]">
              Speak in Telugu, Hindi, Kannada, Tamil, Marathi, or English. Open Mon–Sat, 7 AM to 8 PM.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close help window"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-[10px] border border-[#E2E6E1] text-[#526058] hover:text-[#141A16]"
          >
            <X size={18} />
          </button>
        </div>

        <a
          href="tel:+918001234567"
          className="flex min-h-[54px] w-full items-center justify-center gap-2.5 rounded-[12px] bg-[#10182C] px-5 text-base font-bold text-white hover:bg-[#1E293B]"
        >
          <PhoneCall size={20} weight="fill" />
          Call Helpline: 1800-123-4567
        </a>

        <div className="grid grid-cols-2 gap-2.5">
          <Link
            to="/grievance"
            onClick={onClose}
            className="flex min-h-[48px] items-center justify-center rounded-[10px] border border-[#CBD2C9] bg-[#F7F8F6] px-3 text-sm font-semibold text-[#141A16] hover:bg-[#EDF0EB]"
          >
            Report Cash / Order Issue
          </Link>
          <Link
            to="/how-it-works"
            onClick={onClose}
            className="flex min-h-[48px] items-center justify-center rounded-[10px] border border-[#CBD2C9] bg-[#F7F8F6] px-3 text-sm font-semibold text-[#141A16] hover:bg-[#EDF0EB]"
          >
            See Simple Guide
          </Link>
        </div>
      </div>
    </div>
  );
}

function PwaBanner() {
  const [pwa, setPwa] = useState<PwaUpdate>({ needRefresh: false, offlineReady: false, update: () => {} });
  useEffect(() => subscribePwa(setPwa), []);
  if (!pwa.needRefresh) return null;
  return (
    <div className="border-b border-[#BAE0F5] bg-[#EBF6FC] px-4 py-2 text-xs text-[#006396] flex items-center justify-between gap-3">
      <span className="font-medium">A new update is ready.</span>
      <Button size="sm" onClick={() => pwa.update()}>
        <ArrowClockwise size={14} />
        Update now
      </Button>
    </div>
  );
}

const PUBLIC_NAV: NavItem[] = [
  { to: "/how-it-works", label: "How It Works" },
  { to: "/merchants", label: "Village Shops" },
  { to: "/suppliers", label: "Suppliers" },
  { to: "/riders", label: "Truck Drivers" },
];

export function PublicLayout({
  children,
  title,
}: {
  children: ReactNode;
  title?: string;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const { user } = useSession();
  const { online } = useOnline();
  const { locale, setLocale, t } = useI18n();
  const offline = !online;

  useEffect(() => {
    if (title) document.title = `${title} — Logikchain`;
  }, [title]);

  return (
    <div className="min-h-[100dvh] flex flex-col bg-[#F5F9FC] text-[#10182C]">
      <PwaBanner />
      <header className="sticky top-0 z-40 h-16 border-b border-[#E2E6E1] bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-full max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
          <BrandMark to="/" />

          <nav aria-label="Primary" className="hidden lg:flex items-center gap-1">
            {PUBLIC_NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `rounded-[10px] px-3.5 py-2 text-sm font-semibold whitespace-nowrap transition-colors ${
                    isActive
                      ? "bg-[#EBF6FC] text-[#007CB8]"
                      : "text-[#475569] hover:bg-[#EDF2F7] hover:text-[#10182C]"
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            {offline && (
              <Badge tone="warning">
                <WifiSlash size={13} />
                Offline
              </Badge>
            )}
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              aria-label={t("callHelper")}
              className="hidden sm:inline-flex min-h-[42px] items-center gap-1.5 rounded-[10px] border border-[#CBD2C9] bg-white px-3 text-xs font-semibold text-[#141A16] hover:bg-[#F7F8F6]"
            >
              <PhoneCall size={15} className="text-[#007CB8]" />
              <span>{t("callHelper")}</span>
            </button>
            <select
              aria-label={t("language")}
              value={locale}
              onChange={(e) => setLocale(e.target.value as Locale)}
              className="min-h-[42px] rounded-[10px] border border-[#CBD2C9] bg-white px-2.5 text-xs font-semibold text-[#141A16]"
            >
              {LOCALES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.endonym}
                </option>
              ))}
            </select>
            {!user && (
              <Link
                to="/login"
                className="inline-flex min-h-[44px] items-center justify-center rounded-[10px] bg-[#007CB8] px-4 text-sm font-semibold text-white whitespace-nowrap transition-colors hover:bg-[#006396] active:scale-[0.98]"
              >
                {t("signIn")}
              </Link>
            )}
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label={mobileOpen ? "Close menu" : "Open menu"}
              aria-expanded={mobileOpen}
              className="lg:hidden flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] border border-[#E2E6E1] bg-white text-[#141A16]"
            >
              {mobileOpen ? <X size={20} /> : <List size={20} />}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <div className="lg:hidden border-b border-[#E2E6E1] bg-white px-4 py-3 space-y-1.5">
            {PUBLIC_NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  `block rounded-[10px] px-3.5 py-3 text-sm font-semibold ${
                    isActive ? "bg-[#EBF6FC] text-[#007CB8]" : "text-[#475569] hover:bg-[#EDF2F7]"
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                setHelpOpen(true);
              }}
              className="flex w-full items-center gap-2 rounded-[10px] bg-[#EBF6FC] px-3.5 py-3 text-left text-sm font-semibold text-[#007CB8]"
            >
              <PhoneCall size={16} />
              {t("callHelper")}
            </button>
            <NavLink
              to="/status"
              onClick={() => setMobileOpen(false)}
              className="block rounded-[10px] px-3.5 py-3 text-sm font-medium text-[#526058] hover:bg-[#F0F2EF]"
            >
              System Status
            </NavLink>
          </div>
        )}
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-[#E2E6E1] bg-white">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 py-10 grid grid-cols-1 gap-8 md:grid-cols-4">
          <div className="space-y-3">
            <BrandMark to="/" />
            <p className="text-xs text-[#526058] leading-relaxed max-w-[34ch]">
              Simple village groceries, trusted kirana pickup shops, and scheduled delivery trucks across Ongole &amp; nearby villages.
            </p>
          </div>
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[#526058] mb-3">For Users</h4>
            <ul className="space-y-2 text-sm text-[#141A16]">
              <li><Link to="/how-it-works" className="hover:text-[#007CB8]">How It Works</Link></li>
              <li><Link to="/merchants" className="hover:text-[#007CB8]">Village Shops</Link></li>
              <li><Link to="/suppliers" className="hover:text-[#007CB8]">Wholesale Suppliers</Link></li>
              <li><Link to="/riders" className="hover:text-[#007CB8]">Truck Drivers</Link></li>
            </ul>
          </div>
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[#526058] mb-3">Help &amp; Apps</h4>
            <ul className="space-y-2 text-sm text-[#141A16]">
              <li><Link to="/contact" className="hover:text-[#007CB8]">Call Helper</Link></li>
              <li><Link to="/download" className="hover:text-[#007CB8]">Install Phone App</Link></li>
              <li><Link to="/status" className="hover:text-[#007CB8]">System Status</Link></li>
              <li><Link to="/microservices" className="hover:text-[#007CB8]">Service Architecture</Link></li>
            </ul>
          </div>
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[#526058] mb-3">Safety &amp; Legal</h4>
            <ul className="space-y-2 text-sm text-[#141A16]">
              <li><Link to="/legal/terms" className="hover:text-[#007CB8]">Terms of Service</Link></li>
              <li><Link to="/legal/privacy" className="hover:text-[#007CB8]">Privacy Policy</Link></li>
              <li><Link to="/grievance" className="hover:text-[#007CB8]">Report an Issue</Link></li>
              <li><Link to="/roadmap" className="hover:text-[#007CB8]">Platform Roadmap</Link></li>
            </ul>
          </div>
        </div>
        <div className="border-t border-[#E2E6E1] py-4 px-4 sm:px-6 text-center text-xs text-[#526058]">
          Logikchain Rural Delivery Network &middot; Helpline 1800-123-4567
        </div>
      </footer>
      <HelplineModal open={helpOpen} onClose={() => setHelpOpen(false)} />
      <ToastViewport />
    </div>
  );
}

export function WorkspaceLayout({
  title,
  roleLabel,
  navItems,
  actions,
  children,
}: {
  title: string;
  roleLabel: string;
  navItems: NavItem[];
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { profile, role, logout } = useSession();
  const { online } = useOnline();
  const { locale, setLocale, t } = useI18n();
  const offline = !online;
  const loc = useLocation();
  const [helpOpen, setHelpOpen] = useState(false);
  const [voiceOn, setVoiceOn] = useState<boolean>(() => isVoiceEnabled());

  const inferredRole: UserRole =
    role ||
    (loc.pathname.startsWith("/m")
      ? "merchant"
      : loc.pathname.startsWith("/d")
        ? "vehicle"
        : loc.pathname.startsWith("/s")
          ? "supplier"
          : loc.pathname.startsWith("/x")
            ? "support"
            : "buyer");
  const theme = ROLE_THEMES[inferredRole];

  const proxySupplier =
    typeof localStorage !== "undefined" ? localStorage.getItem("lc_support_supplier_context") : null;

  useEffect(() => {
    document.title = `${title} — ${roleLabel} | Logikchain`;
  }, [title, roleLabel]);

  function handleVoiceToggle() {
    const next = !voiceOn;
    setVoiceOn(next);
    setVoiceEnabled(next);
    if (next) {
      speakCue(`${title}. ${theme.voiceCue[locale]}`, locale, true);
    }
  }

  const mobileTabs = navItems.slice(0, 4);

  const roleAccentVars: Record<UserRole, { accent: string; hover: string }> = {
    buyer: { accent: "#007CB8", hover: "#006396" },
    merchant: { accent: "#0A7B71", hover: "#085C54" },
    vehicle: { accent: "#D85604", hover: "#B84602" },
    supplier: { accent: "#10182C", hover: "#1E293B" },
    support: { accent: "#334155", hover: "#1E293B" },
  };
  const activeVars = roleAccentVars[inferredRole];

  return (
    <div
      style={
        {
          "--accent": activeVars.accent,
          "--accent-hover": activeVars.hover,
        } as React.CSSProperties
      }
      className={`min-h-[100dvh] flex flex-col text-[#10182C] transition-colors duration-300 ${theme.pageBgClass}`}
    >
      <PwaBanner />
      <header className={`sticky top-0 z-40 h-16 border-b transition-colors duration-300 ${theme.headerBgClass} ${theme.borderClass}`}>
        <div className="flex h-full items-center justify-between gap-2 px-3 sm:px-5">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandMark to={navItems[0]?.to ?? "/"} />
            {profile?.villageId && (
              <span className="hidden xl:inline-block truncate text-xs font-medium text-[#526058]">
                {VILLAGES.find((v) => v.id === profile.villageId)?.name ?? profile.villageId}
              </span>
            )}
          </div>

          {/* Current Role Badge (no manual role switching) */}
          <div className="flex items-center gap-1.5">
            <div
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-full border pl-1.5 pr-3 text-xs sm:text-sm font-bold shadow-xs ${theme.pillClass}`}
            >
              <img
                src={theme.image}
                alt={theme.modeLabel}
                className="h-7 w-7 rounded-full object-cover border border-white/80 bg-white"
              />
              <span className="max-w-[130px] sm:max-w-none truncate">{theme.modeLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {offline && (
              <Badge tone="warning">
                <WifiSlash size={13} />
                Offline
              </Badge>
            )}
            {proxySupplier && roleLabel === "Support Ops" && (
              <Badge tone="info">Proxy: {proxySupplier}</Badge>
            )}
            <button
              type="button"
              onClick={handleVoiceToggle}
              aria-label={voiceOn ? "Voice guide on — tap to mute or hear screen" : "Turn voice guide on"}
              title={voiceOn ? "Voice guide active" : "Turn voice guide on"}
              className="hidden sm:flex min-h-[42px] min-w-[42px] items-center justify-center rounded-[10px] border border-[#CBD2C9] bg-white text-[#10182C] hover:bg-[#F5F9FC]"
            >
              {voiceOn ? <SpeakerHigh size={18} /> : <SpeakerSlash size={18} className="text-[#526058]" />}
            </button>
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              aria-label={t("callHelper")}
              className="hidden md:inline-flex min-h-[42px] items-center gap-1.5 rounded-[10px] border border-[#CBD2C9] bg-white px-2.5 text-xs font-semibold text-[#141A16] hover:bg-[#F7F8F6]"
            >
              <PhoneCall size={16} className="text-[#007CB8]" />
              <span className="hidden xl:inline">{t("callHelper")}</span>
            </button>
            <select
              aria-label={t("language")}
              value={locale}
              onChange={(e) => setLocale(e.target.value as Locale)}
              className="hidden lg:block min-h-[42px] rounded-[10px] border border-[#CBD2C9] bg-white px-2 text-xs font-medium text-[#141A16]"
            >
              {LOCALES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.endonym}
                </option>
              ))}
            </select>
            {actions}
            <Link
              to="/notifications"
              aria-label="Notifications"
              className="flex min-h-[42px] min-w-[42px] items-center justify-center rounded-[10px] border border-[#CBD2C9] bg-white text-[#526058] hover:text-[#141A16]"
            >
              <Bell size={18} />
            </Link>
            <Link
              to="/profile"
              aria-label="Account profile"
              className="flex min-h-[42px] items-center gap-2 rounded-[10px] border border-[#CBD2C9] bg-white px-2.5 text-xs font-semibold text-[#141A16] hover:bg-[#F7F8F6]"
            >
              <UserCircle size={18} className="text-[#10182C]" />
              <span className="hidden sm:inline max-w-[100px] truncate">
                {profile?.name || "Account"}
              </span>
            </Link>
            <button
              type="button"
              onClick={() => void logout()}
              aria-label="Sign out"
              className="hidden sm:flex min-h-[42px] min-w-[42px] items-center justify-center rounded-[10px] border border-[#CBD2C9] bg-white text-[#526058] hover:text-[#B91C1C]"
            >
              <SignOut size={18} />
            </button>
          </div>
        </div>
      </header>

      <div className="flex flex-1">
        <aside className="hidden md:flex w-60 shrink-0 flex-col border-r border-[#E2E6E1] bg-white p-3">
          <div className="mb-3 rounded-[10px] border border-[#E2E6E1] bg-[#F7F8F6] p-2.5 flex items-center gap-2.5">
            <img src={theme.image} alt="" className="h-10 w-10 rounded-[8px] object-cover shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-bold text-[#141A16] truncate">{roleLabel}</div>
              <div className="text-[11px] text-[#526058] truncate">{theme.modeLabel}</div>
            </div>
          </div>

          <nav aria-label="Workspace navigation" className="flex flex-col gap-1">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 rounded-[10px] px-3 py-3 text-sm font-medium transition-colors ${
                    isActive
                      ? `${theme.tintBadgeClass} border`
                      : "text-[#526058] hover:bg-[#F0F2EF] hover:text-[#141A16]"
                  }`
                }
              >
                {item.icon}
                <span className="truncate">{item.label}</span>
              </NavLink>
            ))}
          </nav>

          <div className="mt-auto pt-4 border-t border-[#E2E6E1] space-y-1.5">
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              className="flex w-full items-center gap-2 rounded-[10px] bg-[#EBF6FC] px-3 py-2.5 text-left text-xs font-semibold text-[#007CB8] hover:bg-[#DCEEF9]"
            >
              <PhoneCall size={15} />
              {t("callHelper")}
            </button>
            <Link
              to="/status"
              className="block rounded-[8px] px-3 py-2 text-xs font-medium text-[#526058] hover:bg-[#F0F2EF]"
            >
              System Status
            </Link>
            <Link
              to="/help"
              className="block rounded-[8px] px-3 py-2 text-xs font-medium text-[#526058] hover:bg-[#F0F2EF]"
            >
              Help &amp; Support
            </Link>
          </div>
        </aside>

        <main className="flex-1 min-w-0 px-4 py-6 pb-24 md:px-6 lg:px-8 md:pb-8">
          <div className="mx-auto max-w-6xl space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <h1 className="text-2xl font-bold tracking-tight text-[#141A16]">{title}</h1>
                <button
                  type="button"
                  onClick={() => speakCue(`${title}. ${theme.voiceCue[locale]}`, locale, true)}
                  aria-label="Read screen title aloud"
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-[#CBD2C9] bg-white px-2.5 text-xs font-semibold text-[#10182C] hover:bg-[#EBF6FC]"
                >
                  <SpeakerHigh size={14} />
                  Listen
                </button>
              </div>
              <button
                type="button"
                onClick={() => setHelpOpen(true)}
                className="sm:hidden inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[#CBD2C9] bg-white px-3 text-xs font-semibold text-[#007CB8]"
              >
                <PhoneCall size={14} />
                {t("callHelper")}
              </button>
            </div>
            {children}
          </div>
        </main>
      </div>

      {/* Mobile bottom tab bar */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-[#E2E6E1] bg-white pb-[var(--safe-bottom)]"
      >
        <div className="grid grid-cols-4 h-16">
          {mobileTabs.map((item) => {
            const active = item.end
              ? loc.pathname === item.to
              : loc.pathname === item.to || loc.pathname.startsWith(`${item.to}/`);
            return (
              <Link
                key={item.to}
                to={item.to}
                  style={active ? { color: theme.accentHex === "#FC700C" ? "#C85000" : theme.accentHex } : undefined}
                className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold ${
                  active ? "" : "text-[#475569]"
                }`}
              >
                {item.icon}
                <span className="truncate max-w-[72px]">{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>

      <HelplineModal open={helpOpen} onClose={() => setHelpOpen(false)} />
      <ToastViewport />
    </div>
  );
}
