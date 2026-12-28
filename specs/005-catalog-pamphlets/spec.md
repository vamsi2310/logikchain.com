# Feature Specification: Catalog, Inventory & Pamphlets

**Feature Directory**: `005-catalog-pamphlets`
**Status**: Draft — Scaffolded (Domain-Capability Taxonomy)
**Layer**: Layer 2 — Supply, Logistics & Commerce
**Created**: 2026-12-28

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: `Products`, `Pamphlets`, `Discounts`, bulk inventory ingestion, SKU image rules, and server-authoritative pricing/GST attributes
- **Backend Service**: `pamphlet-service` (`:4004`)
- **Affected Portals**: Supplier, Support, Buyer/Merchant (read-only catalog/pamphlets)
- **Dependencies**: `001-identity-access`, `002-platform-config`, `003-audit-governance`
- **Migrates From / Legacy Context**: Catalog/pamphlet parts of `specs/_archive/002-support-agent-portal` & `specs/_archive/003-supplier-portal`, `_archive/work-management/EPIC-04-PAMPHLET-INVENTORY.md`

## Scope

_Run `/speckit-specify` to populate user scenarios, functional requirements, edge cases, and acceptance criteria for this domain capability._

## Out of Scope

- Entities owned by other `specs/0XX-*` folders (link rather than duplicate).
- Native Android/iOS apps (Web PWA only per Constitution v2.2.0).

## Next Steps

1. `/speckit-specify` — author requirements and state machine invariants.
2. `/speckit-plan` — create `plan.md`, `data-model.md`, `contracts/`, and an honest Constitution Check (Principles I–VII).
3. `/speckit-analyze` — verify zero conflicts with dependent specs before coding.