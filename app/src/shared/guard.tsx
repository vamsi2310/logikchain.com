import { useState, type ReactNode } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { useSession, roleHome } from "@/state/session";
import type { UserRole } from "@/types/domain";
import { SplashScreen } from "@/shared/SplashScreen";
import { Button, Card } from "@/ui/primitives";

export type RoleApp = "buyer" | "merchant" | "vehicle" | "supplier" | "support";

const APP_ROLE: Record<RoleApp, UserRole> = {
  buyer: "buyer",
  merchant: "merchant",
  vehicle: "vehicle",
  supplier: "supplier",
  support: "support",
};

function BootTimeoutScreen() {
  const { refreshProfile, logout, user } = useSession();
  const nav = useNavigate();
  const [retrying, setRetrying] = useState(false);

  async function handleRetry() {
    setRetrying(true);
    try {
      const profile = await refreshProfile();
      if (!profile && !user) {
        window.location.reload();
      }
    } catch {
      window.location.reload();
    } finally {
      setRetrying(false);
    }
  }

  async function handleSignOut() {
    await logout();
    nav("/login", { replace: true });
  }

  return (
    <div className="min-h-[100dvh] flex items-center justify-center bg-[#F5F9FC] p-6">
      <Card className="w-full max-w-md space-y-4 text-center">
        <h1 className="text-lg font-bold text-[#10182C]">Connection timed out</h1>
        <p className="text-sm text-[#526058]">
          We could not finish loading your account session. Check your connection and retry, or sign out and sign in again.
        </p>
        <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-1">
          <Button
            className="min-h-[44px] flex-1"
            loading={retrying}
            onClick={() => void handleRetry()}
          >
            Retry
          </Button>
          <Button
            variant="secondary"
            className="min-h-[44px] flex-1"
            onClick={() => void handleSignOut()}
          >
            Sign Out
          </Button>
        </div>
      </Card>
    </div>
  );
}

function useAuthGate(allowSuspendedProfile: boolean) {
  const { boot, user, profile } = useSession();
  const loc = useLocation();
  if (boot === "loading") return <SplashScreen />;
  if (boot === "timeout") return <BootTimeoutScreen />;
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
