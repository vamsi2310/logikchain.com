# Quickstart Validation: Platform Configuration & Geo-Hierarchy (`002-platform-config`)

## Prerequisites
- `app/` dev server, `api-gateway`, `config-service` (`:4010`), `firebase-bridge` (`:4050`), Firestore emulator or `dev` project, and a seeded **Support** account (`status: "approved"`).

## Validation Scenarios
1. **Normalized Geo & Geofence Propagation**: Create/update a village via Support Config with a 6-digit pincode and valid closed-ring GeoJSON polygon → confirm invalid unclosed polygon is rejected, valid polygon persists to `Villages/{id}` with real `before`/`after` audit in `AuditLogEntries`, and active `Gigs` (canonical statuses) receive updated stop coordinates/polygon immediately.
2. **Deactivation Guard at Scale**: Attempt to deactivate a category/unit/village referenced by an active Product/Route/User/Gig/Order (including beyond the 500th document) → confirm `409 CONFIG_REFERENCED` and zero hard deletions.
3. **Village Requests Flow**: Submit a request as a Buyer → confirm owner can read own request only. Approve one request as Support (verify `Villages/{id}` created + audit); reject another with mandatory reason.
4. **Server-Side Postal Lookup & Lean PWA**: Confirm `app/public/india-pincodes-index.json` is absent from `app/dist/`. Search pincodes/districts in Support Directory Lookup → confirm `/v1/config/postal/*` responds and pre-fills village creation cleanly.
5. **All-or-Nothing Bulk Import (RFC 4180 CSV)**: Import a CSV containing quoted GeoJSON polygons with commas plus one invalid row → confirm `422` and zero partial writes. Fix the row and re-upload → confirm all records persist and `BULK_CONFIG_IMPORT` audit entry is written.
6. **Zero Direct Browser Writes & Public Catalog Read-Only**: Attempt direct client Firestore write to `Villages` as Support → confirm denied by rules. Send `POST /v1/config/catalog` unauthenticated → confirm rejected.
7. **Automated Checks**: `npm --prefix app run build`, `cargo check && cargo test` in `config-service`, Firestore rules tests, Bruno `11-config` suite, and Playwright `360–430 px` Support Config E2E.
