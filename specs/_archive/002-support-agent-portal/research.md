# Research & Technical Decisions: Support Agent Portal

**Feature**: `002-support-agent-portal` | **Date**: 2026-12-15

## 1. Existing Support Portal Surface & Backend Alignment

- **Decision**: Extend the existing `app/src/pages/support/SupportPages.tsx` console (and split/modularize cleanly where helpful under `app/src/pages/support/`) backed by `/v1` REST endpoints through `microservices/services/gateway` to the Rust domain services (`identity-service`, `orders-service`, `gigs-service`, `pamphlet-service`, `payouts-service`, `payments-service`, `config-service`, `governance-service`).
- **Rationale**: `SupportPages.tsx` already implements `SupportOpsPage`, `SupportCashPage`, `SupportConfigPage`, `SupportAuditPage`, and `SupportUsersPage`. Reusing the existing single-kernel PWA (`app/src/config/`, `app/src/api/`, `app/src/data/`) avoids duplicating Auth, App Check, or API client plumbing and satisfies Constitution Principles I, II, and V.
- **Alternatives considered**: Building a separate standalone Support web app or Firebase Hosting origin. Rejected by Constitution Principle II & Architecture Constraints (single Vite PWA in `app/`).

## 2. Support-to-Support View-Only & Operational Role Management

- **Decision**: Enforce at both UI (`SupportUsersPage`) and backend (`identity-service`) that:
  - Support accounts are provisioned strictly via backend/CLI/admin operations (never via portal UI).
  - Directory search (`GET /v1/users`) returns all roles (`supplier`, `driver`/`vehicle`, `merchant`, `buyer`, `support`).
  - `POST /v1/users` (or role-specific creation endpoints) allows Support to create `supplier`, `driver`/`vehicle`, `merchant`, and `buyer` accounts.
  - `PATCH /v1/users/:uid` and suspend/restore endpoints allow editing and suspending `supplier`, `driver`/`vehicle`, `merchant`, and `buyer` accounts, and return `403 PERMISSION_DENIED` if a Support caller attempts to edit or suspend a `support` account (including themselves).
- **Rationale**: Prevents peer privilege abuse or accidental Support lockouts while preserving full directory visibility for operational coordination.
- **Alternatives considered**: Allowing peer Support editing with self-exclusion only. Rejected per Clarification Session 2026-12-15 (Option B).

## 3. Logistics Entity Search & Creation Boundaries

- **Decision**: Provide unified search across all 8 entity categories (`inventory`, `gigs`, `pamphlets`, `routes`, `villages`, `shops`, `orders`, `payments`), while restricting portal creation forms to the 6 logistics/master entities (`inventory`, `gigs`, `pamphlets`, `routes`, `villages`, `shops`). `orders` and `payments` remain search/view and financial-review only.
- **Rationale**: Preserves Constitution Principle IV (server-calculated order pricing and gateway/custody-backed payment integrity) while giving Support full operational unblock capability for master data, routes, gigs, and rolling stock.
- **Alternatives considered**: Allowing Support to manually create `orders` and `payments` via `onBehalfOfId` forms. Rejected per Clarification Session 2026-12-15 (Option B).

## 4. Bulk Inventory Partial Commit vs. Bulk Configuration All-or-Nothing

- **Decision**:
  - **Bulk Inventory** (`POST /v1/suppliers/:supplierId/inventory/bulk`): Parse CSV/JSON in `app/` or upload payload to `pamphlet-service`; validate each row against mandatory SKU/product/quantity/price rules; upsert valid rows by `(supplierId, skuCode)`; isolate failed rows and return a structured row-level error report downloadable as CSV/JSON in the Support UI. Require a client-minted `idempotencyKey`.
  - **Bulk Configuration** (`POST /v1/config/bulk` or geo/plan bulk endpoint in `config-service`): Validate all rows before commit; reject the entire batch atomically if any row fails schema or coordinate bounds (`latitude` in `[-90, 90]`, `longitude` in `[-180, 180]`).
- **Rationale**: Aligns with Clarification Session 2026-12-15 (Option B for bulk inventory) so large supplier SKU catalogs are not blocked by a few malformed rows, while master geo/plan configuration stays strictly atomic.
- **Alternatives considered**: All-or-nothing for both, or partial commit for both. Rejected to balance onboarding throughput against master-config referential integrity.

## 5. Core Financial Actions (Beneficiary Verification & Payout/Payment Approvals)

- **Decision**: Scope Support financial actions in this release to:
  - Beneficiary payment method verification/blocking (`payouts-service`): inspect VPA/bank account verification status and account-holder name-match score, approve or block with a mandatory reason, respecting cooling periods.
  - Payout/payment approvals (`payouts-service` / `payments-service`): approve or reject pending payout requests, enforcing maker-checker separation (`callerId !== creatorId` and `callerId !== requesterId`) and dual-approval when amount exceeds `PAYOUT_SINGLE_APPROVAL_CEILING_INR`.
  - Settled transactions and `AuditLogEntry` remain strictly read-only; every read of another user's financial data and every mutation emits an immutable `AuditLogEntry` in the same backend transaction.
- **Rationale**: Satisfies Clarification Session 2026-12-15 (Option B) and Constitution Principle IV without expanding scope into manual UTR, refunds, or post-due credit relief in this release.
- **Alternatives considered**: Full financial suite including manual UTR, refunds, and credit relief. Deferred to a follow-up feature.
