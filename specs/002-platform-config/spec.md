# Feature Specification: Platform Configuration & Geo-Hierarchy

**Feature Directory**: `002-platform-config`
**Status**: Draft — Scaffolded (Domain-Capability Taxonomy)
**Layer**: Layer 1 — Foundation
**Created**: 2026-12-28

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: `Countries`, `States`, `Districts`, `Hubs`, `Villages` (including geofence polygons), `VillageRequests`, `ProductCategories`, `ProductUnits`, `TaxProfiles`, and bulk config ingestion
- **Backend Service**: `config-service` (`:4010`)
- **Affected Portals**: Support (read/write), all other portals (read-only selectors)
- **Dependencies**: `001-identity-access`, `003-audit-governance`
- **Migrates From / Legacy Context**: Config/geo parts of `specs/_archive/002-support-agent-portal`, `_archive/work-management/EPIC-10-PLATFORM-CONFIG.md`

## Scope

_Run `/speckit-specify` to populate user scenarios, functional requirements, edge cases, and acceptance criteria for this domain capability._

## Out of Scope

- Entities owned by other `specs/0XX-*` folders (link rather than duplicate).
- Native Android/iOS apps (Web PWA only per Constitution v2.2.0).

## Next Steps

1. `/speckit-specify` — author requirements and state machine invariants.
2. `/speckit-plan` — create `plan.md`, `data-model.md`, `contracts/`, and an honest Constitution Check (Principles I–VII).
3. `/speckit-analyze` — verify zero conflicts with dependent specs before coding.