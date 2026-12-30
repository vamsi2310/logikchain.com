# Feature Specification: Wholesale Orders & Delivery Disputes

**Feature Directory**: `008-wholesale-orders`
**Created**: 2026-12-28
**Last Refreshed**: 2026-12-30
**Status**: Draft — Reverse-Engineered Baseline (Ready for Clarify)
**Layer**: Layer 2 — Supply, Logistics & Commerce
**Constitution Baseline**: v2.2.0 (Web PWA Only, Mobile-Centric, Direct Firebase Persistence)

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: Wholesale B2B orders (`MerchantOrders`), wholesale order cutoff enforcement, quantity-reduction/edit tracking (`returnedQtyByProduct`), and the wholesale side of **Merchant** delivery-submission disputes (masked from **Drivers**; submission record shared with `009-retail-orders`)
- **Backend Service**: `orders-service` (`:4002`)
- **Affected Portals**: Merchant (browse scheduled **Gigs**, countdown, bulk wholesale checkout, order edits), Supplier (wholesale order visibility & dispatch cutoff configuration), Driver (`vehicle` — strictly masked from dispute details), Support (dispute oversight via `003-audit-governance`)
- **Dependencies**: `001-identity-access`, `004-notifications`, `005-catalog-pamphlets`, `007-gig-lifecycle`, `010-payments-refunds`, `012-merchant-credit`
- **Migrates From / Legacy Context**: Wholesale parts of `specs/_archive/003-supplier-portal`, `004-driver-portal`, `005-merchant-portal`, `_archive/work-management/EPIC-02-ORDERS-FULFILLMENT.md`

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Merchant Wholesale Order Placement Before Cutoff (Priority: P1)

As an approved **Merchant**, I want to browse upcoming `scheduled` **Gigs** with a live wholesale order cutoff countdown, inspect the attached **Pamphlet**, and place a bulk wholesale order selecting quantities (in steppers of `5`) and a payment method (`credit`, `cod`, or `online`), so I can restock my rural shop ahead of dispatch.

**Why this priority**: Wholesale restocking from **Suppliers** to **Merchants** is the core B2B supply flow that seeds village retail availability.

**Independent Test**: Open Merchant Gigs on a `360–430 px` viewport, verify a `scheduled` Gig shows its live cutoff countdown and opens the Pamphlet as `"Wholesale ordering open"`, whereas a `running` Gig shows `"View-only (Running)"`. Submit a wholesale order with positive line items before cutoff and confirm it persists as `placed` with `paymentStatus` mapped from payment method (`cod → pending`, `credit → credit_debited`, `online → pending_payment`) and notifies the **Supplier**. Attempt to place an order after `wholesaleOrderCutoffAt` and confirm rejection (`409 ORDER_CUTOFF_PASSED`).

**Acceptance Scenarios**:

1. **Given** a `scheduled` **Gig** whose `wholesaleOrderCutoffAt` has not elapsed, **When** a **Merchant** submits a wholesale order with non-empty line items (positive quantities and unit prices) and payment method `credit`, `cod`, or `online`, **Then** the order saves as `placed`, `paymentStatus` initializes appropriately (`credit_debited`, `pending`, or `pending_payment`), and a `wholesale_order_placed` notification is queued for the **Supplier**.
2. **Given** a **Gig** whose `wholesaleOrderCutoffAt` has passed, **When** a **Merchant** attempts to place a wholesale order, **Then** the request is rejected (`409 ORDER_CUTOFF_PASSED`).
3. **Given** a `running` **Gig** viewed in Merchant Gigs, **When** the Pamphlet opens, **Then** it indicates `"View-only (Running)"` rather than open wholesale ordering.
4. **Given** a wholesale order placed for a **Gig**, **When** live stock summaries are queried for that Gig, **Then** ordered wholesale quantities combine with retail quantities (excluding `cancelled`, `rto_initiated`, and `rejected` orders).

---

### User Story 2 - Wholesale Order Editing & Returned Quantity Tracking (Priority: P1)

As a **Merchant**, I want to edit my wholesale order quantities before cutoff (or prior to delivery), tracking any reduced SKU quantities so the **Supplier** sees updated demand and receives an alert.

**Why this priority**: Rural shopkeepers frequently adjust bulk orders as local demand or cash availability shifts before truck departure.

**Independent Test**: Edit an existing `placed` wholesale order before cutoff, lowering one SKU's quantity from `10` to `6`. Verify the order status updates to `edited`, `totalAmount` recalculates, `returnedQtyByProduct` records `4` for that SKU, and the **Supplier** receives a `wholesale_order_edited` notification. Attempt to edit an order whose status is `delivered` (`409 ORDER_ALREADY_DELIVERED`) or after cutoff (`409 ORDER_CUTOFF_PASSED`).

**Acceptance Scenarios**:

1. **Given** an existing wholesale order not yet `delivered` and before its `wholesaleOrderCutoffAt`, **When** updated with revised line items, **Then** status transitions to `edited`, `totalAmount` recalculates, reductions per SKU are captured in `returnedQtyByProduct`, and a `wholesale_order_edited` notification is queued for the **Supplier**.
2. **Given** a wholesale order already in status `delivered`, **When** an edit is attempted, **Then** the edit is rejected (`409 ORDER_ALREADY_DELIVERED`).
3. **Given** a wholesale order past its `wholesaleOrderCutoffAt`, **When** an edit is attempted, **Then** the edit is rejected (`409 ORDER_CUTOFF_PASSED`).

---

### User Story 3 - Supplier Wholesale Order Visibility & Cutoff Control (Priority: P2)

As an approved **Supplier**, I want to set the wholesale order cutoff time before a **Gig** departs and view incoming wholesale orders filtered by status (including planned `pending_dispatch` and `all` views) so I can load the right bulk stock onto each vehicle.

**Why this priority**: Clear visibility into bulk commitments prevents under-loading or mis-routing stock on scheduled corridors.

**Independent Test**: In Supplier Gigs, configure `wholesaleOrderCutoffAt < scheduledStartAt` and open the Wholesale Orders panel to toggle between status filters.

**Acceptance Scenarios**:

1. **Given** a **Supplier** scheduling a **Gig**, **When** they set `wholesaleOrderCutoffAt`, **Then** it must precede `scheduledStartAt` (`007-gig-lifecycle`).
2. **Given** a **Supplier** opening the Wholesale Orders panel, **When** viewing orders, **Then** they intend to inspect orders scoped to their `supplierId` filtered by dispatch state *(note: backend scoping and `pending_dispatch` transition are flagged in Upstream Alignment Notes below)*.

---

### User Story 4 - Wholesale Delivery Dispute Privacy (Priority: P2)

As a **Merchant**, **Supplier**, or **Support** agent, I want any **Merchant** delivery-submission dispute to notify only **Supplier** and **Support** while remaining strictly hidden from **Drivers** (`vehicle`), protecting field relationships while ensuring timely escalation (`003-audit-governance`).

**Why this priority**: Exposing Merchant disputes directly to Drivers creates roadside friction; disputes must resolve through Supplier and Support channels.

**Independent Test**: Dispute a delivery submission as Merchant; confirm Supplier and Support receive notifications and the submission record is blocked from Driver reads. *(Shared submission mechanics detailed in `009-retail-orders`.)*

**Acceptance Scenarios**:

1. **Given** a **Merchant** disputing a delivery submission, **When** recorded, **Then** **Supplier** and **Support** are notified while the **Driver** receives zero notifications and cannot read the dispute reason or status.

---

### Edge Cases

- **Combined Stock Summary**: `GET /v1/orders/gigs/:gig_id/stock-summary` aggregates ordered quantities across both retail and wholesale orders while excluding `cancelled`, `rto_initiated`, and `rejected` orders.
- **Line-Item Validation**: Wholesale order creation and editing reject empty item arrays, non-positive/non-finite quantities, non-positive/non-finite prices, and unsupported payment methods outside `credit | cod | online`.
- **Single-Gig Cutoff**: If `wholesaleOrderCutoffAt` is stored on the order, edits enforce the stored cutoff (falling back to the request cutoff only when absent).
- **Default Wholesale Price Fallback**: When a product lacks `wholesaleInr` in the Supplier UI, it defaults to `round(priceInr * 0.92)`.
- **Returned Quantity Overwrite**: Currently `returnedQtyByProduct` stores `prevQty - nextQty` for decreased SKUs on that single edit (additions are not recorded and prior edits' deltas are overwritten).

---

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 (Wholesale Order Placement & Cutoff Guard)**: System MUST allow placing wholesale orders against a `scheduled` **Gig** prior to `wholesaleOrderCutoffAt` with non-empty positive line items and payment method in `credit | cod | online`, initializing status to `placed` and notifying the **Supplier** (`wholesale_order_placed`). Attempts past cutoff MUST return `409 ORDER_CUTOFF_PASSED`.
- **FR-002 (Wholesale Order Edit & Reduction Tracking)**: System MUST allow editing non-`delivered` wholesale orders prior to cutoff, transitioning status to `edited`, recalculating `totalAmount`, capturing SKU quantity reductions in `returnedQtyByProduct`, and notifying the **Supplier** (`wholesale_order_edited`).
- **FR-003 (Combined Gig Stock Summary)**: System MUST expose a combined SKU ordered-quantity summary across wholesale and retail orders per **Gig**, excluding `cancelled`, `rto_initiated`, and `rejected` orders.
- **FR-004 (Role-Scoped Wholesale Visibility)**: **Merchants** MUST only view their own wholesale orders, and **Suppliers** MUST only view wholesale orders belonging to their `supplierId`.
- **FR-005 (Dispute Privacy Boundary)**: **Merchant** delivery disputes MUST notify **Supplier** and **Support** only and remain strictly masked from **Drivers**.
- **FR-006 (Mobile-Centric UI & Web PWA Scope)**: Merchant wholesale browsing, countdowns, bulk steppers, checkout, and Supplier wholesale panels MUST be mobile-first (`360–430 px` baseline, `>= 44×44 px` touch targets, zero unintended horizontal overflow) for the **Web PWA only**.

### Key Entities

- **MerchantOrder** (`MerchantOrders`): B2B wholesale order containing `id`, `gigId`, optional `pamphletId`/`villageId`, `supplierId`, `merchantId`, `items` (`productId`, `name`, `unit`, `quantity`, `unitPrice`, `lineTotal`), `totalAmount`, `paymentMethod` (`credit | cod | online`), `paymentStatus` (`pending | pending_payment | credit_debited | paid`), `status` (`placed | edited | delivered | cancelled` — target includes `pending_dispatch`), `returnedQtyByProduct`, `wholesaleOrderCutoffAt`, `idempotencyKey`, and timestamps (`createdAt`, `updatedAt`, `deliveredAt`).
- **MerchantDeliverySubmission** *(shared with `009-retail-orders`)*: Driver drop-off acknowledgement/dispute record masked from Drivers when disputed.

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of wholesale order creations and edits attempted after `wholesaleOrderCutoffAt` are rejected.
- **SC-002**: 100% of edit attempts on already-`delivered` wholesale orders are rejected.
- **SC-003**: 0 **Driver** views or notifications expose **Merchant** delivery dispute reasons or `disputed` status.
- **SC-004**: 100% of wholesale browsing, checkout, and order panels render with zero unintended horizontal overflow and `>= 44×44 px` touch targets on `360–430 px` viewports.

---

## Out of Scope

- Retail buyer orders, Pickup OTP, and 24h returns — owned by `009-retail-orders`.
- Payment intent capture, refunds, and credit notes — owned by `010-payments-refunds`.
- Trade credit underwriting, 2-phase holds, and repayments — owned by `012-merchant-credit`.
- Planned 7-day `pending_dispatch` direct-inventory expiry flow (referenced in UI/notifications, not yet implemented in `orders-service`).
- Native Android/iOS apps — **Web PWA only** per Constitution v2.2.0.

---

## Assumptions

- **Upstream Alignment Notes *(Non-Normative Review Context)***: Current codebase inspection identified critical gaps to resolve during `/speckit-clarify`, `/speckit-plan`, and implementation:
  1. **Dead Merchant UI wiring**: `MerchantWholesalePage` calls unimplemented `/v1/merchant-orders*` endpoints (and uses hardcoded fallback `merch_sri_lakshmi`, `sup_ongole_01`, and credit ₹46,600/₹75,000), while live `/v1/merchant/wholesale-orders` endpoints have no Merchant UI caller.
  2. **Broken Supplier view & missing `pending_dispatch`**: `GET /v1/merchant/wholesale-orders` filters strictly by `merchant_id = x-user-uid` (no `supplier_id` filter), and `SupplierWholesaleOrdersPanel` defaults to status `'pending_dispatch'`, which `orders-service` never produces (nor does 7-day expiry, cancel, dispatch, or `running`-state reduce/cancel editing exist).
  3. **Zero credit/payment/stock integration**: `paymentMethod: "credit"` sets `credit_debited` without calling `credit-service` 2-phase holds; `"online"` creates no `PaymentIntent`; no stock reservation occurs in `pamphlet-service`.
  4. **Security & financial integrity (Constitution II, III, IV)**: Wholesale endpoints lack role/`approved` checks; `PATCH` lacks ownership checks and overwrites Firestore `merchantId` with `caller_uid`; `POST` defaults missing UID to `"merchant_demo"` and trusts client-supplied `unitPrice` and `wholesaleOrderCutoffAt` (not verified against `gigs-service`); duplicate `idempotencyKey` returns `500 DB_ERROR` instead of idempotent replay; zero `AuditLogEntries` are emitted.
  5. **Sync & payload gaps (Constitution V)**: `orders-service` inbound sync and reconcile watch `"Orders"` only—never `"MerchantOrders"`. Outbox `CREATE` omits `pamphletId`, `villageId`, `wholesaleOrderCutoffAt`, and `returnedQtyByProduct`. `MerchantWholesaleOrder` TS type omits `"pending_payment"`, and `domain.ts` `MerchantOrder` diverges from `merchant.ts`.
  6. **Mobile UX (Constitution VII)**: `MerchantWholesalePage` uses `size="sm"` steppers/buttons without guaranteeing `min-h-[44px]`.
