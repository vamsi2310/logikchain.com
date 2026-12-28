# Legacy Technical Contracts (`constitution/`)

Governance, engineering principles, and quality gates have moved to the SpecKit constitution at [`.specify/memory/constitution.md`](../.specify/memory/constitution.md). Feature specifications, plans, and tasks live under [`specs/`](../specs/).

This folder retains only the **platform-level technical contract and reference documents** still cited by `.specify/memory/constitution.md`, `app/`, or `microservices/tests/bruno/` until they are absorbed into SpecKit specs:

| File | Purpose | Cited By |
| :--- | :--- | :--- |
| `Logikchain_API_Specifications.md` | Authoritative `/v1` REST API contract | `.specify/memory/constitution.md` (Principle I) |
| `Logikchain_Data_Structures.md` | Shared domain TypeScript data shapes | `.specify/memory/constitution.md` (Principle I), `app/src/types/domain.ts` |
| `Logikchain_Architecture.md` | System architecture & security boundaries *(legacy Functions/`web/` TODOs tracked in `.specify/memory/constitution.md`)* | `.specify/memory/constitution.md` (Principle I), `app/package.json` |
| `Logikchain_Financial_Controls.md` | Financial controls, segregation of duties, and accounting rules | `.specify/memory/constitution.md` (Principle I) |
| `Logikchain_Financial_Traceability.md` | Financial control traceability matrix and failure scenarios | Companion to `Logikchain_Financial_Controls.md` |
| `Logikchain_Integration_Config.md` | Third-party service provisioning & configuration reference | Operational reference |
| `Logikchain_API_Testing.md` | Bruno `/v1` API testing standard | `microservices/tests/bruno/package.json`, `scripts/generate.mjs` |

## Removed (Superseded by SpecKit)

The following pre-SpecKit documents were deleted (still available in git history):

- `Logikchain_AI_Studio_System_Instructions.md` — legacy AI Studio prompt dump
- `Logikchain_API_Swagger_Spec.md` — stale OpenAPI YAML duplicating `Logikchain_API_Specifications.md` (Firebase Functions 2nd gen)
- `Logikchain_Firebase_Workflow.md` — superseded by `docs/DEPLOYMENT_GUIDE.md` and deploy scripts
- `Logikchain_Software_Development_Lifecycle.md` — superseded by `.specify/memory/constitution.md` and SpecKit
- `Logikchain_Wireframes.md` and `wireframes/` — superseded by `specs/` and `app/src/pages/`
- `test/README.md` — redundant stub pointing to `Logikchain_API_Testing.md`
