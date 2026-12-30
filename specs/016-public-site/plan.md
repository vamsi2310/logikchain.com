# Implementation Plan: Public Website & Marketing Shell

**Branch**: `016-public-site` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

## Summary

Fix live data accuracy, localization, and legal/status completeness on the public marketing shell (`app/src/pages/public/`): repair `gateway` `GET /v1/public/stats` internal fetches (inject `x-user-uid` + Cloud Run OIDC token and fix bare-array `orders` parsing); move hardcoded English public copy (`PUBLIC_NAV`, footer, hero snapshot, benefits, glossary, trust, FAQ, role pages, info pages, status) onto `useI18n()` across all 6 locales; replace identical `/legal/:doc` placeholders with distinct Terms/Privacy content and add a working grievance contact/intake note on `/grievance`; correct `RUST_SERVICES_CATALOG` metadata (`social-connect-service` is Firestore-direct, not SQLite WAL); and gate `Flush Outbox CDC` / `Reconcile` buttons on `/status` visually to authenticated Support sessions.

## Technical Context

**Language/Version**: TypeScript 5.7 (React 19, Vite 6, React Router 7), Node.js `>=22` (`gateway`)

**Primary Dependencies**: `PublicLayout` (`017-app-shell-mobile-i18n`), `useI18n()`, `rustApi.{getPublicStats,listSupplierPlans}`, `GET /health/services`

**Storage**: Stateless frontend; gateway holds a 60-second in-memory cache for `/v1/public/stats` (`Cache-Control: public, max-age=60`)

**Testing**: `tsc -b`, `vite build`, Playwright `360–430 px` & desktop public route checks (`/`, `/suppliers`, `/merchants`, `/drivers`, `/status`, redirects)

**Target Platform**: Web PWA (`app/`, `360–430 px` primary viewport) + Cloud Run (`api-gateway`)

**Project Type**: Full-stack web application (`app/src/pages/public/` + `gateway`)

**Performance Goals**: Public/auth routes load eagerly (no lazy flash on `/`); `/v1/public/stats` cached 60s; zero broken UI when backend offline

**Constraints**: Web PWA only; zero PII exposed on public routes; graceful fallback text when stats are `0` or plans unreachable

**Scale/Scope**: `PublicPages.tsx`, `StatusPages.tsx`, `App.tsx`, `app/src/api/microservices.ts` (`RUST_SERVICES_CATALOG`), `gateway/src/index.ts` (`/v1/public/stats`), `app/src/i18n/strings.ts`

## Constitution Check (Honest Baseline vs Planned State)

| Principle | Current Code | Planned State | Notes / Remediation |
| :--- | :---: | :---: | :--- |
| I. Contract-First & Single Source of Truth | **WARN** | PASS | `/v1/public/stats` reads `json.orders` where `orders-service` returns a bare array; `RUST_SERVICES_CATALOG` mislabels `social-connect-service` as SQLite WAL. |
| II. Thin Clients & Official-Client Boundary | **PASS** | PASS | Read-only public pages; no direct client writes. |
| III. Server-Authoritative Security & App Check | **WARN** | PASS | Gateway `/v1/public/stats` omits `x-user-uid` and OIDC token (silently returning `0`); confirm public GET-only boundary with `018` (`/v1/config/hierarchy` non-GET gap). |
| IV. Financial Integrity & Audit Immutability | **PASS** | PASS | No financial mutations; Support sync buttons guarded server-side. |
| V. Service Isolation & Direct Firebase Persistence | **PASS** | PASS | Public pages read solely via gateway `/v1` & `/health`. |
| VI. Verification, Type Safety & Env Isolation | **WARN** | PASS | Add E2E assertions for redirects, fallback stats, and `/v1/public/stats` payload contract. |
| VII. Mobile-Centric UI for All Roles | **WARN** | PASS | Responsive layouts work cleanly; complete 6-language i18n coverage across public copy. |

## Project Structure

### Documentation (this feature)

```text
specs/016-public-site/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/requirements.md
└── contracts/public-site-api.md
```

### Target Source Files

```text
app/src/
├── pages/public/PublicPages.tsx     # Localize all sections; distinct /legal/terms vs /legal/privacy; /grievance info/intake
├── pages/public/StatusPages.tsx     # Visually gate Flush/Reconcile buttons to Support; fix social-connect-service metadata
├── api/microservices.ts             # Fix RUST_SERVICES_CATALOG (social-connect-service = Firestore-direct)
└── i18n/strings.ts                  # Add keys for public pages across all 6 locales
microservices/services/gateway/src/index.ts  # Fix /v1/public/stats OIDC token, x-user-uid, and orders array parsing
```

## Complexity Tracking

No unjustified Constitution exceptions. Fixing `/v1/public/stats` auth/parsing and localizing public pages directly resolves Principles I, III, and VII.
