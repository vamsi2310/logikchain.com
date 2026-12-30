import { Suspense, lazy, type ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { AccountGuard, Guard } from "@/shared/guard";
import { SplashScreen } from "@/shared/SplashScreen";
import { roleHome, useSession } from "@/state/session";
import type { UserRole } from "@/types/domain";
import {
  DriverInfoPage,
  MerchantInfoPage,
  PublicHomePage,
  PublicInfoPage,
  SupplierQualificationPage,
} from "@/pages/public/PublicPages";
import { StatusAndMicroservicesPage } from "@/pages/public/StatusPages";
import { LoginPage, NotificationsPage, ProfilePage, UnauthorizedPage } from "@/pages/auth/AuthPages";
import { SupplierSignupPage } from "@/pages/auth/SupplierSignupPage";
import { NotificationPreferencesPage } from "@/pages/notifications/NotificationPreferences";
import { SupportNotificationsPage } from "@/pages/notifications/SupportNotifications";

const BuyerHomePage = lazy(() =>
  import("@/pages/buyer/BuyerPages").then((m) => ({ default: m.BuyerHomePage })),
);
const BuyerCartPage = lazy(() =>
  import("@/pages/buyer/BuyerPages").then((m) => ({ default: m.BuyerCartPage })),
);
const BuyerOrdersPage = lazy(() =>
  import("@/pages/buyer/BuyerPages").then((m) => ({ default: m.BuyerOrdersPage })),
);
const BuyerOrderDetailPage = lazy(() =>
  import("@/pages/buyer/BuyerPages").then((m) => ({ default: m.BuyerOrderDetailPage })),
);

const MerchantGigsPage = lazy(() =>
  import("@/pages/merchant/MerchantPages").then((m) => ({ default: m.MerchantGigsPage })),
);
const MerchantPickupsPage = lazy(() =>
  import("@/pages/merchant/MerchantPages").then((m) => ({ default: m.MerchantPickupsPage })),
);
const MerchantWholesalePage = lazy(() =>
  import("@/pages/merchant/MerchantPages").then((m) => ({ default: m.MerchantWholesalePage })),
);
const MerchantCreditPage = lazy(() =>
  import("@/pages/merchant/MerchantPages").then((m) => ({ default: m.MerchantCreditPage })),
);
const MerchantSchedulePage = lazy(() =>
  import("@/pages/merchant/MerchantPages").then((m) => ({ default: m.MerchantSchedulePage })),
);

const SupplierDashboardPage = lazy(() =>
  import("@/pages/supplier/SupplierPages").then((m) => ({ default: m.SupplierDashboardPage })),
);
const SupplierGigsPage = lazy(() =>
  import("@/pages/supplier/SupplierPages").then((m) => ({ default: m.SupplierGigsPage })),
);
const SupplierRoutesPage = lazy(() =>
  import("@/pages/supplier/SupplierPages").then((m) => ({ default: m.SupplierRoutesPage })),
);
const SupplierPamphletsPage = lazy(() =>
  import("@/pages/supplier/SupplierPages").then((m) => ({ default: m.SupplierPamphletsPage })),
);
const SupplierInventoryPage = lazy(() =>
  import("@/pages/supplier/SupplierPages").then((m) => ({ default: m.SupplierInventoryPage })),
);
const SupplierFinancePage = lazy(() =>
  import("@/pages/supplier/SupplierPages").then((m) => ({ default: m.SupplierFinancePage })),
);
const SupplierPartnersPage = lazy(() =>
  import("@/pages/supplier/SupplierPages").then((m) => ({ default: m.SupplierPartnersPage })),
);
const SupplierSchedulePage = lazy(() =>
  import("@/pages/supplier/SupplierPages").then((m) => ({ default: m.SupplierSchedulePage })),
);

const DriverGigsPage = lazy(() =>
  import("@/pages/vehicle/DriverPages").then((m) => ({ default: m.DriverGigsPage })),
);
const DriverShiftsPage = lazy(() =>
  import("@/pages/vehicle/DriverPages").then((m) => ({ default: m.DriverShiftsPage })),
);
const DriverCustodyPage = lazy(() =>
  import("@/pages/vehicle/DriverPages").then((m) => ({ default: m.DriverCustodyPage })),
);
const DriverEarningsPage = lazy(() =>
  import("@/pages/vehicle/DriverPages").then((m) => ({ default: m.DriverEarningsPage })),
);

const SupportOpsPage = lazy(() =>
  import("@/pages/support/SupportPages").then((m) => ({ default: m.SupportOpsPage })),
);
const SupportUsersPage = lazy(() =>
  import("@/pages/support/SupportPages").then((m) => ({ default: m.SupportUsersPage })),
);
const SupportCashPage = lazy(() =>
  import("@/pages/support/SupportPages").then((m) => ({ default: m.SupportCashPage })),
);
const SupportConfigPage = lazy(() =>
  import("@/pages/support/SupportPages").then((m) => ({ default: m.SupportConfigPage })),
);
const SupportPlansPage = lazy(() =>
  import("@/pages/support/SupportPages").then((m) => ({ default: m.SupportPlansPage })),
);
const SupportCategoriesPage = lazy(() =>
  import("@/pages/support/SupportPages").then((m) => ({ default: m.SupportCategoriesPage })),
);
const SupportAuditPage = lazy(() =>
  import("@/pages/support/SupportPages").then((m) => ({ default: m.SupportAuditPage })),
);

const ShopProfilePage = lazy(() =>
  import("@/pages/auth/BusinessProfiles").then((m) => ({ default: m.ShopProfilePage })),
);
const VehicleProfilePage = lazy(() =>
  import("@/pages/auth/BusinessProfiles").then((m) => ({ default: m.VehicleProfilePage })),
);
const CompanyProfilePage = lazy(() =>
  import("@/pages/auth/BusinessProfiles").then((m) => ({ default: m.CompanyProfilePage })),
);

function RoleSwitchRoute({ handlers }: { handlers: Partial<Record<UserRole, ReactNode>> }) {
  const { role } = useSession();
  return (
    <AccountGuard>
      {role && handlers[role] ? handlers[role] : <Navigate to={roleHome(role)} replace />}
    </AccountGuard>
  );
}

export function App() {
  return (
    <Suspense fallback={<SplashScreen />}>
      <Routes>
        {/* Public & Architecture Routes */}
        <Route path="/" element={<PublicHomePage />} />
        <Route path="/how-it-works" element={<Navigate to="/#how-it-works" replace />} />
        <Route path="/merchants" element={<MerchantInfoPage />} />
        <Route path="/suppliers" element={<SupplierQualificationPage />} />
        <Route path="/drivers" element={<DriverInfoPage />} />
        <Route path="/riders" element={<Navigate to="/drivers" replace />} />
        <Route path="/status" element={<StatusAndMicroservicesPage mode="status" />} />
        <Route path="/microservices" element={<StatusAndMicroservicesPage mode="microservices" />} />
        <Route
          path="/download"
          element={
            <PublicInfoPage
              eyebrow="Web App"
              title="Install Logikchain Web App"
              summary="Logikchain runs as a single lightweight Web App PWA on desktop and mobile browsers — no separate native app required."
              points={[
                { heading: "Desktop & Mobile Browser", detail: "Use your browser's Add to Home Screen option for quick access across all roles." },
                { heading: "Same Experience Everywhere", detail: "Suppliers, Merchants, Drivers, and Buyers all share one consistent Web App." },
              ]}
            />
          }
        />
        <Route
          path="/roadmap"
          element={
            <PublicInfoPage
              eyebrow="Platform Evolution"
              title="Roadmap & Architecture"
              summary="Rust Axum domain services with embedded SQLite WAL and Firebase Sync Bridge."
              points={[
                { heading: "12 Rust Microservices", detail: "Identity, Orders, Gigs, Pamphlet, Payments, Payouts, Cash, Credit, Finance, Config, Governance, Social." },
                { heading: "Single-Build PWA", detail: "Unified React + Tailwind v4 interface with role-gated workspaces." },
              ]}
            />
          }
        />
        <Route
          path="/legal/:doc"
          element={
            <PublicInfoPage
              eyebrow="Legal & Compliance"
              title="Terms, Privacy & Grievance"
              summary="Logikchain operates under Indian e-commerce, RBI TPAP, and GST/TDS compliance standards."
              points={[
                { heading: "Data Minimization", detail: "Only essential phone, village, and order custody metadata is stored." },
                { heading: "Grievance Redressal", detail: "Disputes are tracked with SLA enforcement in Governance Service (:4011)." },
              ]}
            />
          }
        />
        <Route
          path="/grievance"
          element={
            <PublicInfoPage
              eyebrow="Dispute Resolution"
              title="Grievance Officer"
              summary="Report payment, cash custody, or delivery issues for SLA-tracked resolution."
              points={[
                { heading: "Support Desk", detail: "Prakasam Regional Operations Hub, Ongole, Andhra Pradesh." },
                { heading: "SLA Window", detail: "Money exceptions and CoD discrepancies are triaged within 24 hours." },
              ]}
            />
          }
        />
        <Route
          path="/contact"
          element={
            <PublicInfoPage
              eyebrow="Support"
              title="Contact Logikchain"
              summary="Reach regional operations for supplier onboarding, merchant PUDO activation, or technical support."
              points={[
                { heading: "Regional Hub", detail: "Ongole Central Hub, Prakasam District, Andhra Pradesh 523001." },
                { heading: "Hours", detail: "Monday to Saturday, 07:00 AM to 08:00 PM IST." },
              ]}
            />
          }
        />

        {/* Auth & Shared Account Routes */}
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup/supplier" element={<SupplierSignupPage />} />
        <Route path="/signup" element={<Navigate to="/suppliers" replace />} />
        <Route path="/unauthorized" element={<UnauthorizedPage />} />
        <Route path="/profile" element={<AccountGuard><ProfilePage /></AccountGuard>} />
        <Route path="/shop-profile" element={<Guard app="merchant"><ShopProfilePage /></Guard>} />
        <Route path="/vehicle-profile" element={<Guard app="vehicle"><VehicleProfilePage /></Guard>} />
        <Route path="/company-profile" element={<Guard app="supplier"><CompanyProfilePage /></Guard>} />
        <Route path="/alerts" element={<AccountGuard><NotificationsPage /></AccountGuard>} />
        <Route path="/notifications" element={<Navigate to="/alerts" replace />} />
        <Route path="/notifications/preferences" element={<AccountGuard><NotificationPreferencesPage /></AccountGuard>} />
        <Route path="/help" element={<Navigate to="/contact" replace />} />

        {/* Shared Flat Role Routes */}
        <Route
          path="/gigs"
          element={
            <RoleSwitchRoute
              handlers={{
                merchant: <MerchantGigsPage />,
                vehicle: <DriverGigsPage />,
                supplier: <SupplierGigsPage />,
              }}
            />
          }
        />
        <Route
          path="/schedule"
          element={
            <RoleSwitchRoute
              handlers={{
                merchant: <MerchantSchedulePage />,
                supplier: <SupplierSchedulePage />,
                vehicle: <Navigate to="/shifts" replace />,
              }}
            />
          }
        />
        <Route
          path="/credit"
          element={
            <RoleSwitchRoute
              handlers={{
                merchant: <MerchantCreditPage />,
                supplier: <SupplierFinancePage defaultTab="credit" />,
              }}
            />
          }
        />

        {/* Buyer Workspace */}
        <Route path="/shop" element={<Guard app="buyer"><BuyerHomePage /></Guard>} />
        <Route path="/home" element={<Navigate to="/shop" replace />} />
        <Route path="/cart" element={<Guard app="buyer"><BuyerCartPage /></Guard>} />
        <Route path="/orders" element={<Guard app="buyer"><BuyerOrdersPage /></Guard>} />
        <Route path="/orders/:orderId" element={<Guard app="buyer"><BuyerOrderDetailPage /></Guard>} />

        {/* Merchant PUDO Workspace */}
        <Route path="/pickups" element={<Guard app="merchant"><MerchantPickupsPage /></Guard>} />
        <Route path="/wholesale" element={<Guard app="merchant"><MerchantWholesalePage /></Guard>} />

        {/* Supplier Workspace */}
        <Route path="/dashboard" element={<Guard app="supplier"><SupplierDashboardPage /></Guard>} />
        <Route path="/routes" element={<Guard app="supplier"><SupplierRoutesPage /></Guard>} />
        <Route path="/inventory" element={<Guard app="supplier"><SupplierInventoryPage /></Guard>} />
        <Route path="/pamphlets" element={<Guard app="supplier"><SupplierPamphletsPage /></Guard>} />
        <Route path="/partners" element={<Guard app="supplier"><SupplierPartnersPage /></Guard>} />
        <Route path="/finance" element={<Guard app="supplier"><SupplierFinancePage /></Guard>} />

        {/* Driver (Vehicle) Workspace */}
        <Route path="/shifts" element={<Guard app="vehicle"><DriverShiftsPage /></Guard>} />
        <Route path="/custody" element={<Guard app="vehicle"><DriverCustodyPage /></Guard>} />
        <Route path="/earnings" element={<Guard app="vehicle"><DriverEarningsPage /></Guard>} />

        {/* Support Ops Workspace */}
        <Route path="/ops" element={<Guard app="support"><SupportOpsPage /></Guard>} />
        <Route path="/users" element={<Guard app="support"><SupportUsersPage /></Guard>} />
        <Route path="/cash" element={<Guard app="support"><SupportCashPage /></Guard>} />
        <Route path="/config" element={<Guard app="support"><SupportConfigPage /></Guard>} />
        <Route path="/plans" element={<Guard app="support"><SupportPlansPage /></Guard>} />
        <Route path="/categories" element={<Guard app="support"><SupportCategoriesPage /></Guard>} />
        <Route path="/audit" element={<Guard app="support"><SupportAuditPage /></Guard>} />
        <Route path="/support/notifications" element={<Guard app="support"><SupportNotificationsPage /></Guard>} />

        {/* Legacy Prefix Redirects */}
        <Route path="/m" element={<Navigate to="/gigs" replace />} />
        <Route path="/m/gigs" element={<Navigate to="/gigs" replace />} />
        <Route path="/m/orders" element={<Navigate to="/pickups" replace />} />
        <Route path="/m/wholesale" element={<Navigate to="/wholesale" replace />} />
        <Route path="/m/credit" element={<Navigate to="/credit" replace />} />
        <Route path="/m/schedule" element={<Navigate to="/schedule" replace />} />
        <Route path="/m/*" element={<Navigate to="/gigs" replace />} />

        <Route path="/s" element={<Navigate to="/dashboard" replace />} />
        <Route path="/s/dashboard" element={<Navigate to="/dashboard" replace />} />
        <Route path="/s/gigs" element={<Navigate to="/gigs" replace />} />
        <Route path="/s/routes" element={<Navigate to="/routes" replace />} />
        <Route path="/s/inventory" element={<Navigate to="/inventory" replace />} />
        <Route path="/s/pamphlets" element={<Navigate to="/pamphlets" replace />} />
        <Route path="/s/partners" element={<Navigate to="/partners" replace />} />
        <Route path="/s/schedule" element={<Navigate to="/schedule" replace />} />
        <Route path="/s/credit" element={<Navigate to="/credit" replace />} />
        <Route path="/s/finance" element={<Navigate to="/finance" replace />} />
        <Route path="/s/*" element={<Navigate to="/dashboard" replace />} />

        <Route path="/d" element={<Navigate to="/gigs" replace />} />
        <Route path="/d/gigs" element={<Navigate to="/gigs" replace />} />
        <Route path="/d/shifts" element={<Navigate to="/shifts" replace />} />
        <Route path="/d/custody" element={<Navigate to="/custody" replace />} />
        <Route path="/d/earnings" element={<Navigate to="/earnings" replace />} />
        <Route path="/d/*" element={<Navigate to="/gigs" replace />} />

        <Route path="/x" element={<Navigate to="/ops" replace />} />
        <Route path="/x/ops" element={<Navigate to="/ops" replace />} />
        <Route path="/x/users" element={<Navigate to="/users" replace />} />
        <Route path="/x/cash" element={<Navigate to="/cash" replace />} />
        <Route path="/x/config" element={<Navigate to="/config" replace />} />
        <Route path="/x/audit" element={<Navigate to="/audit" replace />} />
        <Route path="/x/*" element={<Navigate to="/ops" replace />} />

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
