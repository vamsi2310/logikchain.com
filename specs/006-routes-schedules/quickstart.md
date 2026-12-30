# Quickstart Validation: Routes, Dispatch Schedules & Shop Calendars (`006-routes-schedules`)

## Prerequisites
- `app/` dev server, `api-gateway`, `gigs-service` (`:4003`), `identity-service` (`:4001`), `firebase-bridge` (`:4050`), active villages in `002-platform-config`, and approved Supplier, Driver, and Merchant accounts.

## Validation Scenarios
1. **Route CRUD & Map Fallback**: Create a 3-stop Route on `360–430 px` viewport → confirm duplicate village is blocked, stops reorder cleanly, and map preview renders markers + polyline (or Haversine fallback when offline / `> 12` stops).
2. **Route Delete Guard**: Attach a Route to an active Gig → attempt `DELETE /v1/routes/:id` → confirm `409`. Delete an unreferenced Route → confirm removal + audit entry.
3. **Dispatch Schedule Idempotent Generation**: Create a template (`MON,WED,FRI` `06:30`) → trigger **Generate Gig** twice for the same date → confirm exactly one Gig (`gig_<scheduleId>_<YYYYMMDD>`) exists with cutoff `departure - 4h`.
4. **Merchant Shop Calendar Validation**: Attempt saving an open weekday or date override with `openTime >= closeTime` → confirm rejected. Save valid hours + holiday override → confirm reload shows updated values immediately.
5. **Driver Shifts & Supplier Working Days**: Online, toggle shift status/window/days and save; go offline and confirm edits are blocked with an online-required notice.
6. **Multi-Shop Single-Primary**: Create two Shops for a Merchant, mark the second `isPrimary: true` → confirm the first clears `isPrimary`. Deactivate with mandatory reason → confirm `isActive: false, isPrimary: false`.
7. **Automated Checks**: `npm --prefix app run build`, `cargo check && cargo test` in `gigs-service` & `identity-service`, and Playwright mobile E2E.
