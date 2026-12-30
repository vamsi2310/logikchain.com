# Implementation Plan: App Shell, Mobile-First Primitives & 6-Language i18n

**Branch**: `017-app-shell-mobile-i18n` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

## Summary

Fix verified defects across the shared Web PWA shell, mobile ergonomics, caching, and 6-language localization: repair the `VOLATILE_TTL_MS` epoch bug in `app/src/data/firestore.ts`; bump `ToastViewport` close button (`28px → 44px`) and mobile **More** sheet links (`42px → 44px`) to comply with Constitution Principle VII; sync `document.documentElement.lang` on initial mount in `LocaleProvider`; remove direct `import.meta.env.MODE` access and stale `"Buyer app loaded"` copy in `MissingConfig.tsx`; restrict/remove runtime `localStorage["lc_gateway_url"]` override in production builds; refresh stale `hi`/`kn`/`ta`/`mr`/`te` translations and migrate hardcoded `Layout.tsx`/notification/error English strings to `useI18n()`; consolidate the 3 duplicate `newIdempotencyKey` helpers; and add `app/public/firebase-messaging-sw.js` (coordinated with `004-notifications`).

## Technical Context

**Language/Version**: TypeScript 5.7, React 19, React Router 7, Vite 6, Tailwind CSS v4, `vite-plugin-pwa`

**Primary Dependencies**: Firebase Web SDK (`persistentLocalCache` + `persistentMultipleTabManager`), `lucide-react`

**Storage**: `localStorage` (`lc.locale`, `lc.profile.<uid>`, `lc.lastRole`, `lc_support_supplier_context`), IndexedDB Firestore offline read cache (`VOLATILE_TTL_MS = 600_000`), bounded Storage SW cache (`lc-storage`, `40` entries / `24h`)

**Testing**: `tsc -b`, `vite build`, `app/` PWA manifest/SW build inspection, Playwright `360–430 px` shell/nav/i18n/touch-target audit

**Target Platform**: Web PWA only (`app/`, standalone portrait-primary, `360–430 px` primary viewport)

**Project Type**: Frontend SPA / PWA (`app/`)

**Performance Goals**: Eager public/auth load, lazy workspace code splitting (`firebase`, `react`, `icons` chunks), `15 s` boot timeout recovery

**Constraints**: Web PWA only; `NetworkOnly` for `/v1/`, `/api/`, `/health`, Firestore, and Auth (zero SW mutation outbox); `>= 44×44 px` touch targets; `16px` mobile form fonts; no runtime environment switching

**Scale/Scope**: `Layout.tsx`, `primitives.tsx`, `roleTheme.ts`, `strings.ts`, `locale.tsx`, `firestore.ts`, `MissingConfig.tsx`, `api/client.ts`, `format.ts`, `vite.config.ts`

## Constitution Check (Honest Baseline vs Planned State)

| Principle | Current Code | Planned State | Notes / Remediation |
| :--- | :---: | :---: | :--- |
| I. Contract-First & Single Source of Truth | **WARN** | PASS | Three slightly different `newIdempotencyKey` helpers across `format.ts`, `client.ts`, `support.ts`. Consolidate into one helper. |
| II. Thin Clients & Official-Client Boundary | **PASS** | PASS | Service worker already keeps `/v1/`, `/api/`, `/health`, Firestore, and Auth strictly `NetworkOnly` with zero mutation outbox. |
| III. Server-Authoritative Security & App Check | **WARN** | PASS | `api/client.ts` honors `localStorage.getItem("lc_gateway_url")` at runtime in all builds. Restrict to emulator/dev only. |
| IV. Financial Integrity & Audit Immutability | **PASS** | PASS | Client attaches `Idempotency-Key` + `X-Idempotency-Key` on all non-GET mutations. |
| V. Service Isolation & Direct Firebase Persistence | **PASS** | PASS | Shell reads non-sensitive cached profiles offline while mutations require connectivity. |
| VI. Verification, Type Safety & Env Isolation | **FAIL** | PASS | `MissingConfig.tsx` reads `import.meta.env.MODE` directly outside `app/src/config/`; `lc_gateway_url` enables runtime env switching. |
| VII. Mobile-Centric UI for All Roles | **WARN** | PASS | Toast close button is `28×28 px` and **More** sheet footer links are `42 px` (below `44 px` min). |

## Project Structure

### Documentation (this feature)

```text
specs/017-app-shell-mobile-i18n/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/requirements.md
└── contracts/app-shell-contract.md
```

### Target Source Files

```text
app/src/
├── ui/Layout.tsx                 # Toast close >=44px; More sheet links >=44px; localize nav/footer/helpline/labels
├── data/firestore.ts             # Fix VOLATILE_TTL_MS staleness check (track actual fetch timestamp)
├── state/locale.tsx              # Sync document.documentElement.lang on initial mount
├── shared/MissingConfig.tsx      # Read mode from app/src/config/env.ts (not import.meta.env); update stale copy
├── api/client.ts                 # Block lc_gateway_url override outside dev/emulator
├── i18n/strings.ts               # Refresh stale hi/kn/ta/mr/te strings; add missing shell/public/error keys
└── format.ts                     # Single canonical newIdempotencyKey() export
```

## Complexity Tracking

No unjustified Constitution exceptions. Fixing `MissingConfig.tsx`, `lc_gateway_url`, and the two sub-`44px` controls directly resolves Principles VI and VII.
