# Data Model: Audit Trail & Governance (`003-audit-governance`)

All collections live directly in **Cloud Firestore** (sole system of record — zero SQLite `audit_logs` table).

## `AuditLogEntries/{auditId}` *(Strictly Append-Only)*
- `auditId: string` *(alias `id` eliminated in new writes)*
- `category: "identity" | "config" | "orders" | "gigs" | "payments" | "cash" | "credit" | "payouts" | "finance" | "notifications" | "governance"`
- `action: string` *(e.g. `SUSPEND_USER`, `UPSERT_VILLAGE`, `TOGGLE_NOTIFICATION_CHANNEL`, `RESOLVE_DISPUTE_SLA`)*
- `actorId: string` *(verified server-side UID or `"system"`)*
- `actorRole: string`, `actorKind: "user" | "support" | "system" | "webhook" | "scheduled_job"`
- `onBehalfOfId?: string` *(target `supplierId` when Support uses `X-Supplier-Context`)*
- `targetCollection: string`, `targetId: string`, `subjectId?: string`, `supplierId?: string`
- `correlationId: string` *(propagated from `X-Correlation-Id`)*
- `before?: object` *(redacted snapshot)*, `after?: object` *(redacted snapshot)*
- `amount?: number` *(minor units, optional)*, `currency?: string`
- `reasonCode?: string`, `reason?: string`
- `source: "app" | "support_console" | "backend_service" | "webhook" | "scheduled_job"`
- `ipHash?: string`, `userAgentHash?: string`
- `occurredAt: Timestamp`, `recordedAt: Timestamp`

**Rules**: `allow read: if isSupport(); allow write: if false;` *(never update or delete from client or server)*.

## `Disputes/{disputeId}` *(SLA Wrapper — Domain Disputes Stay in `008`/`009`/`011`)*
- `disputeId: string`, `sourceDomain: "wholesale" | "retail" | "cash" | "payment"`, `sourceId: string`
- `hideFromDriver: boolean` *(always `true` for wholesale delivery-submission disputes)*
- `status: "open" | "escalated" | "resolved" | "breached"`
- `openedAt: Timestamp`, `slaDeadlineAt: Timestamp` *(`openedAt + 24h`)*
- `escalatedAt?: Timestamp` *(triggered at `+18h` unresolved)*
- `resolvedBy?: string`, `resolutionNote?: string`, `resolvedAt?: Timestamp`
- `legalHold: boolean` *(blocks retention expiry while `true`)*

## `PlatformPolicies/{policyId}`
- `policyId: string`, `role: "buyer" | "merchant" | "vehicle" | "supplier"`
- `version: string` *(e.g. `"v2.1"`)*, `title: string`, `contentUrl: string`, `contentHash: string`
- `mandatory: boolean`, `active: boolean`, `effectiveAt: Timestamp`

## `PolicyConsents/{consentId}` *(Append-Only)*
- `consentId: string`, `userId: string`, `role: string`
- `policyId: string`, `policyVersion: string`, `policyVersionHash: string`
- `clientPlatform: "web"`, `consentedAt: Timestamp`

## `VpaBlacklist/{vpaHash}` & `VerifiedVPAs/{vpaHash}`
- **Never store plaintext VPA or bank secrets here.** Store `vpaHash` (HMAC-SHA256), `maskedVpa`, `pspHandle`, `status` (`"blacklisted" | "syntax_valid" | "rejected"`), `reason?`, `updatedAt: Timestamp`.

## `AmlEvents/{eventId}`
- `eventId: string`, `userId: string`, `supplierId?: string`, `transactionRef?: string`
- `ruleCodes: string[]` *(e.g. `HIGH_VELOCITY_10M`, `HIGH_VALUE_RURAL_TICKET`, `GEO_DEVICE_JUMP`)*
- `riskScore: number` *(`0..=100`)*, `decision: "ALLOW" | "REVIEW" | "REJECT_AND_FREEZE"`
- `status: "open" | "reviewed" | "dismissed" | "frozen"`
- `correlationId: string`, `createdAt: Timestamp`, `reviewedBy?: string`, `reviewedAt?: Timestamp`

## Retention Policy Constants *(Financial-Year Anchored)*
- `statutory_financial`, `statutory_tax`, `payment_evidence`, `operational_audit` (`AuditLogEntries`): **8 years** (Review, Encrypted).
- `support_correspondence` (dispute notes): **5 years** (Redact, Encrypted).
- `beneficiary_secret` (full VPA/bank/PAN in `013`): **24 months** post-relationship (Destroy in `013`).
- Any linked `legalHold: true` suspends automated expiry/redaction (placing/lifting a hold is audited).
