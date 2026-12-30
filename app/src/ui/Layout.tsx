import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { where } from "firebase/firestore";
import {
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
  CaretDown,
} from "@phosphor-icons/react";
import { roleHome, useSession } from "@/state/session";
import { useOnline } from "@/state/offline";
import { useToast } from "@/state/toast";
import { useI18n, LOCALES, type Locale } from "@/state/locale";
import { subscribePwa, type PwaUpdate } from "@/pwa";
import { queryDocuments } from "@/data/firestore";
import { rustApi } from "@/api/microservices";
import type { UserRole } from "@/types/domain";
import { ROLE_THEMES } from "@/ui/roleTheme";
import { Badge, Button } from "./primitives";

export interface NavItem {
  to: string;
  label: string;
  icon?: ReactNode;
  end?: boolean;
}

export function BrandMark({
  to = "/",
  compactOnMobile = false,
}: {
  to?: string;
  compactOnMobile?: boolean;
}) {
  return (
    <Link
      to={to}
      aria-label="Logikchain"
      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center sm:justify-start gap-2 text-[#10182C] no-underline shrink-0"
    >
      <img
        src="/logo-mark.png"
        alt="Logikchain"
        className="h-8 w-8 sm:h-9 sm:w-9 object-contain shrink-0"
      />
      <span
        className={`${compactOnMobile ? "hidden sm:inline" : "inline"} text-base font-extrabold tracking-tight`}
      >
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
            className="min-h-[44px] min-w-[44px] shrink-0 flex items-center justify-center rounded-[10px] border border-[#E2E6E1] text-[#526058] hover:text-[#141A16]"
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
  { to: "/#how-it-works", label: "How It Works" },
  { to: "/#plans", label: "Plans" },
  { to: "/suppliers", label: "Suppliers" },
  { to: "/merchants", label: "Merchants" },
  { to: "/drivers", label: "Drivers" },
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
  const { user, role } = useSession();
  const { online } = useOnline();
  const { locale, setLocale, t } = useI18n();
  const loc = useLocation();
  const offline = !online;

  const isNavItemActive = (to: string, routerActive: boolean) => {
    if (to.startsWith("/#")) {
      return loc.pathname === "/" && loc.hash === to.slice(1);
    }
    return routerActive;
  };

  useEffect(() => {
    if (title) document.title = `${title} — Logikchain`;
  }, [title]);

  return (
    <div className="min-h-[100dvh] flex flex-col bg-[#F5F9FC] text-[#10182C]">
      <PwaBanner />
      <header className="sticky top-0 z-40 border-b border-[#E2E6E1] bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-2 sm:gap-3 px-2.5 sm:px-6">
          <BrandMark to="/" compactOnMobile />

          <nav aria-label="Primary" className="hidden lg:flex items-center gap-1">
            {PUBLIC_NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `rounded-[10px] px-3.5 py-2 text-sm font-semibold whitespace-nowrap transition-colors ${
                    isNavItemActive(item.to, isActive)
                      ? "bg-[#EBF6FC] text-[#007CB8]"
                      : "text-[#475569] hover:bg-[#EDF2F7] hover:text-[#10182C]"
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 shrink-0">
            {offline && (
              <Badge tone="warning" className="hidden sm:inline-flex">
                <WifiSlash size={13} />
                Offline
              </Badge>
            )}
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              aria-label={t("callHelper")}
              className="hidden sm:inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-[#CBD2C9] bg-white px-3 text-xs font-semibold text-[#141A16] hover:bg-[#F7F8F6] whitespace-nowrap"
            >
              <PhoneCall size={15} className="text-[#007CB8]" />
              <span className="hidden xl:inline">{t("callHelper")}</span>
            </button>
            <select
              aria-label={t("language")}
              value={locale}
              onChange={(e) => setLocale(e.target.value as Locale)}
              className="min-h-[44px] max-w-[92px] sm:max-w-none rounded-[10px] border border-[#CBD2C9] bg-white px-1.5 sm:px-2.5 text-xs font-semibold text-[#141A16]"
            >
              {LOCALES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.endonym}
                </option>
              ))}
            </select>
            {user && role ? (
              <Link
                to={roleHome(role)}
                className="inline-flex min-h-[44px] max-w-[132px] sm:max-w-none items-center justify-center rounded-[10px] bg-[#007CB8] px-2.5 sm:px-4 text-xs sm:text-sm font-semibold text-white whitespace-nowrap truncate transition-colors hover:bg-[#006396] active:scale-[0.98]"
              >
                Workspace
              </Link>
            ) : (
              <Link
                to="/login"
                className="inline-flex min-h-[44px] max-w-[140px] sm:max-w-none items-center justify-center rounded-[10px] bg-[#007CB8] px-2.5 sm:px-4 text-xs sm:text-sm font-semibold text-white whitespace-nowrap truncate transition-colors hover:bg-[#006396] active:scale-[0.98]"
              >
                {t("signIn")}
              </Link>
            )}
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label={mobileOpen ? "Close menu" : "Open menu"}
              aria-expanded={mobileOpen}
              className="lg:hidden flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[10px] border border-[#E2E6E1] bg-white text-[#141A16]"
            >
              {mobileOpen ? <X size={20} /> : <List size={20} />}
            </button>
          </div>
        </div>
        {offline && (
          <div className="sm:hidden flex items-center justify-center gap-1.5 border-t border-[#FCD9BD] bg-[#FFF4EB] px-3 py-1 text-[11px] font-semibold text-[#B84602]">
            <WifiSlash size={13} />
            <span>Offline mode</span>
          </div>
        )}

        {mobileOpen && (
          <div className="lg:hidden border-b border-[#E2E6E1] bg-white px-4 py-3 space-y-1.5">
            {PUBLIC_NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  `block rounded-[10px] px-3.5 py-3 text-sm font-semibold ${
                    isNavItemActive(item.to, isActive) ? "bg-[#EBF6FC] text-[#007CB8]" : "text-[#475569] hover:bg-[#EDF2F7]"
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
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[#526058] mb-2">For Users</h4>
            <ul className="space-y-0 text-sm text-[#141A16]">
              <li><Link to="/how-it-works" className="inline-flex min-h-[44px] items-center hover:text-[#007CB8]">How It Works</Link></li>
              <li><Link to="/merchants" className="inline-flex min-h-[44px] items-center hover:text-[#007CB8]">Village Shops</Link></li>
              <li><Link to="/suppliers" className="inline-flex min-h-[44px] items-center hover:text-[#007CB8]">Wholesale Suppliers</Link></li>
              <li><Link to="/drivers" className="inline-flex min-h-[44px] items-center hover:text-[#007CB8]">Truck Drivers</Link></li>
            </ul>
          </div>
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[#526058] mb-2">Help &amp; Apps</h4>
            <ul className="space-y-0 text-sm text-[#141A16]">
              <li><Link to="/contact" className="inline-flex min-h-[44px] items-center hover:text-[#007CB8]">Call Helper</Link></li>
              <li><Link to="/download" className="inline-flex min-h-[44px] items-center hover:text-[#007CB8]">Install Phone App</Link></li>
              <li><Link to="/status" className="inline-flex min-h-[44px] items-center hover:text-[#007CB8]">System Status</Link></li>
              <li><Link to="/microservices" className="inline-flex min-h-[44px] items-center hover:text-[#007CB8]">Service Architecture</Link></li>
            </ul>
          </div>
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[#526058] mb-2">Safety &amp; Legal</h4>
            <ul className="space-y-0 text-sm text-[#141A16]">
              <li><Link to="/legal/terms" className="inline-flex min-h-[44px] items-center hover:text-[#007CB8]">Terms of Service</Link></li>
              <li><Link to="/legal/privacy" className="inline-flex min-h-[44px] items-center hover:text-[#007CB8]">Privacy Policy</Link></li>
              <li><Link to="/grievance" className="inline-flex min-h-[44px] items-center hover:text-[#007CB8]">Report an Issue</Link></li>
              <li><Link to="/roadmap" className="inline-flex min-h-[44px] items-center hover:text-[#007CB8]">Platform Roadmap</Link></li>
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
  const [menuOpen, setMenuOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const menuRef = useRef<HTMLDivElement>(null);

  const firstName =
    profile?.firstName?.trim() ||
    profile?.name?.trim().split(/\s+/)[0] ||
    "Account";
  const fullName =
    [profile?.firstName, profile?.lastName].filter(Boolean).join(" ").trim() ||
    profile?.name ||
    "Account";
  const avatarInitial = firstName.charAt(0).toUpperCase() || "A";

  useEffect(() => {
    setMenuOpen(false);
    setMoreOpen(false);
  }, [loc.pathname]);

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    function handleEscape(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setMenuOpen(false);
        setMoreOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function loadUnreadCount() {
      if (!profile?.id) {
        if (!cancelled) setUnreadCount(0);
        return;
      }
      try {
        const isUnreadRecord = (n: Record<string, unknown>) =>
          !n.is_read &&
          !n.read &&
          !n.viewedAt &&
          !n.clickedAt &&
          n.status !== "viewed" &&
          n.status !== "clicked" &&
          n.status !== "skipped" &&
          n.status !== "failed";
        if (role !== "vehicle") {
          const fsRes = await queryDocuments<Record<string, unknown>>(
            "NotificationRecords",
            [where("recipientId", "==", profile.id)],
            50,
          ).catch(() => ({ rows: [] as Record<string, unknown>[] }));
          if (fsRes.rows.length > 0) {
            const count = fsRes.rows.filter(isUnreadRecord).length;
            if (!cancelled) setUnreadCount(count);
            return;
          }
        }
        const nRes = await rustApi.listNotifications().catch(() => ({ notifications: [], unreadCount: 0 }));
        const count =
          typeof nRes.unreadCount === "number"
            ? nRes.unreadCount
            : (nRes.notifications || []).filter((n) => isUnreadRecord(n as unknown as Record<string, unknown>)).length;
        if (!cancelled) setUnreadCount(count);
      } catch {
        if (!cancelled) setUnreadCount(0);
      }
    }
    void loadUnreadCount();
    const onRefresh = () => void loadUnreadCount();
    window.addEventListener("lc:notifications-updated", onRefresh);
    return () => {
      cancelled = true;
      window.removeEventListener("lc:notifications-updated", onRefresh);
    };
  }, [profile?.id, role, loc.pathname]);

  const inferredRole: UserRole = role || "buyer";
  const theme = ROLE_THEMES[inferredRole];

  const proxySupplier =
    typeof localStorage !== "undefined" ? localStorage.getItem("lc_support_supplier_context") : null;

  useEffect(() => {
    document.title = `${title} — ${roleLabel} | Logikchain`;
  }, [title, roleLabel]);

  const hasMoreItems = navItems.length > 4;
  const mobileTabs = navItems.slice(0, 4);
  const mobileOverflowItems = hasMoreItems ? navItems.slice(4) : [];
  const isOverflowActive = mobileOverflowItems.some((item) =>
    item.end
      ? loc.pathname === item.to
      : loc.pathname === item.to || loc.pathname.startsWith(`${item.to}/`),
  );
  const activeMobileColor = theme.accentHex === "#FC700C" ? "#C85000" : theme.accentHex;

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
      <header className={`sticky top-0 z-40 border-b transition-colors duration-300 ${theme.headerBgClass} ${theme.borderClass}`}>
        <div className="flex h-16 items-center justify-between gap-2 px-3 sm:px-5">
          <div className="flex items-center gap-2 min-w-0">
            <BrandMark to={navItems[0]?.to ?? "/"} compactOnMobile />
            <span className="sm:hidden truncate text-xs font-bold text-[#141A16]">{roleLabel}</span>
            {profile?.villageId && (
              <span className="hidden xl:inline-block truncate text-xs font-medium text-[#526058]">
                {profile.villageId}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 min-w-0 shrink-0">
            {offline && (
              <Badge tone="warning" className="hidden sm:inline-flex">
                <WifiSlash size={13} />
                Offline
              </Badge>
            )}
            {proxySupplier && roleLabel === "Support Ops" && (
              <Badge tone="info" className="hidden sm:inline-flex">Proxy: {proxySupplier}</Badge>
            )}
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              aria-label={t("callHelper")}
              className="hidden md:inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] border border-[#CBD2C9] bg-white px-2.5 text-xs font-semibold text-[#141A16] hover:bg-[#F7F8F6]"
            >
              <PhoneCall size={16} className="text-[#007CB8]" />
              <span className="hidden xl:inline">{t("callHelper")}</span>
            </button>
            <select
              aria-label={t("language")}
              value={locale}
              onChange={(e) => setLocale(e.target.value as Locale)}
              className="hidden lg:block min-h-[44px] rounded-[10px] border border-[#CBD2C9] bg-white px-2 text-xs font-medium text-[#141A16]"
            >
              {LOCALES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.endonym}
                </option>
              ))}
            </select>
            {actions && (
              <div className="hidden sm:flex items-center gap-1.5">
                {actions}
              </div>
            )}
            <div ref={menuRef} className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                aria-label={`${firstName} profile and notifications${unreadCount > 0 ? `, ${unreadCount} unread` : ""}`}
                className={`inline-flex min-h-[44px] items-center gap-1.5 sm:gap-2 rounded-full border pl-1.5 pr-2.5 text-xs sm:text-sm font-bold shadow-xs transition-opacity hover:opacity-95 ${theme.pillClass}`}
              >
                {profile?.photoUrl ? (
                  <img
                    src={profile.photoUrl}
                    alt={firstName}
                    className="h-7 w-7 rounded-full object-cover border border-white/80 bg-white shrink-0"
                  />
                ) : (
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/80 bg-white/20 text-xs font-bold text-white">
                    {avatarInitial}
                  </span>
                )}
                <span className="max-w-[76px] sm:max-w-[130px] truncate">{firstName}</span>
                {unreadCount > 0 && (
                  <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#DC2626] px-1.5 text-[11px] font-bold leading-none text-white ring-2 ring-white">
                    {unreadCount > 99 ? "99+" : unreadCount}
                  </span>
                )}
                <CaretDown size={14} weight="bold" className={`shrink-0 transition-transform ${menuOpen ? "rotate-180" : ""}`} />
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  aria-label="Account and notifications"
                  className="absolute right-0 mt-2 w-64 rounded-[12px] border border-[#E2E6E1] bg-white py-1.5 shadow-lg z-50 text-[#141A16]"
                >
                  <div className="px-3.5 py-2 border-b border-[#E2E6E1]">
                    <div className="text-sm font-bold truncate">{fullName}</div>
                    <div className="text-[11px] font-medium text-[#526058] truncate">{theme.modeLabel}</div>
                  </div>
                  <Link
                    to="/alerts"
                    role="menuitem"
                    onClick={() => setMenuOpen(false)}
                    className="flex min-h-[44px] items-center justify-between gap-2 px-3.5 py-2.5 text-sm font-medium text-[#141A16] hover:bg-[#F7F8F6]"
                  >
                    <span>Notifications &amp; Chat</span>
                    {unreadCount > 0 && (
                      <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#DC2626] px-1.5 text-[11px] font-bold leading-none text-white">
                        {unreadCount > 99 ? "99+" : unreadCount}
                      </span>
                    )}
                  </Link>
                  <Link
                    to="/profile"
                    role="menuitem"
                    onClick={() => setMenuOpen(false)}
                    className="flex min-h-[44px] items-center gap-2 px-3.5 py-2.5 text-sm font-medium text-[#141A16] hover:bg-[#F7F8F6]"
                  >
                    <UserCircle size={16} className="text-[#526058]" />
                    <span>Profile &amp; Settings</span>
                  </Link>
                  <div className="lg:hidden flex items-center justify-between gap-2 px-3.5 py-2 border-t border-[#E2E6E1]">
                    <label htmlFor="account-locale-select" className="text-xs font-semibold text-[#526058]">
                      {t("language")}
                    </label>
                    <select
                      id="account-locale-select"
                      value={locale}
                      onChange={(e) => setLocale(e.target.value as Locale)}
                      className="min-h-[44px] rounded-[8px] border border-[#CBD2C9] bg-white px-2 text-xs font-medium text-[#141A16]"
                    >
                      {LOCALES.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.endonym}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      void logout();
                    }}
                    className="flex min-h-[44px] w-full items-center gap-2 px-3.5 py-2.5 text-left text-sm font-medium text-[#B91C1C] hover:bg-[#FEF2F2] border-t border-[#E2E6E1] mt-1"
                  >
                    <SignOut size={16} />
                    <span>Sign out</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
        {(offline || (proxySupplier && roleLabel === "Support Ops")) && (
          <div className="sm:hidden flex flex-wrap items-center gap-2 border-t border-[#E2E6E1] bg-white/90 px-3 py-1.5">
            {offline && (
              <Badge tone="warning">
                <WifiSlash size={13} />
                Offline
              </Badge>
            )}
            {proxySupplier && roleLabel === "Support Ops" && (
              <Badge tone="info">Proxy: {proxySupplier}</Badge>
            )}
          </div>
        )}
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
              <h1 className="text-2xl font-bold tracking-tight text-[#141A16]">{title}</h1>
              <button
                type="button"
                onClick={() => setHelpOpen(true)}
                className="sm:hidden inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-[#CBD2C9] bg-white px-3 text-xs font-semibold text-[#007CB8]"
              >
                <PhoneCall size={14} />
                {t("callHelper")}
              </button>
            </div>
            {actions && (
              <div className="sm:hidden flex flex-wrap items-center gap-2">
                {actions}
              </div>
            )}
            {children}
          </div>
        </main>
      </div>

      {/* Mobile bottom tab bar */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-[#E2E6E1] bg-white pb-[var(--safe-bottom)]"
      >
        <div className={`grid h-16 ${hasMoreItems ? "grid-cols-5" : "grid-cols-4"}`}>
          {mobileTabs.map((item) => {
            const active = item.end
              ? loc.pathname === item.to
              : loc.pathname === item.to || loc.pathname.startsWith(`${item.to}/`);
            return (
              <Link
                key={item.to}
                to={item.to}
                style={active ? { color: activeMobileColor } : undefined}
                className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold ${
                  active ? "" : "text-[#475569]"
                }`}
              >
                {item.icon}
                <span className="truncate max-w-[68px]">{item.label}</span>
              </Link>
            );
          })}
          {hasMoreItems && (
            <button
              type="button"
              onClick={() => setMoreOpen((v) => !v)}
              aria-expanded={moreOpen}
              aria-haspopup="dialog"
              aria-label="More navigation options"
              style={moreOpen || isOverflowActive ? { color: activeMobileColor } : undefined}
              className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold ${
                moreOpen || isOverflowActive ? "" : "text-[#475569]"
              }`}
            >
              {moreOpen ? <X size={18} /> : <List size={18} />}
              <span>More</span>
            </button>
          )}
        </div>
      </nav>

      {/* Mobile "More" slide-up navigation sheet */}
      {hasMoreItems && moreOpen && (
        <div
          className="md:hidden fixed inset-0 z-50 flex items-end bg-black/45"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMoreOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="More navigation"
            className="w-full max-h-[80dvh] overflow-y-auto rounded-t-[20px] border-t border-[#E2E6E1] bg-white p-4 pb-[calc(1rem+var(--safe-bottom))] shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between gap-3 border-b border-[#E2E6E1] pb-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <img src={theme.image} alt="" className="h-9 w-9 rounded-[8px] object-cover shrink-0" />
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[#141A16] truncate">{roleLabel} Menu</div>
                  <div className="text-[11px] text-[#526058] truncate">{theme.modeLabel}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Close menu"
                className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[8px] border border-[#E2E6E1] text-[#526058] hover:text-[#141A16]"
              >
                <X size={16} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {mobileOverflowItems.map((item) => {
                const active = item.end
                  ? loc.pathname === item.to
                  : loc.pathname === item.to || loc.pathname.startsWith(`${item.to}/`);
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setMoreOpen(false)}
                    className={`flex min-h-[48px] items-center gap-2.5 rounded-[12px] border px-3 py-2.5 text-sm font-semibold transition-colors ${
                      active
                        ? theme.tintBadgeClass
                        : "border-[#E2E6E1] bg-[#F7F8F6] text-[#141A16] hover:bg-[#F0F2EF]"
                    }`}
                  >
                    <span className="shrink-0">{item.icon}</span>
                    <span className="truncate">{item.label}</span>
                  </Link>
                );
              })}
            </div>

            <div className="border-t border-[#E2E6E1] pt-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="mobile-locale-select" className="text-xs font-semibold text-[#526058]">
                  {t("language")}
                </label>
                <select
                  id="mobile-locale-select"
                  value={locale}
                  onChange={(e) => setLocale(e.target.value as Locale)}
                  className="min-h-[44px] rounded-[8px] border border-[#CBD2C9] bg-white px-2.5 text-xs font-medium text-[#141A16]"
                >
                  {LOCALES.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.endonym}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Link
                  to="/status"
                  onClick={() => setMoreOpen(false)}
                  className="flex min-h-[42px] items-center justify-center rounded-[10px] border border-[#E2E6E1] bg-white px-3 text-xs font-semibold text-[#526058] hover:bg-[#F7F8F6]"
                >
                  System Status
                </Link>
                <Link
                  to="/help"
                  onClick={() => setMoreOpen(false)}
                  className="flex min-h-[42px] items-center justify-center rounded-[10px] border border-[#E2E6E1] bg-white px-3 text-xs font-semibold text-[#526058] hover:bg-[#F7F8F6]"
                >
                  Help &amp; Support
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}

      <HelplineModal open={helpOpen} onClose={() => setHelpOpen(false)} />
      <ToastViewport />
    </div>
  );
}
