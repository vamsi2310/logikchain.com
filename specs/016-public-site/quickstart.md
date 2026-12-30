# Quickstart Validation: Public Website & Marketing Shell (`016-public-site`)

## Prerequisites
- `app/` dev server and (optionally) `api-gateway` running on `localhost` or `dev`.

## Validation Scenarios
1. **Home Page Sections & Mobile Layout**: Open `/` on `360–430 px` and desktop → confirm all 10 sections render cleanly with zero horizontal overflow, FAQ `<details>` toggles, and role CTAs route accurately.
2. **Offline / Fallback Behavior**: Load `/` with gateway stopped → confirm stats fall back to `"Growing"` / `"Launching soon"` and plans show `"Flexible Supplier Plans"`. Open `/status` → confirm 12-service fallback catalog renders without errors.
3. **Redirects**: Verify `/how-it-works → /#how-it-works`, `/riders → /drivers`, `/signup → /suppliers`, `/help → /contact`, and `/unknown-xyz → /`.
4. **Live Stats & Support Sync Gate**: With gateway running, confirm `GET /v1/public/stats` returns `Cache-Control: public, max-age=60` and zero PII; confirm unauthenticated calls to `POST /health/services/:id/{sync,reconcile}` are rejected.
5. **Automated Checks**: `npm --prefix app run build` and Playwright public-route viewport checks.
