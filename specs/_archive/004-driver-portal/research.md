# Research: Driver Portal (Web PWA)

**Feature**: `004-driver-portal` | **Date**: 2026-12-21 (updated from 2026-12-16)

## 1. Google Maps Integration in Web PWA

- **Decision**: Use `@vis.gl/react-google-maps` (or Google Maps JavaScript API v3 via `@googlemaps/js-api-loader`) with a restricted browser API key configured via `app/src/config/env.ts`, combined with the Google Maps Directions Service (or Routes API) for rendering the polyline, ETA, and distance from the driver's live `navigator.geolocation` position to the active target village coordinates. Include an explicit "Open in Google Maps" deep link (`https://www.google.com/maps/dir/?api=1&destination=<lat>,<lng>&travelmode=driving`) for optional turn-by-turn voice navigation.
- **Rationale**: `@vis.gl/react-google-maps` is the official React 19-compatible Google Maps wrapper, avoiding manual DOM ref lifecycle bugs and supporting custom village pins, info windows, and dynamic destination updates without full page reloads. External deep-linking provides safe voice-guided turn-by-turn directions without requiring the paid Navigation SDK.
- **Alternatives Considered**:
  - *Direct `@googlemaps/js-api-loader` with raw imperative refs*: More boilerplate and higher risk of memory leaks across route/village transitions.
  - *Leaflet / OpenStreetMap*: Explicitly rejected because the specification requires Google Maps integration in-app.

## 2. Dynamic Next-Village Progression, Hybrid Geofencing & Continuous GPS Tracking

- **Decision**: Run client-side **point-in-polygon** checks using `navigator.geolocation.watchPosition` against the active target village's `geofencePolygon` (GeoJSON `Polygon` boundary coordinates configured in `GeoHierarchy`, with Haversine distance to `location` used for ETA/fallback if a polygon is not yet defined). When entry is detected, display an arrival banner/prompt ("Arrived at {Village}") and record a milestone `POST /v1/gigs/:gig_id/geofence-event`. In addition, capture and send **continuous periodic GPS location updates** (`POST /v1/gigs/:gig_id/location`) throughout the entire `in_transit` gig (including best-effort background updates where the browser permits, e.g., Visibility/Page Lifecycle + Wake Lock where supported), stopping automatically when the gig transitions to `completed` or `suspended`. Automatically advance to the next pending village when either (a) all orders at the current village are dispositioned (delivered or marked **Failed/Undelivered** with a reason), or (b) the driver taps **Next Village**. Support manual selection of any pending village from the route timeline to override the active target.
- **Rationale**: Running point-in-polygon checks locally provides instant (<2 s) UI responsiveness and accurate village boundary detection, while continuous periodic location updates give Supplier/Support live route progress during active transit. Stopping on `completed`/`suspended` protects driver privacy off-duty. Because Web PWAs have browser background-execution limits, background updates are explicitly best-effort rather than guaranteed OS-level tracking.
- **Alternatives Considered**:
  - *Milestone-only GPS updates without periodic tracking*: Rejected per clarified requirement for continuous tracking throughout an `in_transit` gig.
  - *Manual-only village switching*: Increases driver taps and friction while driving.

## 3. Web Push & Real-Time In-App Notifications

- **Decision**: Combine **Firebase Cloud Messaging (FCM) Web Push** (`firebase/messaging` + service worker background handler) for background/closed-app alerts with **Firestore `onSnapshot`** on `Notifications` (scoped to `recipientUid == uid`) for instant (<10 s) in-app alerts, unread badges, and real-time gig/dispute updates.
- **Rationale**: Already aligned with Logikchain's Firebase stack (`firebase: ^11.10.0` in `app/package.json`) and Constitution Principle II/V. Background push wakes the driver when the PWA is minimized; `onSnapshot` ensures immediate UI updates while the portal is open.
- **Alternatives Considered**:
  - *Polling `/v1/notifications` every N seconds*: Higher latency and unnecessary Gateway/Cloud Run invocations.

## 4. Merchant Delivery Submission, Failed/Undelivered Disposition, COD Confirmation & Dispute Visibility

- **Decision**: Group orders within each village by `merchantId` (derived from `Orders` / `MerchantOrders`). At a merchant stop:
  - For **delivered orders**, the driver selects the delivered orders, sees the server-calculated `collectionAmountDue`, confirms `collectedAmount` (or marks `collectionStatus` as `deferred` / `partial` with a note), and submits a **Merchant Delivery Submission** (`POST /v1/gigs/:gig_id/delivery-submissions`).
  - For **undelivered orders**, the driver marks them `failed_undelivered` (`POST /v1/gigs/:gig_id/orders/disposition`) with a reason picked via quick clickable buttons or a dropdown (including an **Other** option to type a custom reason manually).
  - The backend (`orders-service` / `gigs-service` + `firebase-bridge`) records the submission/disposition, updates order statuses, decrements `pendingOrders` on the `VillageStop`, and surfaces delivery submissions to the merchant (`merchant` portal).
  - Merchant acknowledgement (`POST /v1/delivery-submissions/:id/acknowledge`) is optional. If the merchant raises a dispute (`POST /v1/delivery-submissions/:id/dispute`), the backend creates a dispute record, writes an immutable `AuditLogEntry`, and fans out notifications to **Support** and **Supplier only** — **drivers do NOT see merchant disputes or dispute alerts** in the Driver Portal (the Supplier handles resolution offline with the driver and merchant if needed).
  - Marking a gig **Completed** requires all orders to be dispositioned (delivered or marked `failed_undelivered` with a reason); open merchant disputes do NOT block gig completion.
- **Rationale**: Matches the clarified field workflow: drivers account for every order and cash handoff at the merchant stop without getting blocked by disputes, and Suppliers retain ownership of dispute resolution with full auditability.
- **Alternatives Considered**:
  - *Notifying drivers of merchant disputes in-app*: Explicitly excluded per Session 2026-12-21 clarification; Supplier coordinates offline if needed.
  - *Per-order toggle without merchant batching*: Does not match physical merchant drop-off workflow and makes merchant acknowledgement/dispute noisy.

## 5. Offline Read Continuity in Web PWA (Constitution Compliance)

- **Decision**: Rely on Firestore `persistentLocalCache` (already configured in `app/src/data/firestore.ts`) and React state/localStorage read snapshots for previously loaded gig, village, and order data, while keeping `/v1/**`, `/api/**`, Firestore, and Auth `NetworkOnly` in `vite-plugin-pwa` (no service-worker mutation outbox). When `navigator.onLine` is false or a mutation fails due to network error, display an explicit offline banner and disable/defer submission with a clear "Online connection required to submit" prompt and retry button.
- **Rationale**: Strictly satisfies Constitution Principle II ("The PWA (`vite-plugin-pwa`) MUST keep `/v1/**`, `/api/**`, `/health`, Firestore, and Auth `NetworkOnly` and MUST NOT implement a service-worker mutation outbox.") while fulfilling `FR-011`/`FR-012` and `SC-005`.
- **Alternatives Considered**:
  - *IndexedDB/Service Worker background sync queue*: Explicitly prohibited for the Web PWA by Constitution Principle II.
