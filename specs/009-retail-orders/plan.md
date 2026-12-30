# Implementation Plan: Retail Orders, Pickup OTP & Returns

**Branch**: `009-retail-orders` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

## Summary

Fix and harden retail `Orders`, `MerchantDeliverySubmissions`, `OrderReturns`, and Pickup OTP across `orders-service` (`:4002`), `cash-service` (`:4007`), `firestore.rules`, and Buyer/Merchant/Driver UIs: move `handoverOtp` out of parent `Orders/{id}` into `Orders/{id}/private/` (stop leaking OTP to Merchants/Suppliers/Drivers); fix `complete_retail_order_pickup` to check `payment_status == 'paid'` and synchronously sync `collect-cash` into `orders-service`; populate `picked_up_at` and `return_eligible_until` (+24h) on pickup completion; emit missing `Orders` outbox events on all state transitions (fixing `deliveryStatus` → `status` on dispositions); align `firestore.rules` field names (`buyerId`, `driverUid`/`vehicleId`) and add rules for `RetailOtpResends`, `MerchantSettlementLedger`, and `Disputes`; wrap/normalize `GET /v1/orders` shape (fixing gateway `/v1/public/stats`); unify 48-hour expiry copy (removing 72h RTO copy); add auth/ownership/idempotency checks and OTP rate/attempt limits; remove duplicate `state/cart.tsx`; and bring `size="sm"` buttons up to `>= 44 px`.

## Technical Context

**Language/Version**: Rust 2021 (Axum, Tokio in `orders-service`, `cash-service`), TypeScript 5.7 (React 19, Vite 6)

**Primary Dependencies**: `logikchain-common`, `firebase-bridge`, `004-notifications` (OTP resend & 24/12/6h reminders), `010-payments-refunds`, `011-cash-custody`, `003-audit-governance`

**Storage**: Currently SQLite WAL (`orders.db`: `orders`, `merchant_delivery_submissions`, `order_returns`, unused `order_handovers`) + outbox to Firestore (`Orders`, `MerchantDeliverySubmissions`, `AuditLogEntries`, `Notifications`, `RetailOtpResends`)

**Testing**: `cargo check`/`cargo test` in `orders-service`, `tsc -b`, `vite build`, Firestore rules tests (OTP privacy & Driver dispute masking), Playwright `360–430 px` Buyer/Merchant/Driver E2E

**Target Platform**: Web PWA (`app/`, `360–430 px` primary viewport) + Cloud Run (`asia-south1`: `orders-service`, `cash-service`)

**Project Type**: Full-stack web application (`app/` + `microservices/`)

**Performance Goals**: Constant-time OTP verification; idempotent checkout replay; clean 4-layer dispute masking from `vehicle` role

**Constraints**: Web PWA only; forced `merchant_pickup`; `48 h` unclaimed expiry (`24h/12h/6h` reminders); `24 h` post-pickup return window; Pickup OTP visible strictly to owning Buyer; zero dispute leaks to Drivers

**Scale/Scope**: `orders-service/src/main.rs`, `cash-service/src/main.rs`, `firestore.rules`, `BuyerPages.tsx`, `MerchantPages.tsx`, `MerchantDeliveries.tsx`, `MerchantRetailOrders.tsx`, `DriverVillageOrders.tsx`, `app/src/state/cart.tsx`

## Constitution Check (Honest Baseline vs Planned State)

| Principle | Current Code | Planned State | Notes / Remediation |
| :--- | :---: | :---: | :--- |
| I. Contract-First & Single Source of Truth | **FAIL** | PASS | `GET /v1/orders` returns bare array (breaks gateway stats); `get_order` omits fields expected by `BuyerOrderDetailPage`; 48h vs 72h copy conflict; unused `order_handovers` & duplicate `state/cart.tsx`. |
| II. Thin Clients & Official-Client Boundary | **WARN** | PASS | `BuyerCartPage` computes GST/totals client-side; `orders-service` trusts client unit prices. Move tax/price calculation server-side. |
| III. Server-Authoritative Security & App Check | **FAIL** | PASS | Plaintext `handoverOtp` written to parent `Orders/{id}` (readable by Merchant/Supplier/Driver); `acknowledge`, `dispute`, `resend-otp`, `complete-pickup`, `list_gig_orders`, `collect-cash`, `sweep-unclaimed-pickups` lack auth/ownership checks. |
| IV. Financial Integrity & Audit Immutability | **FAIL** | PASS | `idempotencyKey` ignored on most mutations; `collect-cash` doesn't sync to `orders-service` and `complete-pickup` rejects cash-paid orders (`409`); `order_returns` omits `completed` check & amount cap; outbox errors swallowed (`let _ =`). |
| V. Service Isolation & Direct Firebase Persistence | **FAIL** | PASS | Six mutations update SQLite without `Orders` outbox events; `submit_order_disposition` emits `deliveryStatus` instead of `status`; `firestore.rules` checks `buyer`/`vehicleId` instead of `buyerId`/`driverUid`. |
| VI. Verification, Type Safety & Env Isolation | **WARN** | PASS | Add tests for OTP masking, Driver dispute masking, 48h sweep reminders/cancel, 24h return guard, and `collect-cash` → `complete-pickup`. |
| VII. Mobile-Centric UI for All Roles | **WARN** | PASS | `MerchantDeliveries.tsx` and `MerchantRetailOrders.tsx` use `size="sm"` buttons without `min-h-[44px]`. |

## Project Structure

### Documentation (this feature)

```text
specs/009-retail-orders/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/requirements.md
└── contracts/retail-orders-api.md
```

### Target Source Files

```text
microservices/rust-services/services/
├── orders-service/src/main.rs      # Move handoverOtp to private/ subcollection; fix complete-pickup payment_status + picked_up_at/return_eligible_until; emit missing Orders outbox events; fix disposition field name; add auth/ownership/idempotency/OTP attempt limits; return full camelCase fields
└── cash-service/src/main.rs        # Verify order ownership/total & notify orders-service synchronously on collect-cash (with 011)
firestore.rules                     # Fix Orders field names (buyerId/driverUid); lock Orders/private/; add RetailOtpResends & MerchantSettlementLedger rules
app/src/
├── pages/buyer/BuyerPages.tsx      # Pass payment ref on Pay Online Now; server-derived GST/totals; unify 48h copy
├── pages/merchant/{MerchantPages,MerchantDeliveries,MerchantRetailOrders}.tsx  # Remove dead :deliver / 72h RTO UI; >=44px touch targets
└── state/cart.tsx                  # Consolidate duplicate cart storage with BuyerPages.tsx
```

## Complexity Tracking

No unjustified Constitution exceptions. Securing `handoverOtp`, fixing `collect-cash` → `complete-pickup`, and repairing outbox sync directly resolve Principles I–V.
