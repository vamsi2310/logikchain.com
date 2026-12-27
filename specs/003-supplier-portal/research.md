# Research & Technical Decisions: Supplier Portal

**Feature**: `003-supplier-portal` | **Date**: 2026-12-16

## 1. Client Scope & Shared Contract Strategy
- **Decision**: Deliver the **Web App PWA** UI (`app/src/pages/supplier/SupplierPages.tsx`) backed by a single shared `/v1` REST contract in `microservices/` that future native Android (Kotlin/Compose) supplier screens can consume without API forks.
- **Rationale**: Satisfies Constitution Principle I (single `/v1` REST contract across web PWA and mobile) and the clarified feature scope (Web PWA UI in this release; native mobile UI deferred).
- **Alternatives Considered**: Building Kotlin/Compose supplier screens in the same release (rejected due to 2x UI/test surface and clarified scope).

## 2. Supplier Scoping & Cross-Organization Isolation
- **Decision**: Enforce `supplierId` scoping at both the API Gateway (`supplierProxyMiddleware` / caller profile injection) and inside every domain microservice handler by comparing the target resource's `supplierId` against the re-read `/UserProfiles/{callerUid}.supplierId` (falling back to `callerUid` for primary supplier accounts). Reject cross-supplier reads/writes with `403 FORBIDDEN`.
- **Rationale**: Prevents IDOR / horizontal privilege escalation across suppliers and honors Constitution Principle III (re-read caller profile on every mutation, reject non-`"approved"` callers).
- **Alternatives Considered**: Client-side query filtering only (rejected as insecure).

## 3. Dashboard Subscription UX & Upgrade Request Flow
- **Decision**: `SupplierDashboardPage` renders **only** the supplier's active subscription plan (`GET /v1/subscriptions/current` or `GET /v1/entitlements`) with current usage/limits and an **Upgrade** button. Clicking **Upgrade** opens the plan browser (`GET /v1/config/plans?targetRole=supplier`) and lets the supplier submit a tracked upgrade request (`POST /v1/subscriptions/upgrade-requests`) recorded in `AuditLogEntries` for Support/billing activation.
- **Rationale**: Keeps the dashboard uncluttered as requested while providing a clear, auditable upgrade path without requiring immediate online payment gateway checkout.
- **Alternatives Considered**: Immediate self-service Razorpay subscription checkout (deferred to a future billing iteration).

## 4. Pamphlet Stock Validation & Dispatch-Time Deduction
- **Decision**: On `POST /v1/pamphlets` and `PATCH /v1/pamphlets/:id`, `pamphlet-service` validates `allocatedQty <= InventoryItem.stockQty` for each SKU without decrementing `stockQty`. When the linked gig transitions to `DISPATCHED` (or an order is confirmed), `gigs-service` / `orders-service` triggers atomic stock deduction via `pamphlet-service` with `X-Idempotency-Key` protection.
- **Rationale**: Matches clarified behavior (validate at pamphlet creation, deduct on dispatch/order confirmation) and avoids orphaned stock locks for draft/cancelled pamphlets.
- **Alternatives Considered**: Immediate deduction on pamphlet creation (rejected per clarification).

## 5. Bulk Inventory Ingestion (Partial Commit + Upsert)
- **Decision**: Reuse/extend `POST /v1/suppliers/:supplierId/inventory/bulk` in `pamphlet-service` with `X-Idempotency-Key`, validating every CSV/JSON row, upserting valid rows by `(supplierId, skuCode)` in SQLite WAL + synchronous `firebase-bridge` flush, and returning `errors[]` for a client-generated downloadable CSV/JSON error report.
- **Rationale**: Aligns with the existing bulk inventory contract pattern and guarantees zero duplicate SKUs on re-upload (`SC-002`).
- **Alternatives Considered**: All-or-nothing rejection (rejected because a single bad row in 100+ SKUs would block valid catalog updates).

## 6. Partner Onboarding & Approval Gating
- **Decision**: Suppliers manage partners via `/v1/suppliers/:supplierId/partners` (`identity-service`). Creating a new `vehicle` or `merchant` partner sets `status: "pending"` and links `supplierId`; linking an existing user attaches `supplierId` without elevating `role`. Pending partners cannot execute protected actions or be assigned to active dispatch gigs until Support sets `status: "approved"`.
- **Rationale**: Preserves Constitution Principle III (`status === "approved"` required for all mutating operations) and prevents self-approval of unverified drivers/merchants.
- **Alternatives Considered**: Immediate `approved` status on supplier creation (rejected per clarification and security boundary).

## 7. Template-Driven Recurring Dispatch Schedules
- **Decision**: Store recurring schedule templates (`DispatchSchedule`) in `gigs-service` (`GET/POST/PATCH /v1/gigs/schedules`) and expose `POST /v1/gigs/schedules/:id/generate` for on-demand gig pre-staging (`idempotencyKey` prevents duplicate gigs for the same schedule + date).
- **Rationale**: Eliminates background cron complexity while giving suppliers one-click weekly/daily gig pre-staging with full review before dispatch.
- **Alternatives Considered**: Automatic background cron generation (rejected per clarification).
