# Feature Specification: Payouts, Beneficiaries & Segregation of Duties

**Feature Directory**: `013-payouts-beneficiaries`
**Status**: Draft — Scaffolded (Domain-Capability Taxonomy)
**Layer**: Layer 3 — Money & Commercial
**Created**: 2026-12-28

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: `BeneficiaryAccounts` (encrypted), `PayoutTransactions`, `PayoutStatusEvents`, `DriverEarnings`, cooling period, dual-approval SoD, custody gate, and settlement HMAC webhooks
- **Backend Service**: `payouts-service` (`:4006`)
- **Affected Portals**: Driver (`vehicle`), Merchant, Supplier, Support
- **Dependencies**: `001-identity-access`, `003-audit-governance`, `011-cash-custody`
- **Migrates From / Legacy Context**: Payout parts of `specs/_archive/002-support-agent-portal`, `003-supplier-portal`, `004-driver-portal`, `_archive/work-management/EPIC-06-PAYOUTS-DISBURSEMENTS.md`

## Scope

_Run `/speckit-specify` to populate user scenarios, functional requirements, edge cases, and acceptance criteria for this domain capability._

## Out of Scope

- Entities owned by other `specs/0XX-*` folders (link rather than duplicate).
- Native Android/iOS apps (Web PWA only per Constitution v2.2.0).

## Next Steps

1. `/speckit-specify` — author requirements and state machine invariants.
2. `/speckit-plan` — create `plan.md`, `data-model.md`, `contracts/`, and an honest Constitution Check (Principles I–VII).
3. `/speckit-analyze` — verify zero conflicts with dependent specs before coding.