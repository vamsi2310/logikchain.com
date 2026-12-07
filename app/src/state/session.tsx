import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signInWithPopup,
  signOut,
  type ConfirmationResult,
  type User,
} from "firebase/auth";
import { apiRoot } from "@/api/client";
import { isFirebaseConfigured } from "@/config/env";
import { getFirebaseAuth } from "@/firebase/app";
import { getDocument } from "@/data/firestore";
import { Col } from "@/data/collections";
import { ops } from "@/api/ops";
import type { UserProfile, UserRole } from "@/types/domain";
import { useCart } from "./cart";

const ROLE_KEY = "lc.lastRole";

export const ROLE_SEED_PROFILES: Record<UserRole, { uid: string; name: string; phone: string; villageId: string }> = {
  buyer: { uid: "usr_8977848501", name: "Kalyan Chakravarthy", phone: "+918977848501", villageId: "vil_ongole_01" },
  merchant: { uid: "merch_sri_lakshmi", name: "Sri Lakshmi Kirana & PUDO", phone: "+919440112201", villageId: "vil_ongole_01" },
  vehicle: { uid: "drv_ramesh_01", name: "Ramesh Naidu", phone: "+919848022114", villageId: "vil_ongole_01" },
  supplier: { uid: "sup_ongole_01", name: "Prakasam Agro & Staples Hub", phone: "+919000112233", villageId: "vil_ongole_01" },
  support: { uid: "test_operator_01", name: "Anitha Support Ops", phone: "+919876543210", villageId: "vil_ongole_01" },
};

export type BootState = "loading" | "ready" | "timeout";

interface Session {
  boot: BootState;
  user: User | null;
  profile: UserProfile | null;
  role: UserRole | null;
  roleChanged: boolean;
  confirmation: ConfirmationResult | null;
  pendingPhone: string;
  refreshProfile: () => Promise<UserProfile | null>;
  applyServerUser: (raw: Record<string, unknown>, token?: string) => UserProfile;
  switchDemoRole: (role: UserRole) => Promise<UserProfile>;
  forceRefreshClaims: () => Promise<void>;
  sendOtp: (e164: string, recaptcha: RecaptchaVerifier) => Promise<void>;
  confirmOtp: (code: string) => Promise<void>;
  google: () => Promise<void>;
  logout: () => Promise<void>;
  registerToken: (token?: string, revoke?: boolean) => Promise<void>;
}

const Ctx = createContext<Session | null>(null);

function mapBackendUser(u: Record<string, unknown>, fallbackRole: UserRole = "buyer"): UserProfile {
  const uid = String(u.user_id || u.id || u.uid || "usr_8977848501");
  const role = (u.role || fallbackRole) as UserRole;
  return {
    id: uid,
    name: String(u.display_name || u.name || ROLE_SEED_PROFILES[role]?.name || "Logikchain User"),
    phone: String(u.phone_number || u.phone || ROLE_SEED_PROFILES[role]?.phone || "+918977848501"),
    email: u.email as string | undefined,
    role,
    status: u.status === "suspended" ? "suspended" : u.status === "unauthorized" ? "unauthorized" : "approved",
    villageId: String(u.village_id || u.villageId || "vil_ongole_01"),
    address: String(u.address || u.shop_details || (u.village_id ? `Village ${u.village_id}` : "")),
    selectedMerchantId: (u.selected_merchant_id || u.selectedMerchantId) as string | undefined,
    supplierId: (u.supplier_id || u.supplierId) as string | undefined,
    shopDetails: (u.shop_details || u.shopDetails) as string | undefined,
    vehicleNumber: (u.vehicle_number || u.vehicleNumber) as string | undefined,
    vehicleType: (u.vehicle_type || u.vehicleType) as string | undefined,
    gstin: u.gstin as string | undefined,
    panNumber: (u.pan_number || u.panNumber) as string | undefined,
    locale: (u.locale as string) || "en",
    createdAt: u.created_at as string | undefined,
    updatedAt: u.updated_at as string | undefined,
  };
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [boot, setBoot] = useState<BootState>("loading");
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [roleChanged, setRoleChanged] = useState(false);
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);
  const [pendingPhone, setPendingPhone] = useState("");
  const { hydrate: hydrateCart } = useCart();

  const applyServerUser = useCallback((raw: Record<string, unknown>, token?: string): UserProfile => {
    const mapped = mapBackendUser(raw);
    const mockUser = {
      uid: mapped.id,
      phoneNumber: mapped.phone,
      displayName: mapped.name,
      getIdToken: async () => token || `dev-token:${mapped.id}:${mapped.role}`,
      getIdTokenResult: async () => ({ claims: { role: mapped.role, uid: mapped.id } }),
    } as unknown as User;
    localStorage.setItem(
      "lc_session_user",
      JSON.stringify({ uid: mapped.id, phone: mapped.phone, role: mapped.role, name: mapped.name, villageId: mapped.villageId }),
    );
    localStorage.setItem("lc_dev_token", token || `dev-token:${mapped.id}:${mapped.role}`);
    localStorage.removeItem("lc_test_role");
    setUser(mockUser);
    setProfile(mapped);
    setBoot("ready");
    return mapped;
  }, []);

  const refreshProfile = useCallback(async () => {
    let curUid: string | null = user?.uid || null;
    if (!curUid && isFirebaseConfigured()) {
      try {
        curUid = getFirebaseAuth().currentUser?.uid || null;
      } catch {
        // ignore
      }
    }
    if (!curUid && typeof localStorage !== "undefined") {
      try {
        const saved = localStorage.getItem("lc_session_user");
        if (saved) curUid = (JSON.parse(saved) as { uid?: string }).uid || null;
      } catch {
        // ignore
      }
    }
    if (!curUid) {
      setProfile(null);
      setBoot("ready");
      return null;
    }

    try {
      const devToken = localStorage.getItem("lc_dev_token") || `dev-token:${curUid}:${profile?.role || "buyer"}`;
      const res = await fetch(`${apiRoot()}/v1/users/${encodeURIComponent(curUid)}`, {
        headers: { Authorization: `Bearer ${devToken}` },
      });
      if (res.ok) {
        const data = (await res.json()) as { user?: Record<string, unknown> };
        if (data?.user) {
          return applyServerUser(data.user, devToken);
        }
      }
    } catch (err) {
      console.warn("[Session] Could not fetch live profile from microservice:", err);
    }

    if (!isFirebaseConfigured()) {
      setBoot("ready");
      return profile;
    }

    const u = getFirebaseAuth().currentUser;
    if (!u) {
      setBoot("ready");
      return null;
    }
    try {
      await u.getIdTokenResult(true);
      const res = await getDocument<UserProfile>(Col.UserProfiles, u.uid);
      setProfile(res.data);
      setBoot("ready");
      return res.data;
    } catch (err) {
      console.error("[Session] Error in refreshProfile:", err);
      setBoot("ready");
      return null;
    }
  }, [user?.uid, profile, applyServerUser]);

  const switchDemoRole = useCallback(
    async (nextRole: UserRole): Promise<UserProfile> => {
      const seed = ROLE_SEED_PROFILES[nextRole];
      const token = `dev-token:${seed.uid}:${nextRole}`;
      localStorage.setItem("lc_test_role", nextRole);
      localStorage.setItem("lc_dev_token", token);
      localStorage.setItem(
        "lc_session_user",
        JSON.stringify({ uid: seed.uid, phone: seed.phone, role: nextRole, name: seed.name, villageId: seed.villageId }),
      );
      try {
        const res = await fetch(`${apiRoot()}/v1/users/${encodeURIComponent(seed.uid)}`, {
          headers: { Authorization: `Bearer ${token}`, "X-User-Role": nextRole },
        });
        if (res.ok) {
          const data = (await res.json()) as { user?: Record<string, unknown> };
          if (data?.user) {
            return applyServerUser(data.user, token);
          }
        }
      } catch {
        // Offline fallback below
      }
      const fallback: UserProfile = {
        id: seed.uid,
        name: seed.name,
        phone: seed.phone,
        role: nextRole,
        status: "approved",
        villageId: seed.villageId,
        selectedMerchantId: "merch_sri_lakshmi",
        supplierId: "sup_ongole_01",
      };
      const mockUser = {
        uid: seed.uid,
        phoneNumber: seed.phone,
        displayName: seed.name,
        getIdToken: async () => token,
        getIdTokenResult: async () => ({ claims: { role: nextRole, uid: seed.uid } }),
      } as unknown as User;
      setUser(mockUser);
      setProfile(fallback);
      setBoot("ready");
      return fallback;
    },
    [applyServerUser],
  );

  const forceRefreshClaims = useCallback(async () => {
    if (!isFirebaseConfigured()) return;
    const u = getFirebaseAuth().currentUser;
    if (u) await u.getIdToken(true);
  }, []);

  useEffect(() => {
    const testRole = localStorage.getItem("lc_test_role") as UserRole | null;
    if (testRole && testRole in ROLE_SEED_PROFILES) {
      const seed = ROLE_SEED_PROFILES[testRole];
      const token = localStorage.getItem("lc_dev_token") || `dev-token:${seed.uid}:${testRole}`;
      if (!localStorage.getItem("lc_dev_token")) {
        localStorage.setItem("lc_dev_token", token);
      }
      const mockUser = {
        uid: seed.uid,
        email: `${seed.uid}@logikchain.com`,
        getIdTokenResult: async () => ({ claims: { role: testRole } }),
        getIdToken: async () => token,
      } as unknown as User;
      const mockProfile: UserProfile = {
        id: seed.uid,
        name: seed.name,
        role: testRole,
        phone: seed.phone,
        villageId: seed.villageId,
        selectedMerchantId: "merch_sri_lakshmi",
        supplierId: "sup_ongole_01",
        status: "approved",
      };
      setUser(mockUser);
      setProfile(mockProfile);
      setBoot("ready");
      return;
    }

    const storedSession = localStorage.getItem("lc_session_user");
    if (storedSession) {
      try {
        const parsed = JSON.parse(storedSession) as {
          uid: string;
          phone?: string;
          name?: string;
          role?: UserRole;
          villageId?: string;
        };
        const uid = parsed.uid;
        const role = parsed.role || "buyer";
        const devToken = localStorage.getItem("lc_dev_token") || `dev-token:${uid}:${role}`;
        const mockUser = {
          uid,
          phoneNumber: parsed.phone,
          displayName: parsed.name || "Kalyan Chakravarthy",
          getIdToken: async () => devToken,
          getIdTokenResult: async () => ({ claims: { role, uid } }),
        } as unknown as User;
        setUser(mockUser);
        setProfile({
          id: uid,
          name: parsed.name || ROLE_SEED_PROFILES[role]?.name || "Kalyan Chakravarthy",
          phone: parsed.phone || ROLE_SEED_PROFILES[role]?.phone || "+918977848501",
          role,
          status: "approved",
          villageId: parsed.villageId || "vil_ongole_01",
          selectedMerchantId: "merch_sri_lakshmi",
          supplierId: "sup_ongole_01",
        });
        void (async () => {
          try {
            const res = await fetch(`${apiRoot()}/v1/users/${encodeURIComponent(uid)}`, {
              headers: { Authorization: `Bearer ${devToken}` },
            });
            if (res.ok) {
              const data = (await res.json()) as { user?: Record<string, unknown> };
              if (data?.user) {
                const mapped = mapBackendUser(data.user, role);
                setProfile(mapped);
                localStorage.setItem("lc_dev_token", `dev-token:${uid}:${mapped.role}`);
              }
            }
          } catch {
            // Keep local snapshot
          } finally {
            setBoot("ready");
          }
        })();
        return;
      } catch (e) {
        console.warn("[Session] Could not parse stored session", e);
      }
    }

    if (!isFirebaseConfigured()) {
      setUser(null);
      setProfile(null);
      setBoot("ready");
      return;
    }

    const t = window.setTimeout(() => setBoot((b) => (b === "loading" ? "timeout" : b)), 15000);
    const unsub = onAuthStateChanged(getFirebaseAuth(), async (u) => {
      setUser(u);
      try {
        if (u) {
          try {
            await u.getIdTokenResult(true);
          } catch (tokErr) {
            console.warn("[Session] Token refresh warning:", tokErr);
          }
          const res = await getDocument<UserProfile>(Col.UserProfiles, u.uid);
          const p = res.data;
          setProfile(p);
          hydrateCart(u.uid);
          const last = localStorage.getItem(ROLE_KEY);
          if (p?.role && last && last !== p.role) setRoleChanged(true);
          if (p?.role) localStorage.setItem(ROLE_KEY, p.role);
        } else {
          setProfile(null);
        }
      } catch (err) {
        console.error("[Session] Failed to load profile:", err);
      } finally {
        setBoot("ready");
        window.clearTimeout(t);
      }
    });
    return () => {
      unsub();
      window.clearTimeout(t);
    };
  }, [hydrateCart]);

  const sendOtp = useCallback(async (e164: string, recaptcha: RecaptchaVerifier) => {
    const result = await signInWithPhoneNumber(getFirebaseAuth(), e164, recaptcha);
    setConfirmation(result);
    setPendingPhone(e164);
  }, []);

  const confirmOtp = useCallback(async (code: string) => {
    if (!confirmation) throw new Error("No OTP session");
    await confirmation.confirm(code);
    setConfirmation(null);
  }, [confirmation]);

  const google = useCallback(async () => {
    await signInWithPopup(getFirebaseAuth(), new GoogleAuthProvider());
  }, []);

  const registerToken = useCallback(async (token?: string, revoke = false) => {
    if (!isFirebaseConfigured()) return;
    if (!getFirebaseAuth().currentUser) return;
    await ops.registerDeviceToken({
      platform: "web",
      token: token ?? "web-session",
      revoke,
    });
  }, []);

  const logout = useCallback(async () => {
    try {
      await registerToken(undefined, true);
    } catch {
      /* still sign out */
    }
    localStorage.removeItem("lc_session_user");
    localStorage.removeItem("lc_dev_token");
    localStorage.removeItem("lc_test_role");
    localStorage.removeItem("lc_support_supplier_context");
    setUser(null);
    setProfile(null);
    if (isFirebaseConfigured()) {
      try {
        await signOut(getFirebaseAuth());
      } catch {}
    }
  }, [registerToken]);

  const value = useMemo<Session>(
    () => ({
      boot,
      user,
      profile,
      role: profile?.role ?? null,
      roleChanged,
      confirmation,
      pendingPhone,
      refreshProfile,
      applyServerUser,
      switchDemoRole,
      forceRefreshClaims,
      sendOtp,
      confirmOtp,
      google,
      logout,
      registerToken,
    }),
    [
      boot,
      user,
      profile,
      roleChanged,
      confirmation,
      pendingPhone,
      refreshProfile,
      applyServerUser,
      switchDemoRole,
      forceRefreshClaims,
      sendOtp,
      confirmOtp,
      google,
      logout,
      registerToken,
    ],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useSession");
  return ctx;
}

export function roleHome(role: UserRole | null): string {
  switch (role) {
    case "merchant":
      return "/m/gigs";
    case "vehicle":
      return "/d/gigs";
    case "supplier":
      return "/s/dashboard";
    case "support":
      return "/x/ops";
    default:
      return "/home";
  }
}

export function setupIncomplete(profile: UserProfile | null): boolean {
  if (!profile || profile.role !== "buyer") return false;
  return !profile.villageId || !profile.selectedMerchantId;
}
