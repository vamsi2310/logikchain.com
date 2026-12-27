import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useSession, roleHome } from "@/state/session";
import type { UserRole } from "@/types/domain";
import { SplashScreen } from "@/shared/SplashScreen";

export type RoleApp = "buyer" | "merchant" | "vehicle" | "supplier" | "support";

const APP_ROLE: Record<RoleApp, UserRole> = {
  buyer: "buyer",
  merchant: "merchant",
  vehicle: "vehicle",
  supplier: "supplier",
  support: "support",
};

function useAuthGate(allowSuspendedProfile: boolean) {
  const { boot, user, profile } = useSession();
  const loc = useLocation();
  if (boot === "loading" || boot === "timeout") return <SplashScreen />;
  if (!user) {
    try {
      sessionStorage.setItem("lc.returnTo", `${loc.pathname}${loc.search}`);
    } catch {
      // ignore storage errors
    }
    return <Navigate to="/login" state={{ from: loc.pathname }} replace />;
  }
  if (!profile) {
    return <SplashScreen />;
  }
  if (profile?.status === "unauthorized" || profile?.status === "suspended") {
    if (allowSuspendedProfile && (loc.pathname === "/profile" || loc.pathname === "/unauthorized")) {
      return null;
    }
    return <Navigate to="/unauthorized" replace />;
  }
  return null;
}

/** Shared account screens (profile, notifications, help) — any approved role. */
export function AccountGuard({ children }: { children: ReactNode }) {
  const block = useAuthGate(true);
  if (block) return block;
  return <>{children}</>;
}

/** Role workspace guard — redirects smoothly within the single-build PWA. */
export function Guard({ app, children }: { app: RoleApp; children: ReactNode }) {
  const { profile } = useSession();
  const block = useAuthGate(false);
  if (block) return block;
  if (!profile) return <SplashScreen />;
  if (profile.role !== APP_ROLE[app]) {
    return <Navigate to={roleHome(profile.role)} replace />;
  }
  return <>{children}</>;
}
