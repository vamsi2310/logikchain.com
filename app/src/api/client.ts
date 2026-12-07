import { getIdToken } from "firebase/auth";
import { getToken } from "firebase/app-check";
import { env, isFirebaseConfigured } from "@/config/env";
import { getFirebaseAuth, getAppCheck } from "@/firebase/app";
import { ApiError } from "@/types/domain";

export interface RequestOptions {
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  path: string;
  body?: Record<string, unknown>;
  query?: Record<string, string | number | boolean | undefined>;
  idempotencyKey?: string;
  timeoutMs?: number;
}

export function apiRoot(): string {
  if (typeof localStorage !== "undefined") {
    const override = localStorage.getItem("lc_gateway_url");
    if (override) return override.replace(/\/+$/, "");
  }
  if (env.apiBaseUrl) return env.apiBaseUrl.replace(/\/+$/, "");
  // In local Vite dev, relative `/v1` and `/health` proxy to API Gateway (:8080)
  return "";
}

function withQuery(path: string, query?: RequestOptions["query"]): string {
  if (!query) return path;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined) continue;
    params.set(k, String(v));
  }
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

async function authHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Client-Platform": "web",
    "X-Client-Version": env.appVersion,
  };
  if (env.firebase.appId) {
    headers["X-Firebase-AppId"] = env.firebase.appId;
  }

  if (isFirebaseConfigured()) {
    try {
      const user = getFirebaseAuth().currentUser;
      if (user) {
        headers.Authorization = `Bearer ${await getIdToken(user)}`;
      }
    } catch {
      // Fallback to stored dev token
    }
  }

  if (!headers.Authorization && typeof localStorage !== "undefined") {
    const testRole = localStorage.getItem("lc_test_role");
    const roleUidMap: Record<string, string> = {
      buyer: "usr_8977848501",
      merchant: "merch_sri_lakshmi",
      vehicle: "drv_ramesh_01",
      supplier: "sup_ongole_01",
      support: "test_operator_01",
    };
    const defaultUid = (testRole && roleUidMap[testRole]) || "usr_8977848501";
    const devToken =
      localStorage.getItem("lc_dev_token") ||
      (testRole ? `dev-token:${defaultUid}:${testRole}` : undefined);
    if (devToken) headers.Authorization = `Bearer ${devToken}`;
    if (testRole) headers["X-User-Role"] = testRole;
  }

  if (isFirebaseConfigured()) {
    try {
      const check = getAppCheck();
      if (check) {
        const token = await getToken(check, false);
        if (token.token) headers["X-Firebase-AppCheck"] = token.token;
      }
    } catch {
      // App Check optional in local dev
    }
  }

  try {
    const supplierContext = localStorage.getItem("lc_support_supplier_context");
    if (supplierContext) headers["X-Supplier-Context"] = supplierContext;
  } catch {
    // ignore storage access issues
  }

  return headers;
}

export async function apiRequest<T>(opts: RequestOptions): Promise<T> {
  const url = `${apiRoot()}${withQuery(opts.path, opts.query)}`;
  const headers = await authHeaders();
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), opts.timeoutMs ?? 8000);

  try {
    const res = await fetch(url, {
      method: opts.method,
      headers,
      body: opts.body && opts.method !== "GET" ? JSON.stringify(opts.body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    let json: unknown = {};
    if (text) {
      try {
        json = JSON.parse(text) as unknown;
      } catch {
        if (!res.ok) {
          throw new ApiError(
            res.status >= 500 ? "BAD_GATEWAY" : "INVALID_RESPONSE",
            `API Gateway returned non-JSON HTTP ${res.status} (${res.statusText || "Gateway offline"}).`,
            res.status,
          );
        }
      }
    }
    if (!res.ok) {
      const err = json as { error?: { code?: string; message?: string; details?: unknown } };
      throw new ApiError(
        err.error?.code ?? (res.status >= 500 ? "BAD_GATEWAY" : "INTERNAL"),
        err.error?.message ?? (res.statusText || `HTTP ${res.status}`),
        res.status,
        err.error?.details,
      );
    }
    return json as T;
  } finally {
    clearTimeout(timeout);
  }
}

export const api = {
  get: <T>(path: string, query?: RequestOptions["query"]) =>
    apiRequest<T>({ method: "GET", path, query }),
  post: <T>(path: string, body?: Record<string, unknown>, extra?: Partial<RequestOptions>) =>
    apiRequest<T>({ method: "POST", path, body, ...extra }),
  patch: <T>(path: string, body?: Record<string, unknown>) =>
    apiRequest<T>({ method: "PATCH", path, body }),
  put: <T>(path: string, body?: Record<string, unknown>) =>
    apiRequest<T>({ method: "PUT", path, body }),
  delete: <T>(path: string, body?: Record<string, unknown>) =>
    apiRequest<T>({ method: "DELETE", path, body }),
};
