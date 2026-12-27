# Implementation Plan: Buyer Portal

**Branch**: `006-buyer-portal` | **Date**: 2026-12-23 | **Spec**: [spec.md](./spec.md)

> [!IMPORTANT]
> **2026-12-26 Plan Sync Notes (Visibility, `loading`, Reminders & Driver Alerts)**:
> - **Gig Visibility**: **Buyers** see **`scheduled`, `loading`, and `running` Gigs** (`draft`/`completed`/`suspended` hidden from browsing; `suspended` displays **"Paused / Delayed"** on existing order tracking only).
> - **Scope vs Merchant Wholesale**: Unlike **Merchants** (`003`/`005` direct-inventory ordering), **Buyers** order strictly from **`scheduled`, `loading`, and `running` Gigs' Pamphlets only** (open until `reached` at Buyer's village).
> - **Gigs-First Popup & Per-Pamphlet Carts (`FR-004`, `FR-005`)**: Buyer home lists `scheduled`/`loading`/`running` **Gigs**; clicking a **Gig** opens the shared `<PamphletPreviewModal />` (with quantity steppers) backed by **separate saved carts keyed by `pamphletId`/`gigId`** (`lc_buyer_carts_by_pamphlet`). Checkout renders one cart per **Pamphlet**, lets the **Buyer** choose an approved **Merchant** pickup shop serving that village/route, and places that **Pamphlet**'s order independently.
> - **Cancel/Decline & Reminders**: Cancelling during `loading` restores **Pamphlet** stock immediately **and** alerts **Driver** & **Supplier** to remove items from the load; cancelling during `running`/`ready_for_pickup` sets `reconciliationRequired = true` and updates the **Driver**'s stop order list/collection due immediately (`004`, `008`). Unclaimed `ready_for_pickup` orders emit **3 reminders at 24h, 12h, and 6h before the 48h pickup expiry** (never for completed/cancelled orders).

## Summary

Deliver the mobile-first **Buyer Portal** inside the Logikchain Web PWA (`app/`) backed by the existing `orders-service` (`:4002`), `pamphlet-service` (`:4004`), `gigs-service` (`:4003`), `payments-service` (`:4005`), `config-service` (`:4010`), and `governance-service` (`:4011`). Align the existing `app/src/pages/buyer/BuyerPages.tsx` with the clarified spec rules: **Merchant** shop pickup only (remove home delivery toggle), canonical terminology (replace "Truck Feed"/"PUDO"), per-**Pamphlet** saved carts (single **Pamphlet** per order), multi-**Gig**/multi-**Merchant** browsing per village, retail ordering open while **Gig** is in transit until `reached` at the **Buyer**'s village, cancel/decline anytime before **Pickup OTP** verification, **24-hour** post-pickup return/dispute window, and **48-hour** unclaimed pickup auto-cancellation.

## Technical Context

**Language/Version**: TypeScript 5.7 (React 19, Vite 6), Rust 2021 (Axum, Tokio)

**Primary Dependencies**: `react-router-dom`, Tailwind CSS v4, `@phosphor-icons/react`, Firebase JS SDK (`persistentLocalCache`), `vite-plugin-pwa`, `axum`, `tokio`, `rusqlite` (WAL) + `firebase-bridge`

**Storage**: Cloud Firestore (read cache on client + authoritative sync via `firebase-bridge`), service SQLite outbox where used by domain services, `localStorage` strictly for non-sensitive draft cart (`lc_buyer_carts_by_pamphlet`, `lc_buyer_village`, `lc_buyer_merchant`)

**Testing**: `tsc -b`, `vite build`, Playwright E2E (`app/tests/e2e/pwa/technical/buyer-portal.spec.ts` including `360–430 px` viewport checks), `cargo test` in `orders-service`, Bruno `/v1` API tests

**Target Platform**: Web PWA (`app/`) — mobile-first (`360–430 px` baseline), progressively enhanced for tablet/desktop

**Project Type**: Full-stack web application (`app/` + `microservices/`)

**Performance Goals**: Instant cached order/OTP reads offline; checkout and status feedback clear within typical 3G/4G rural latency; zero layout shift or horizontal overflow at `360 px`

**Constraints**: Web PWA only (no native Android/iOS); no service-worker mutation outbox; server-calculated totals/GST; mandatory `idempotencyKey` on mutating financial/order requests; `>= 44×44 px` touch targets

**Scale/Scope**: 4 Buyer screens (`BuyerHomePage`, `BuyerCartPage`, `BuyerOrdersPage`, `BuyerOrderDetailPage`) + shared canonical copy + `orders-service` lifecycle/guard updates + scheduled 48-hour expiry sweep

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | Notes |
| :--- | :---: | :--- |
| I. Contract-First & Single Source of Truth | PASS | Governing contracts live directly in `specs/006-buyer-portal/` (`contracts/buyer-portal-api.md`, `data-model.md`) per Constitution `v2.2.0` |
| II. Thin Clients & Official-Client Boundary | PASS | Server calculates totals/GST/stock; client keeps draft cart locally only and never writes directly to `Orders`/`Gigs`/payment collections |
| III. Server-Authoritative Security & App Check | PASS | Auth + approved/buyer status re-checked server-side; cross-buyer isolation enforced on all order reads/mutations |
| IV. Financial Integrity & Audit Immutability | PASS | Mandatory `idempotencyKey` on checkout/pay/cancel/return; credit note & immutable audit entry written atomically |
| V. Service Isolation & Direct Firebase Persistence | PASS | Domain changes stay within `orders-service`, `payments-service`, `governance-service`, `gigs-service` boundaries |
| VI. Verification, Type Safety & Env Isolation | PASS | Verified via `tsc -b`, `vite build`, `cargo check`, Playwright mobile viewport E2E, and Bruno tests |
| VII. Mobile-Centric UI for All Roles | PASS | `360–430 px` primary layout, `>= 44×44 px` touch targets, stacked cards, bottom nav (`Shop`, `Cart`, `My Orders`) |

## Project Structure

### Documentation (this feature)

```text
specs/006-buyer-portal/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/
│   └── requirements.md
└── contracts/
    └── buyer-portal-api.md
```

### Source Code (repository root)

```text
app/src/pages/buyer/
└── BuyerPages.tsx                    # Update: shop-pickup only, canonical copy, multi-gig/merchant, single-pamphlet guard, 24h return gate, 48h expiry state
app/src/i18n/
└── strings.ts                        # Align EN/TE canonical terms (Pamphlet, Shop Pickup, Cancel/Decline Order)
app/src/api/
└── microservices.ts                  # Typed client methods for single-pamphlet check, cancel/decline, 24h return check
app/tests/e2e/pwa/technical/
└── buyer-portal.spec.ts              # Mobile viewport (360–430 px) E2E coverage

microservices/rust-services/services/orders-service/src/
└── main.rs                           # Enforce single-pamphlet, in-transit cutoff (`reached`), anytime pre-OTP cancel/decline, 24h return window, 48h expiry job
```

**Structure Decision**: Reuse existing `app/src/pages/buyer/BuyerPages.tsx` and `orders-service` rather than introducing new services or parallel pages.

## Complexity Tracking

No constitution violations requiring justification.
