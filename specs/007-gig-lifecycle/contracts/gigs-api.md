# API Contract: Gig Lifecycle, Assignment & Geofence Tracking (`007-gig-lifecycle`)

All endpoints route through `/v1/**` on API Gateway to `gigs-service` (`:4003`). Support mutations require `X-Supplier-Context`.

## Gig CRUD & Queries

| Method | Path | Role / Guard | Key Rules & Status |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/gigs` *(alias: `/gigs`)* | Authenticated (role-scoped) | Target: SQL filter by role before `LIMIT` (avoid 100-row starvation). `buyer`/`merchant` see `scheduled \| loading \| running`. |
| `POST` | `/v1/gigs` *(alias: `/gigs`)* | **Target**: `require_supplier_session` or Support w/ proxy *(currently unguarded)* | Requires `pamphletId`; target: re-read live `vehicle`/`supplier` profiles instead of trusting body flags. |
| `PATCH` | `/v1/gigs/:gig_id` | **Target**: owner `supplier` or Support *(currently missing ownership check)* | Edit metadata only. **Target**: block raw `status` overwrites (route through actions). |
| `POST` | `/v1/gigs/:gig_id/deactivate` | **Target**: owner `supplier` or Support *(currently unguarded)* | Mandatory `reason`; blocked if `running \| completed`; emits `cancelled` + audit entry. |
| `DELETE` | `/v1/gigs/:gig_id` | `supplier` (owner) or `support` | Blocked if `running \| completed`; emits `Gigs` DELETE + `AuditLogEntries`. |
| `GET` | `/v1/merchant/gigs/upcoming` | Authenticated (`merchant`/`buyer`) | **Target**: include `scheduled \| loading \| running` (currently omits `loading` & `running`). |
| `GET` | `/v1/merchant/gigs/:gig_id/pamphlet` | Authenticated (`merchant`/`buyer`) | Reads attached `Pamphlets` doc directly via `firebase-bridge`. |

## Lifecycle Action Endpoints (`POST /v1/gigs/:gig_id:<action>` or `{ action }`)

| Action | Allowed From | To | Guard / Rules |
| :--- | :--- | :--- | :--- |
| `schedule` (`POST .../schedule`) | `draft \| scheduled` | `scheduled` | `scheduledStartAt >= now + 24h`, `cutoff < start`; emits `GigScheduleEvents`. |
| `acknowledge` (alias `/acknowledge`) | `scheduled \| loading \| running` | (sets `driverAcknowledgedAt`) | Assigned approved Driver; blocked if `suspended` or `supportHoldLocked`. |
| `start_loading` | `scheduled` | `loading` | Assigned approved Driver. |
| `start_journey` | `scheduled \| loading \| running` | `running` | Blocks `409 CONCURRENT_ACTIVE_GIG` if Driver has another active journey. |
| `start` (Pre-Departure Gate) | `draft \| scheduled \| loading` | `running` | Requires `driverId`, `vehicleNumber`, `driverAcknowledgedAt`, `manifestChecked`, `waybillSigned`, conditional temp/fragile checks; deducts stock via `005` (fail-closed target). |
| `suspend` | Non-`completed` | `suspended` | Mandatory `reason`; Support sets `supportHoldLocked = true`; saves `suspendedBy` / `suspendedByRole`. |
| `resume` | `suspended` | `running` | Only Support if `supportHoldLocked`; Driver only if self-suspended without hold lock. |
| `complete` | `running` | `completed` | All orders terminal/handled (`008`/`009`), final stop `left`, `cashReconciled: true`, `stockReconciled: true`. |

## Assignment, Telemetry & Stop Progress

| Method | Path | Role / Guard | Key Rules & Status |
| :--- | :--- | :--- | :--- |
| `PATCH` | `/v1/gigs/:gig_id/assignment` *(alias `/driver`)* | `supplier` (owner) or `support` | Reassigns Driver/`vehicleNumber`; clears `driverAcknowledgedAt` on Driver change. |
| `POST` | `/v1/gigs/:gig_id/geofence-event` | `vehicle` w/ `x-geofence-telemetry: true` | Body `{ event: "arriving" \| "reached" \| "left" }`; emits `gig_arrival` on `reached`, advances index on `left`. |
| `POST` | `/v1/gigs/:gig_id/location` | Assigned `vehicle` | Records GPS ping (`lat -90..90`, `lng -180..180`); returns `204`. |
| `PATCH` | `/v1/gigs/:gig_id/stop-progress` | `vehicle` / `supplier` / `support` | Manual stop target or skip-empty-stop override (`GigStopProgress`). |
| `POST` | `/v1/gigs/:gig_id/report-problem` | Assigned `vehicle` *(add guard)* | Mandatory `description`; notifies `supplier` & `support`; preserves existing `supportHoldLocked`. |
