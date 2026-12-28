# Feature Specification: Routes, Dispatch Schedules & Calendars

**Feature Directory**: `006-routes-schedules`
**Status**: Draft — Scaffolded (Domain-Capability Taxonomy)
**Layer**: Layer 2 — Supply, Logistics & Commerce
**Created**: 2026-12-28

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: `Routes`, recurring dispatch schedules, gig schedule templates, `ShopCalendars`, and shift/working-day schedules
- **Backend Service**: `gigs-service` (`:4003`), `identity-service` (`:4001` for `ShopCalendars`/working days)
- **Affected Portals**: Supplier, Merchant, Support
- **Dependencies**: `001-identity-access`, `002-platform-config`
- **Migrates From / Legacy Context**: Route/schedule parts of `specs/_archive/003-supplier-portal` & `specs/_archive/005-merchant-portal`, `_archive/work-management/EPIC-03-GIG-LOGISTICS.md`

## Scope

_Run `/speckit-specify` to populate user scenarios, functional requirements, edge cases, and acceptance criteria for this domain capability._

## Out of Scope

- Entities owned by other `specs/0XX-*` folders (link rather than duplicate).
- Native Android/iOS apps (Web PWA only per Constitution v2.2.0).

## Next Steps

1. `/speckit-specify` — author requirements and state machine invariants.
2. `/speckit-plan` — create `plan.md`, `data-model.md`, `contracts/`, and an honest Constitution Check (Principles I–VII).
3. `/speckit-analyze` — verify zero conflicts with dependent specs before coding.