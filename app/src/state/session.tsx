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
import { rustApi } from "@/api/microservices";
import { isFirebaseConfigured } from "@/config/env";
import { getFirebaseAuth } from "@/firebase/app";
import { getDocument } from "@/data/firestore";
import { Col } from "@/data/collections";
import { ops } from "@/api/ops";
import type { UserProfile, UserRole } from "@/types/domain";
import { useCart } from "./cart";

const ROLE_KEY = "lc.lastRole";
const PROFILE_CACHE_PREFIX = "lc.profile.";

function readCachedProfile(uid: string): UserProfile | null {
  try {
    const raw = localStorage.getItem(`${PROFILE_CACHE_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UserProfile;
    return parsed?.id && parsed?.role ? parsed : null;
  } catch {
    return null;
  }
}

function writeCachedProfile(uid: string, profile: UserProfile | null) {
  try {
    if (!profile) {
      localStorage.removeItem(`${PROFILE_CACHE_PREFIX}${uid}`);
    } else {
      localStorage.setItem(`${PROFILE_CACHE_PREFIX}${uid}`, JSON.stringify(profile));
    }
  } catch {
    // ignore storage quota errors
  }
}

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
  updateLocalProfile: (patch: Partial<UserProfile>, backendUser?: Record<string, unknown>) => void;
  forceRefreshClaims: () => Promise<void>;
  sendOtp: (e164: string, recaptcha: RecaptchaVerifier) => Promise<void>;
  confirmOtp: (code: string) => Promise<void>;
  google: () => Promise<void>;
  logout: () => Promise<void>;
  registerToken: (token?: string, revoke?: boolean) => Promise<void>;
}

const Ctx = createContext<Session | null>(null);

function mapBackendUser(u: Record<string, unknown>, fallbackRole: UserRole = "buyer"): UserProfile {
  const uid = String(u.user_id || u.id || u.uid || "");
  const role = (u.role || fallbackRole) as UserRole;
  const firstName = (u.first_name || u.firstName) as string | undefined;
  const lastName = (u.last_name || u.lastName) as string | undefined;
  const fullName = [firstName, lastName].filter(Boolean).join(" ").trim();
  return {
    id: uid,
    name: String(u.display_name || u.name || fullName || "Logikchain User"),
    firstName: firstName || undefined,
    lastName: lastName || undefined,
    photoUrl: (u.photo_url || u.photoUrl) as string | undefined,
    phone: String(u.phone_number || u.phone || ""),
    email: u.email as string | undefined,
    role,
    status:
      u.status === "suspended"
        ? "suspended"
        : u.status === "unauthorized"
          ? "unauthorized"
          : u.status === "pending"
            ? "pending"
            : u.status === "rejected"
              ? "rejected"
              : "approved",
    villageId: String(u.village_id || u.villageId || ""),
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

async function resolveProfileFromFirebase(u: User): Promise<UserProfile | null> {
  const tokenResult = await u.getIdTokenResult(false);
  const claimRole = (tokenResult.claims?.role as UserRole | undefined) || "buyer";

  try {
    const data = (await rustApi.bootstrapAuth({
      phone: u.phoneNumber || undefined,
      displayName: u.displayName || undefined,
      email: u.email || undefined,
    })) as { user?: Record<string, unknown>; claims?: { role?: UserRole } };

    if (data?.claims?.role && data.claims.role !== claimRole) {
      await u.getIdTokenResult(true);
    }
    if (data?.user) {
      const mapped = mapBackendUser(data.user, data.claims?.role || claimRole);
      if (mapped.role === "buyer" && claimRole !== "buyer") {
        mapped.role = claimRole;
      }
      const fsDoc = await getDocument<Record<string, unknown>>(Col.UserProfiles, u.uid).catch(() => ({ data: null }));
      if (fsDoc.data) {
        const fsFirst = (fsDoc.data.firstName || fsDoc.data.first_name) as string | undefined;
        const fsLast = (fsDoc.data.lastName || fsDoc.data.last_name) as string | undefined;
        const fsPhoto = (fsDoc.data.photoUrl || fsDoc.data.photo_url) as string | undefined;
        const fsName = (fsDoc.data.display_name || fsDoc.data.name) as string | undefined;
        if (fsFirst !== undefined) mapped.firstName = fsFirst || undefined;
        if (fsLast !== undefined) mapped.lastName = fsLast || undefined;
        if (fsPhoto !== undefined) mapped.photoUrl = fsPhoto || undefined;
        if (fsName) mapped.name = fsName;
      }
      if (!mapped.photoUrl && u.photoURL) {
        mapped.photoUrl = u.photoURL;
      }
      writeCachedProfile(u.uid, mapped);
      return mapped;
    }
  } catch (err) {
    console.warn("[Session] Identity bootstrap fallback to Firestore:", err);
  }

  const docRes = await getDocument<UserProfile>(Col.UserProfiles, u.uid);
  if (docRes.data) {
    const mapped: UserProfile = {
      ...docRes.data,
      id: docRes.data.id || u.uid,
      role: (docRes.data.role || claimRole) as UserRole,
    };
    writeCachedProfile(u.uid, mapped);
    return mapped;
  }
  return null;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [boot, setBoot] = useState<BootState>("loading");
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [roleChanged, setRoleChanged] = useState(false);
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);
  const [pendingPhone, setPendingPhone] = useState("");
  const { hydrate: hydrateCart } = useCart();

  const refreshProfile = useCallback(async () => {
    if (!isFirebaseConfigured()) {
      setBoot("ready");
      return null;
    }

    const u = getFirebaseAuth().currentUser;
    if (!u) {
      setProfile(null);
      setBoot("ready");
      return null;
    }

    try {
      const resolved = await resolveProfileFromFirebase(u);
      setProfile(resolved);
      setBoot("ready");
      return resolved;
    } catch (err) {
      console.error("[Session] Error in refreshProfile:", err);
      setBoot("ready");
      return null;
    }
  }, []);

  const updateLocalProfile = useCallback(
    (patch: Partial<UserProfile>, backendUser?: Record<string, unknown>) => {
      setProfile((prev) => {
        const next = backendUser
          ? mapBackendUser(backendUser, prev?.role ?? "buyer")
          : prev
            ? { ...prev, ...patch }
            : null;
        if (next && user?.uid) {
          writeCachedProfile(user.uid, next);
        }
        return next;
      });
    },
    [user?.uid],
  );

  const forceRefreshClaims = useCallback(async () => {
    if (!isFirebaseConfigured()) return;
    const u = getFirebaseAuth().currentUser;
    if (u) await u.getIdToken(true);
  }, []);

  useEffect(() => {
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
          const cached = readCachedProfile(u.uid);
          if (cached) {
            setProfile(cached);
            setBoot("ready");
            window.clearTimeout(t);
          } else {
            setBoot("loading");
          }
          hydrateCart(u.uid);
          const p = await resolveProfileFromFirebase(u);
          if (p) setProfile(p);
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
    localStorage.removeItem(ROLE_KEY);
    localStorage.removeItem("lc_support_supplier_context");
    if (user?.uid) writeCachedProfile(user.uid, null);
    setUser(null);
    setProfile(null);
    if (isFirebaseConfigured()) {
      try {
        await signOut(getFirebaseAuth());
      } catch {}
    }
  }, [registerToken, user?.uid]);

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
      updateLocalProfile,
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
      updateLocalProfile,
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
    case "vehicle":
      return "/gigs";
    case "supplier":
      return "/dashboard";
    case "support":
      return "/ops";
    default:
      return "/shop";
  }
}

export function setupIncomplete(profile: UserProfile | null): boolean {
  if (!profile || profile.role !== "buyer") return false;
  return !profile.villageId || !profile.selectedMerchantId;
}
