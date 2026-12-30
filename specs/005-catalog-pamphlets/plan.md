# Implementation Plan: Catalog, Inventory & Pamphlets

**Branch**: `005-catalog-pamphlets` | **Date**: 2026-12-30 | **Spec**: [spec.md](./spec.md)

## Summary

Harden and align `pamphlet-service` (`:4004`), `app/` catalog/pamphlet screens, and `storage.rules` (with `018`) to the reverse-engineered `005-catalog-pamphlets` baseline: enforce `require_supplier_session` / `require_support_session` / `ensure_supplier_scope` on all mutations; move Support inventory creation and deactivation to direct Cloud Firestore writes via `firebase-bridge` (no SQLite interim writes for Support); fix missing `Products` outbox writes on `POST /v1/inventory` and `POST /v1/pamphlets/:id/deduct`; enforce stock allocation & SKU ownership validation on `PATCH /v1/pamphlets/:id`; persist `hsnCode`, `gstRate`, `gigId`, and `sealCode`; wire deactivate buttons in the UI; and reconcile TypeScript types in `app/src/types/domain.ts`.

## Technical Context

**Language/Version**: Rust 2021 (Axum, Tokio in `pamphlet-service`), TypeScript 5.7 (React 19, Vite 6), Node.js `>=22` (`gateway`, `firebase-bridge`)

**Primary Dependencies**: `logikchain-common` (`auth.rs`, `bridge_client.rs`, `db.rs`, `outbox.rs`, `sync.rs`), `firebase-bridge`, Cloud Firestore, Cloud Storage (`uploadProductImage`, 10 MB cap), dynamic selectors from `002-platform-config`

**Storage**: Target Cloud Firestore for Support/master catalog (`Products`, `Pamphlets`, `AuditLogEntries`); currently SQLite WAL (`pamphlet.db`: `products`, `pamphlets`, `bulk_import_batches`) + async/flushed outbox sync to Firestore

**Testing**: `cargo check`/`cargo test` in `pamphlet-service`, `tsc -b`, `vite build`, Storage rules tests (via `018`), Playwright `360–430 px` Supplier/Merchant/Buyer catalog E2E

**Target Platform**: Web PWA (`app/`, `360–430 px` primary viewport) + Cloud Run (`asia-south1`: `pamphlet-service`)

**Project Type**: Full-stack web application (`app/` + `microservices/rust-services/services/pamphlet-service`)

**Performance Goals**: Pamphlet list (`LIMIT 50`) and Product list (`LIMIT 200`) load cleanly on mobile data; live volume/weight/value calculations run instantaneously on edits

**Constraints**: Web PWA only; 10 MB max product image; non-negative stock floor; idempotent bulk import & dispatch deduction; Support mutations online-only directly against Cloud Firestore

**Scale/Scope**: `pamphlet-service/src/main.rs`, `InventoryCard.tsx`, `PamphletCard.tsx`, `PamphletPreviewModal.tsx`, `SupplierPages.tsx`, `app/src/types/domain.ts`, `app/src/api/microservices.ts`

## Constitution Check (Honest Baseline vs Planned State)

| Principle | Current Code | Planned State | Notes / Remediation |
| :--- | :---: | :---: | :--- |
| I. Contract-First & Single Source of Truth | **WARN** | PASS | `domain.ts` `Product`/`Pamphlet` drift from API payloads; `hsnCode`/`gstRate`/`gigId`/`sealCode` dropped in SQLite. Remediated by `contracts/catalog-api.md` and `data-model.md`. |
| II. Thin Clients & Official-Client Boundary | **WARN** | PASS | `SupplierPages.tsx` merges direct Firestore reads with REST API; `storage.rules` `/products/{supplierId}/...` fails to call `isSupplierOwner()`. Lock writes to owning Supplier/Support (coordinated with `018`). |
| III. Server-Authoritative Security & App Check | **FAIL** | PASS | `POST/PATCH/deactivate/deduct` on pamphlets and `POST/PATCH/stock` / `inventory/:sku_id/deactivate` lack auth/scope checks. Enforce `require_supplier_session`, `require_support_session`, and `ensure_supplier_scope`. |
| IV. Financial Integrity & Audit Immutability | **WARN** | PASS | `bulk_import_batches` lacks `UNIQUE (idempotency_key, supplier_id)` and shares table with `deduct_`; `POST /v1/pamphlets/:id/deduct` omits `Products` outbox event. Fix uniqueness & atomic outbox/audit writes. |
| V. Service Isolation & Direct Firebase Persistence | **FAIL** | PASS | Support endpoints (`POST /v1/inventory`, `/deactivate`) write to SQLite + outbox instead of direct Cloud Firestore via `firebase-bridge`. Migrate Support paths to direct Firestore writes. |
| VI. Verification, Type Safety & Env Isolation | **WARN** | PASS | Add unit tests for over-allocation, cross-supplier bulk rejection, SKU rename propagation, and idempotent deduction. |
| VII. Mobile-Centric UI for All Roles | **PASS** | PASS | `PamphletPreviewModal`, `InventoryCard`, and `PamphletCard` already target mobile widths with `44×44 px` modal close control; verify bulk-import table/error UX at `360 px`. |

## Project Structure

### Documentation (this feature)

```text
specs/005-catalog-pamphlets/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/requirements.md
└── contracts/catalog-api.md
```

### Target Source Files

```text
microservices/rust-services/services/pamphlet-service/src/main.rs   # Auth/scope guards; direct Firestore Support paths; fix outbox omissions & PATCH allocation check; persist hsnCode/gstRate/gigId/sealCode; unique idempotency constraint
app/src/
├── types/domain.ts                                                 # Align Product & Pamphlet TS types to canonical API shape
├── api/microservices.ts                                            # Add deactivateInventory & deactivatePamphlet wrappers
└── pages/supplier/{InventoryCard,PamphletCard,SupplierPages}.tsx   # Wire deactivate actions; unify low-stock threshold; remove direct Firestore merge once API paginated
```

## Complexity Tracking

No unjustified Constitution exceptions. Fixing missing auth guards, outbox omissions, and direct Firestore Support writes directly resolves Principles II–V.
