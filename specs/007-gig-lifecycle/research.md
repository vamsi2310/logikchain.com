# Research: Gig Lifecycle, Assignment & Geofence Tracking (`007-gig-lifecycle`)

## Decision 1: Canonical Gig Status Enum
- **Decision**: Standardize strictly on **`draft | scheduled | loading | running | completed | suspended | cancelled`** across `gigs-service`, `002-platform-config` geo propagation, `004-notifications`, `app/src/types/domain.ts`, and `app/src/types/driver.ts`. Treat legacy values (`open`, `created`, `assigned`, `acknowledged`, `started`, `in_transit`, `dispatched`, `staged`, `settled`) strictly as one-time migration aliases.
- **Rationale**: Fixes broken `merchant/gigs/upcoming` queries (missing `running`/`loading`), `config-service` propagation gaps, and mismatched UI steppers.
- **Alternatives considered**: Maintaining 13+ synonym strings (rejected — continual filter bugs).

## Decision 2: Disallow Raw Status Overwrite via `PATCH /v1/gigs/:id`
- **Decision**: Reject `status` changes inside `PATCH /v1/gigs/:id` and route all lifecycle transitions through explicit action handlers (`:acknowledge`, `:start_loading`, `:start_journey`, `:start`, `:suspend`, `:resume`, `:complete`, `/schedule`, `/deactivate`). Make `LifecycleStepper` read-only or trigger the proper action confirmation modal.
- **Rationale**: Prevents bypassing driver acknowledgement, pre-departure safety gates, Support hold locks, and order/cash/stock reconciliation.
- **Alternatives considered**: Allowing raw status jumps in `PATCH` (rejected — defeats state invariants).

## Decision 3: Polygon-First Geofencing with 500 m Fallback & Telemetry Header
- **Decision**: Evaluate village arrival via ray-casting against `geofencePolygon` (`002-platform-config`), falling back to a **500 m** Haversine radius when absent. Unify `rustApi.postGeofenceEvent` to send `{ event: "arriving" | "reached" | "left" }` with header `x-geofence-telemetry: true`. Throttle Google Routes API refreshes to `>= 500 m` AND `>= 60 s`, while recording GPS pings every `15 s`.
- **Rationale**: Fixes the guaranteed-`403` Driver geofence bug while preserving battery and Maps API cost efficiency.
- **Alternatives considered**: Relying purely on manual tap progression (rejected — poor road safety).

## Decision 4: Fail-Closed Pre-Departure Deduction & Hold-Lock Preservation
- **Decision**: Fail `:start` cleanly if `pamphlet-service /deduct` returns an error (rather than ignoring the result). Ensure `report-problem` preserves any existing `support_hold_locked = 1` flag and records `suspended_by` / `suspended_by_role` when suspending.
- **Rationale**: Stops untracked warehouse deductions and prevents a Driver problem report from silently clearing a Support compliance hold.
- **Alternatives considered**: Best-effort deduction (rejected — causes overselling).
