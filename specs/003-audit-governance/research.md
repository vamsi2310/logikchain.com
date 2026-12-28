# Research: Audit Trail & Governance (`003-audit-governance`)

## Decision 1: Canonical Collection Name `AuditLogEntries` (Eliminate `AuditLogs` Drift)
- **Decision**: Standardize strictly on **`AuditLogEntries`** across `governance-service`, `firebase-bridge`, `firestore.rules`, `app/src/data/collections.ts`, and all domain writers. Fix `firebase-bridge/src/index.ts:50` and `governance-service` health/queries currently referencing `"AuditLogs"`.
- **Rationale**: 9 Rust services, `firestore.rules`, gateway health, and frontend already use `AuditLogEntries`; `"AuditLogs"` caused silent data loss in inbound listeners/reconciliation.
- **Alternatives considered**: Renaming everything to `"AuditLogs"` or singular `"AuditLogEntry"` (rejected — far larger churn).

## Decision 2: Lean v1 Scope (Defer Live PSP/NPCI SFTP & Redis AML)
- **Decision**: Implement foundational governance cleanly on Cloud Firestore + deterministic Rust rules: append-only `AuditLogEntries` + secret redaction, end-to-end `X-Correlation-Id`, versioned `PlatformPolicies`/`PolicyConsents`, Firestore-backed 24h (T+1) dispute SLA with 18h escalation alert, basic VPA regex/PSP-handle/blacklist validation, and rule-based AML alerts (`ALLOW | REVIEW | REJECT_AND_FREEZE`). **Defer** live PSP penny-drop gateway integrations, Redis velocity clustering, and automated SFTP NPCI XML filing to a future compliance milestone.
- **Rationale**: User decision "keep 03 lean" (Q1 = Option B).
- **Alternatives considered**: Full `EPIC-11` external regulatory integrations in v1 (rejected — high cost/complexity with zero live code today).

## Decision 3: Mutations + Privileged Financial Actions Only; Support-Only Reads
- **Decision**: Audit every backend mutation and privileged financial action (including `cash-service`, `payments-service`, `finance-service`). Skip general read auditing in lean v1 to avoid Firestore write amplification. Restrict direct `AuditLogEntries` reads strictly to **Support** (`isSupport()`), returning a limited subject-facing subset only via authenticated backend API if needed.
- **Rationale**: User decision "keep 03 lean" (Q2 = Option C).
- **Alternatives considered**: Auditing all sensitive reads + Supplier-scoped direct Firestore reads (rejected — write amplification & cross-tenant redaction risk).

## Decision 4: Policy Re-Consent Gates Mutating Commercial Actions Only
- **Decision**: Allow users to sign in and browse read-only screens even when a newly published mandatory policy version is unaccepted; block **mutating commercial actions** (retail checkout, wholesale order placement, payout initiation) until the user accepts the active version via clickwrap (`POST /v1/governance/consents/accept`).
- **Rationale**: User decision "keep 03 lean" (Q3 = Option B); avoids locking rural users out of viewing order statuses or Pickup OTPs during policy updates.
- **Alternatives considered**: Blocking session bootstrap app-wide (rejected — harms field usability).

## Decision 5: Direct Firestore Append-Only Persistence (No SQLite `audit_logs`)
- **Decision**: Remove SQLite `audit_logs` (and its `ON CONFLICT DO UPDATE` / `DELETE` paths) from `governance-service`. Read and append `AuditLogEntries` directly in Cloud Firestore via `firebase-bridge` with unconditional `allow write: if false` in `firestore.rules` and zero update/delete API endpoints. Strip secrets (`phoneNumber`, full `vpa`, `accountNumber`, `panNumber`, OTPs, passwords, tokens) before persistence.
- **Rationale**: Directly resolves Constitution v2.2.0 Principles IV (immutability) & V (no interim SQLite).
