# Implementation Plan: Merchant Portal & 24-Hour Advance Gig Scheduling

**Branch**: `005-merchant-portal` | **Date**: 2026-12-23 (updated from 2026-12-18) | **Spec**: [spec.md](./spec.md)

> [!IMPORTANT]
> **2026-12-23 Plan Delta (Direct-Inventory Wholesale Orders, Visibility & Reduce-Only Edits)**:
> - **Gig Visibility**: Only `scheduled` and `running` Gigs are shown in browsing (`draft`/`completed`/`suspended` hidden; `suspended` displays **"Paused / Delayed"** on existing order tracking only).
> - **Direct-Inventory Wholesale Orders (`FR-003`)**: **Merchants** browse **Supplier Inventory** directly to place wholesale orders. `orders-service` checks for `scheduled` Gigs on the Merchant's Route (`now <= wholesaleOrderCutoffAt`): if found, auto-attaches to the **earliest upcoming `scheduled` Gig's Pamphlet**; if none exist, stores as `pending_dispatch` (**"Awaiting Gig Dispatch"**, reserving inventory, **7-day** hold with Supplier reminder then auto-cancel/release/refund).
> - **`running` Edit Guard (`FR-004`)**: New wholesale orders are never attached to `running` Gigs. Once a Gig is `running` (before delivery), `PATCH /v1/merchant/wholesale-orders/:id` allows **reducing or cancelling quantities ONLY (no additions or new items)** and triggers immediate Driver stop-list/collection update + alert (`004`).
> - **`Gigs` Page UX (`FR-002`)**: Rename *Incoming Gigs / Upcoming Gigs* → **`Gigs`**; remove credit & cash summary widgets from **`Gigs`**; add search & filters (`scheduled` / `running`, text query, has orders, date); show linked own wholesale + shop-pickup retail orders per Gig; enable opening the **Pamphlet** on **both `scheduled` and `running` Gigs** (wholesale ordering enabled on `scheduled` only; `running` Pamphlets are **view-only**).
> - **Mobile-Centric UI (Constitution v2.1.0 Principle VII)**: Primary target `360–430 px` (`>= 44×44 px` touch targets, zero horizontal overflow).

**Note**: Generated via `/speckit-plan` following Phase 0 research and Phase 1 data/contract design. Covers `005-merchant-portal` end-to-end as well as the cross-portal `scheduled` gig state, 24-hour advance scheduling gate, and route visibility/notification updates for `002-support-agent-portal`, `003-supplier-portal`, and `004-driver-portal`.

## Summary

Build the **Merchant Portal** inside the existing Logikchain Web PWA (`app/src/pages/merchant/`) and extend `gigs-service`, `orders-service`, `cash-service`, and `identity-service` (`microservices/rust-services/`) plus `firebase-bridge` so that:
1. Suppliers (`003`) and Support (`002`) schedule gigs at least 24 hours in advance with a `wholesaleOrderCutoffAt` timestamp strictly before `scheduledStartAt`, transitioning gigs into the new `scheduled` state, making them visible to the assigned driver (if assigned, `004`), merchants (`005`), and buyers in the route, and dispatching notifications to all buyers and merchants in the route's `villageIds`.
2. Approved `merchant` users view upcoming `scheduled` gigs for their village (showing scheduled departure, shop arrival ETA, and "order before" cutoff), open the gig pamphlet, place wholesale orders (using supplier credit limit, COD, or optional upfront online payment) before the cutoff, and edit wholesale orders any time before delivery (with supplier notifications and return stock reconciliation).
3. Merchants track active gigs serving their village and receive in-app + FCM push notifications when wholesale orders or shop-pickup retail orders are delivered to their shop.
4. Merchants view retail orders placed for pickup at their shop, inspect line items and `paid`/`unpaid` status, collect cash for `unpaid` orders (recorded on the merchant's supplier settlement ledger), verify the buyer's mandatory order OTP (with optional SMS/WhatsApp OTP resend), and complete shop pickup—with supplier notifications on retail order placement and completion.
5. Merchants manage their shop open/closed calendar, recurring weekday timings, and date-specific closure overrides.

## Technical Context

**Language/Version**: TypeScript 5.7.3 + React 19.0.0 (`app/`); Rust 2021 (`microservices/rust-services/`)  
**Primary Dependencies**: Vite 6.2, Tailwind CSS v4, React Router 7, Firebase SDK 11.10 (Auth, Firestore `persistentLocalCache`, FCM Messaging), Axum + Tokio (`gigs-service`, `orders-service`, `cash-service`, `identity-service`), Node.js `>=22` (`gateway`, `firebase-bridge`)  
**Storage**: Cloud Firestore + Cloud Storage via `firebase-bridge` (sole system of record); client-side Firestore `persistentLocalCache` for read-only offline continuity (`NetworkOnly` for `/v1/**`, `/api/**`, Firestore, and Auth in `vite-plugin-pwa`)  
**Testing**: `tsc -b` (`npm run lint`), `npm run build:dev`, Playwright E2E (`app/tests/e2e/pwa/`), `cargo check --workspace` & `cargo test` (`gigs-service`, `orders-service`, `cash-service`, `identity-service`)  
**Target Platform**: Web PWA (mobile & desktop browsers with Web Push support)  
**Project Type**: Full-stack Web PWA + Rust microservices behind API Gateway  
**Performance Goals**: Gig scheduling/order/delivery notifications delivered in <10s; upcoming gig & retail order views render in <2s  
**Constraints**: No service-worker mutation outbox in PWA; all mutations require active connectivity, carry `idempotencyKey`, and enforce server-authoritative profile/ownership checks; no direct `import.meta.env` reads in page components (`app/src/config/env.ts` only)  
**Scale/Scope**: Merchant portal routes under `app/src/pages/merchant/`, supplier/support gig-scheduling form updates (`002`/`003`), driver visibility for `scheduled` gigs (`004`), and `/v1` handlers in `gigs-service`, `orders-service`, `cash-service`, and `identity-service`.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Notes |
|-----------|--------|-------|
| I. Contract-First & Single Source of Truth | PASS | `/v1` REST contracts defined in [contracts/merchant-portal-api.md](./contracts/merchant-portal-api.md); `constitution/Logikchain_API_Specifications.md` and `constitution/Logikchain_Data_Structures.md` will be updated alongside implementation. |
| II. Thin Clients & Official-Client Security Boundary | PASS | Web PWA (`app/`) is the sole official client, protected by Web App Check and server-side ownership checks. `/v1/**`, Auth, and Firestore remain `NetworkOnly` with zero service-worker mutation outbox. Clients never verify OTPs locally or write directly to `Orders`, `MerchantOrders`, `Gigs`, or financial collections. |
| III. Server-Authoritative Security, Identity & App Check | PASS | Backend re-reads `UserProfiles/{uid}` on every mutating handler, verifies `status == "approved"` and `role == "merchant"` (plus `merchantId`/`villageId` ownership), and enforces App Check. |
| IV. Financial Integrity, Segregation of Duties & Audit Immutability | PASS | All monetary totals are server-calculated; all mutating endpoints require `idempotencyKey`; retail cash collection and wholesale edits/settlements write atomic `AuditLogEntry` records. |
| V. Service Isolation, Direct Firebase Persistence & Simplicity | PASS | `gigs-service` owns `scheduled` gig lifecycle & 24h/cutoff validation; `orders-service` owns `MerchantOrders` (wholesale) & `Orders` (retail pickup + OTP verification); `cash-service` owns retail cash collection ledger; `identity-service` owns `ShopCalendar`; `firebase-bridge` persists to Firestore and dispatches FCM/SMS/WhatsApp notifications. |
| VI. Verification, Type Safety & Environment Isolation | PASS | Verified via `tsc -b`, `vite build`, Playwright E2E, and `cargo check`/`cargo test`. |

## Project Structure

### Documentation (this feature)

```text
specs/005-merchant-portal/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/
│   └── merchant-portal-api.md
└── tasks.md             # Phase 2 output (/speckit-tasks command)
```

### Source Code (repository root)

```text
app/src/
├── api/
│   └── microservices.ts                 # Typed /v1 client methods for gigs, wholesale orders, retail pickup/OTP/cash, shop calendar
├── pages/
│   ├── merchant/
│   │   ├── MerchantPages.tsx            # Merchant dashboard, upcoming scheduled gigs, pamphlet browser, wholesale order placement/edit, gig tracking
│   │   ├── MerchantDeliveries.tsx       # Delivery receipt notifications & driver submission acknowledgement/dispute
│   │   ├── MerchantRetailOrders.tsx     # Shop-pickup retail orders list, item detail, paid/unpaid cash collection, buyer OTP verification & handover
│   │   └── MerchantCalendar.tsx         # Shop open/closed weekly schedule, timings & date-specific closure overrides
│   ├── supplier/                        # 003: 24h advance scheduling + wholesaleOrderCutoffAt + scheduled state
│   ├── support/                         # 002: 24h advance scheduling + wholesaleOrderCutoffAt + scheduled state
│   └── vehicle/                         # 004: Visibility of scheduled gigs when driver is assigned

microservices/services/
└── firebase-bridge/                     # Route-wide village notifications (buyers & merchants), supplier order notifications, SMS/WhatsApp OTP resend

microservices/rust-services/services/
├── gigs-service/src/main.rs             # `scheduled` gig state, 24h lead-time & cutoff validation, route village visibility/notifications
├── orders-service/src/main.rs           # Wholesale order create/edit-before-delivery + stock reconciliation; Retail pickup OTP verification & completion
├── cash-service/src/main.rs             # Unpaid retail order cash collection -> merchant supplier settlement ledger
└── identity-service/src/main.rs         # Merchant shop open/closed calendar & operating timings
```

**Structure Decision**: Reuse the existing `app/src/pages/merchant/` module and Rust domain microservices (`gigs-service`, `orders-service`, `cash-service`, `identity-service`) behind the Node.js API Gateway and `firebase-bridge`, keeping all domain boundaries intact.

## Complexity Tracking

No constitution violations or exceptions required.
