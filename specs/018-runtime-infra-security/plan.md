# Implementation Plan: Runtime Infrastructure, Gateway, Persistence & Security

**Branch**: `018-runtime-infra-security` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

## Summary

Remediate critical platform security, scaling, and isolation defects across `storage.rules`, `firestore.rules`, `api-gateway`, `firebase-bridge`, shared packages, and deployment pipelines: enforce `isSupplierOwner(supplierId) || isSupport()` on `/products/{supplierId}/...` in `storage.rules` (and drop `application/octet-stream` & wildcard Storage CORS); fix `gateway` `prod` CORS localhost leak (`NODE_ENV` check + add `logikchain-dev.web.app`), `test` App Check inversion (`ENFORCE_APP_CHECK`), `app.use('/v1/config/hierarchy')` → `app.get`, and public-route header stripping (`X-User-Role`/`X-User-Uid`); add `getCloudRunIdToken()` on internal gateway calls (`resolveSupplierContext`, `/v1/public/stats`, `/v1/support/entities/:type`); change SQLite-backed Rust services from `--max-instances=10` to `--max-instances=1` (until migrated to direct Firestore); wire `ENABLE_INBOUND_LISTENERS` + service URLs in `firebase-bridge/deploy.ps1` and align watched collection names; enforce live profile status re-read in `authMiddleware` (reject `pending`/`rejected`/`suspended`/`deactivated`); lock direct client writes in `firestore.rules` (and fix `exists(profilePath())` on `Gigs`); unify `AuditLogEntries` naming & `'vehicle'` role enum; provision `test`/`prod` `.firebaserc` aliases; and add GitHub Actions CI/CD pipelines for SHA/`vX.Y.Z` tag promotion.

## Technical Context

**Language/Version**: Node.js `>=22` (`gateway`, `firebase-bridge`, `@logikchain/common`), Rust 2021 (`logikchain-common`), TypeScript 5.7 (`app/src/config/env.ts`), Firebase Security Rules v2

**Primary Dependencies**: Express, `helmet`, `express-rate-limit`, `firebase-admin`, `rusqlite` WAL + `r2d2_sqlite`, Cloud Run (`asia-south1`), Cloud Build, ReCAPTCHA Enterprise App Check

**Storage**: Cloud Firestore (`12` composite indexes), Cloud Storage, temporary embedded SQLite WAL outboxes on legacy services

**Testing**: Firestore & Storage emulator rules tests (critical: `/products/{supplierId}` cross-user overwrite test), gateway middleware unit tests, `cargo test` in `logikchain-common`, `tsc -b` in `gateway`/`firebase-bridge`/`app`

**Target Platform**: Firebase Hosting (`app/dist`), Cloud Run (`asia-south1`), local Firebase Emulators (`auth:9099`, `firestore:8080`, `storage:9199`, `pubsub:8085`, `hosting:5000`, `ui:4000`)

**Project Type**: Platform infrastructure, API gateway, sync bridge, security rules, and CI/CD

**Performance Goals**: `api-gateway` (`0–20` instances) `300 req/min/IP` rate limit; `firebase-bridge` (`internal`, `max 10` instances, `10 MB` outbox cap, max `500` docs/query); client timeout `8,000 ms`

**Constraints**: Web PWA only; strict `dev → test → prod` isolation; zero unauthenticated public access to internal services; `max-instances=1` for any SQLite-backed service; tag-only (`vX.Y.Z`) production deploys

**Scale/Scope**: `storage.rules`, `storage-cors.json`, `firestore.rules`, `firestore.indexes.json`, `firebase.json`, `.firebaserc`, `gateway/src/index.ts`, `gateway/deploy.ps1`, `firebase-bridge/src/{index,bridge}.ts`, `firebase-bridge/deploy.ps1`, `microservices/packages/common/src/{auth,types,sync}.ts`, `microservices/rust-services/crates/logikchain-common/src/*.rs`, `.github/workflows/` (future)

## Constitution Check (Honest Baseline vs Planned State)

| Principle | Current Code | Planned State | Notes / Remediation |
| :--- | :---: | :---: | :--- |
| I. Contract-First & Single Source of Truth | **WARN** | PASS | `@logikchain/common/src/types.ts` uses `'driver'`/`'admin'` instead of `'vehicle'`; `gateway` advertises `supportedPlatforms: ['web','android','ios']`; `AuditLogEntry` vs `AuditLogEntries` prose drift. |
| II. Thin Clients & Official-Client Boundary | **FAIL** | PASS | `firestore.rules` still permits direct client writes on ~13 collections; `storage.rules` lets **any authenticated user** overwrite `/products/{supplierId}/...`. |
| III. Server-Authoritative Security & App Check | **FAIL** | PASS | `prod` CORS allows `localhost`; `test` App Check inverted; `/v1/config/hierarchy` allows all HTTP methods; `authMiddleware` trusts hour-old tokens & defaults missing status to `'approved'`; missing internal OIDC tokens. |
| IV. Financial Integrity & Audit Immutability | **PASS** | PASS | `AuditLogEntries` is `allow write: if false`; Support financial proxy guardrail active on gateway. |
| V. Service Isolation & Direct Firebase Persistence | **FAIL** | PASS | 12 SQLite-backed Rust services deployed with `--max-instances=10`; `firebase-bridge` watches mismatched collection names (`Payments`, `Payouts`, `CashEntries`, `CreditLines`, `JournalEntries`) and omits deploy URLs. |
| VI. Verification, Type Safety & Env Isolation | **FAIL** | PASS | Zero `.github/workflows/` CI/CD pipelines; `.firebaserc` has only `dev`/`default`; `lc_gateway_url` runtime override exists in client. |
| VII. Mobile-Centric UI for All Roles | **PASS** | PASS | Platform layer (UI ergonomics owned by `017-app-shell-mobile-i18n`). |

## Project Structure

### Documentation (this feature)

```text
specs/018-runtime-infra-security/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/requirements.md
└── contracts/runtime-infra-api.md
```

### Target Source Files

```text
storage.rules & storage-cors.json                              # Enforce isSupplierOwner(supplierId) || isSupport(); drop octet-stream; restrict CORS origins
firestore.rules                                                # Lock direct writes; check exists(profilePath()) on Gigs; align Support check with storage.rules; add missing rules
microservices/services/gateway/{src/index.ts,deploy.ps1}       # Fix prod NODE_ENV check, dev CORS origin, GET-only /v1/config/hierarchy, strip client X-User-* headers on public routes, OIDC tokens on internal calls
microservices/services/firebase-bridge/{src/index.ts,deploy.ps1} # Align watched collection names; wire ENABLE_INBOUND_LISTENERS & Cloud Run service URLs
microservices/packages/common/src/{auth,types}.ts              # Fix test ENFORCE_APP_CHECK inversion; live status check; 'vehicle' role enum; remove legacy PG sync.ts
microservices/rust-services/services/*/deploy.ps1              # Set --max-instances=1 while SQLite WAL remains
.firebaserc & .github/workflows/                               # Provision test/prod aliases & SHA/tag CI/CD pipelines (outside spec dir during implementation)
```

## Complexity Tracking

No unjustified Constitution exceptions. Every remediation above directly resolves a critical security or data-loss defect verified in the current repository.
