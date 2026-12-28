# Feature Specification: Public Website & Marketing Shell

**Feature Directory**: `016-public-site`
**Status**: Draft — Scaffolded (Domain-Capability Taxonomy)
**Layer**: Layer 4 — Experience & Platform
**Created**: 2026-12-28

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: Landing page layout, public aggregate stats presentation, pricing showcase UI, legal pages, SEO metadata, and PWA install prompts (does not redefine signup or plan APIs)
- **Backend Service**: Web PWA (`app/src/pages/public/`); reads from `identity-service`, `config-service`, `orders-service` via gateway
- **Affected Portals**: Public / Unauthenticated
- **Dependencies**: `001-identity-access`, `014-subscriptions-billing`
- **Migrates From / Legacy Context**: `specs/_archive/001-website-home-page` (presentation & layout only)

## Scope

_Run `/speckit-specify` to populate user scenarios, functional requirements, edge cases, and acceptance criteria for this domain capability._

## Out of Scope

- Entities owned by other `specs/0XX-*` folders (link rather than duplicate).
- Native Android/iOS apps (Web PWA only per Constitution v2.2.0).

## Next Steps

1. `/speckit-specify` — author requirements and state machine invariants.
2. `/speckit-plan` — create `plan.md`, `data-model.md`, `contracts/`, and an honest Constitution Check (Principles I–VII).
3. `/speckit-analyze` — verify zero conflicts with dependent specs before coding.