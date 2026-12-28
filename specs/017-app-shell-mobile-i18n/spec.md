# Feature Specification: App Shell, Mobile-First UI & Localization

**Feature Directory**: `017-app-shell-mobile-i18n`
**Status**: Draft — Scaffolded (Domain-Capability Taxonomy)
**Layer**: Layer 4 — Experience & Platform
**Created**: 2026-12-28

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: Role-based navigation shell, mobile-first layout primitives (`360-430 px`, `>= 44x44 px` touch targets), stacked card/drawer patterns, offline read-cache UX, and 6-language i18n coverage across all portals
- **Backend Service**: Web PWA (`app/src/ui/`, `app/src/i18n/`, `app/src/state/`)
- **Affected Portals**: All roles
- **Dependencies**: `001-identity-access`, `004-notifications`
- **Migrates From / Legacy Context**: Constitution Principle VII cross-cutting standard

## Scope

_Run `/speckit-specify` to populate user scenarios, functional requirements, edge cases, and acceptance criteria for this domain capability._

## Out of Scope

- Entities owned by other `specs/0XX-*` folders (link rather than duplicate).
- Native Android/iOS apps (Web PWA only per Constitution v2.2.0).

## Next Steps

1. `/speckit-specify` — author requirements and state machine invariants.
2. `/speckit-plan` — create `plan.md`, `data-model.md`, `contracts/`, and an honest Constitution Check (Principles I–VII).
3. `/speckit-analyze` — verify zero conflicts with dependent specs before coding.