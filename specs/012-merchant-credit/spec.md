# Feature Specification: Merchant Trade Credit

**Feature Directory**: `012-merchant-credit`
**Created**: 2026-12-28
**Last Refreshed**: 2026-12-30
**Status**: Draft — Reverse-Engineered Baseline (Ready for Clarify)
**Layer**: Layer 3 — Money & Commercial
**Constitution Baseline**: v2.2.0 (Web PWA Only, Mobile-Centric, Direct Firebase Persistence)

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: Merchant trade credit lines (`CreditLines`), credit increase requests (`CreditIncreaseRequests`) and Supplier review decisions, credit scoring endpoint, and declared target credit entities (`CreditProfiles`, `CreditTransactions`)
- **Backend Service**: `credit-service` (`:4008`)
- **Affected Portals**: Merchant (credit dashboard, score refresh, limit-increase requests, repayment/terms UI, wholesale headroom display), Supplier (pending credit approvals count & underwriting tab), Support (proxy access only)
- **Dependencies**: `001-identity-access` (Supplier/Merchant identity & scope), `003-audit-governance` (append-only `AuditLogEntries`), `008-wholesale-orders` (credit-funded wholesale orders)
- **Migrates From / Legacy Context**: Credit parts of `specs/_archive/002-support-agent-portal`, `003-supplier-portal`, `005-merchant-portal`, `_archive/work-management/EPIC-08-MERCHANT-CREDIT.md`

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Merchant Credit Scoring & Credit Profile View (Priority: P1 — Implemented Core)

As an approved **Merchant**, I want to view my trade credit score, credit limit, and available balance (and trigger a score refresh), so I know how much wholesale purchasing headroom I have available before ordering (`008-wholesale-orders`).

**Why this priority**: Trade credit lets rural shopkeepers restock ahead of cash sales; visible headroom drives wholesale adoption.

**Independent Test**: Trigger credit scoring for a valid `userId` and confirm a `CreditLines` record persists with `score`, `creditLimit`, `availableBalance`, and `status: "active"`. Load the Merchant Credit screen on a `360–430 px` viewport to verify tiles render cleanly.

**Acceptance Scenarios**:

1. **Given** a valid `userId` submitted for scoring, **When** processed, **Then** a `CreditLines` record is created/updated with credit score, credit limit, available balance, and `status: "active"`.
2. **Given** an approved **Supplier** querying credit profiles, **When** loaded, **Then** the response returns credit lines and that Supplier's credit increase requests.

---

### User Story 2 - Supplier Review of Credit Increase Requests (Priority: P1 — Implemented Core)

As an approved **Supplier**, I want to list my **Merchants'** pending credit limit increase requests and approve or reject each with a mandatory reason (and approved limit amount), emitting an immutable audit entry immediately, so underwriting decisions stay traceable.

**Why this priority**: Controlled credit limit approvals protect Supplier working capital while unblocking growing rural shops.

**Independent Test**: Query `credit-increase-requests` scoped to a Supplier, review a pending request with `decision: "APPROVE"` (or `"REJECT"`) and a mandatory reason, confirm the status transitions to `approved`/`rejected`, and confirm an immutable `AuditLogEntries` record (`APPROVE_MERCHANT_CREDIT` / `REJECT_MERCHANT_CREDIT`) flushes to Cloud Firestore.

**Acceptance Scenarios**:

1. **Given** an approved **Supplier** listing credit increase requests, **When** loaded, **Then** only requests scoped to their `supplierId` return.
2. **Given** a **Supplier** submitting `APPROVE` or `REJECT` with a non-empty `reason` (and optional `approvedLimitInr` for approval), **When** saved, **Then** the request updates to `approved` or `rejected` and an immutable `AuditLogEntries` entry is flushed synchronously.
3. **Given** a **Supplier** omitting a reason or passing an invalid decision value, **When** submitted, **Then** the request is rejected.

---

### User Story 3 - 2-Phase Holds, Repayments, Relief Plans & Terms Acceptance (Priority: P2 — UI-Present, Backend Pending)

As a **Merchant** or **Supplier**, I want credit-funded wholesale orders backed by 2-phase credit holds (`402` on insufficient headroom), structured repayments, +14-day harvest relief plans, digital credit agreement acceptance, and lockdown/unlock circuit breakers, so trade credit operates safely end-to-end.

**Why this priority**: The Merchant Credit and Supplier Finance underwriting UIs already expose these actions, awaiting backend implementation.

**Independent Test**: Inspect Merchant Credit (`/credit`) and Supplier Finance → Merchant Credit Underwriting (`/finance`) on `360–430 px` and desktop viewports *(backend routes currently unimplemented — see Upstream Alignment Notes)*.

**Acceptance Scenarios**:

1. **Given** a **Merchant** on `/credit`, **When** viewing terms acceptance, repayment, and limit-increase request controls, **Then** forms render clearly for mobile interaction *(pending backend implementation)*.
2. **Given** a **Supplier** on `/finance`, **When** inspecting relief (`+14d Relief`) and `Lock/Unlock` controls, **Then** underwriting actions are grouped alongside pending credit approvals *(pending backend implementation)*.

---

### Edge Cases

- **Default Scoring Values**: Current prototype scoring always returns fixed `score: 780` and initial `creditLimit: 50000.0` (on re-score conflict, only `score` updates — not `creditLimit` or `availableBalance`).
- **No Dedicated Support Credit UI**: Support inspects or acts on Supplier credit workflows only via Supplier proxy context (`001-identity-access`).
- **Currency & Precision**: Credit amounts currently use floating-point numbers with no explicit `currency` field.

---

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 (Credit Scoring & Profile Listing)**: System MUST maintain a `CreditLines` record per `userId` (`score`, `creditLimit`, `availableBalance`, `status: "active"`) and allow authorized **Suppliers** to query credit profiles scoped strictly to their Supplier organization.
- **FR-002 (Credit Increase Review & Audit)**: Authorized **Suppliers** MUST be able to list their scoped `CreditIncreaseRequests` and review requests (`APPROVE | REJECT` uppercase decision, mandatory `reason`, optional `approvedLimitInr`), emitting an immutable `AuditLogEntries` record (`APPROVE_MERCHANT_CREDIT` / `REJECT_MERCHANT_CREDIT`) immediately.
- **FR-003 (Request Approval Consistency — Target)**: Approving a credit increase request MUST reject re-reviewing already-decided requests, validate `approvedLimitInr > 0`, and atomically update the corresponding `CreditLines` limit/balance and Cloud Firestore state.
- **FR-004 (2-Phase Holds, Repayments & Relief — Target)**: System defines canonical contract boundaries for 2-phase credit holds on wholesale orders (`402` on insufficient headroom), repayments, harvest relief plans, terms acceptance, and account lockdown/unlock.
- **FR-005 (Mobile-Centric UI & Web PWA Scope)**: Merchant credit dashboard, wholesale headroom displays, and Supplier underwriting tabs MUST be mobile-first (`360–430 px` baseline, `>= 44×44 px` touch targets, zero unintended horizontal overflow) for the **Web PWA only**.

### Key Entities

- **CreditLine** (`CreditLines` — currently implemented): Merchant credit profile containing `id`, `userId`, `score`, `creditLimit`, `availableBalance`, `status` (`active`), and timestamps.
- **CreditIncreaseRequest** (`CreditIncreaseRequests` — currently implemented): Limit-increase request containing `id`, `merchantUid`, `supplierId`, `requestedLimitInr`, `approvedLimitInr`, `status` (`pending | approved | rejected`), `reason`, and `createdAt`.
- **CreditProfile / CreditTransaction** *(declared in rules/UI, pending backend)*: Full credit ledger, 2-phase hold records, and repayment history.

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of credit increase review decisions require a non-empty reason and produce an immutable `AuditLogEntries` record.
- **SC-002**: 0 **Suppliers** can view another Supplier's Merchant credit lines or credit increase requests once tenant scoping is enforced.
- **SC-003**: 100% of Merchant Credit and Supplier Underwriting screens render with zero unintended horizontal overflow and `>= 44×44 px` touch targets on `360–430 px` viewports.

---

## Out of Scope

- Wholesale order placement and cutoffs — owned by `008-wholesale-orders`.
- Cash custody and CoD collection — owned by `011-cash-custody`.
- Outbound beneficiary payouts — owned by `013-payouts-beneficiaries`.
- Double-entry general ledger — owned by `015-finance-ledger-tax`.
- Native Android/iOS apps — **Web PWA only** per Constitution v2.2.0.

---

## Assumptions

- **Upstream Alignment Notes *(Non-Normative Review Context)***: Current codebase inspection identified critical bugs and gaps to resolve during `/speckit-clarify`, `/speckit-plan`, and implementation:
  1. **Tenant isolation leak**: `GET /v1/credit/profiles` queries `SELECT ... FROM credit_lines` with **no `supplier_id` filter**, exposing all Merchants' credit lines across Suppliers.
  2. **State inconsistency on review**: `POST /v1/credit-increase-requests/:id/review` does not prevent re-reviewing already-decided requests, does not validate `approvedLimitInr > 0`, does not update `credit_lines.credit_limit`/`available_balance`, and never syncs the updated request document to Firestore (only `AuditLogEntries`).
  3. **Severe UI↔Backend mismatches**:
     - `MerchantPages.tsx` sends `{ merchantId }` to `POST /v1/credit/score` while backend requires `{ userId }` (`400`).
     - `SupplierPages.tsx` calls `PATCH /v1/credit-increase-requests/:id` with lowercase `{ decision: "approve"|"reject", approvedAmount }`, while backend exposes `POST /v1/credit-increase-requests/:id/review` requiring uppercase `{ decision: "APPROVE"|"REJECT", reason, approvedLimitInr }`.
     - `SupplierPages.tsx` reads snake_case (`merchant_id`, `current_limit`, `requested_limit`, `credit_limit`, `utilized_credit`, `available_balance`) while backend returns camelCase.
  4. **Unimplemented endpoints & missing integration**: Statement, limit update, 2-phase holds, repayments, create-increase-request, relief, terms accept, and lockdown endpoints are unimplemented. `orders-service` sets `credit_debited` on wholesale orders without calling `credit-service`.
  5. **Hardcoded UI/backend defaults & persistence**: Backend hardcodes `score: 780` / `limit: 50000.0`, skips auth & outbox on `/v1/credit/score`, and ignores `Idempotency-Key`; UI hardcodes fallback credit tiles (`₹75k`/`₹28.4k`/`785` and `₹46.6k`/`₹75k`) and `supplierId: "sup_ongole_01"`. `CreditLines` is absent from `firestore.rules` (only `CreditProfiles` exists). `credit-service` persists to SQLite WAL + outbox rather than direct Cloud Firestore.
