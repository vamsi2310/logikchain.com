<!--
Sync Impact Report
- Version change: 2.1.0 -> 2.2.0 (MINOR: amended Principle I so feature-level `specs/<feature-id>/` artifacts—not legacy `constitution/` documents—are the authoritative location for new and updated contracts)
- Modified principles:
  - I. Contract-First & Single Source of Truth (updated authoritative contract location from `constitution/*.md` to `specs/<feature-id>/contracts/` and `specs/<feature-id>/data-model.md`)
- Added sections: None
- Removed sections: None
- Follow-up TODOs:
  - Refactor config-service (`ProductCategories`, `ProductUnits`, `GeoHierarchy`, `SubscriptionPlans`) and Support handlers to read/write directly against Cloud Firestore via `firebase-bridge` without interim SQLite tables
  - Reconcile legacy Firebase Functions 2nd-gen references in constitution/Logikchain_Architecture.md (§1, §4, §11) and constitution/Logikchain_Firebase_Workflow.md with the actual Cloud Run + Rust microservices architecture in microservices/
  - Align web/ vs app/ directory references and 5-entry vs single-SPA Vite build notes in constitution/Logikchain_Architecture.md (§2a)
  - Add test and prod project aliases to .firebaserc when provisioned
-->
# Logikchain Constitution

## Core Principles

### I. Contract-First & Single Source of Truth

Every change affecting API behavior, authorization, payloads, data shapes, or financial controls MUST update the governing feature contract inside `specs/<feature-id>/` (e.g., `specs/<feature-id>/spec.md`, `specs/<feature-id>/contracts/`, and `specs/<feature-id>/data-model.md`) before or alongside implementation. New and updated contracts live in `specs/<feature-id>/`, not in `constitution/`; documents in `constitution/` serve only as baseline/legacy reference context where not superseded by a feature specification. The Web PWA (`app/`) MUST speak one shared `/v1` REST contract (native Android and iOS clients are out of scope); client-specific API forks or undocumented endpoints are defects.

### II. Thin Clients & Official-Client Security Boundary

Clients MUST remain thin: they render screens, manage local read caches, and call `/v1` APIs. Clients MUST NOT calculate prices, burn verification codes, move credit, or write directly to protected operational or financial Firestore collections (`Orders`, `MerchantOrders`, `Gigs`, cash/credit/payment/payout collections, `BeneficiaryAccounts`, `VerificationCodeBatches`, `AuditLogEntry`). The Web PWA (`app/`) is the sole official client for all roles—including `vehicle` custody and gig-mutation actions—protected by Web App Check and server-side profile/ownership verification (native Android and iOS apps are out of scope). The PWA (`vite-plugin-pwa`) MUST keep `/v1/**`, `/api/**`, `/health`, Firestore, and Auth `NetworkOnly` and MUST NOT implement a service-worker mutation outbox.

### III. Server-Authoritative Security, Identity & App Check

Firebase Auth with custom claims `{ role, status }` is the sole identity system. Every mutating backend handler MUST re-read the caller's profile and reject non-`"approved"` callers rather than trusting an hour-old ID token. Self-service `UserProfiles/{uid}` writes are restricted to non-privileged fields; `role`, `status`, `supplierId`, and `activeSubscriptionId` MUST only change through authorized backend operations. App Check is mandatory on client-reachable endpoints; third-party webhooks MUST authenticate via HMAC signature verification on the raw request body. Secrets MUST live in Secret Manager or Cloud KMS and never in client bundles.

### IV. Financial Integrity, Segregation of Duties & Audit Immutability

All monetary amounts are server-calculated and currency is immutable. Every mutating financial request MUST carry a client-minted `idempotencyKey`, and provider payment or payout identifiers MUST be consumed at most once. Segregation of duties MUST be enforced server-side (e.g., a requester cannot approve their own payout; Support cannot overwrite settled transactions). `AuditLogEntry` MUST be append-only (`allow write: if false` for all clients including Support) and written atomically with the state change it records, capturing actor, before/after values, reason code, and correlation ID.

### V. Service Isolation, Direct Firebase Persistence & Simplicity

Domain microservices in `microservices/rust-services/` (Rust, Axum, Tokio) own their respective domain boundaries and MUST NOT bypass service boundaries. **Firebase Persistence Guardrail (NON-NEGOTIABLE)**: Firebase (Cloud Firestore / Cloud Storage) is the sole system of record for all domain, operational, configuration (`ProductCategories`, `ProductUnits`, `GeoHierarchy`, `SubscriptionPlans`), financial, and audit data. **Support actions are strictly online-only**: Support and platform configuration endpoints MUST read and write directly against Firebase via `firebase-bridge` with **no interim local SQLite tables or local database copies**. Local SQLite/outbox storage is permitted only for explicitly offline-capable field workflows (and even there MUST flush synchronously to Firebase on connectivity), never for Support operations. Shared utilities belong in `crates/logikchain-common`, `microservices/packages/common`, or `app/src/shared`; avoid circular cross-handler imports and speculative complexity.

### VI. Verification, Type Safety & Environment Isolation

Every affected runtime MUST pass strict type-checking and compilation (`tsc -b`, `cargo check`/`cargo test`), linting, and affected automated tests (Playwright E2E in `app/`, Bruno `/v1` API tests, and security rules tests) before pull-request merge. Lifecycle environments (`dev` -> `test` -> `prod`) MUST remain strictly isolated: only a Git SHA is promoted; auth users, Firestore documents, Storage objects, KMS keys, and payment/webhook secrets NEVER cross environments.

### VII. Mobile-Centric UI for All Roles

Every user interface in the Web PWA (`app/`) across ALL user roles—including `buyer`, `merchant`, `vehicle` (driver), `supplier`, `support`, and public/auth pages—MUST be designed mobile-first and mobile-centric, treating narrow phone viewports (`360–430 px` width) as the primary target and progressively enhancing for tablet and desktop widths. All interactive controls MUST provide touch-friendly targets (minimum `44×44 px`), zero unintended horizontal overflow on mobile viewports, mobile-native navigation and layout patterns (bottom nav/drawers/sheets and stacked cards rather than desktop-only wide tables or side-by-side panes), and high-contrast legibility suitable for field/outdoor use. Desktop layouts MUST remain responsive enhancements over the mobile core rather than separate desktop-only workflows; shipping a screen or flow that degrades on mobile viewports is a defect.

## Architecture & Tech Stack Constraints

- **Web Frontend (`app/`)**: Single Vite 6 + React 19 + TypeScript 5.7 + Tailwind CSS v4 PWA (`vite-plugin-pwa`), built from `app/index.html` with build-time mode selection (`development`, `test`, `production`, `emulator`) via `app/src/config/`. Page components MUST NOT read `import.meta.env` directly, and no runtime environment switcher is permitted.
- **Client Platform Scope (Web PWA Only)**: The Web PWA (`app/`) is the sole official client platform for all user roles; native Android and iOS mobile applications are out of scope.
- **Mobile-Centric Design Standard**: Every portal and public page in `app/` MUST follow mobile-first responsive design (`360–430 px` baseline, `>= 44×44 px` touch targets, stacked card/drawer layouts, no unintended horizontal scroll), progressively enhanced for larger screens.
- **API Gateway (`microservices/services/gateway`)**: Node.js (`>=22`) gateway serving as the single public `/v1/**` and `/health/**` entry point on Cloud Run (`asia-south1`, `api-gateway`), wired via `firebase.json` Hosting rewrites.
- **Firebase Sync Bridge (`microservices/services/firebase-bridge`)**: Node.js service using the official `firebase-admin` SDK to synchronize Rust SQLite outboxes to Cloud Firestore and Cloud Storage.
- **Domain Microservices (`microservices/rust-services/`)**: Rust 2021 workspace (`axum`, `tokio`, `rusqlite` WAL + `r2d2_sqlite`) deployed to Cloud Run (`asia-south1`).
- **Cloud State & Storage**: Firebase Auth, Cloud Firestore (client offline read cache via `persistentLocalCache` + TTL rules), Cloud Storage (`storage.rules` prefix partitioning), FCM, Cloud KMS, Secret Manager, Vertex AI, and Maps Platform (restricted keys).

## Development Workflow & Quality Gates

- **Lifecycle**: `specification -> implement & verify on dev -> pull request -> merge SHA to main -> CI deploys SHA to test -> QA/UAT approval -> tag vX.Y.Z -> CI deploys tag to prod -> monitor or roll back to previous approved tag`.
- **Pre-PR Verification**: Build and type-check every affected runtime (`npm run lint` / `npm run build` in `app/`, workspace build/test in `microservices/`), run affected E2E and API tests (including mobile-viewport verification at `360–430 px` width for UI changes), verify against `dev` or local emulators without committing secrets or hardcoded project IDs, and update affected contract docs.
- **Review & Release Authority**: Pull requests are the mandatory review boundary for contract conformance, authorization/App Check, financial idempotency/auditability, and environment isolation. Production deployments MUST occur exclusively via CI on `vX.Y.Z` tags; rollbacks redeploy the previous approved tag without cross-environment data imports.

## Governance

This constitution supersedes ad-hoc development practices and resolves conflicting legacy passages in `constitution/` in favor of the verified `app/` + `microservices/` architecture. All pull requests, architectural plans (`/speckit-plan`), and cross-artifact analyses (`/speckit-analyze`) MUST verify compliance with these principles; any intentional exception requires a documented justification and a dated amendment. Amendments follow semantic versioning (`MAJOR` for incompatible principle removals/redefinitions, `MINOR` for new principles or material expansions, `PATCH` for clarifications/wording fixes) and MUST update `Last Amended` on every change.

**Version**: 2.2.0 | **Ratified**: 2026-12-15 | **Last Amended**: 2026-12-25
