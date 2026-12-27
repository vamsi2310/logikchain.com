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
    const user = getFirebaseAuth().currentUser;
    const check = getAppCheck();
    const [idToken, appCheckToken] = await Promise.all([
      user ? getIdToken(user).catch(() => null) : Promise.resolve(null),
      check ? getToken(check, false).catch(() => null) : Promise.resolve(null),
    ]);
    if (idToken) headers.Authorization = `Bearer ${idToken}`;
    if (appCheckToken?.token) headers["X-Firebase-AppCheck"] = appCheckToken.token;
  }

  try {
    const supplierContext = localStorage.getItem("lc_support_supplier_context");
    if (supplierContext) headers["X-Supplier-Context"] = supplierContext;
  } catch {
    // ignore storage access issues
  }

  return headers;
}

export function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `idem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export async function apiRequest<T>(opts: RequestOptions): Promise<T> {
  const url = `${apiRoot()}${withQuery(opts.path, opts.query)}`;
  const headers = await authHeaders();
  const idempotencyKey =
    opts.idempotencyKey ?? (opts.method !== "GET" ? newIdempotencyKey() : undefined);
  if (idempotencyKey) {
    headers["Idempotency-Key"] = idempotencyKey;
    headers["X-Idempotency-Key"] = idempotencyKey;
  }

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
        throw new ApiError(
          res.status >= 500 ? "BAD_GATEWAY" : "INVALID_RESPONSE",
          res.ok
            ? `API Gateway returned non-JSON response (HTTP ${res.status}). Backend microservices may be offline.`
            : `API Gateway returned non-JSON HTTP ${res.status} (${res.statusText || "Gateway offline"}).`,
          res.status,
        );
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
  patch: <T>(path: string, body?: Record<string, unknown>, extra?: Partial<RequestOptions>) =>
    apiRequest<T>({ method: "PATCH", path, body, ...extra }),
  put: <T>(path: string, body?: Record<string, unknown>, extra?: Partial<RequestOptions>) =>
    apiRequest<T>({ method: "PUT", path, body, ...extra }),
  delete: <T>(path: string, body?: Record<string, unknown>, extra?: Partial<RequestOptions>) =>
    apiRequest<T>({ method: "DELETE", path, body, ...extra }),
};
