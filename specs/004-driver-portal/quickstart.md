# Quickstart & Validation Guide: Driver Portal

**Feature**: `004-driver-portal` | **Date**: 2026-12-21 (updated from 2026-12-16)

## Prerequisites

1. **Node.js `>=22`** and **Rust toolchain** (`cargo check` / `cargo test`) installed.
2. **Google Maps API Key** configured in the Web PWA environment (`app/.env.development` / `app/src/config/env.ts`) with Maps JavaScript API and Directions/Routes API enabled.
3. **Firebase Emulators or `dev` project** running for Auth, Firestore, and FCM Web Push testing, plus `microservices` (`gateway`, `gigs-service`, `orders-service`, `firebase-bridge`) running locally or on `dev`.
4. **Test Accounts**:
   - Approved `vehicle` (driver) user
   - Approved `supplier` user (to assign/suspend gigs)
   - Approved `merchant` user (to optionally acknowledge or dispute a delivery submission)

## Setup & Verification Commands

### 1. Backend Workspace Check
```powershell
cd microservices/rust-services
cargo check --workspace
cargo test -p gigs-service -p orders-service
```

### 2. Frontend Type-Check, Build & E2E
```powershell
cd app
npm run lint
npm run build:dev
npx playwright test tests/e2e/pwa/
```

## End-to-End Validation Scenarios

1. **Assignment Notification, `loading` & Suspend/Resume (`US1`)**:
   - Sign in as `supplier` and assign a `scheduled` multi-village gig to the test `vehicle` driver.
   - Verify the driver receives an in-app notification badge (and Web Push if granted) within 10 seconds.
   - Open the notification or **Assigned Gigs**, verify the `scheduled` gig is visible, tap **Acknowledge** / **Start Loading** (`scheduled` → `loading`), and confirm village stops and order counts match [data-model.md](./data-model.md).
   - Test **Suspend Gig** with a required reason (`POST /v1/gigs/:gig_id` with `action: "suspend"`): verify **Supplier** & **Support** are notified, GPS stops, and the **Driver** can self-resume a Driver-initiated suspension (`action: "resume"`) while receiving `403` when trying to resume a **Supplier**/**Support**-initiated suspension.

2. **Start Journey & Dynamic Google Maps Navigation (`US2`)**:
   - Tap **Start Journey** on the acknowledged gig (`POST /v1/gigs/:gig_id` with `action: "start_journey"`).
   - Verify the embedded Google Maps view renders the driver's position, village pins, route polyline, and ETA to Stop 1.
   - Verify **Open in Google Maps** launches external turn-by-turn directions with the active village coordinates.
   - Simulate arrival or tap **Next Village** (`PATCH /v1/gigs/:gig_id/stop-progress`) and verify the dynamic UI and embedded map destination update to Stop 2 within 2 seconds without a page reload.

3. **Merchant-Grouped Order Submission, Failed/Undelivered, COD Confirmation & Dispute Privacy (`US3`)**:
   - Open the current village's order list grouped by merchant.
   - Select delivered orders for a merchant, confirm the collected amount due (or mark `deferred`/`partial` with a note), and submit (`POST /v1/gigs/:gig_id/delivery-submissions`).
   - Mark an undelivered order as **Failed/Undelivered** using clickable reason buttons or the dropdown, and test the **Other** custom reason input (`POST /v1/gigs/:gig_id/orders/disposition`).
   - Verify the village's pending order count decrements immediately and auto-advances when 0 orders remain.
   - Attempt to complete the gig while an order is still `pending` → verify `409`; once all orders are dispositioned, complete the gig successfully.
   - Sign in as the `merchant` user: verify the submission is visible, test optional acknowledgement, and test raising a dispute (`POST /v1/delivery-submissions/:id/dispute`) — confirming notifications arrive for **Support** and **Supplier only**, and that the **Driver Portal** does **not** display disputes or dispute alerts.

4. **Out-of-Order Override, Continuous GPS & Offline Read Continuity (`US4`)**:
   - Confirm periodic GPS updates (`POST /v1/gigs/:gig_id/location`) fire while the gig is `in_transit` and stop once `completed` or `suspended`.
   - Open the route timeline drawer and select an upcoming village out of order; verify the dynamic UI and map update to that village.
   - Toggle browser DevTools **Offline** mode: verify the offline banner appears, previously loaded gig/village/order data remains readable, and attempting a mutation displays an online-required prompt without crashing.
