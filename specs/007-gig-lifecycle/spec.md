# Feature Specification: Gig Lifecycle & Fleet Execution

**Feature Directory**: `007-gig-lifecycle`
**Status**: Draft — Scaffolded (Domain-Capability Taxonomy)
**Layer**: Layer 2 — Supply, Logistics & Commerce
**Created**: 2026-12-28

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: `Gigs` (single canonical `status` enum, field names, `loading`, `suspendedByRole`), driver/vehicle assignment, geofence arrival detection, stop overrides, GPS telemetry pings, and problem reports
- **Backend Service**: `gigs-service` (`:4003`)
- **Affected Portals**: Driver (`vehicle`), Supplier, Support, Buyer/Merchant (read-only view)
- **Dependencies**: `001-identity-access`, `002-platform-config`, `003-audit-governance`, `004-notifications`, `006-routes-schedules`
- **Migrates From / Legacy Context**: `specs/_archive/004-driver-portal` (core gig lifecycle), gig parts of `specs/_archive/002`, `003`, `005`, `006`, `_archive/work-management/EPIC-03-GIG-LOGISTICS.md`

## Scope

_Run `/speckit-specify` to populate user scenarios, functional requirements, edge cases, and acceptance criteria for this domain capability._

## Out of Scope

- Entities owned by other `specs/0XX-*` folders (link rather than duplicate).
- Native Android/iOS apps (Web PWA only per Constitution v2.2.0).

## Next Steps

1. `/speckit-specify` — author requirements and state machine invariants.
2. `/speckit-plan` — create `plan.md`, `data-model.md`, `contracts/`, and an honest Constitution Check (Principles I–VII).
3. `/speckit-analyze` — verify zero conflicts with dependent specs before coding.