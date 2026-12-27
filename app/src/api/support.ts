import { api, type RequestOptions } from "./client";

/**
 * Generates a stable client-side idempotency key for Support mutations.
 */
export function newIdempotencyKey(prefix = "sup"): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Shared Support API request helper that automatically attaches an
 * idempotency key on all mutating calls.
 */
export const supportApi = {
  get: <T>(path: string, query?: RequestOptions["query"]) => api.get<T>(path, query),

  post: <T>(path: string, body?: Record<string, unknown>, extra?: Partial<RequestOptions>) =>
    api.post<T>(path, body, { idempotencyKey: extra?.idempotencyKey ?? newIdempotencyKey(), ...extra }),

  patch: <T>(path: string, body?: Record<string, unknown>, extra?: Partial<RequestOptions>) =>
    api.patch<T>(path, body, { idempotencyKey: extra?.idempotencyKey ?? newIdempotencyKey(), ...extra }),

  put: <T>(path: string, body?: Record<string, unknown>, extra?: Partial<RequestOptions>) =>
    api.put<T>(path, body, { idempotencyKey: extra?.idempotencyKey ?? newIdempotencyKey(), ...extra }),

  delete: <T>(path: string, body?: Record<string, unknown>, extra?: Partial<RequestOptions>) =>
    api.delete<T>(path, body, { idempotencyKey: extra?.idempotencyKey ?? newIdempotencyKey(), ...extra }),

  searchEntities: (type: string, q?: string, limit = 50, cursor?: string) =>
    api.get<{ success: boolean; type: string; items: Record<string, unknown>[]; total: number; nextCursor: string | null }>(
      `/v1/support/entities/${encodeURIComponent(type)}`,
      { q, limit, cursor },
    ),

  createEntity: (
    type: "inventory" | "gigs" | "pamphlets" | "routes" | "villages" | "shops",
    body: Record<string, unknown>,
  ) => supportApi.post<{ success: boolean }>(`/v1/${type}`, body),

  updateEntity: (
    type: "inventory" | "gigs" | "pamphlets" | "routes" | "villages" | "shops",
    id: string,
    body: Record<string, unknown> & { reason: string },
  ) => supportApi.patch<{ success: boolean }>(`/v1/${type}/${encodeURIComponent(id)}`, body),

  deactivateEntity: (
    type: "inventory" | "gigs" | "pamphlets" | "routes" | "villages" | "shops",
    id: string,
    reason: string,
  ) => supportApi.post<{ success: boolean }>(`/v1/${type}/${encodeURIComponent(id)}/deactivate`, { reason }),

  getGeoHierarchy: () =>
    api.get<{ success: boolean; villages: Record<string, unknown>[] }>("/v1/config/geo"),

  listProductCategories: () =>
    api.get<{ success: boolean; categories: Array<{ categoryId: string; name: string; defaultGstRate: number; active: boolean }> }>(
      "/v1/config/categories",
    ),

  upsertProductCategory: (categoryId: string, body: { name: string; defaultGstRate?: number; active?: boolean; reason: string }) =>
    supportApi.put<{ success: boolean; category: Record<string, unknown> }>(
      `/v1/config/categories/${encodeURIComponent(categoryId)}`,
      body,
    ),

  listProductUnits: (unitType?: "weight" | "volume" | "length") =>
    api.get<{
      success: boolean;
      units: Array<{
        unitId: string;
        label: string;
        symbol: string;
        unitType: "weight" | "volume" | "length";
        conversionToBase: number;
        weightKg: number;
        active: boolean;
      }>;
    }>("/v1/config/units", unitType ? { unitType } : undefined),

  upsertProductUnit: (
    unitId: string,
    body: {
      label: string;
      symbol: string;
      unitType: "weight" | "volume" | "length";
      conversionToBase: number;
      active?: boolean;
      reason: string;
    },
  ) =>
    supportApi.put<{ success: boolean; unit: Record<string, unknown> }>(
      `/v1/config/units/${encodeURIComponent(unitId)}`,
      body,
    ),

  upsertGeoLocation: (villageId: string, body: Record<string, unknown>) =>
    supportApi.put<{ success: boolean; village: Record<string, unknown> }>(
      `/v1/config/geo/${encodeURIComponent(villageId)}`,
      body,
    ),

  upsertSubscriptionPlan: (planId: string, body: Record<string, unknown>) =>
    supportApi.put<{ success: boolean; plan: Record<string, unknown> }>(
      `/v1/config/plans/${encodeURIComponent(planId)}`,
      body,
    ),

  bulkLoadConfig: (rows: Array<Record<string, unknown>>, supplierId?: string) =>
    supportApi.post<{ success: boolean; batchId: string; committedRows: number }>(
      "/v1/config/bulk",
      { rows, supplierId },
    ),

  getFinancialQueue: () =>
    api.get<{ success: boolean; beneficiaries: Record<string, unknown>[]; payouts: Record<string, unknown>[] }>(
      "/v1/support/financial-queue",
    ),

  verifyBeneficiary: (id: string, actionType: "BENEFICIARY_VERIFY" | "BENEFICIARY_BLOCK", reason: string) =>
    supportApi.post<{ success: boolean; beneficiaryId: string; verificationStatus: string }>(
      `/v1/beneficiaries/${encodeURIComponent(id)}/verify`,
      { actionType, reason },
    ),

  reviewPayout: (
    id: string,
    actionType: "PAYOUT_APPROVE" | "PAYOUT_REJECT",
    reason: string,
    secondApproverUid?: string,
  ) =>
    supportApi.post<{ success: boolean; payoutId: string; status: string }>(
      `/v1/payouts/${encodeURIComponent(id)}/review`,
      { actionType, reason, secondApproverUid },
    ),
};
