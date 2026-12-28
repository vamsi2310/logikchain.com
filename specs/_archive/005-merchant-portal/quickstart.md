# Quickstart Validation Guide: Merchant Portal & 24-Hour Advance Gig Scheduling

**Feature**: `005-merchant-portal`  
**Date**: 2026-12-18

## Prerequisites
- Local Firebase Emulators or `dev` environment configured in `app/src/config/env.ts`
- Rust toolchain (`cargo`) and Node.js `>=22`
- Test accounts: approved `supplier`, `support`, `vehicle` (driver), `merchant`, and `buyer` in the same route village

## Verification Commands
- **Frontend type-check & build**: `cd app; npm run lint; npm run build:dev`
- **Backend workspace check & unit tests**: `cd microservices/rust-services; cargo check --workspace; cargo test`
- **E2E tests**: `cd app; npx playwright test tests/e2e/pwa/`

## End-to-End Validation Scenarios
1. **24-Hour Advance Gig Scheduling (`002` / `003` → `004` / `005`)**:
   - Attempt to schedule a gig `< 24h` before departure → rejected (`400`).
   - Schedule a gig `>= 24h` ahead with `wholesaleOrderCutoffAt < scheduledStartAt` → transitions to `scheduled`, appears for assigned driver (`004`, if assigned), merchants (`005`), and buyers in route villages, and emits route notifications.
2. **Wholesale Order Placement & Edit Before Delivery (`005`)**:
   - Merchant opens upcoming `scheduled` gig, views departure/ETA/cutoff, opens pamphlet, places wholesale order before cutoff (`credit`, `cod`, or `online`) → supplier notified.
   - Merchant edits wholesale order before delivery → updated and supplier notified; post-delivery edit attempt → blocked (`409`).
3. **Retail Shop-Pickup, Cash Collection & OTP Verification (`005`)**:
   - Retail order delivered to shop → merchant notified.
   - Merchant opens `unpaid` retail order, attempts pickup without OTP or cash → blocked; collects cash (`paid`), triggers optional SMS/WhatsApp OTP resend if needed, enters buyer's OTP → pickup completed and supplier notified.
4. **Shop Calendar (`005`)**:
   - Merchant updates open/closed timings and date overrides → invalid `closeTime <= openTime` rejected; valid schedule persisted.
