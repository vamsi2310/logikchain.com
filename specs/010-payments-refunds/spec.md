# Feature Specification: Payments, Refunds & Gateway Webhooks

**Feature Directory**: `010-payments-refunds`
**Status**: Draft — Scaffolded (Domain-Capability Taxonomy)
**Layer**: Layer 3 — Money & Commercial
**Created**: 2026-12-28

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: `PaymentIntents`, `PaymentTransactions`, `PaymentStatusEvents`, `RefundTransactions`, `CreditNotes`, provider payment ID uniqueness, integer minor-unit amounts, and raw-body HMAC gateway webhooks
- **Backend Service**: `payments-service` (`:4005`)
- **Affected Portals**: Buyer, Merchant, Support
- **Dependencies**: `001-identity-access`, `003-audit-governance`, `008-wholesale-orders`, `009-retail-orders`
- **Migrates From / Legacy Context**: Payment/refund parts of `specs/_archive/002-support-agent-portal` & `006-buyer-portal`, `_archive/work-management/EPIC-05-PAYMENTS-COLLECTIONS.md`

## Scope

_Run `/speckit-specify` to populate user scenarios, functional requirements, edge cases, and acceptance criteria for this domain capability._

## Out of Scope

- Entities owned by other `specs/0XX-*` folders (link rather than duplicate).
- Native Android/iOS apps (Web PWA only per Constitution v2.2.0).

## Next Steps

1. `/speckit-specify` — author requirements and state machine invariants.
2. `/speckit-plan` — create `plan.md`, `data-model.md`, `contracts/`, and an honest Constitution Check (Principles I–VII).
3. `/speckit-analyze` — verify zero conflicts with dependent specs before coding.