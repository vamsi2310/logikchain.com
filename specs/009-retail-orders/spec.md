# Feature Specification: Retail Orders, Pickup OTP & Returns

**Feature Directory**: `009-retail-orders`
**Created**: 2026-12-28
**Last Refreshed**: 2026-12-30
**Status**: Draft — Reverse-Engineered Baseline (Ready for Clarify)
**Layer**: Layer 2 — Supply, Logistics & Commerce
**Constitution Baseline**: v2.2.0 (Web PWA Only, Mobile-Centric, Direct Firebase Persistence)

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: Retail **Buyer** orders (`Orders`, forced `merchant_pickup` fulfillment), multi-pamphlet Buyer cart, 6-digit **Pickup OTP** generation/verification/resend (`RetailOtpResends`), **Driver** delivery submissions & undelivered dispositions (`MerchantDeliverySubmissions`), **Merchant** cash-on-pickup trigger & acknowledgement/dispute, **Buyer** cancellation & 48-hour unclaimed pickup sweep, and **Buyer** 24-hour returns (`OrderReturns`)
- **Backend Service**: `orders-service` (`:4002`); retail cash collection trigger currently enters `cash-service` (`:4007`)
- **Affected Portals**: Buyer (browse village gigs, cart, checkout, order detail, OTP view, cancel, return/dispute), Merchant (incoming gig deliveries, acknowledge/dispute, collect cash, resend OTP, verify Pickup OTP), Driver (`vehicle` — village orders, COD confirmation, delivery submission, undelivered disposition; disputes masked), Support (Dispute SLA queue & entity search)
- **Dependencies**: `001-identity-access`, `002-platform-config`, `003-audit-governance`, `004-notifications`, `005-catalog-pamphlets`, `007-gig-lifecycle`, `010-payments-refunds`, `011-cash-custody`
- **Migrates From / Legacy Context**: Retail parts of `specs/_archive/004-driver-portal`, `005-merchant-portal`, `006-buyer-portal`, `_archive/work-management/EPIC-02-ORDERS-FULFILLMENT.md`

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Buyer Discovery, Multi-Pamphlet Cart & Pickup Checkout (Priority: P1)

As an approved **Buyer**, I want to check whether my home village has serviceable **Merchants**, browse active **Gigs** and **Pamphlets** with live stock counts, maintain a cart per Pamphlet, choose a village pickup shop and payment mode (`online` UPI Escrow or `cash_on_pickup`), and receive a unique 6-digit **Pickup OTP** upon placing my order.

**Why this priority**: Retail pickup at village Merchant shops is the core consumer commerce journey powering last-mile rural reach.

**Independent Test**: Open Buyer Home on a `360–430 px` viewport, verify serviceability for the Buyer's village, add items from a Pamphlet to cart (persisted in `localStorage` per Pamphlet and user), select a pickup Merchant and payment mode, place the order, confirm idempotent replay on retry, and verify only the owning Buyer can view the 6-digit Pickup OTP on the order detail screen.

**Acceptance Scenarios**:

1. **Given** an approved **Buyer** opening Buyer Home, **When** serviceability is checked for their village, **Then** active approved **Merchants** in that village and `scheduled | loading | running` **Gigs** display with live SKU ordered counts.
2. **Given** a **Buyer** placing an order from their cart with selected Merchant pickup shop and payment mode (`online` or `cash_on_pickup`), **When** submitted with an idempotency key, **Then** the order creates as `placed` (`fulfillmentMode: "merchant_pickup"`), a random 6-digit `handoverOtp` is generated, `paymentStatus` sets to `pending_payment` (online) or `unpaid` (cash_on_pickup), and Supplier & Merchant receive `order_placed` notifications.
3. **Given** a retried order creation with the same idempotency key, **When** resubmitted, **Then** the original order returns (`200`, `idempotentReplay: true`) without creating a duplicate.
4. **Given** a **Buyer** viewing their own order detail, **When** loaded, **Then** they see their 6-digit **Pickup OTP**; **When** a **Merchant**, **Supplier**, or **Driver** requests the order through the API, **Then** the Pickup OTP is omitted.

---

### User Story 2 - Driver Delivery Submission, COD Confirmation & Undelivered Disposition (Priority: P1)

As an approved **Driver**, I want to view orders grouped by **Merchant** at my active village stop, confirm cash collected on COD orders (`collected_full`, `partial`, or `deferred`), submit delivered orders in batch, or mark failed deliveries with a structured reason code (`shop_closed`, `recipient_unavailable`, `order_refused`, `damaged_item`, `address_issue`, or `other` with text), while remaining strictly shielded from Merchant dispute records.

**Why this priority**: Structured shop drop-off confirmation creates chain-of-custody accountability across rural villages.

**Independent Test**: Open Driver Village Orders on a mobile viewport (offline banner blocks mutations). Select pending orders for a Merchant, pick COD collection status, submit delivery (confirming orders move to `submitted` and `collectionAmountDue` sums COD orders). Mark another order `failed_undelivered` with `other` and verify free-text reason is required.

**Acceptance Scenarios**:

1. **Given** an approved **Driver** at a village stop selecting pending orders for a **Merchant**, **When** they confirm COD collection status (`collected_full | partial | deferred | not_applicable`) and submit delivery with an idempotency key, **Then** a `MerchantDeliverySubmissions` record is created as `submitted`, linked orders update to `submitted`, and `collectionAmountDue` reflects COD/cash order totals.
2. **Given** a **Driver** unable to deliver an order, **When** they mark it `failed_undelivered` with a reason code (`shop_closed`, `recipient_unavailable`, `order_refused`, `damaged_item`, `address_issue`, or `other` — requiring `reasonText` for `other`), **Then** the disposition saves and syncs.
3. **Given** any **Merchant** delivery submission later marked `disputed`, **When** a **Driver** lists or inspects gig orders or submissions, **Then** status is masked to `submitted` and all dispute metadata (`disputeReason`, `disputedAt`, `disputedByUid`) is stripped.

---

### User Story 3 - Merchant Shop Acknowledgement, Dispute, Cash Collection & OTP Handover (Priority: P1)

As an approved **Merchant**, I want to acknowledge or dispute **Driver** drop-off submissions, collect cash for unpaid retail pickup orders, trigger a **Pickup OTP** resend via SMS or WhatsApp, and complete handover only after constant-time verification of the **Buyer**'s 6-digit Pickup OTP.

**Why this priority**: Verifying the Buyer's OTP prevents wrong-person handovers, while Merchant dispute tracking protects shopkeepers against short or damaged deliveries.

**Independent Test**: Acknowledge one `MerchantDeliverySubmissions` record and dispute another with a reason (verify Supplier & Support notified, Driver receives zero alerts). On a retail pickup order, test OTP resend (`sms`/`whatsapp`), attempt handover with an empty or wrong OTP (rejected), then enter the matching 6-digit OTP and confirm transition to `completed` with a `retail_pickup_completed` notification and audit entry.

**Acceptance Scenarios**:

1. **Given** a `submitted` delivery submission, **When** the **Merchant** acknowledges it, **Then** status moves to `acknowledged`; **When** they dispute it with a reason, **Then** status moves to `disputed`, linked orders update to `disputed`, an immutable audit entry is emitted, and **only Supplier & Support** are notified.
2. **Given** an unpaid cash-on-pickup order, **When** the **Merchant** records cash collection (`collectedAmount > 0`), **Then** a `MerchantSettlementLedger` entry (`retail_cash_collected`) and `Orders` payment-status update are queued (`011-cash-custody`).
3. **Given** a **Buyer** requesting their OTP resent at the counter, **When** the **Merchant** triggers resend (`sms` or `whatsapp`), **Then** a `RetailOtpResends` dispatch event is recorded (`004-notifications`).
4. **Given** a **Merchant** handing over a retail order, **When** they submit an empty or incorrect Pickup OTP, **Then** handover is rejected (`INVALID_PICKUP_OTP`); **When** they submit the exact matching 6-digit OTP (verified in constant time), **Then** the order transitions to `completed` with an audit entry and `retail_pickup_completed` notification.

---

### User Story 4 - Buyer Online Payment, Cancellation, 48-Hour Auto-Expiry & 24-Hour Returns (Priority: P2)

As a **Buyer**, I want to pay an unpaid order online using a verified payment reference, cancel an uncollected order (flagging reconciliation and a GST credit note if already paid or post-dispatch), rely on automatic **48-hour unclaimed pickup expiry** with **24h / 12h / 6h** reminders, and submit a return request within **24 hours** after pickup.

**Why this priority**: Clear cancellation, expiry, and return windows protect rural Buyers' money and prevent unclaimed perishable stock from sitting indefinitely in Merchant shops.

**Independent Test**: Pay an order online with a valid payment reference (verify idempotent replay when already `paid`). Cancel a paid order (verify `paymentStatus: "refund_pending"`, credit note `CN-XXXXXXXX`, and `reconciliationRequired: true` if post-dispatch). Run the unclaimed-pickup sweep at 24h, 12h, 6h, and past 48h (confirm reminders fire once each and expiry auto-cancels with `cancelledBy: "system_expiry"`). Submit a return within 24h of pickup (accepted) and past 24h (rejected `409 RETURN_WINDOW_EXPIRED`).

**Acceptance Scenarios**:

1. **Given** an owning **Buyer** paying an open (non-`completed`, non-`cancelled`) order online with a valid payment reference, **When** submitted, **Then** `paymentType` becomes `online`, `paymentStatus` becomes `paid`, and an audit entry + notification emit (already-`paid` replays idempotently).
2. **Given** an owning **Buyer** cancelling a non-`completed` order, **When** confirmed, **Then** status transitions to `cancelled` (`cancelledBy: "buyer"`); if post-dispatch (`running`/`in_transit`/`ready_for_pickup`), `reconciliationRequired` is flagged; if already `paid`, `paymentStatus` becomes `refund_pending` with generated credit note `CN-XXXXXXXX`.
3. **Given** a retail order in `ready_for_pickup` approaching its **48-hour** pickup deadline, **When** `<= 24h`, `<= 12h`, or `<= 6h` remain, **Then** each reminder fires once (`pickupRemindersSent`); **When** `48h` elapses unclaimed, **Then** the order auto-cancels (`cancelledBy: "system_expiry"`, `cancellationReason: "unclaimed_48h_expiry"`, `reconciliationRequired: true`) and generates a credit note if previously `paid`.
4. **Given** an owning **Buyer** submitting a return request, **When** within the **24-hour** window from pickup (`returnEligibleUntil` / `pickedUpAt`), **Then** an `OrderReturns` record is created as `submitted` with an audit entry; **When** past 24 hours, **Then** it is rejected (`409 RETURN_WINDOW_EXPIRED`).

---

### Edge Cases

- **Role-Scoped Order Lists**: `GET /v1/orders` returns at most `50` records (from latest `200`) strictly filtered to the caller's role (`support`, `buyer`, `merchant`, `supplier`, or `vehicle`).
- **Offline Protection**: Cart checkout, online payment, cancellations, returns, and Driver delivery submissions are blocked when offline.
- **No Unmasked OTP in API Reads**: Only the owning `buyer` receives `handoverOtp` in `get_order`.
- **Single-Submission Uniqueness**: Duplicate `idempotencyKey` on `delivery-submissions` returns `409`.
- **Non-Refunded Online Cancellation Audit**: Cancelling while `loading` or post-dispatch includes the assigned **Driver** in the `order_cancelled` notification.

---

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 (Village Serviceability & Buyer Checkout)**: System MUST report village Merchant serviceability and allow approved **Buyers** to place `merchant_pickup` retail orders with idempotency-key replay protection, generating a 6-digit `handoverOtp`, initializing `paymentStatus` (`pending_payment` vs `unpaid`), and notifying **Supplier** & **Merchant**.
- **FR-002 (Pickup OTP Privacy & Constant-Time Handover)**: Only the owning **Buyer** MUST be able to view `handoverOtp`. Completing pickup MUST require an exact constant-time match of the 6-digit OTP (`INVALID_PICKUP_OTP` otherwise), transition the order to `completed`, emit an immutable audit entry, and notify the Buyer (`retail_pickup_completed`).
- **FR-003 (Pickup OTP Resend)**: **Merchants** MUST be able to trigger a Pickup OTP resend via `sms` or `whatsapp` (`RetailOtpResends`) without exposing the OTP in audit/campaign logs (`004-notifications`).
- **FR-004 (Driver Delivery Submissions & Dispositions)**: Approved **Drivers** MUST be able to batch-submit delivered orders per Merchant with COD collection status (`collected_full | partial | deferred | not_applicable`) or record `failed_undelivered` dispositions using canonical reason codes (`other` requiring text).
- **FR-005 (Merchant Acknowledgement, Dispute & Driver Masking)**: **Merchants** MUST be able to acknowledge `submitted` deliveries or dispute them with a reason (marking linked orders `disputed`, writing an audit entry, and notifying **Supplier & Support only**). All Driver-facing APIs, rules, and UI MUST mask `disputed` as `submitted` and strip all dispute metadata.
- **FR-006 (Retail Cash Collection Trigger)**: **Merchants** MUST be able to record positive cash collection for unpaid retail pickup orders (`011-cash-custody`), emitting a `MerchantSettlementLedger` entry and updating order payment status.
- **FR-007 (Online Payment, Cancellation & 48h Expiry Sweep)**: Owning **Buyers** MUST be able to mark open orders paid online with a verified payment reference or cancel non-`completed` orders (issuing `CN-XXXXXXXX` credit note & `refund_pending` if paid; flagging `reconciliationRequired` if post-dispatch). Unclaimed `ready_for_pickup` orders MUST send reminders at `24h`/`12h`/`6h` and auto-cancel at **48 hours** (`system_expiry`).
- **FR-008 (24-Hour Post-Pickup Returns)**: Owning **Buyers** MUST be able to submit return requests (`OrderReturns`, status `submitted`) within **24 hours** of pickup, emitting an immutable audit entry and rejecting expired windows (`409 RETURN_WINDOW_EXPIRED`).
- **FR-009 (Mobile-Centric UI & Web PWA Scope)**: Buyer catalog/cart/order detail, Merchant pickup/delivery panels, Driver village order screens, and Support dispute views MUST be mobile-first (`360–430 px` baseline, `>= 44×44 px` touch targets, zero unintended horizontal overflow) for the **Web PWA only**.

### Key Entities

- **Order** (`Orders`): Retail order containing `orderId`, `buyerId`, `merchantId`, `supplierId`, `gigId`, `pamphletId`, `driverUid`, `fulfillmentMode` (`merchant_pickup`), `items`, `deliveryAddress`, `totalAmount`, `paymentType`, `paymentStatus` (`unpaid | pending_payment | paid | refund_pending`), `paymentIntentId`, `status` (`placed | in_transit | ready_for_pickup | submitted | failed_undelivered | disputed | completed | cancelled | rto_initiated`), `undeliveredReasonCode`/`Text`, `handoverOtp` (target: `private/` subcollection), `reconciliationRequired`, `cancellationReason`, `cancelledBy`, `creditNoteNumber`, `arrivedAtShopAt`, `pickedUpAt`, `pickupExpiryAt`, `returnEligibleUntil`, `pickupRemindersSent`, `idempotencyKey`, and timestamps.
- **MerchantDeliverySubmission** (`MerchantDeliverySubmissions`): Batch drop-off record containing `id`, `gigId`, `villageId`, `merchantId`, `driverUid`, `supplierId`, `orderIds`, `status` (`submitted | acknowledged | disputed`), `collectionAmountDue`, `collectionStatus`, `collectedAmount`, `collectionNote`, `disputeReason`/`disputedAt`/`disputedByUid` (masked from Drivers), `idempotencyKey`, and timestamps.
- **OrderReturn** (`OrderReturns`): Post-pickup return request containing `returnId`, `orderId`, `buyerId`, `reason`, `requestedAmount`, `lineItems`, `status` (`submitted`), and `createdAt`.
- **RetailOtpResend** (`RetailOtpResends`): Resend dispatch event record (`orderId`, `channel: sms | whatsapp`, requester, timestamp).

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 0 duplicate retail orders are created on retried checkouts sharing the same idempotency key.
- **SC-002**: 100% of pickup handovers without the exact matching 6-digit Pickup OTP are rejected.
- **SC-003**: 0 **Driver** responses, alerts, or screens expose `disputed` status or dispute reasons on `MerchantDeliverySubmissions` or `Orders`.
- **SC-004**: 100% of unclaimed `ready_for_pickup` orders auto-cancel after 48 hours with prior 24h/12h/6h reminders.
- **SC-005**: 100% of Buyer, Merchant, and Driver retail order screens render with zero unintended horizontal overflow and `>= 44×44 px` touch targets on `360–430 px` viewports.

---

## Out of Scope

- Wholesale B2B `MerchantOrders` — owned by `008-wholesale-orders`.
- Payment intent capture, refunds, webhooks, and GST credit note accounting — owned by `010-payments-refunds`.
- Driver cash custody limits and depot cash handovers — owned by `011-cash-custody`.
- Dispute SLA tracking (24h T+1 / 18h escalation) — owned by `003-audit-governance`.
- Native Android/iOS apps — **Web PWA only** per Constitution v2.2.0.

---

## Assumptions

- **Upstream Alignment Notes *(Non-Normative Review Context)***: Current codebase inspection identified critical defects to resolve during `/speckit-clarify`, `/speckit-plan`, and implementation:
  1. **Plaintext Pickup OTP exposure in Firestore**: `create_order` writes `handoverOtp` directly to parent `Orders/{id}` (readable by Merchant, Supplier, and Driver via rules) instead of `Orders/{id}/private/`.
  2. **Broken `collect-cash` → `complete-pickup` flow**: `cash-service` emits an async Firestore outbox update without updating `orders-service` SQLite, and `complete_retail_order_pickup` checks `payment_type` / `cur_status` while **ignoring `payment_status`**, so cash-collected orders still fail with `409 PAYMENT_UNPAID`.
  3. **24h return window bypassed**: `complete_retail_order_pickup` never populates `picked_up_at` or `return_eligible_until`, so `submit_order_return`'s 24-hour check never triggers.
  4. **Outbox sync loss & status field bug**: `create_delivery_submission`, `dispute_delivery_submission`, `pay_online_order`, `cancel_order`, `submit_order_return`, and `sweep_unclaimed_pickups` update SQLite without emitting `Orders` outbox events; `submit_order_disposition` emits `deliveryStatus` instead of `status` (dropped on reconcile).
  5. **Firestore rules & response shape drift**: `firestore.rules` checks `buyer`/`vehicleId` while `orders-service` writes `buyerId` and omits `vehicleId`; `RetailOtpResends`, `MerchantSettlementLedger`, and `Disputes` are missing from `firestore.rules`; `GET /v1/orders` returns a bare JSON array while gateway `/v1/public/stats` expects `json.orders`; `get_order` omits `payment_status`/`escrow_status`/`invoice_number`/`cgst_amount`/`sgst_amount`/`credit_note_number`/`pickup_expiry_at`/`gig_status` expected by `BuyerOrderDetailPage`.
  6. **Missing endpoints, scheduler & expiry conflict**: `MerchantPickupsPage` references **72h** RTO and unimplemented `:deliver` / `/rto/trigger` endpoints (vs **48h** in `BuyerOrderDetailPage` & `sweep-unclaimed-pickups`); no scheduler invokes `/internal/sweep-unclaimed-pickups` (and it lacks auth); `POST /v1/governance/disputes` & `/resolve` are unimplemented; `BuyerOrderDetailPage` calls `payOrderOnline` without a payment reference (`400`); no endpoint sets `in_transit`/`ready_for_pickup`/`delivered_to_shop`/`arrived_at_shop_at`/`pickup_expiry_at`/`gig_status`; `create_order` does not call `payments-service` or reserve stock.
  7. **Auth, thin-client, idempotency & hygiene gaps**: Multiple endpoints (`acknowledge`, `dispute`, `resend-otp`, `complete-pickup`, `list_gig_orders`, `collect-cash`, `sweep-unclaimed-pickups`) lack role/ownership checks; `BuyerCartPage` computes GST/totals client-side; `idempotencyKey` is ignored on most mutations; OTP verification lacks attempt limit/lockout; `resend-otp` has no rate limit or real SMS/WhatsApp dispatch; `app/src/state/cart.tsx` duplicates `BuyerPages.tsx` cart storage; `order_handovers` SQLite table is unused; `MerchantDeliveries.tsx` & `MerchantRetailOrders.tsx` have `size="sm"` buttons without `min-h-[44px]`.
