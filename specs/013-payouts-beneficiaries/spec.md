# Feature Specification: Beneficiaries, Payouts & Dual-Approval SoD

**Feature Directory**: `013-payouts-beneficiaries`
**Created**: 2026-12-28
**Last Refreshed**: 2026-12-30
**Status**: Draft — Reverse-Engineered Baseline (Ready for Clarify)
**Layer**: Layer 3 — Money & Commercial
**Constitution Baseline**: v2.2.0 (Web PWA Only, Mobile-Centric, Direct Firebase Persistence)

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: Payout beneficiary accounts (`BeneficiaryAccounts`), 24-hour cooling period, Support beneficiary verification/blocking, payout requests (`PayoutRequests`), dual-approval Segregation of Duties (SoD) ceiling, batch payouts (`Payouts`), and declared target entities (`PayoutTransactions`, `PayoutStatusEvents`, `DriverEarnings`)
- **Backend Service**: `payouts-service` (`:4006`)
- **Affected Portals**: Supplier (beneficiaries, payout requests, batch payout trigger), Driver (`vehicle` — earnings & beneficiary/payout UI), Support (financial queue, beneficiary verify/block, payout review — API-ready, UI pending)
- **Dependencies**: `001-identity-access` (live role/status & Supplier proxy blocks), `003-audit-governance` (append-only `AuditLogEntries` & VPA blacklist checks), `004-notifications` (beneficiary/payout review alerts), `011-cash-custody` (custody gate — target), `015-finance-ledger-tax` (194C TDS — target)
- **Migrates From / Legacy Context**: Payout/beneficiary parts of `specs/_archive/002-support-agent-portal`, `003-supplier-portal`, `004-driver-portal`, `_archive/work-management/EPIC-06-PAYOUTS-BENEFICIARIES.md`

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Beneficiary Registration, 24-Hour Cooling & Support Verification (Priority: P1 — Implemented Core)

As an approved **Supplier**, I want to register a `BANK` or `UPI` beneficiary account (starting in `PENDING` with a mandatory **24-hour cooling period**); and as an authorized **Support** agent, I want to verify (`VERIFIED`) or block (`BLOCKED`) that beneficiary with a mandatory reason and immutable audit entry before any payout can be requested.

**Why this priority**: Preventing immediate payouts to newly added or unverified accounts is a core anti-fraud and account-takeover defense.

**Independent Test**: Add a `BANK` or `UPI` beneficiary as Supplier (confirm `verificationStatus: "PENDING"`, `coolingUntil = now + 24h`, and `ADD_BENEFICIARY` audit entry). Attempt to request a payout immediately (blocked `403 BENEFICIARY_NOT_VERIFIED`). As Support, verify with `BENEFICIARY_VERIFY` and mandatory reason (audit entry written). Attempt payout before 24h elapses (blocked `403 COOLING_PERIOD_ACTIVE`).

**Acceptance Scenarios**:

1. **Given** an approved **Supplier** adding a beneficiary with `type` (`BANK` or `UPI`) and `accountHolderName`, **When** saved, **Then** it starts as `PENDING` with `coolingUntil` set **24 hours** ahead and emits an `ADD_BENEFICIARY` audit entry.
2. **Given** an authorized **Support** agent reviewing a beneficiary, **When** they submit `BENEFICIARY_VERIFY` or `BENEFICIARY_BLOCK` with a mandatory reason, **Then** `verificationStatus` updates to `VERIFIED` or `BLOCKED` and an immutable audit entry is emitted (allowed through the gateway Support financial guardrail).
3. **Given** a **Support** agent acting inside a Supplier proxy context attempting generic beneficiary/payout/banking writes, **When** submitted, **Then** the gateway rejects the request (`403 FINANCIAL_MUTATION_PROXY_BLOCKED`).

---

### User Story 2 - Payout Requests, Segregation of Duties & Dual-Approval Ceiling (Priority: P1 — Implemented Core)

As an approved **Supplier**, I want to submit a payout request against a `VERIFIED`, cooled beneficiary; and as **Support**, I want payouts reviewed under **Segregation of Duties (SoD)** — blocking self-approval, preserving `SETTLED` immutability, and requiring two distinct approvers for amounts above **₹50,000** (`PAYOUT_SINGLE_APPROVAL_CEILING_INR`).

**Why this priority**: Dual approval and SoD directly implement Constitution v2.2.0 Principle IV financial controls.

**Independent Test**: Submit a payout request for a `VERIFIED` beneficiary past its 24h cooling window (`status: "PENDING_APPROVAL"`, audit entry written). Attempt to approve as the requester (blocked `403 SEGREGATION_OF_DUTIES`). Submit a request above ₹50,000: verify first Support approval transitions to `FIRST_APPROVED`, verify the same first approver attempting second approval is blocked (`403 SEGREGATION_OF_DUTIES`), and verify a distinct second approver transitions to `APPROVED`.

**Acceptance Scenarios**:

1. **Given** a **Supplier** submitting a payout request for a `VERIFIED` beneficiary past its 24-hour cooling window, **When** submitted, **Then** a payout request is created as `PENDING_APPROVAL` and emits `SUBMIT_PAYOUT_REQUEST` audit entry.
2. **Given** a **Support** reviewer whose UID matches `requesterUid`, **When** attempting to approve, **Then** approval is rejected (`403 SEGREGATION_OF_DUTIES`).
3. **Given** a payout request exceeding the single-approval ceiling (default **₹50,000**), **When** approved by the first reviewer, **Then** it moves to `FIRST_APPROVED`; **When** approved by a distinct second reviewer, **Then** it moves to `APPROVED`.
4. **Given** a payout request in status `SETTLED`, **When** any review mutation is attempted, **Then** it is rejected (`403 SETTLED_IMMUTABLE`).

---

### User Story 3 - Support Financial Queue & Batch Payout Trigger (Priority: P2 — Partial)

As an authorized **Support** agent, I want to inspect a unified financial queue of `PENDING` beneficiaries and `PENDING_APPROVAL` payout requests (with access audited); and as a payout operator, I want a batch payout endpoint accepting a beneficiary ID and positive amount.

**Why this priority**: Centralizes compliance review and payout execution visibility.

**Independent Test**: Query the Support financial queue as Support (confirm `PENDING` beneficiaries, `PENDING_APPROVAL` requests, and a `READ_FINANCIAL_QUEUE` audit entry). Call batch payout with `beneficiaryId` and positive `amount` and verify a `processed` payout row records.

**Acceptance Scenarios**:

1. **Given** an authorized **Support** agent opening the financial queue API, **When** queried, **Then** all `PENDING` beneficiaries and `PENDING_APPROVAL` payout requests return and a `READ_FINANCIAL_QUEUE` audit entry is emitted.
2. **Given** a valid `beneficiaryId` and positive `amount`, **When** batch payout is triggered, **Then** a payout record inserts with status `processed`.

---

### User Story 4 - Driver Earnings & Payout Webhook Settlement (Priority: P2 — UI-Present / Backend Pending)

As a **Driver**, I want to view my earnings summary, register my personal bank/UPI beneficiary, and request withdrawals; and as the platform, I want HMAC-verified settlement webhooks updating payout status to `SETTLED` with a UTR reference.

**Why this priority**: Drivers rely on self-service earnings and transparent settlement confirmation without manual support tickets.

**Independent Test**: Inspect Driver Earnings (`/earnings`) on a `360–430 px` viewport and confirm UI flows *(note: Driver role access, KMS secret encryption, and settlement webhook handler are pending — see Upstream Alignment Notes)*.

**Acceptance Scenarios**:

1. **Given** an authenticated **Driver** viewing `/earnings`, **When** loaded, **Then** earnings summary tiles, beneficiary form, and payout request form render clearly for mobile use.
2. **Given** a third-party payout settlement webhook, **When** received, **Then** it MUST verify HMAC signature on the raw body and transition the payout once to `SETTLED` with UTR *(pending backend implementation)*.

---

### Edge Cases

- **Gateway Support Financial Proxy Guardrail**: Gateway blocks `support` from mutating `/payouts`, `/payout-requests`, `/beneficiaries`, or `/banking` except explicit `POST` review/verify actions (`:verify-manual`, `/v1/beneficiaries/:id/verify`, `/v1/payouts/:id/review`).
- **Role-Scoped Payout Request Reads**: `support` sees all payout requests, `supplier` sees own `supplierId`, and `vehicle` sees requests matching `requesterUid`/`supplierId`.
- **Single-Approval Ceiling Config**: Configured via `PAYOUT_SINGLE_APPROVAL_CEILING_INR` (default `50,000.0` INR).
- **24-Hour Cooling Window**: Hardcoded `now + 24 hours` on beneficiary creation.

---

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 (Beneficiary Lifecycle & Cooling Window)**: System MUST allow creating `BANK` or `UPI` beneficiaries in `PENDING` status with a mandatory **24-hour cooling period** and an `ADD_BENEFICIARY` audit entry, and allow **Support** to `VERIFIED` or `BLOCKED` transition with a mandatory reason and audit entry.
- **FR-002 (Payout Preconditions)**: Creating a payout request MUST reject unverified beneficiaries (`403 BENEFICIARY_NOT_VERIFIED`) and beneficiaries still inside the 24-hour cooling window (`403 COOLING_PERIOD_ACTIVE`), creating valid requests as `PENDING_APPROVAL` with an audit entry.
- **FR-003 (Segregation of Duties & Dual-Approval Ceiling)**: Reviewing a payout MUST block self-approval (`403 SEGREGATION_OF_DUTIES`), require two **distinct authenticated** reviewers when `amountInr > 50,000` (configurable), and reject mutations to `SETTLED` payouts (`403 SETTLED_IMMUTABLE`).
- **FR-004 (Support Financial Queue & Proxy Guardrail)**: **Support** MUST be able to read the audited financial review queue (`PENDING` beneficiaries + `PENDING_APPROVAL` requests) while remaining blocked (`403`) from generic beneficiary/payout/banking mutations via the gateway guardrail.
- **FR-005 (Batch Payout Guardrails — Target)**: Batch payout execution MUST verify beneficiary status, cooling expiry, caller authorization, idempotency key, cash custody gates (`011`), and TDS deductions (`015`), emitting `AuditLogEntries` and Firestore sync events.
- **FR-006 (Secret Encryption & Retention — Target)**: Bank account numbers, IFSC codes, and full VPAs MUST be encrypted/tokenized (never stored plaintext in general docs or audit logs) and destroyed per `003-audit-governance` retention policy (24 months post-relationship).
- **FR-007 (Mobile-Centric UI & Web PWA Scope)**: Driver earnings, Supplier payout queue, and Support financial review screens MUST be mobile-first (`360–430 px` baseline, `>= 44×44 px` touch targets, zero unintended horizontal overflow) for the **Web PWA only**.

### Key Entities

- **BeneficiaryAccount** (`BeneficiaryAccounts` — backend SQLite currently): `beneficiaryId`, `supplierId`, `type` (`BANK | UPI`), `accountHolderName`, `verificationStatus` (`PENDING | VERIFIED | BLOCKED`), `coolingUntil`, and `createdAt` *(target adds KMS-encrypted secret reference & masked label)*.
- **PayoutRequest** (`PayoutRequests` — backend SQLite currently): `payoutId`, `supplierId`, `requesterUid`, `beneficiaryId`, `amountInr`, `status` (`PENDING_APPROVAL | FIRST_APPROVED | APPROVED | REJECTED | SETTLED`), `firstApproverUid`, `utr`, and `createdAt`.
- **Payout** (`Payouts` — backend SQLite currently): Batch payout record with `id`, `beneficiaryId`, `amount`, `status` (`processed`), `batchId`, and timestamps.
- **PayoutTransaction / PayoutStatusEvent / DriverEarnings** *(declared in rules/UI, pending backend)*: External provider payout execution and Driver earnings ledgers.

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 0 payout requests succeed for unverified beneficiaries or beneficiaries within their 24-hour cooling window.
- **SC-002**: 0 requesters can approve their own payout request, and 0 payouts above ₹50,000 reach `APPROVED` without two distinct authenticated approvers.
- **SC-003**: 0 `SETTLED` payouts can be modified or re-reviewed.
- **SC-004**: 100% of beneficiary, payout request, and review actions produce an immutable `AuditLogEntries` record.
- **SC-005**: 100% of payout/beneficiary UI screens render with zero unintended horizontal overflow and `>= 44×44 px` touch targets on `360–430 px` viewports.

---

## Out of Scope

- VPA syntax/blacklist validation — owned by `003-audit-governance`.
- CoD cash custody limits — owned by `011-cash-custody`.
- TDS 194C/194O deduction calculations & challans — owned by `015-finance-ledger-tax`.
- Native Android/iOS apps — **Web PWA only** per Constitution v2.2.0.

---

## Assumptions

- **Upstream Alignment Notes *(Non-Normative Review Context)***: Current codebase inspection identified critical security defects and gaps to resolve during `/speckit-clarify`, `/speckit-plan`, and implementation:
  1. **Dual-approval SoD bypass bug**: `handle_review_payout` accepts a caller-supplied `secondApproverUid` string in the request body — letting a single Support agent jump directly to `APPROVED` without a second authenticated session. Also it fails to block flipping already `APPROVED`/`REJECTED` requests (only checks `SETTLED`).
  2. **Missing secret storage & batch guardrails**: `beneficiary_accounts` stores no actual bank account, IFSC, VPA, or KMS ciphertext (despite UI claiming KMS encryption); `POST /v1/payouts/batch` lacks auth/role checks in Rust, skips verification/cooling/custody/TDS checks, and emits no outbox or audit entry; no handler ever sets `SETTLED` or `utr`.
  3. **Severe UI↔Backend mismatches**:
     - `DriverEarningsPage` (`vehicle` role) is blocked (`403 SUPPLIER_ROLE_REQUIRED`) from `GET/POST /v1/beneficiaries` and `POST /v1/payout-requests`, sends lowercase `"bank"|"upi"` (backend requires `"BANK"|"UPI"`), omits `accountHolderName`/`beneficiaryId`/`amountInr`, and shows hardcoded `₹4,850` / `6 gigs` tiles.
     - `SupplierFinancePage` & `SupportOpsPage` send `{ hubId, amountInr }` to `/v1/payouts/batch` (backend requires `{ beneficiaryId, amount }`) and call unimplemented `PATCH /v1/payout-requests/:id`.
     - Field casing drifts (`request_id`/`driver_id`/`gross_amount`/`beneficiary_id`/`masked_label` vs camelCase).
  4. **Missing Support UI & webhook handler**: `supportApi.getFinancialQueue`, `verifyBeneficiary`, and `reviewPayout` have **zero UI screens**. Public gateway route `/v1/webhooks/payout-settlement` has no handler in `payouts-service`.
  5. **Constitution IV & V gaps**: Entity mutations (`beneficiary_accounts`, `payout_requests`, `payouts`) never write outbox events to Firestore (only `AuditLogEntries` do); zero `Idempotency-Key` checks; `f64` floats without currency field; SQLite WAL persistence.
