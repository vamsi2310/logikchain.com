# Research: App Shell, Mobile-First Primitives & 6-Language i18n (`017-app-shell-mobile-i18n`)

## Decision 1: Track Real Cache Timestamp for `VOLATILE` Collections
- **Decision**: Record per-query/document fetch timestamp and compare `Date.now() - cachedAt > VOLATILE_TTL_MS` (`600_000 ms` = 10 min) across `getDocument`, `queryDocuments`, `listenDocument`, and `listenQuery`.
- **Rationale**: Fixes the bug in `firestore.ts` where `Date.now() > 600_000` is always `true` and `fromCache && VOLATILE.has(col)` ignores the 10-minute window entirely.
- **Alternatives considered**: Disabling offline read cache (rejected — hurts rural intermittent connectivity UX).

## Decision 2: Keep API, Firestore & Auth Strictly `NetworkOnly` in Service Worker
- **Decision**: Retain `vite-plugin-pwa` `registerType: "prompt"` with `navigateFallbackDenylist` covering `/v1/`, `/api/`, and `/health`, `NetworkOnly` on API/Firestore/Auth, and bounded `NetworkFirst` (`40` entries / `24h`) on Firebase Storage images only.
- **Rationale**: Non-negotiable Constitution v2.2.0 Principle II requirement (zero stale financial/auth data and zero SW mutation outbox).
- **Alternatives considered**: Background sync outbox in SW (explicitly prohibited by Constitution).

## Decision 3: Restrict `lc_gateway_url` & Eliminate Direct `import.meta.env` Access
- **Decision**: Honor `localStorage["lc_gateway_url"]` strictly in `development`/`emulator` modes (ignore in `test`/`production`), and read mode metadata in `MissingConfig.tsx` exclusively through `app/src/config/env.ts`.
- **Rationale**: Satisfies Constitution v2.2.0 build-time environment isolation (no runtime env switching).
- **Alternatives considered**: Leaving `lc_gateway_url` readable in production (rejected — security & isolation risk).
