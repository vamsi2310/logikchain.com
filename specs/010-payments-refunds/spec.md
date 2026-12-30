# Feature Specification: Payments, Escrow & Refunds

**Feature Directory**: `010-payments-refunds`
**Created**: 2026-12-28
**Last Refreshed**: 2026-12-30
**Status**: Draft — Reverse-Engineered Baseline (Ready for Clarify)
**Layer**: Layer 3 — Money & Commercial
**Constitution Baseline**: v2.2.0 (Web PWA Only, Mobile-Centric, Direct Firebase Persistence)

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: Payment escrow lock/release records (`Payments` — currently implemented) and declared target payment lifecycle entities (`PaymentIntents`, `PaymentTransactions`, `PaymentStatusEvents`, `RefundTransactions`, `CreditNotes` referenced in rules/UI)
- **Backend Service**: `payments-service` (`:4005`)
- **Affected Portals**: Buyer (UPI QR checkout modal & online payment/return screens), Support (refunds & credit notes view inside Support Cash), Orders/Checkout consumers (`008-wholesale-orders`, `009-retail-orders`)
- **Dependencies**: `001-identity-access`, `003-audit-governance` (append-only `AuditLogEntries`), `008-wholesale-orders` & `009-retail-orders` (order payment state)
- **Migrates From / Legacy Context**: Payment/refund parts of `specs/_archive/002-support-agent-portal` & `specs/_archive/006-buyer-portal`, `_archive/work-management/EPIC-05-PAYMENTS-REFUNDS.md`

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Escrow Lock & Release for Online Orders (Priority: P1 — Implemented Core)

As the commerce platform fulfilling online **UPI** orders, I want to record an escrow lock when an order is paid and release that escrow to `settled` once fulfillment completes, so funds stay protected between payment and customer pickup.

**Why this priority**: Escrow lock/release is the foundational payment protection currently implemented in `payments-service`.

**Independent Test**: Invoke escrow lock with an order ID and positive amount, confirm a `Payments` record is persisted with status `escrow_locked` and `escrowStatus: "locked"` (`method: "upi"`). Trigger escrow release for that order ID and confirm transition to status `settled` and `escrowStatus: "released"`.

**Acceptance Scenarios**:

1. **Given** an order entering online escrow, **When** an escrow lock is requested with `orderId` and `amount`, **Then** a payment record is created with `method: "upi"`, `status: "escrow_locked"`, and `escrowStatus: "locked"`, and queued for Cloud Firestore synchronization.
2. **Given** an escrow-locked payment for an order, **When** escrow release is triggered for that `orderId`, **Then** the payment transitions to `escrowStatus: "released"` and `status: "settled"`.

---

### User Story 2 - Buyer Online Payment & Checkout QR Capture Flow (Priority: P1 — Partial / UI-Present)

As a **Buyer**, I want to pay for my order online via UPI (showing a dynamic UPI QR capture modal during checkout or paying an unpaid order from order detail) and view my order's escrow status and any issued GST credit note number, so I can complete cashless rural purchases confidently.

**Why this priority**: Buyers rely on clear digital payment confirmation, escrow visibility, and credit note references when paying online.

**Independent Test**: On a `360–430 px` viewport in Buyer Cart, choose `online` UPI Escrow; verify the QR capture modal triggers when a payment intent is present. On Buyer Order Detail, inspect `escrowStatus`, `creditNoteNumber`, and the **Pay Online Now** action *(see Upstream Alignment Notes for unimplemented backend capture/intent routes)*.

**Acceptance Scenarios**:

1. **Given** a **Buyer** selecting `online` payment at checkout (`009-retail-orders`), **When** a payment intent is returned, **Then** the Buyer sees a dynamic UPI QR capture modal to record the payment reference.
2. **Given** a **Buyer** viewing an order paid online or cancelled after online payment, **When** inspecting order detail, **Then** escrow status and any generated GST credit note number (`CN-XXXXXXXX`) display clearly.

---

### User Story 3 - Support Refunds & GST Credit Notes Management (Priority: P2 — UI-Present, Backend Pending)

As an authorized **Support** agent, I want to view platform payment transactions, initiate refunds for eligible orders, and inspect CGST/SGST refund breakdowns and GST credit notes inside Support Cash Operations, so customer refund disputes resolve transparently with full tax traceability.

**Why this priority**: Refund visibility and credit note issuance are mandatory for buyer trust and GST compliance.

**Independent Test**: Open Support Cash Operations (`/cash`) on desktop or mobile viewport and inspect the payments/refunds and GST credit notes panel *(currently backed by unimplemented `payments-service` endpoints — tracked in Upstream Alignment Notes)*.

**Acceptance Scenarios**:

1. **Given** an authorized **Support** agent opening Support Cash, **When** inspecting refunds and credit notes, **Then** the screen presents payment lists, refund action controls, and CGST/SGST credit note breakdowns *(pending backend implementation)*.

---

### User Story 4 - Verified Gateway Webhooks & Idempotent Payment Intents (Priority: P2 — Target Contract / Backend Pending)

As the platform payment boundary, I want all third-party payment webhooks authenticated via raw-body HMAC signature verification, every mutating payment request deduplicated by `idempotencyKey`, and every provider payment reference consumed at most once, so network retries or spoofed callbacks cannot double-charge, double-refund, or corrupt order states.

**Why this priority**: Non-negotiable financial integrity control under Constitution v2.2.0 Principles III and IV.

**Independent Test**: Verify gateway mounts `/v1/webhooks/gateway` and `/api/v1/payments/webhook` without user JWT (requiring HMAC once implemented in `payments-service`), and verify client requests attach `Idempotency-Key` headers.

**Acceptance Scenarios**:

1. **Given** an inbound third-party payment webhook, **When** received, **Then** it MUST verify the provider HMAC signature against the raw request body and process each provider transaction ID at most once *(pending backend implementation)*.
2. **Given** a mutating payment request retried with the same `idempotencyKey`, **When** processed, **Then** the original outcome MUST replay without creating a duplicate charge, escrow lock, or refund *(pending backend implementation)*.

---

### Edge Cases

- **Missing Order Match on Release**: Currently `release` completes silently even when no payment record matches the supplied `orderId`.
- **Missing Input Defaults**: Escrow lock currently defaults omitted `orderId` to `"ord_unknown"` and omitted `amount` to `0.0` rather than rejecting invalid inputs.
- **No Merchant / Driver / Supplier Payment UI**: Dedicated payment history or refund screens exist only for Buyer (order detail) and Support (cash ops).
- **Currency & Precision**: Monetary values currently use floating-point numbers with no explicit immutable `currency` field or server-side rounding rules.

---

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 (Escrow Lock & Release)**: System MUST support locking online order payments (`method: "upi"`, `status: "escrow_locked"`, `escrowStatus: "locked"`) and releasing escrow (`status: "settled"`, `escrowStatus: "released"`) linked by `orderId`.
- **FR-002 (Server-Authoritative Amounts & Validation)**: Mutating payment operations MUST validate positive finite server-calculated amounts, immutable currency (`INR`), and valid `orderId` existence (rejecting missing/zero/negative inputs).
- **FR-003 (Payment Intent, Refund & Credit Note Lifecycle — Target)**: System defines canonical entities and gateway paths for 2-phase `PaymentIntents`, `PaymentTransactions`, `RefundTransactions`, and GST `CreditNotes` (CGST/SGST breakdown) consumed by Buyer checkout/detail and Support Cash screens.
- **FR-004 (Idempotency & At-Most-Once Provider IDs)**: Every mutating payment or refund request MUST enforce client-minted `idempotencyKey` deduplication and consume each external provider transaction ID at most once.
- **FR-005 (HMAC Webhook Verification)**: Public payment webhook routes MUST authenticate exclusively via HMAC signature verification over the raw request body (rejecting unsigned or tampered callbacks).
- **FR-006 (Audit Logging & Access Control)**: All payment, escrow, refund, and credit note mutations MUST verify caller authorization/live status and emit immutable `AuditLogEntries` (`003-audit-governance`) with redacted sensitive references.
- **FR-007 (Mobile-Centric UI & Web PWA Scope)**: Buyer UPI checkout modal, order payment status views, and Support refund/credit-note panels MUST be mobile-first (`360–430 px` baseline, `>= 44×44 px` touch targets, zero unintended horizontal overflow) for the **Web PWA only**.

### Key Entities

- **Payment** (`Payments` — currently implemented): Escrow record with `id`, `orderId`, `amount`, `status` (`escrow_locked | settled`), `method` (`upi`), `escrowStatus` (`locked | released`), `createdAt`, and `updatedAt`.
- **PaymentIntent / PaymentTransaction / PaymentStatusEvent** *(declared in rules/UI, pending backend)*: Two-phase online checkout authorization/capture records with immutable currency, provider references, and event history.
- **RefundTransaction / CreditNote** *(declared in rules/UI, pending backend)*: Refund execution record and GST credit note (`CN-XXXXXXXX`) capturing CGST/SGST breakdown linked to cancelled/returned orders.

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 0 duplicate charges, escrow locks, or refunds occur when requests or webhooks are retried with the same idempotency key or provider transaction ID.
- **SC-002**: 100% of unsigned or tampered payment webhook calls are rejected before modifying any payment or order record.
- **SC-003**: 100% of payment, escrow release, and refund mutations produce an immutable `AuditLogEntries` record and stay synchronized between service state and Cloud Firestore.
- **SC-004**: 100% of Buyer payment and Support refund screens render with zero unintended horizontal overflow and `>= 44×44 px` touch targets on `360–430 px` viewports.

---

## Out of Scope

- Offline cash custody and depot handovers — owned by `011-cash-custody`.
- Merchant trade credit underwriting & holds — owned by `012-merchant-credit`.
- Outbound beneficiary payouts & bank transfers — owned by `013-payouts-beneficiaries`.
- Double-entry general ledger & TDS — owned by `015-finance-ledger-tax`.
- Native Android/iOS apps — **Web PWA only** per Constitution v2.2.0.

---

## Assumptions

- **Upstream Alignment Notes *(Non-Normative Review Context)***: Current codebase inspection identified critical gaps to resolve during `/speckit-clarify`, `/speckit-plan`, and implementation:
  1. **Unimplemented endpoints called by UI/gateway**: `GET /v1/payments`, `POST /v1/payments/intent`, `POST /v1/payment-intents`, `POST /v1/payment-intents/:id:capture`, `POST /v1/payments/:id/refund`, `POST /v1/orders/:id/refunds`, `POST /v1/payments/webhook`, and `POST /v1/webhooks/gateway` do not exist in `payments-service`.
  2. **Escrow release sync bug**: `handle_release_escrow` updates SQLite without emitting an outbox event to Firestore (causing drift) and silently returns `200 OK` if `order_id` matches zero rows.
  3. **Collection & rules mismatch**: `payments-service` syncs `Payments` (denied by catch-all in `firestore.rules`), while rules and gateway health advertise `PaymentIntents`, `PaymentTransactions`, `PaymentStatusEvents`, `RefundTransactions`, and `CreditNotes`.
  4. **Constitution II, III, IV & V violations**: Lock/release endpoints have zero auth/role checks, accept client-supplied `amount` (defaulting to `0.0`), accept floating-point amounts with no currency column, ignore `Idempotency-Key` headers, emit zero `AuditLogEntries`, and rely on SQLite WAL + outbox. `BuyerCartPage` mints a fake client-side `RRN${Date.now()}` reference.
