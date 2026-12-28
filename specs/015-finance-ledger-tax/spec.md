# Feature Specification: General Ledger, Reconciliation & Tax

**Feature Directory**: `015-finance-ledger-tax`
**Status**: Draft — Scaffolded (Domain-Capability Taxonomy)
**Layer**: Layer 3 — Money & Commercial
**Created**: 2026-12-28

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: Double-entry journal entries (zero-sum invariant, integer minor units), `ReconciliationRuns`, `ReconciliationExceptions`, `AccountingPeriods`, commodity GST `TaxProfiles` *(moved from `002-platform-config` per 2026-12-28 decision)*, and TDS (194C/194O) reporting
- **Backend Service**: `finance-service` (`:4009`)
- **Affected Portals**: Support / Finance Officer, Supplier (read-only dashboard)
- **Dependencies**: `003-audit-governance`, `010-payments-refunds`, `011-cash-custody`, `013-payouts-beneficiaries`, `014-subscriptions-billing`
- **Migrates From / Legacy Context**: Finance/tax parts of `specs/_archive/002-support-agent-portal` & `003-supplier-portal`, `_archive/work-management/EPIC-09-FINANCE-RECONCILIATION.md`

## Scope

_Run `/speckit-specify` to populate user scenarios, functional requirements, edge cases, and acceptance criteria for this domain capability._

## Out of Scope

- Entities owned by other `specs/0XX-*` folders (link rather than duplicate).
- Native Android/iOS apps (Web PWA only per Constitution v2.2.0).

## Next Steps

1. `/speckit-specify` — author requirements and state machine invariants.
2. `/speckit-plan` — create `plan.md`, `data-model.md`, `contracts/`, and an honest Constitution Check (Principles I–VII).
3. `/speckit-analyze` — verify zero conflicts with dependent specs before coding.