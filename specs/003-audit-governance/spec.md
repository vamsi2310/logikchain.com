# Feature Specification: Audit Trail & Governance

**Feature Directory**: `003-audit-governance`
**Created**: 2026-12-28
**Last Refreshed**: 2026-12-30
**Status**: Draft — Clarified (Ready for Plan)
**Layer**: Layer 1 — Foundation
**Constitution Baseline**: v2.2.0 (Web PWA Only, Mobile-Centric, Direct Firebase Persistence)

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, retention classes, or governance rules.

## Ownership & Boundaries

- **Owns**: Immutable append-only audit log (`AuditLogEntries`, canonical collection name), actor/reason/correlation schema, PII/secret redaction policy, data retention classes & legal holds, versioned policy consent records (`PlatformPolicies`, `PolicyConsents`), dispute SLA tracking & regulatory escalation (`Disputes`), VPA syntax/blacklist validation (`VpaBlacklist`, `VerifiedVPAs`), and AML velocity checks (`AmlEvents`)
- **Backend Service**: `governance-service` (`:4011`)
- **Affected Portals**: Support / Compliance (read-only audit viewer, dispute SLA, AML alerts), all portals (policy consent acceptance), all mutating backend services (append-only audit write)
- **Dependencies**: `001-identity-access` (verified caller identity, live role/status, AML account-freeze target)
- **Migrates From / Legacy Context**: Audit/governance/AML/VPA/consent/dispute parts of `specs/_archive/002-support-agent-portal`, `_archive/work-management/EPIC-11-PLATFORM-GOVERNANCE.md`, `_archive/constitution/Logikchain_Financial_Controls.md` & `Logikchain_Data_Structures.md`

---

## Clarifications

### Resolved — Session 2026-12-28 (Lean Foundation Baseline)

- **Q1 (v1 Regulatory / AML Scope)** → **Option B**: Lean v1 foundational scope — immutable `AuditLogEntries`, correlation propagation, redaction, versioned policy consent records, basic VPA syntax/PSP-handle/blacklist validation, and Firestore-backed 24h (T+1) dispute SLA tracking; **defer** live PSP penny-drop/NPCI SFTP filing and distributed Redis-speed AML velocity scoring to a later compliance milestone.
- **Q2 (Sensitive Read Auditing & Supplier Visibility)** → **Option C (lean, Support-only reads)**: Audit all mutations and privileged financial actions (skip general read auditing to avoid Firestore write amplification); restrict `AuditLogEntries` read access strictly to **Support** (with a limited subject-facing view via API only).
- **Q3 (Policy Re-Consent Gate Timing)** → **Option B**: Missing consent for a newly published mandatory policy version blocks **mutating commercial actions** (checkout, wholesale order, payout) rather than blocking read-only session bootstrap app-wide.

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Immutable Append-Only Audit Trail & Correlation (Priority: P1)

As a platform operator, auditor, or regulator, I want every mutating backend action across all domain services (and Support proxy actions) to write an immutable, append-only `AuditLogEntries` record with verified server-derived actor identity, `onBehalfOfId`, before/after values (with secrets scrubbed), reason, and correlation ID, so financial and operational changes are permanently traceable and tamper-proof.

**Why this priority**: Immutability and server-authoritative traceability are non-negotiable financial and security controls (Constitution v2.2.0 Principle IV).

**Independent Test**: Trigger mutations across foundation/domain services (user approval, config edit, payout/cash/payment events), verify each creates an `AuditLogEntries` document sharing the request's `correlationId` with verified server-side actor identity (attempting to spoof `actorUid` in request body is ignored), verify secrets/PAN/full VPA/OTP values are redacted, and verify every update or delete attempt fails for all principals including Support.

**Acceptance Scenarios**:

1. **Given** any authorized mutation executing on a backend service, **When** it succeeds, **Then** an immutable `AuditLogEntries` record is persisted capturing `auditId`, `category`, `action`, verified `actorId`/`actorRole`/`actorKind`, optional `onBehalfOfId`, `targetCollection`, `targetId`/`subjectId`, optional `supplierId`, `correlationId`, scrubbed `before`/`after` snapshots, `reason`/`reasonCode`, `source`, and timestamps (`occurredAt`, `recordedAt`).
2. **Given** a caller attempting to pass spoofed `actorUid`, `actorId`, `actorRole`, or `correlationId` in a request payload to the audit endpoint, **When** processed, **Then** identity is derived strictly from the verified server session (client-supplied actor overrides are ignored or rejected).
3. **Given** a Support agent acting inside a Supplier proxy context (`001-identity-access`), **When** an action executes, **Then** the audit entry records both the Support operator's UID and the target `supplierId` as `onBehalfOfId`.
4. **Given** any client or server attempt to modify or delete an existing `AuditLogEntries` record—even by a Support or admin principal—**When** attempted, **Then** the operation is unconditionally denied.
5. **Given** a mutation payload containing sensitive fields (raw phone in `UserPii`, full VPA, full bank account number, full PAN, OTP codes, tokens, or secrets), **When** serialized into an audit entry, **Then** those values are masked/redacted prior to persistence.

---

### User Story 2 - Support & Compliance Audit Viewer (Priority: P1)

As an authorized **Support** or compliance agent, I want an online-only, mobile-friendly audit log viewer with filters (actor, subject, action, collection, correlation ID, date range) showing clean, consistent fields so I can investigate incidents, disputes, and financial anomalies quickly.

**Why this priority**: An immutable audit log delivers operational value only when Support can reliably search and correlate events during incident response.

**Independent Test**: Open the Support Audit screen on `360–430 px` and desktop viewports, verify records display non-empty actor, action, target, reason, timestamp, and correlation ID (no undefined fields), filter by correlation ID or target entity, and verify non-Support roles cannot view platform-wide audit entries.

**Acceptance Scenarios**:

1. **Given** an authenticated **Support** agent opening the Audit Viewer (strictly online-only), **When** records load from Cloud Firestore, **Then** each stacked card/row displays action, actor UID & role (plus `onBehalfOfId` when proxied), target collection/ID, reason, correlation ID, and formatted timestamp.
2. **Given** a Support agent filtering by correlation ID, actor, subject ID, action, or date range, **When** applied, **Then** matching entries return ordered newest first with expandable before/after diffs (redacted for secrets).
3. **Given** an unauthenticated or unauthorized user attempting to list platform-wide audit logs, **When** requested, **Then** access is denied (`403`).

---

### User Story 3 - Versioned Policy Consent & Acceptance Gates (Priority: P1)

As a **Buyer**, **Merchant**, **Driver**, or **Supplier**, I want to review and accept the current role-specific platform terms/policy version, with my clickwrap acceptance permanently logged (policy version, hash, timestamp, role, client metadata), so both users and the platform have verifiable legal consent.

**Why this priority**: Regulatory compliance and commercial terms require provable, versioned acceptance per role whenever policies change.

**Independent Test**: Fetch the active policy for a role, verify consent status reflects `unaccepted` for a new version, submit acceptance (confirm immutable `PolicyConsent` + `AuditLogEntries` written), verify the gate clears, then bump the active policy version and confirm re-consent is required according to Q3.

**Acceptance Scenarios**:

1. **Given** an active role-specific policy version (`PlatformPolicies`), **When** a signed-in user checks their consent status, **Then** the system accurately reports whether the latest required version has been accepted and returns the policy document summary/version hash.
2. **Given** a user accepting the active policy version via clickwrap, **When** submitted, **Then** a `PolicyConsents` record is stored capturing `userId`, `role`, `policyId`, `policyVersion`, `policyVersionHash`, `consentedAt`, and sanitized client/request metadata, plus an `AuditLogEntries` event.
3. **Given** a published new mandatory policy version, **When** a user with only an older acceptance returns, **Then** they are prompted to re-consent before continuing *(scope per Q3)*.

---

### User Story 4 - Dispute SLA Tracking, Escalation Alerts & Regulatory Reporting (Priority: P2)

As a **Support** compliance agent, I want every eligible order/payment/delivery dispute tracked against a strict **24-hour (T+1) SLA countdown** with an **18-hour urgent escalation alert**, resolution recording, and downloadable/scheduled regulatory compliance summary reports, so disputes never silently breach statutory resolution windows.

**Why this priority**: Delayed dispute resolution creates financial risk, customer churn, and regulatory non-compliance.

**Independent Test**: Register a dispute SLA record linked to an originating domain dispute (`008`/`009`/`011`), verify the 24-hour deadline and remaining time display accurately, simulate reaching 18 hours unresolved to verify escalation alert triggers (via `004-notifications`), resolve with a mandatory note (writing an audit entry), and generate a compliance report summary.

**Acceptance Scenarios**:

1. **Given** a dispute raised in a domain workflow (`008-wholesale-orders`, `009-retail-orders`, `011-cash-custody`, or `010-payments-refunds`), **When** registered for SLA tracking, **Then** `governance-service` opens a `DisputeSlaRecord` with a **24-hour (T+1)** resolution deadline (without duplicating domain dispute ownership or exposing wholesale disputes to Drivers).
2. **Given** an open dispute reaching **18 hours** unresolved, **When** the SLA check runs, **Then** it is marked escalated and Support receives an urgent escalation alert (`004-notifications`).
3. **Given** a Support agent resolving an open dispute SLA record with a mandatory resolution note, **When** confirmed, **Then** status transitions to `resolved`, resolver/timestamp/resolution note are recorded, and an immutable `AuditLogEntries` record is written.
4. **Given** an authorized Support agent requesting a regulatory summary report for a period (e.g., daily NPCI T+1 format), **When** generated, **Then** it returns structured totals of open, escalated, resolved, and SLA-breached disputes with export metadata (and logs an audit entry).

---

### User Story 5 - VPA Syntax & Blacklist Validation (Priority: P2)

As a payment or payout service (and Support compliance agent), I want to validate UPI Virtual Payment Addresses (VPAs) for syntax, authorized PSP handles, and platform blacklist matches before a beneficiary is accepted (`013-payouts-beneficiaries`), without storing raw bank/VPA secrets inside `003-audit-governance`.

**Why this priority**: Early VPA syntax and fraud-blacklist checks stop misdirected payouts and known fraudulent accounts before money leaves the platform.

**Independent Test**: Submit a malformed VPA (rejected), a blacklisted VPA (rejected with fraud reason + audit entry), an unauthorized PSP handle (rejected), and a valid VPA (accepted returning normalized handle + verification status).

**Acceptance Scenarios**:

1. **Given** a VPA submitted for validation (from `013-payouts-beneficiaries`, `010-payments-refunds`, or Support compliance tool), **When** checked, **Then** the system validates VPA syntax, checks against allowed PSP handles, and screens against the platform blacklist (`VpaBlacklist`).
2. **Given** a VPA matching the blacklist or invalid format, **When** checked, **Then** validation returns a structured rejection reason and writes an audit entry containing only a masked VPA/hash (never exposing full unmasked VPA in general audit logs).
3. **Given** a valid VPA passing syntax/blacklist checks, **When** approved by the verification adapter *(scope per Q1)*, **Then** it records verification outcome metadata for `013-payouts-beneficiaries` without duplicating secret storage.

---

### User Story 6 - AML Velocity Monitoring & Automated Risk Escalation (Priority: P2)

As a compliance operator, I want high-risk transaction velocity patterns (such as rapid repeated transactions, oversized rural single tickets, or suspicious rapid geo/device switching) flagged as `AmlEvents`, with critical risk scores escalating to **Support** and optionally requesting account freeze through `001-identity-access`.

**Why this priority**: Automated anomaly checks deter fraud and money laundering before losses compound.

**Independent Test**: Trigger velocity check scenarios below threshold (`ALLOW`), medium risk (`REVIEW` alert created in `AmlEvents`), and critical risk (`>= 80`, `REJECT_AND_FREEZE` alert + freeze request to `001-identity-access` + immutable audit entry).

**Acceptance Scenarios**:

1. **Given** a transaction submitted for AML screening, **When** velocity rules are evaluated (e.g., `> 5` transactions within 10 minutes, single transaction exceeding configured high-value rural threshold such as `₹1,00,000`, or anomalous geo/device jump), **Then** the system returns a deterministic risk score and decision (`ALLOW | REVIEW | REJECT_AND_FREEZE`).
2. **Given** a score triggering `REVIEW` or `REJECT_AND_FREEZE`, **When** recorded, **Then** an `AmlEvent` is saved to Cloud Firestore, Support is alerted (`004-notifications`), and for `REJECT_AND_FREEZE` a suspension request is issued to `001-identity-access` with a correlation ID.
3. **Given** an authorized Support agent opening AML Alerts, **When** they inspect an event, **Then** they see triggered rule codes, masked actor/target metadata, risk score, status, and resolution history.

---

### Edge Cases

- **Collection Name Unification**: A single canonical Firestore collection name (`AuditLogEntries`) MUST be used everywhere (service, bridge listeners, rules, frontend, docs) — eliminate drift with `AuditLogs` or singular `AuditLogEntry` prose references.
- **No Mutable Reconcile/Delete on Audit Logs**: Sync or reconciliation processes MUST NEVER overwrite or delete existing `AuditLogEntries` documents.
- **Retention Classes & Legal Holds**: Statutory records follow financial-year-anchored retention classes (`statutory_financial`, `statutory_tax`, `payment_evidence`, `operational_audit`: 8 years; `support_correspondence`: 5 years; `beneficiary_secret`: 24 months post-relationship, destroyed in `013`). Placing a **legal hold** linked to an open dispute or assessment suspends expiry; placing/lifting a hold is itself audited.
- **Driver Dispute Privacy**: Wholesale delivery-submission disputes tracked for SLA MUST NEVER appear in Driver notifications, Driver APIs, or Driver-visible audit views.
- **Missing Correlation ID**: If a request enters the gateway without `X-Correlation-Id`, the gateway MUST mint one and propagate it downstream so all resulting domain mutations and audit logs share one trace ID.
- **Non-Atomic Client Audit Writes Prohibited**: Client portals MUST NOT be relied upon to submit authoritative audit log entries via best-effort `try/catch` calls; backend services MUST write audit entries authoritatively alongside the state change.
- **Offline Behavior**: All governance, audit viewer, policy acceptance, dispute SLA resolution, VPA check, and AML screens MUST require live connectivity for mutations (zero background mutation outbox).

---

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 (Canonical Append-Only Audit Store)**: System MUST use a single canonical collection name (`AuditLogEntries`) across all services, listeners, security rules, and UIs. `AuditLogEntries` MUST be strictly append-only—no update or delete permitted for any principal (client or server, including Support).
- **FR-002 (Standard Audit Entry Schema & Server-Derived Actor)**: Every audit entry MUST include `auditId`, `category`, `action`, verified server-side `actorId`/`actorRole`/`actorKind`, optional `onBehalfOfId`, `targetCollection`, `targetId`/`subjectId`, optional `supplierId`, `correlationId`, redacted `before`/`after` snapshots, `reason`/`reasonCode`, `source`, `occurredAt`, and `recordedAt`. Server handlers MUST ignore client-spoofed actor identity fields.
- **FR-003 (Mandatory Redaction & Secret Scrubbing)**: Before writing any `AuditLogEntries` record, sensitive secrets and PII (raw phone numbers, full VPAs, full bank account numbers, full PAN, OTP codes, passwords, auth tokens) MUST be masked or redacted.
- **FR-004 (Audit Coverage, Authorization & Visibility)**: All mutating backend services—including `cash-service`, `payments-service`, and `finance-service`—and privileged financial actions MUST emit `AuditLogEntries` atomically with state changes (general read auditing is deferred to avoid Firestore write amplification). Audit list/write endpoints MUST enforce server-side authentication and authorization (Support-only for platform-wide audit reads; limited subject-facing view via API only; unauthenticated access rejected).
- **FR-005 (End-to-End Correlation Propagation)**: Client requests and gateway middleware MUST propagate a single `X-Correlation-Id` (auto-generated when absent) across all downstream service calls, outbound notifications, and `AuditLogEntries` writes.
- **FR-006 (Versioned Policy Consent Engine)**: System MUST store versioned role-specific `PlatformPolicies` and append-only `PolicyConsents` records (`userId`, `role`, `policyId`, `policyVersion`, `policyVersionHash`, `consentedAt`, sanitized client metadata) and emit an audit entry on acceptance. Missing consent for a newly published mandatory policy version MUST block **mutating commercial actions** (checkout, wholesale order, payout) while allowing read-only session bootstrap.
- **FR-007 (Dispute SLA Tracking & Escalation)**: System MUST track eligible disputes with a **24-hour (T+1) SLA countdown**, trigger urgent **18-hour escalation alerts** (`004-notifications`), record Support resolutions with mandatory notes + audit entries, and support generating structured regulatory compliance summary reports. Wholesale dispute records MUST remain strictly hidden from **Drivers**.
- **FR-008 (Retention Classes & Legal Holds)**: System MUST codify financial-year-anchored retention policies and support placing/lifting audited legal holds that suspend automated expiry/redaction for linked records.
- **FR-009 (VPA Validation & Lightweight AML Screening — Lean v1)**: System MUST expose basic VPA syntax, authorized PSP-handle, and platform blacklist validation (returning masked identifiers only, never storing secret bank/VPA payloads) and deterministic rule-based AML alert screening (`ALLOW | REVIEW | REJECT_AND_FREEZE` with Support alerts and `001-identity-access` freeze escalation for critical scores). Live external PSP verification adapters, Redis-backed distributed velocity engines, and automated NPCI SFTP filing are deferred beyond lean v1.
- **FR-010 (Direct Firebase Persistence & Support Online-Only)**: Per Constitution v2.2.0 Principle V, Cloud Firestore MUST be the sole system of record for `AuditLogEntries`, `Disputes` SLA records, `PlatformPolicies`, `PolicyConsents`, `VpaBlacklist`, `VerifiedVPAs`, and `AmlEvents`—with **zero interim local SQLite tables** in `governance-service`. All Support governance actions MUST be strictly online-only with zero background mutation outbox.
- **FR-011 (Operational Health Summary)**: System MUST provide an authenticated Support operational health endpoint reporting service connectivity and sync health across platform services (or delegate clearly if owned by `018-runtime-infra-security`).
- **FR-012 (Audit & Governance Security Rules)**: Firestore security rules MUST explicitly protect `Disputes`, `PlatformPolicies`, `PolicyConsents`, `VerifiedVPAs`, `VpaBlacklist`, and `AmlEvents` (default deny for unauthorized clients; `allow write: if false` on `AuditLogEntries` and `PolicyConsents`).
- **FR-013 (Mobile-Centric UI, Web PWA Scope & Canonical Terminology)**: Audit viewer, policy consent modals, dispute SLA queues, VPA check forms, and AML alerts MUST be mobile-first (`360–430 px` baseline, `>= 44×44 px` touch targets, stacked cards, zero horizontal overflow) for the **Web PWA only**.

### Key Entities

- **AuditLogEntry** (`AuditLogEntries`): Append-only record capturing `auditId`, `category`, `action`, `actorId`, `actorRole`, `actorKind`, `onBehalfOfId?`, `targetCollection`, `targetId`/`subjectId`, `supplierId?`, `correlationId`, redacted `before?`/`after?`, `amount?`/`currency?`, `reasonCode?`/`reason?`, `source`, `occurredAt`, `recordedAt`.
- **DisputeSlaRecord** (`Disputes`): SLA tracking wrapper linked to domain dispute ID/source (`008`/`009`/`010`/`011`), `openedAt`, `slaDeadlineAt` (+24h), `escalatedAt` (+18h), `status` (`open | escalated | resolved | breached`), `resolvedBy`, `resolutionNote`, `resolvedAt`.
- **PlatformPolicy** (`PlatformPolicies`): Versioned legal terms per role (`policyId`, `role`, `version`, `contentHash`, `effectiveAt`, `active`, `mandatory`).
- **PolicyConsent** (`PolicyConsents`): Immutable user clickwrap acceptance (`consentId`, `userId`, `role`, `policyId`, `policyVersion`, `policyVersionHash`, `consentedAt`, `clientPlatform`).
- **VpaBlacklistEntry / VerifiedVpaMeta** (`VpaBlacklist`, `VerifiedVPAs`): Masked/hashed fraud blacklist entry and non-secret PSP validation outcome metadata (`vpaHash`, `maskedVpa`, `pspHandle`, `status`, `verifiedAt`).
- **AmlEvent** (`AmlEvents`): Anomaly record capturing `eventId`, `userId`, `ruleCodes`, `riskScore`, `decision` (`ALLOW | REVIEW | REJECT_AND_FREEZE`), `correlationId`, `status` (`open | reviewed | dismissed | frozen`), and timestamps.
- **RetentionPolicy & LegalHold**: Financial-year-anchored retention definitions and audited hold flags suspending expiry/redaction.

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of mutating backend operations across all domain services (including `cash`, `payments`, and `finance`) produce an immutable `AuditLogEntries` record sharing the request's `correlationId`.
- **SC-002**: 0% of update or delete operations against `AuditLogEntries` succeed from any principal (client or server, including Support).
- **SC-003**: 0 unmasked secrets (OTP codes, full PAN, full bank account numbers, full VPA strings, passwords) appear in any `AuditLogEntries` record.
- **SC-004**: 100% of open disputes unresolved at 18 hours trigger an escalation alert before breaching the 24-hour T+1 SLA deadline.
- **SC-005**: 100% of Support audit, dispute SLA, AML, and consent screens operate strictly online against Cloud Firestore with zero interim local SQLite tables.
- **SC-006**: 100% of governance and audit UI screens render accurately (zero `undefined` actor/timestamp fields), with zero unintended horizontal overflow and `>= 44×44 px` touch targets on `360–430 px` viewports.

---

## Out of Scope

- Originating **wholesale delivery disputes** (`008-wholesale-orders`), **retail returns** (`009-retail-orders`), and **cash discrepancy workflows** (`011-cash-custody`) — `003` tracks SLA/escalation/audit only.
- **Beneficiary secret storage (KMS encryption), penny-drop verification, cooling periods, dual-approval payout SoD, and 24-month secret destruction execution** — owned by `013-payouts-beneficiaries` (governed by `003` retention policy metadata).
- **Account status mutations (freezing/suspending users)** — owned by `001-identity-access` (`003` issues freeze requests only).
- **Native Android/iOS apps** — **Web PWA only** per Constitution v2.2.0.

---

## Assumptions

- **Collection Name Resolution**: `AuditLogEntries` (plural) is used as canonical to align `firestore.rules`, frontend collections, gateway health, and 9 Rust services' outbox writers. Constitution prose mentioning singular `AuditLogEntry` should be harmonized in a future patch.
- **Upstream Alignment Notes *(Non-Normative Review Context)***: Current codebase inspection identified major gaps to resolve during `/speckit-plan` & implementation:
  1. `governance-service` and `firebase-bridge` inbound listener read/watch `"AuditLogs"` while all writers write `"AuditLogEntries"` (silently missing all records).
  2. `governance-service` currently stores `audit_logs` in local SQLite WAL with `ON CONFLICT DO UPDATE` and `DELETE` during reconcile/inbound sync (violating Principle IV immutability and Principle V direct Firestore).
  3. `GET/POST /v1/governance/audit-logs` lack handler-level auth checks and trust spoofable request-body actor fields.
  4. `cash-service`, `payments-service`, and `finance-service` emit zero `AuditLogEntries` today.
  5. 7 of 10 frontend governance client calls (`registerVpa`, `runAmlCheck`, `createDispute`, `resolveDispute`, `generateNpciReport`, `getConsentStatus`, `acceptConsent`) and `GET /v1/ops/health` return 404 (not implemented on backend).
  6. `SupportAuditPage` renders `log.actor_id` / `log.created_at` (snake_case) while API/Firestore return `actorId`/`actorUid` and `createdAt` (camelCase).
  7. `Disputes`, `VerifiedVPAs`, `AmlEvents`, `PlatformPolicies`, `PolicyConsents` lack Firestore security rules (default deny).
  8. `SupportUsersPage` currently fires best-effort client-side `POST /v1/governance/audit-logs` calls; `app/src/api/client.ts` does not mint `X-Correlation-Id`.
  9. Additional verified drift (2026-12-30): `governance-service` uses `CorsLayer::permissive()`, deploys with `--max-instances=10` despite SQLite WAL storage, deletes local `audit_logs` rows missing from `"AuditLogs"` on reconcile and on inbound `removed` events, and hardcodes `vpas: [], amlEvents: []` in `handle_list_audit_logs`.
