# Feature Specification: Runtime Infrastructure, Gateway, Persistence & Security

**Feature Directory**: `018-runtime-infra-security`
**Created**: 2026-12-28
**Last Refreshed**: 2026-12-30
**Status**: Draft — Reverse-Engineered Baseline (Ready for Clarify)
**Layer**: Layer 4 — Experience & Platform
**Constitution Baseline**: v2.2.0 (Web PWA Only, Mobile-Centric, Direct Firebase Persistence)

> **Single Source of Truth Rule**: This spec is the sole authoritative owner for the entities listed below. Other specs MUST link here instead of redefining these schemas, status enums, or API routes.

## Ownership & Boundaries

- **Owns**: Build-time environment isolation (`dev` / `test` / `prod` / `emulator`), Firebase Hosting rewrites, Node.js `api-gateway` (CORS, Helmet, rate limiting, App Check, Auth middleware, Support financial proxy guardrail, header forwarding, OIDC internal calls), Node.js `firebase-bridge` (Firestore CRUD, Sync Contract v2 outbox/reconcile/inbound listeners, Storage signed URLs, post-commit push/schedule hooks), shared Rust `logikchain-common` & Node `@logikchain/common`, Firestore & Storage security rules, composite indexes, and local/CI deployment workflows
- **Backend Services / Config**: `microservices/services/gateway`, `microservices/services/firebase-bridge`, `microservices/rust-services/crates/logikchain-common`, `microservices/packages/common`, `firebase.json`, `.firebaserc`, `firestore.rules`, `storage.rules`, `firestore.indexes.json`, `storage-cors.json`, `app/src/config/env.ts`
- **Affected Portals**: Cross-cutting platform boundary for all portals and all 12 domain microservices
- **Dependencies**: Governs runtime transport, auth forwarding, rules, and sync guarantees consumed by `001`–`017`
- **Migrates From / Legacy Context**: `_archive/work-management/EPIC-12-INFRA-SECURITY.md`, `_archive/docs/SYNC-STANDARD.md`

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Single API Gateway Entry Point, Rate Limiting & Support Guardrail (Priority: P1)

As a platform operator, I want all Web PWA `/v1/**` and `/health/**` requests routed through one hardened **API Gateway** enforcing security headers, CORS allow-lists, IP rate limiting (`300 req/min/IP`), Web App Check, Firebase ID-token verification, correlation/idempotency forwarding, and the **Support** financial proxy guardrail, so domain services stay internal behind one consistent security perimeter.

**Why this priority**: Centralizes perimeter security, observability, and Support proxy blocks across all 12 microservices.

**Independent Test**: Verify `firebase.json` rewrites `/v1/**`, `/health/**`, and `/health` to Cloud Run `api-gateway` (`asia-south1`). Send requests without App Check/Auth to protected routes (rejected), exceed 300 req/min/IP (rate limited), and attempt a `support` mutation on `/v1/payouts` or `/v1/beneficiaries` (blocked `403 FINANCIAL_MUTATION_PROXY_BLOCKED`, except explicit review/verify routes).

**Acceptance Scenarios**:

1. **Given** any client request hitting `/v1/**` or `/health/**` on Firebase Hosting, **When** routed, **Then** it forwards to Cloud Run `api-gateway` with `helmet()` headers, CORS validation, `300 req/min/IP` rate limiting, and `X-Correlation-Id` / `Idempotency-Key` propagation.
2. **Given** a client request to a protected endpoint, **When** passing gateway middleware (`appCheckMiddleware`, `authMiddleware`, `supplierProxyMiddleware`), **Then** verified identity headers (`x-user-uid`, `x-user-role`, `x-user-status`, `x-supplier-id`, `x-supplier-context`) and Cloud Run OIDC tokens (`x-serverless-authorization`) inject downstream.
3. **Given** a **Support** agent attempting a mutating request to `/payouts`, `/payout-requests`, `/beneficiaries`, or `/banking`, **When** it is not one of the explicit allowed review/verify actions (`:verify-manual`, `POST /v1/beneficiaries/:id/verify`, `POST /v1/payouts/:id/review`), **Then** the gateway rejects it (`403 FINANCIAL_MUTATION_PROXY_BLOCKED`).
4. **Given** a **Support** agent mutating `/v1/gigs` without `X-Supplier-Context`, **When** submitted, **Then** the gateway blocks the request.
5. **Given** pre-login OTP routes (`/v1/auth/otp/check`, `/v1/auth/otp/attempt`), **When** called, **Then** App Check is enforced without requiring a user ID token.

---

### User Story 2 - Firebase Bridge & Sync Contract v2 (Priority: P1)

As a backend microservice, I want an internal-only, IAM-authenticated **Firebase Bridge** providing Firestore CRUD (limit default `100`, max `500`), signed Storage URLs (`15m` upload / `60m` download), identity bootstrap/lookup, outbox ingestion (`10 MB` limit), reconciliation, optional inbound Firestore listeners, and post-commit push/schedule fan-out hooks, so Firebase remains the unified cloud persistence layer.

**Why this priority**: Centralizes privileged `firebase-admin` credentials inside one internal service instead of distributing service-account keys across 12 services.

**Independent Test**: Verify `firebase-bridge` deploys with `--ingress=internal --no-allow-unauthenticated`, verify `POST /v1/bridge/outbox` persists records and skips self-echo (`_sourceService !== serviceName`) on inbound listeners, and verify Storage signed URL expiries match `15m`/`60m`.

**Acceptance Scenarios**:

1. **Given** an internal microservice calling `firebase-bridge`, **When** authenticated via Cloud Run IAM / OIDC, **Then** it can perform scoped Firestore CRUD (max `500` docs/query), batch outbox writes, reconcile reads, and signed Storage URL issuance (`15m` upload / `60m` download).
2. **Given** inbound snapshot listeners enabled (`ENABLE_INBOUND_LISTENERS=true`), **When** a watched collection changes, **Then** changes propagate back to owning services while skipping self-echoes (`_sourceService !== serviceName`).
3. **Given** an outbox write to `Notifications`/`DriverNotifications` or `GigScheduleEvents`/`GigScheduled`, **When** committed, **Then** post-commit hooks trigger Web Push dispatch or schedule notification fan-out.

---

### User Story 3 - Build-Time Environment Isolation & Local Emulators (Priority: P1)

As a developer or release engineer, I want strict build-time mode selection (`development`, `test`, `production`, `emulator`) with zero runtime environment switching and full local emulator ports (`auth:9099`, `firestore:8080`, `storage:9199`, `pubsub:8085`, `hosting:5000`, `ui:4000`), so dev, test, and prod data and credentials never cross environments.

**Why this priority**: Constitution v2.2.0 Principle VI mandates strict isolation across `dev`, `test`, and `prod`.

**Independent Test**: Build `app/` under `development`, `test`, `production`, and `emulator` modes; confirm `hostingOrigin()` maps each mode cleanly (`logikchain-dev.web.app`, `test.logikchain.com`, `logikchain.com`, `127.0.0.1:5000`), `useLocalFunctions` is disabled in `production`, and App Check uses `ReCaptchaEnterpriseProvider` with auto-refresh when configured.

**Acceptance Scenarios**:

1. **Given** a Web PWA build targeting `production`, `test`, `development`, or `emulator`, **When** initialized, **Then** Firebase config, App Check, and hosting origins resolve strictly at build time via `app/src/config/env.ts`.
2. **Given** local development using Firebase emulators, **When** started, **Then** `auth`, `firestore`, `storage`, `pubsub`, `hosting`, and `ui` bind in `singleProjectMode`.

---

### User Story 4 - Firestore & Storage Security Rules & Composite Indexes (Priority: P1)

As a security reviewer, I want declarative Firestore and Cloud Storage security rules enforcing least-privilege reads, default-deny for unlisted collections, append-only `AuditLogEntries` (`allow write: if false`), and 12 composite indexes supporting primary operational queries, so no client can bypass backend invariants or access another user's private records.

**Why this priority**: Defense-in-depth at the database and storage layer protects user data even if a client attempts direct SDK access.

**Independent Test**: Inspect and test `firestore.rules`, `storage.rules`, and `firestore.indexes.json` via emulator rules tests (verifying `AuditLogEntries` and `BeneficiaryAccounts` deny client writes, `UserPii` denies all client access, and 12 composite indexes deploy cleanly).

**Acceptance Scenarios**:

1. **Given** any client attempting to write to `AuditLogEntries`, `Orders`, `MerchantOrders`, `BeneficiaryAccounts`, or read/write `UserPii`, **When** evaluated by `firestore.rules`, **Then** access is unconditionally denied.
2. **Given** queries across `Orders` (3 indexes), `MerchantOrders` (1), `Gigs` (2), `CashLedgerEntries` (2), `CreditIncreaseRequests` (1), `PaymentIntents` (1), `PayoutTransactions` (1), and `VillageRequests` (1), **When** executed, **Then** matching composite indexes exist in `firestore.indexes.json`.

---

### Edge Cases

- **Client Request Timeout**: Frontend gateway API client (`app/src/api/client.ts`) times out after **`8,000 ms`** and attaches `X-Firebase-AppCheck`, `Authorization: Bearer`, `X-Firebase-AppId`, `X-Client-Platform: "web"`, `X-Client-Version`, `Idempotency-Key`/`X-Idempotency-Key` (non-GET), and `X-Supplier-Context`.
- **SQLite WAL Pragmas**: Embedded service databases use WAL mode, `synchronous=NORMAL`, `busy_timeout=5000`, `foreign_keys=ON`, pool `max_size=16`, and configurable `OutboxWorker` batching.
- **No Automated CI/CD Yet**: Deployment currently relies on local PowerShell/shell scripts (`app/scripts/deploy.{sh,ps1}`, `microservices/scripts/deploy-all.ps1`, per-service `deploy.ps1` + `cloudbuild.yaml`).

---

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 (Single Public Gateway Perimeter)**: Hosting MUST rewrite `/v1/**`, `/health/**`, and `/health` to Cloud Run `api-gateway`, enforcing Helmet headers, strict CORS allow-lists, IP rate limiting (`300 req/min/IP`), App Check, ID-token auth, correlation/idempotency forwarding, and Support financial proxy guardrails.
- **FR-002 (Internal IAM-Protected Firebase Bridge)**: `firebase-bridge` MUST run internal-only (`--ingress=internal --no-allow-unauthenticated`) mediating Firestore CRUD (max `500`/query), outbox ingestion (`10 MB` cap), reconciliation, identity bootstrap/lookup, signed Storage URLs (`15m`/`60m`), inbound listeners (skipping self-echo), and push/schedule post-commit hooks.
- **FR-003 (Strict Environment Isolation & Build-Time Config)**: Environments (`dev`, `test`, `prod`, `emulator`) MUST remain strictly isolated at build time with zero runtime switching and separate Firebase project aliases once provisioned.
- **FR-004 (Least-Privilege Database & Storage Rules)**: `firestore.rules` and `storage.rules` MUST default-deny unlisted collections, prohibit all client writes to financial/operational/audit collections (`AuditLogEntries`, `Orders`, `MerchantOrders`, `BeneficiaryAccounts`, `UserPii`), and restrict Storage product image writes strictly to the owning **Supplier** or **Support** with validated image MIME types.
- **FR-005 (Live Profile Re-Read & Strict Token Hygiene)**: Protected backend mutations MUST verify live caller status (not stale hour-old ID tokens) and reject non-`approved` callers (`pending`, `rejected`, `suspended`, `deactivated`).
- **FR-006 (Deployment & Scale Safety)**: Services using embedded SQLite WAL MUST NOT run multi-instance (`max-instances=1`) until migrated to direct Cloud Firestore. Production deployments MUST execute via automated CI on version tags (`vX.Y.Z`) per Constitution Principle VI.

### Key Entities

- **GatewayRoutePolicy**: Public vs App-Check-only vs protected route mounts, CORS allow-lists, rate limits, and Support proxy guardrails.
- **BridgeOutboxEnvelope**: Synchronized mutation payload carrying collection, doc ID, operation, data, `_sourceService`, and correlation metadata.
- **SecurityRules & CompositeIndexes**: Declarative `firestore.rules`, `storage.rules`, and `12` composite indexes in `firestore.indexes.json`.

---

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of `/v1/**` client traffic enters through `api-gateway`; 0 internal microservices or `firebase-bridge` accept unauthenticated public internet traffic.
- **SC-002**: 100% of client attempts to write to `AuditLogEntries`, `Orders`, `MerchantOrders`, `BeneficiaryAccounts`, or `UserPii` are rejected by security rules.
- **SC-003**: 0 `prod` CORS allow-lists permit `localhost` origins; 100% of non-production test/prod App Check modes match explicit configuration.
- **SC-004**: 100% of `dev`, `test`, and `prod` promotions execute via automated CI on Git SHA / `vX.Y.Z` tags with zero cross-environment data mixing.

---

## Out of Scope

- Domain entity business rules and state machines — owned by `001`–`015`.
- Public marketing UI — owned by `016-public-site`.
- App shell UX, primitives, and i18n — owned by `017-app-shell-mobile-i18n`.
- Native Android/iOS apps — **Web PWA only** per Constitution v2.2.0.

---

## Assumptions

- **Upstream Alignment Notes *(Non-Normative Review Context)***: Current codebase inspection identified **critical** security, scaling, and Constitution v2.2.0 defects to resolve immediately during `/speckit-clarify`, `/speckit-plan`, and implementation:
  1. **Critical `storage.rules` authz bypass**: `isSupplierOwner(supplierId)` is defined but **never called** on `/products/{supplierId}/...` — **any authenticated user (including a Buyer) can overwrite or delete any Supplier's product images!** Also `isImage()` allows `application/octet-stream`, `storage-cors.json` uses `"origin": ["*"]`, and `storage.rules` Support check differs from `firestore.rules`.
  2. **Production CORS localhost leak & missing `dev` origin**: `gateway/deploy.ps1` sets `NODE_ENV=prod` (not `production`), so `NODE_ENV !== 'production'` keeps **localhost CORS-allowed in production**; `DEFAULT_CORS_ORIGINS` also omits `https://logikchain-dev.web.app`.
  3. **App Check inversion in `test`**: `gateway/deploy.ps1` sets `NODE_ENV=test, ENFORCE_APP_CHECK=false`, but `common/src/auth.ts` checks `NODE_ENV === 'production' || NODE_ENV === 'test' || ENFORCE_APP_CHECK === 'true'`, silently enforcing App Check in `test`.
  4. **Unauthenticated/all-method gateway holes**: `app.use('/v1/config/hierarchy', ...)` allows ALL HTTP verbs without Auth or App Check; CORS `allowedHeaders` permits `X-User-Role`/`X-User-Uid` (public routes without `req.user` risk forwarding spoofed headers).
  5. **SQLite WAL multi-instance data-loss hazard**: All 12 Rust services deploy with `--max-instances=10`, violating the single-instance requirement for embedded SQLite WAL databases.
  6. **Missing internal OIDC tokens & listener config**: Gateway `resolveSupplierContext`, `/v1/public/stats`, and `/v1/support/entities/:type` call internal Cloud Run services without `getCloudRunIdToken()`; `firebase-bridge/deploy.ps1` sets neither `ENABLE_INBOUND_LISTENERS` nor downstream Cloud Run URLs; `docker-compose.yml` omits most service URLs on `firebase-bridge`.
  7. **Token-claim trust (Constitution III)**: `authMiddleware` trusts hour-old ID token claims without live profile re-read, defaults missing `status` to `'approved'` and missing `role` to `'buyer'`, and blocks only `suspended` (not `pending`, `rejected`, `deactivated`, or `unauthorized`).
  8. **Direct client Firestore writes & rules drift (Constitution II/V)**: `firestore.rules` still permits direct client writes on `Products`, `Pamphlets`, `Routes`, `Discounts`, `Countries`, `States`, `Districts`, `Hubs`, `Villages`, `SubscriptionPlans`, `PlanTariffs`, `TaxProfiles`, `VillageRequests`, `UserProfiles` (allow-list), `NotificationPreferences`, and `Notifications.read`. `Gigs` read rule reads `callerProfile().villageId` without checking `exists(profilePath())`. `firebase-bridge` watches `Payments`/`Payouts`/`CashEntries`/`CreditLines`/`JournalEntries` instead of rules collection names.
  9. **Missing CI/CD, `.firebaserc` aliases & runtime override**: `.github/workflows/` does not exist yet; `.firebaserc` maps only `dev`/`default` to `logikchain-com` (`test`/`prod` unprovisioned); `app/src/api/client.ts` honors `localStorage.getItem("lc_gateway_url")` at runtime in all builds; `microservices/packages/common/src/types.ts` uses `'driver'`/`'admin'` instead of `'vehicle'`; legacy PostgreSQL `common/src/sync.ts` and `supportedPlatforms: ['web','android','ios']` remain in gateway health; Constitution prose says singular `AuditLogEntry` while codebase uses plural `AuditLogEntries`.
