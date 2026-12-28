# Feature Specification: Identity & Access

**Feature Directory**: `001-identity-access`
**Status**: Draft — Scaffolded (Domain-Capability Taxonomy)
**Layer**: Layer 1 — Foundation
**Created**: 2026-12-28

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: `UserProfiles`, `UserPii`, Firebase Auth custom claims (`{ role, status }`), phone OTP + lockout, buyer onboarding, supplier self-signup, account approval/suspension, and support-as-supplier proxy context
- **Backend Service**: `identity-service` (`:4001`)
- **Affected Portals**: Public, Auth, Support, Supplier
- **Dependencies**: None (foundation)
- **Migrates From / Legacy Context**: `specs/_archive/007-shared-authentication`, identity/signup parts of `specs/_archive/001-website-home-page` & `specs/_archive/002-support-agent-portal`, `_archive/work-management/EPIC-01-IDENTITY-ACCESS.md`

## Scope

_Run `/speckit-specify` to populate user scenarios, functional requirements, edge cases, and acceptance criteria for this domain capability._

## Out of Scope

- Entities owned by other `specs/0XX-*` folders (link rather than duplicate).
- Native Android/iOS apps (Web PWA only per Constitution v2.2.0).

## Next Steps

1. `/speckit-specify` — author requirements and state machine invariants.
2. `/speckit-plan` — create `plan.md`, `data-model.md`, `contracts/`, and an honest Constitution Check (Principles I–VII).
3. `/speckit-analyze` — verify zero conflicts with dependent specs before coding.