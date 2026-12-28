# Feature Specification: Runtime Infrastructure, Persistence & Security Boundary

**Feature Directory**: `018-runtime-infra-security`
**Status**: Draft — Scaffolded (Domain-Capability Taxonomy)
**Layer**: Layer 4 — Experience & Platform
**Created**: 2026-12-28

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: API gateway routing & header stripping, `firebase-bridge` authentication & persistence architecture decision (direct Firestore vs shared DB; Cloud Run scaling), App Check enforcement, `/status` authorization, environment isolation, and SHA/`vX.Y.Z` CI/CD promotion
- **Backend Service**: `gateway` (`:8080`), `firebase-bridge` (`:4050`), Cloud Run / Firebase Hosting / Security Rules
- **Affected Portals**: Platform / SRE (`/status`, `/microservices`)
- **Dependencies**: All runtime services
- **Migrates From / Legacy Context**: `_archive/work-management/EPIC-12-GATEWAY-SYNC-INFRASTRUCTURE.md`, `microservices/SYNC-STANDARD.md`

## Scope

_Run `/speckit-specify` to populate user scenarios, functional requirements, edge cases, and acceptance criteria for this domain capability._

## Out of Scope

- Entities owned by other `specs/0XX-*` folders (link rather than duplicate).
- Native Android/iOS apps (Web PWA only per Constitution v2.2.0).

## Next Steps

1. `/speckit-specify` — author requirements and state machine invariants.
2. `/speckit-plan` — create `plan.md`, `data-model.md`, `contracts/`, and an honest Constitution Check (Principles I–VII).
3. `/speckit-analyze` — verify zero conflicts with dependent specs before coding.