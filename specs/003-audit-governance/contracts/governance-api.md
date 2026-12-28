# API Contract: Audit Trail & Governance (`003-audit-governance`)

All endpoints route through `/v1/**` with Web App Check and propagated `X-Correlation-Id`. Server handlers strictly derive caller identity from verified gateway headers (ignoring any spoofed `actorUid`/`actorId`/`actorRole` in request bodies).

## Audit Log Endpoints

| Method | Path | Caller | Purpose & Rules |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/governance/audit-logs` | **Support only** | Filterable paginated query over `AuditLogEntries` (`actorId`, `subjectId`, `targetId`, `action`, `correlationId`, `from`, `to`). Returns canonical camelCase fields. |
| `POST` | `/internal/governance/audit-logs` | Internal services only | Append-only write into `AuditLogEntries` with automatic secret/PII redaction. Public/client-supplied actor overrides rejected. *(Legacy `POST /v1/governance/audit-logs` restricted to internal/Support-only notes with server-derived actor.)* |

## Policy Consent Endpoints

| Method | Path | Caller | Purpose & Rules |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/governance/policies/active` | Authenticated | Return active role-specific `PlatformPolicies` metadata & hash |
| `GET` | `/v1/governance/consents/:uid` | Self or Support | Check whether user accepted latest mandatory policy version (used by UI + commercial mutation gates) |
| `POST` | `/v1/governance/consents/accept` | Authenticated (self) | Record immutable `PolicyConsent` (`userId` derived from auth token) + `AuditLogEntries` |

## Dispute SLA & Reporting Endpoints

| Method | Path | Caller | Purpose & Rules |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/governance/disputes` | **Support only** | List SLA records with remaining time to 24h deadline & escalation status (never exposed to `vehicle` role) |
| `POST` | `/v1/governance/disputes` | Authenticated / internal service | Open 24h T+1 `DisputeSlaRecord` linked to originating domain dispute (`008`/`009`/`010`/`011`) |
| `POST` | `/v1/governance/disputes/:id/resolve` | **Support only** | Resolve with mandatory `resolutionNote`; atomic `AuditLogEntries` |
| `POST` | `/v1/governance/reporting/npci` | **Support only** | Generate structured T+1 compliance summary JSON (`open`, `escalated`, `resolved`, `breached`); audited *(automated SFTP XML filing deferred beyond lean v1)* |

## Lean VPA Validation & AML Screening Endpoints

| Method | Path | Caller | Purpose & Rules |
| :--- | :--- | :--- | :--- |
| `POST` | `/v1/governance/vpa/register` | Internal (`013`) or Support | Validate VPA syntax, allowed PSP handle, and `VpaBlacklist`; stores masked/hashed outcome only *(live PSP penny-drop deferred)* |
| `GET` | `/v1/governance/vpa/:vpaHash/verify` | Internal (`013`) or Support | Return stored validation status (never plaintext VPA) |
| `POST` | `/v1/governance/aml/check` | Internal services or Support | Deterministic rule-based velocity/ticket screening returning `ALLOW \| REVIEW \| REJECT_AND_FREEZE`; logs `AmlEvent`, alerts Support (`004`), requests suspension (`001`) if score `>= 80` |
| `GET` | `/v1/governance/aml/alerts` | **Support only** | List `AmlEvents` for review |

## Operational Health
- `GET /v1/ops/health` — **Support only**; returns live connectivity/sync summary across core services.
