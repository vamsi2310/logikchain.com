# Implementation Plan: Platform Configuration & Geo-Hierarchy

**Branch**: `002-platform-config` | **Date**: 2026-12-28 | **Spec**: [spec.md](./spec.md)

## Summary

Align `config-service` (`:4010`), `gateway`, `firestore.rules`, and `app/` to the clarified `002-platform-config` baseline: migrate off flat `GeoHierarchy` onto normalized collections (**`Countries`**, **`States`**, **`Districts`**, **`Hubs`**, **`Villages`**, **`VillageRequests`**); remove residual SQLite/outbox initialization from `config-service` (pure direct Cloud Firestore via `firebase-bridge`); add server-side **`/v1/config/postal/*`** lookup (removing the 2.2 MB `app/public/india-pincodes-index.json` static file from the PWA); implement **`VillageRequests`** create/approve/reject endpoints; fix all-or-nothing **RFC 4180 CSV/JSON bulk import** and full-dataset `409` deactivation guards; route all `SupportConfigPage` mutations through `/v1` (eliminating direct browser `setDoc`/`writeBatch` writes); move **`TaxProfiles`** ownership cleanly to `015-finance-ledger-tax` (`finance-service`); and keep `014-subscriptions-billing` cleanly separated.

## Technical Context

**Language/Version**: Rust 2021 (Axum, Tokio in `config-service`), TypeScript 5.7 (React 19, Vite 6), Node.js `>=22` (`gateway`, `firebase-bridge`)

**Primary Dependencies**: `firebase-bridge` (`BridgeClient`), Cloud Firestore, RFC 4180 CSV parser (`csv` crate), GeoJSON polygon validator + frontend `app/src/utils/geofence.ts` (`hasArrivedAtVillage`), server-side postal directory index in `config-service`

**Storage**: **Cloud Firestore exclusively** for `Countries`, `States`, `Districts`, `Hubs`, `Villages`, `VillageRequests`, `ProductCategories`, `ProductUnits` (remove residual SQLite WAL + `OutboxWorker` from `config-service` per Constitution v2.2.0 Principle V)

**Testing**: `tsc -b`, `vite build`, `cargo check`/`cargo test` in `config-service` (polygon validation, RFC 4180 CSV, bulk rollback, postal lookup), Firestore rules tests, Bruno `11-config` suite, Playwright mobile E2E (`360–430 px`)

**Target Platform**: Web PWA (`app/`, `360–430 px` primary viewport) + Cloud Run (`asia-south1`: `config-service`, `firebase-bridge`, `api-gateway`)

**Project Type**: Full-stack web application (`app/` + `microservices/` + `firestore.rules`)

**Performance Goals**: Postal lookup responds quickly without loading 2.2 MB onto rural mobile devices; geo updates propagate to active `Gigs` immediately; zero horizontal overflow at `360–430 px`

**Constraints**: Web PWA only (no native Android/iOS); zero residual SQLite in `config-service`; Support strictly online-only; zero direct browser Firestore writes; `TaxProfiles` excluded (owned by `015`); `SubscriptionPlans`/`PlanTariffs`/`Entitlements` excluded (owned by `014`)

**Scale/Scope**: Support Config/Categories pages, read-only selectors across Auth/Buyer/Supplier, `config-service`, `gateway`, `firestore.rules`, removal of `app/public/india-pincodes-index.json`

## Constitution Check (Honest Baseline vs Planned State)

| Principle | Current Code | Planned State | Notes / Remediation |
| :--- | :---: | :---: | :--- |
| I. Contract-First & Single Source of Truth | **WARN** | PASS | Split `GeoHierarchy` vs normalized collections; Bruno tests hit unimplemented routes; `SupportPlansPage` mixes `014` plans with `002`/`015` `TaxProfiles`. Remediated by `contracts/config-api.md` + `TaxProfiles` move to `015`. |
| II. Thin Clients & Official-Client Boundary | **FAIL** | PASS | `SupportConfigPage` writes directly via `setDoc`/`writeBatch` (including destructive deletes in `"sync"` mode). Plan removes all direct client writes in favor of `/v1` handlers. |
| III. Server-Authoritative Security & App Check | **WARN** | PASS | `require_support_session` defaults empty status to `"approved"`; gateway exposes `/v1/config/catalog` without auth for all HTTP verbs. Restrict public catalog to `GET` only and enforce live Support status. |
| IV. Financial Integrity & Audit Immutability | **WARN** | PASS | `write_audit_direct` runs best-effort post-write with hardcoded `before: {}`. Fetch real `before` snapshot and treat audit failure as fatal on Support config mutations. |
| V. Service Isolation & Direct Firebase Persistence | **FAIL** | PASS | `config-service` already uses `firebase-bridge` for domain data, but still initializes residual SQLite WAL + `OutboxWorker` on startup. Remove SQLite init/worker completely. |
| VI. Verification, Type Safety & Env Isolation | **WARN** | PASS | Update Bruno `11-config` tests to match normalized routes and remove `TaxProfiles` (move to `12-tax`/`015`); add unit tests for RFC 4180 CSV & polygon validation. |
| VII. Mobile-Centric UI for All Roles | **WARN** | PASS | `SupportConfigPage` uses dense 5–6 column grids; refactor to responsive stacked cards/sheets (`360–430 px`, `>= 44×44 px` touch targets). |

## Project Structure

### Documentation (this feature)

```text
specs/002-platform-config/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/requirements.md
└── contracts/config-api.md
```

### Target Source Files

```text
microservices/
├── services/gateway/src/index.ts                              # Restrict public /v1/config/catalog to GET; keep /v1/tax-profiles routed to finance-service (015); route /v1/config/postal/*
├── services/firebase-bridge/src/index.ts                      # Add paginated/unbounded query helper (fix 500-doc truncation on ref checks)
└── rust-services/services/config-service/src/main.rs          # Drop SQLite/OutboxWorker; migrate GeoHierarchy -> normalized Countries/States/Districts/Hubs/Villages/VillageRequests; add /v1/config/postal/*; RFC 4180 CSV + atomic bulk rollback; real before/after audit; canonical 007 gig statuses
firestore.rules                                                # Lock Countries/States/Districts/Hubs/Villages/ProductCategories/ProductUnits writes to false (backend-only); keep VillageRequests owner-create/read (delegate edits to firestore-rules-author)
app/
├── public/india-pincodes-index.json                           # Move server-side to config-service data asset & DELETE from PWA public bundle
└── src/
    ├── data/collections.ts & types/domain.ts                  # Add ProductCategory, ProductUnit, geofencePolygon on Village; remove GeoHierarchy refs
    ├── pages/support/SupportPages.tsx                         # Route all SupportConfigPage mutations through /v1; wire VillageRequests approve/reject & server-side postal lookup; mobile-first stacked layouts
    └── api/support.ts & microservices.ts                      # Align normalized geo, village-request, postal & bulk import API clients
```

## Complexity Tracking

No unjustified Constitution exceptions. Removing residual SQLite from `config-service`, migrating off `GeoHierarchy`, and removing direct client Firestore writes directly resolve Principles II, IV, and V.
