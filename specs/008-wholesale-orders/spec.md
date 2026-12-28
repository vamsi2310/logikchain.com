# Feature Specification: Wholesale Orders & Delivery Disputes

**Feature Directory**: `008-wholesale-orders`
**Status**: Draft — Scaffolded (Domain-Capability Taxonomy)
**Layer**: Layer 2 — Supply, Logistics & Commerce
**Created**: 2026-12-28

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: `MerchantOrders`, `MerchantDeliverySubmissions`, direct-inventory `pending_dispatch` orders with 7-day expiry, reduce/cancel edits during `running`, and delivery disputes (masked from drivers)
- **Backend Service**: `orders-service` (`:4002`)
- **Affected Portals**: Merchant, Supplier, Driver (`vehicle`), Support
- **Dependencies**: `001-identity-access`, `004-notifications`, `005-catalog-pamphlets`, `007-gig-lifecycle`
- **Migrates From / Legacy Context**: Wholesale parts of `specs/_archive/003-supplier-portal`, `004-driver-portal`, `005-merchant-portal`, `_archive/work-management/EPIC-02-ORDERS-FULFILLMENT.md`

## Scope

_Run `/speckit-specify` to populate user scenarios, functional requirements, edge cases, and acceptance criteria for this domain capability._

## Out of Scope

- Entities owned by other `specs/0XX-*` folders (link rather than duplicate).
- Native Android/iOS apps (Web PWA only per Constitution v2.2.0).

## Next Steps

1. `/speckit-specify` — author requirements and state machine invariants.
2. `/speckit-plan` — create `plan.md`, `data-model.md`, `contracts/`, and an honest Constitution Check (Principles I–VII).
3. `/speckit-analyze` — verify zero conflicts with dependent specs before coding.