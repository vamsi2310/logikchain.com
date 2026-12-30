# Quickstart Validation: Gig Lifecycle, Assignment & Geofence Tracking (`007-gig-lifecycle`)

## Prerequisites
- `app/` dev server, `api-gateway`, `gigs-service` (`:4003`), `pamphlet-service` (`:4004`), `orders-service` (`:4002`), `firebase-bridge` (`:4050`), approved Supplier, Driver, and Support accounts, plus an active Route and Pamphlet.

## Validation Scenarios
1. **4-Step Wizard & 24h Advance Rule**: Attempt to publish a Gig `< 24h` ahead (`GIG_SCHEDULE_MIN_24H`) and with `cutoff >= departure` (`INVALID_ORDER_CUTOFF`). Schedule `+25h` / `+21h` → confirm `scheduled` and `GigScheduleEvents` emitted.
2. **Acknowledge → Loading → Pre-Departure Gate**: As Driver, acknowledge and start loading. As Supplier, attempt gate without `temperatureCheck`/`fragileCheck` (blocked) → check all required boxes with `vehicleNumber` set → confirm `running` and idempotent Pamphlet stock deduction.
3. **Concurrent Active Gig Guard**: With one Gig `running` and active stop progress, attempt `start_journey` on a second Gig for the same Driver → confirm `409 CONCURRENT_ACTIVE_GIG`.
4. **Geofence & GPS Telemetry**: Emit `arriving → reached → left` with `x-geofence-telemetry: true` → confirm `gig_arrival` alert on `reached` and `currentVillageIndex` increment on `left`. Confirm `POST /v1/gigs/:id/location` returns `204`.
5. **Hold-Lock & Problem Report**: Suspend as Support (`supportHoldLocked: true`) → confirm Driver/Supplier resume returns `403`, and Driver `report-problem` does NOT clear the lock. Suspend as Driver (no hold) → confirm same Driver can resume.
6. **Completion Reconciliation Gate**: Attempt `:complete` with unresolved order, incomplete final stop, or missing `cashReconciled`/`stockReconciled` (blocked) → satisfy all preconditions → confirm `completed`.
7. **Automated Checks**: `npm --prefix app run build`, `cargo check && cargo test` in `gigs-service`, `geofence.ts` unit tests, and Playwright mobile E2E.
