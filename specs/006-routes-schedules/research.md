# Research: Routes, Dispatch Schedules & Shop Calendars (`006-routes-schedules`)

## Decision 1: Essentials-Tier Map Routing with `<= 12` Stop Cap & Haversine Fallback
- **Decision**: Continue using Google Maps JS Routes API (`TRAFFIC_UNAWARE`, Essentials tier, session-cached in memory) for routes up to **12 stops** (10 intermediate waypoints), falling back to Haversine straight-line distance (~35 km/h rural average, Ongole hub center `15.5057, 80.0499`) when over 12 stops, offline, or when Maps auth fails.
- **Rationale**: Keeps Maps Platform billing predictable while guaranteeing route creation never blocks offline or on long corridors.
- **Alternatives considered**: Always calling Directions/Routes API with traffic (rejected — higher billing tier and fails offline).

## Decision 2: Non-Colliding Route IDs & Unified Stop Payload
- **Decision**: Replace the UI's deterministic 20-character slug route ID (`rte_<prefix>`) with UUID/collision-checked IDs on creation (`POST /v1/routes`), and store ordered village objects `{ id, name, lat, lng }` alongside `villageIds` and `lengthKm` inside `stops_json`.
- **Rationale**: Eliminates silent overwrite of routes sharing a 20-char prefix and stops losing coordinates on `PUT` round-trips.
- **Alternatives considered**: Keeping slug IDs (rejected — silent data loss).

## Decision 3: Deterministic Schedule-to-Gig Generation Status Alignment
- **Decision**: Keep deterministic ID `gig_<scheduleId>_<YYYYMMDD>` (`INSERT OR IGNORE`, returning `200` on idempotent replay instead of `201`), emit `draft` or `scheduled` (enforcing the 24h rule when `scheduled`) instead of unrecognized `'staged'`, and default cutoff to `departure - 4h`.
- **Rationale**: Aligns generated gigs cleanly with `007-gig-lifecycle`, buyer/merchant views, and `LifecycleStepper`.
- **Alternatives considered**: Adding `'staged'` everywhere across UI and rules (rejected — redundant with `'draft'`).

## Decision 4: Remove Direct `UserProfiles` Writes for Shifts & Working Days
- **Decision**: Back `DriverShiftSchedulePanel` and `WorkingDaysSchedulePanel` with `/v1` handlers (via `identity-service` or `gigs-service`) rather than direct client `updateDoc(UserProfiles/{uid})`.
- **Rationale**: Satisfies Constitution v2.2.0 Principle II and keeps `UserProfiles` mutations server-validated and auditable.
- **Alternatives considered**: Keeping direct Firestore writes (rejected — violates Principle II).
