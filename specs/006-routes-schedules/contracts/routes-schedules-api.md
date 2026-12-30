# API Contract: Routes, Dispatch Schedules & Shop Calendars (`006-routes-schedules`)

All endpoints route through `/v1/**` on API Gateway. Routes/Schedules live in `gigs-service` (`:4003`); Shop Calendars & Shops live in `identity-service` (`:4001`).

## Routes (`gigs-service`)

| Method | Path | Role / Guard | Key Rules & Status |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/routes` *(alias: `/routes`)* | Authenticated (role-scoped) | `support` all, `supplier` own, `buyer`/`merchant`/`vehicle` non-`inactive`. `LIMIT 200`. |
| `POST` | `/v1/routes` | `require_supplier_session` | Requires `name`, non-empty `villageIds[]`. Target: emit `Routes` outbox event + preserve stop coords. |
| `PUT` | `/v1/routes/:route_id` | **Target**: `require_supplier_session` + `ensure_supplier_scope` *(currently unguarded)* | Upsert route; target: preserve `lat`/`lng`/`lengthKm`/`origin`/`destination`. |
| `PATCH` | `/v1/routes/:route_id` | `require_supplier_session` + `ensure_supplier_scope` | Toggle `isActive`. Target: emit `Routes` outbox event. |
| `POST` | `/v1/routes/:route_id/deactivate` | **Target**: `require_supplier_session` or `require_support_session` *(currently unguarded)* | Mandatory `reason`; sets `status: "inactive"`. |
| `DELETE` | `/v1/routes/:route_id` | `supplier` (owner) or `support` | `409` if referenced by active/scheduled Gig; emits `Routes` DELETE + `AuditLogEntries`. |

## Dispatch Schedules (`gigs-service`)

| Method | Path | Role / Guard | Key Rules & Status |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/gigs/schedules` | `require_supplier_session` + `ensure_supplier_scope` | Lists recurring templates for `supplierId`. |
| `POST` | `/v1/gigs/schedules` | `require_supplier_session` | Requires `name`, `routeId`, `daysOfWeek[]`, `departureTime`. |
| `PATCH` / `DELETE` | `/v1/gigs/schedules/:schedule_id` | **Target** *(unimplemented)* | Update or deactivate/remove recurring schedule template. |
| `POST` | `/v1/gigs/schedules/:schedule_id/generate` | `require_supplier_session` + `ensure_supplier_scope` | Deterministic `gig_<scheduleId>_<YYYYMMDD>`; default cutoff `start - 4h`. Target: `200` on replay, emit `draft`/`scheduled` (not `'staged'`). |

## Shop Calendars & Shops (`identity-service`)

| Method | Path | Role / Guard | Key Rules & Status |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/merchant/calendar` | Authenticated *(target: 401 if unauthenticated)* | Reads `ShopCalendars` directly from Firestore (limit 200). |
| `PUT` | `/v1/merchant/calendar` | **Target**: `merchant` / `support` + `idempotencyKey` *(currently unguarded, `merchant_demo` fallback)* | Enforces `openTime < closeTime`. Target: flush outbox synchronously (or direct Firestore write). |
| `GET` | `/v1/shops` | `require_caller` | Filters `mine`, `ownerUid`, `villageId`, `activeOnly`. |
| `POST` | `/v1/shops` | `merchant` or `support` | Requires `ownerUid`, `villageId`, `shopName`; single `isPrimary` per owner. |
| `PATCH` | `/v1/shops/:shop_id` | Owner or `support` (`reason` required) | Allowlisted field updates; Support audited. |
| `POST` | `/v1/shops/:shop_id/deactivate` | Owner or `support` | Mandatory `reason`; sets `isActive: false, isPrimary: false, status: "inactive"`. |

## Support Entity Search (Gateway)
- `GET /v1/support/entities/routes` → proxies to `GET /v1/routes`
- `GET /v1/support/entities/shops` → proxies to `GET /v1/shops`
