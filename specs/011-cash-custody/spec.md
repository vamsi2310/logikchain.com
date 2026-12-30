# Feature Specification: Cash Custody, Handovers & Discrepancies

**Feature Directory**: `011-cash-custody`
**Created**: 2026-12-28
**Last Refreshed**: 2026-12-30
**Status**: Draft — Reverse-Engineered Baseline (Ready for Clarify)
**Layer**: Layer 3 — Money & Commercial
**Constitution Baseline**: v2.2.0 (Web PWA Only, Mobile-Centric, Direct Firebase Persistence)

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: Cash-on-delivery (CoD) collection ledger (`CashEntries`), **Merchant** retail cash-collection settlement entries (`MerchantSettlementLedger`), Driver custody summaries, and declared target custody workflow entities (`CashLedgerEntries`, `CustodyTransfers`, `CashSettlements`, `CashDiscrepancies`, `VerificationCodeBatches`, `VerificationFallbackAuthorizations`)
- **Backend Service**: `cash-service` (`:4007`)
- **Affected Portals**: Driver (`vehicle` — custody summary, CoD collection & turn-in UI), Merchant (cash handover declaration/confirmation & retail cash-on-pickup collection), Supplier (settlement confirmations & shortfall flagging), Support (cash discrepancy resolution & unlock)
- **Dependencies**: `001-identity-access`, `003-audit-governance` (append-only `AuditLogEntries`), `009-retail-orders` (order payment status update on retail cash collection)
- **Migrates From / Legacy Context**: Cash/custody parts of `specs/_archive/003-supplier-portal`, `004-driver-portal`, `005-merchant-portal`, `_archive/work-management/EPIC-07-CASH-CUSTODY.md`

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - CoD Cash Collection & Custody Summary (Priority: P1 — Implemented Core)

As a **Driver**, **Merchant**, **Supplier**, or **Support** agent, I want recorded cash-on-delivery collections tracked in a custody ledger and summarized per **Driver** (entry count, total collected, settled amount, and in-custody balance), so cash held in transit is always visible and accounted for.

**Why this priority**: Unmonitored field cash is one of the highest operational and shrinkage risks in rural logistics.

**Independent Test**: Record a CoD collection with order ID, amount, and collector UID. Query custody entries as `support` (sees all, up to 200) and as `vehicle` (sees own entries only). Query Driver cash summary and verify `entryCount`, `totalCollected`, `settledAmount`, and `inCustodyAmount` compute accurately.

**Acceptance Scenarios**:

1. **Given** a CoD cash collection recorded for an order, **When** persisted, **Then** a `CashEntries` record is created with status `collected`, `orderId`, `amount`, `collectedBy`, and timestamps.
2. **Given** an authorized **Driver**, **Merchant**, or **Supplier** querying custody, **When** loaded, **Then** they see only their own entries (`collectedBy == callerUid`) and their total in custody; **When** **Support** queries custody, **Then** Support sees up to 200 entries across collectors.
3. **Given** a **Driver** querying another Driver's cash summary, **When** requested, **Then** access is rejected (`403`).

---

### User Story 2 - Merchant Retail Cash-on-Pickup Collection (Priority: P1 — Implemented Core)

As a **Merchant**, I want to record cash collected at the shop counter for an unpaid cash-on-pickup retail order (`009-retail-orders`), posting a settlement ledger entry and updating the order's payment status to `paid`, so I can proceed to verify the **Buyer**'s Pickup OTP and hand over the goods.

**Why this priority**: Most rural retail orders are paid in cash at pickup; recording that collection reliably links counter cash to the Merchant's settlement obligation.

**Independent Test**: On Merchant Pickups or Merchant Gigs, trigger **Collect Cash** for an unpaid order with a positive `collectedAmount`. Confirm a `MerchantSettlementLedger` entry (`entryType: "retail_cash_collected"`) and an `Orders` payment-status update (`paymentStatus: "paid"`) are queued.

**Acceptance Scenarios**:

1. **Given** a **Merchant** recording cash collection with `collectedAmount > 0` for a retail order, **When** submitted, **Then** a `MerchantSettlementLedger` entry (`retail_cash_collected`) is created and the order's payment status update (`paid`) is emitted.
2. **Given** a cash collection submission with zero or negative `collectedAmount`, **When** submitted, **Then** the request is rejected.

---

### User Story 3 - Daily Custody Limit, OTP Handover & Discrepancy Resolution (Priority: P2 — UI-Present, Backend Pending)

As a **Driver**, **Merchant**, **Supplier**, or **Support** agent, I want a **₹50,000 daily transit custody limit**, **6-digit OTP-verified cash handovers** between field roles and the Supplier depot cashier, discrepancy flagging on shortfalls (locking further cash collection until resolved), and Support **Resolve & Unlock** controls, so cash transfers are auditable and tamper-resistant.

**Why this priority**: UI workflows across Driver, Merchant, Supplier, and Support are already designed around this control framework; backend enforcement closes major fraud exposure.

**Independent Test**: Inspect Driver Custody (`/custody`), Merchant Credit handover section (`/credit`), Supplier Finance settlements tab (`/finance`), and Support Cash discrepancies tab (`/cash`) on `360–430 px` and desktop viewports *(backend routes currently unimplemented — see Upstream Alignment Notes)*.

**Acceptance Scenarios**:

1. **Given** a **Driver** whose un-settled cash in custody would exceed the **₹50,000** daily limit, **When** attempting a new collection, **Then** the system warns/blocks (`DAILY_CUSTODY_LIMIT_EXCEEDED`, pending backend enforcement).
2. **Given** a **Driver** or **Merchant** declaring a cash turn-in handover, **When** the recipient (**Merchant** or **Supplier**) confirms the 6-digit handover OTP, **Then** custody transfers and cash transitions to `settled` *(pending backend implementation)*.
3. **Given** a **Supplier** flagging a cash shortfall discrepancy, **When** **Support** resolves and unlocks it in Support Cash, **Then** the discrepancy closes with an immutable audit entry and the collector's custody lock clears *(pending backend implementation)*.

---

### Edge Cases

- **Unimplemented Offline Verification Batches**: `VerificationCodeBatches` and `VerificationFallbackAuthorizations` exist in rules/API client definitions but have no backend handlers yet.
- **No Dedicated Buyer Cash Custody UI**: Buyers interact with CoD solely by selecting `cash_on_pickup` during checkout (`009-retail-orders`).
- **Missing Settlement Transition**: `cash-service` queries rows with status `settled` in summaries, but no endpoint currently transitions a `CashEntries` row from `collected` to `settled`.
- **Currency & Precision**: Cash amounts currently use floating-point numbers with no immutable `currency` field.

---

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 (CoD Cash Ledger & Role-Scoped Custody Read)**: System MUST store CoD collections (`CashEntries`, status `collected`), allow **Support** to view up to 200 entries across collectors, and restrict non-Support callers (`vehicle`, `supplier`, `merchant`) to their own entries.
- **FR-002 (Driver Cash Summary)**: System MUST compute per-driver `entryCount`, `totalCollected`, `settledAmount`, and `inCustodyAmount`, blocking `vehicle` callers from reading another Driver's summary (`403`).
- **FR-003 (Merchant Retail Cash Collection)**: System MUST validate positive `collectedAmount` on retail cash-on-pickup collection, record a `MerchantSettlementLedger` entry (`retail_cash_collected`), and update the linked order's `paymentStatus` to `paid` (verified against actual order ownership and order total — pending hardening).
- **FR-004 (Daily Limit, OTP Handover & Discrepancy Controls — Target)**: System defines canonical workflow contracts for the **₹50,000** daily custody cap, **6-digit OTP** handover declaration/confirmation (`collected` → `settled`), shortfall discrepancy creation, and Support resolve/unlock.
- **FR-005 (Audit Logging, Idempotency & Authorization)**: All cash collection, handover, settlement, and discrepancy mutations MUST enforce role/ownership/live-status checks, deduplicate on `idempotencyKey`, and emit immutable `AuditLogEntries` (`003-audit-governance`).
- **FR-006 (Mobile-Centric UI & Web PWA Scope)**: Driver custody, Merchant handover/cash-collect, Supplier settlement, and Support discrepancy screens MUST be mobile-first (`360–430 px` baseline, `>= 44×44 px` touch targets, zero unintended horizontal overflow) for the **Web PWA only**.

### Key Entities

- **CashEntry** (`CashEntries` — currently implemented): CoD collection record with `id`, `orderId`, `amount`, `collectedBy`, `status` (`collected | settled`), optional `otpHash` (currently unused), and timestamps.
- **MerchantSettlementLedgerEntry** (`MerchantSettlementLedger` — emitted on retail cash collect): Settlement ledger entry with `id`, `merchantId`, `orderId`, `entryType` (`retail_cash_collected`), `amount`, `recordedBy`, and `createdAt`.
- **CustodyTransfer / CashSettlement / CashDiscrepancy / VerificationCodeBatch / VerificationFallbackAuthorization** *(declared in rules/UI, pending backend)*: Handover declarations, OTP-confirmed settlements, shortfall disputes, and offline verification fallback records.

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of `vehicle` callers are blocked from viewing another Driver's cash entries or custody summary.
- **SC-002**: 100% of retail cash collections with zero or negative amounts are rejected before creating ledger entries.
- **SC-003**: 0 duplicate cash ledger entries occur when a collection request is retried with the same idempotency key.
- **SC-004**: 100% of Driver custody, Merchant handover, Supplier settlement, and Support discrepancy screens render with zero unintended horizontal overflow and `>= 44×44 px` touch targets on `360–430 px` viewports.

---

## Out of Scope

- Online UPI/gateway payments and refunds — owned by `010-payments-refunds`.
- Merchant trade credit limits, holds, and repayments — owned by `012-merchant-credit`.
- Outbound beneficiary bank/UPI payouts — owned by `013-payouts-beneficiaries`.
- Double-entry general ledger & reconciliation — owned by `015-finance-ledger-tax`.
- Native Android/iOS apps — **Web PWA only** per Constitution v2.2.0.

---

## Assumptions

- **Upstream Alignment Notes *(Non-Normative Review Context)***: Current codebase inspection identified critical gaps to resolve during `/speckit-clarify`, `/speckit-plan`, and implementation:
  1. **Critical response-shape mismatches**: UI expects `getCashCustody()` to return `{ summary, accounts, entries, handovers, discrepancies }` and `getDriverCashSummary()` to return `{ activeBalance, totalCollected, totalTurnedIn, dailyLimit, remainingHeadroom, unresolvedDiscrepancyCount, isLocked }`, while `cash-service` returns `{ entries, totalInCustody }` and `{ entryCount, totalCollected, settledAmount, inCustodyAmount }`.
  2. **Unimplemented endpoints & route divergence**: Handover declare/confirm (`/v1/cash/handover/*` in `microservices.ts` vs `/v1/cash-settlements/:id:*` in `ops.ts`), discrepancies, OTP resend, verification code batches, and fallbacks are unimplemented in `cash-service`.
  3. **Broken retail cash sync to `orders-service`**: `handle_collect_retail_cash` writes outbox updates only (never updating `orders-service` SQLite directly), does not verify order existence, total, or Merchant ownership, and lacks role checks & idempotency.
  4. **Outbox, rules & auth gaps**: `handle_collect_cash` skips role checks, positive-amount validation, and outbox emission entirely; `handle_cash_summary` allows empty `x-user-uid` or `buyer` callers to read any Driver's summary; `CashEntries` and `MerchantSettlementLedger` are missing from `firestore.rules`; zero `AuditLogEntries` are emitted; `otp_hash` column is unused; ₹50k limit is unenforced.
  5. **Hardcoded UI placeholders & persistence**: `DriverCustodyPage` hardcodes `recipientId: "Supplier Depot Cashier"`, and `SupplierFinancePage` hardcodes a `₹500` shortfall button. `cash-service` persists to SQLite WAL + outbox rather than direct Cloud Firestore.
