# Research: Runtime Infrastructure, Gateway, Persistence & Security (`018-runtime-infra-security`)

## Decision 1: Immediate `storage.rules` Fix & Unified Support Helper
- **Decision**: Call `isSupplierOwner(supplierId) || isSupport()` on all three `/products/{supplierId}/...` write rules, remove `application/octet-stream` from `isImage()`, align `isSupport()` across `storage.rules` and `firestore.rules`, and restrict `storage-cors.json` origins to approved Hosting domains.
- **Rationale**: Eliminates a live cross-user overwrite/delete vulnerability in Cloud Storage.
- **Alternatives considered**: Relying solely on signed upload URLs without tightening rules (rejected — client SDK bypass remains open).

## Decision 2: Fix Environment Checks (`NODE_ENV` & `ENFORCE_APP_CHECK`)
- **Decision**: Check `['prod', 'production'].includes(process.env.NODE_ENV)` for CORS localhost blocking, add `https://logikchain-dev.web.app` to `DEFAULT_CORS_ORIGINS`, and let explicit `ENFORCE_APP_CHECK` (`'true'`/`'false'`) govern App Check (defaulting `true` in `prod`/`production`, `false` in `dev`/`emulator`).
- **Rationale**: Fixes both the `prod` localhost CORS leak and the `test` App Check inversion.
- **Alternatives considered**: Renaming Cloud Run `NODE_ENV` values across all scripts only (rejected — brittle without fixing code checks too).

## Decision 3: Cap SQLite-Backed Cloud Run Services to `--max-instances=1`
- **Decision**: Set `--max-instances=1` on every Rust microservice using embedded SQLite WAL until that service migrates completely to direct Cloud Firestore via `firebase-bridge`.
- **Rationale**: Multiple Cloud Run containers writing separate local SQLite files cause split-brain state and lost updates.
- **Alternatives considered**: Keeping `--max-instances=10` (rejected — guaranteed divergence under scale-out).

## Decision 4: Strip Inbound Spoofable Headers & Use OIDC on Internal Calls
- **Decision**: Always delete incoming client `x-user-uid`, `x-user-role`, `x-user-status`, and `x-supplier-id` headers before forwarding on **both** protected and public routes, restrict `/v1/config/hierarchy` to `app.get(...)`, and attach `getCloudRunIdToken()` on every gateway-initiated internal fetch.
- **Rationale**: Closes header-spoofing paths on public mounts and fixes broken internal IAM auth calls.
