# Feature Specification: Supplier Portal

**Feature Branch**: `003-supplier-portal`  
**Created**: 2026-12-16  
**Status**: Draft  
**Input**: User description: "Build the Supplier Portal for the Logikchain Web App PWA, enabling approved supplier organizations to manage their end-to-end rural commerce, fleet dispatch, partner network, and financial operations strictly scoped to their own supplierId. Client scope is strictly the Web App PWA (desktop-first console, responsive on smaller viewports); native mobile apps are also in scope, so consider an approach that fits both. Access is restricted to authenticated users with role 'supplier' and status 'approved'. Core capabilities: 1. Supplier Dashboard & Subscription Overview (only show active subscription plan, and an upgrade button to browse other subscription plans and rates); 2. Inventory & Catalog Management (Single + Bulk); 3. Routes & Recurring Dispatch Schedules; 4. Delivery Gigs & Pamphlet Manifests; 5. Partner Network Management (Drivers/Vehicles & Merchants/Shops); 6. Supplier Finance (Merchant Credit, Payouts & Ledger)."

## Clarifications

### Session 2026-12-16

- Q: Should this release build only the Web App PWA screens on a shared backend contract that native mobile apps can also consume, or should it also implement native Android supplier screens in the same release? → A: Build the Web App PWA UI and shared mobile-ready backend contracts in this release; defer native Android UI to a separate feature (Option A).
- Q: When a supplier clicks the Upgrade button and selects a higher-tier subscription plan, what should happen next? → A: Request-based upgrade: suppliers can submit a plan upgrade request that records an audit entry for Support/billing activation (Option B).
- Q: When a supplier attaches a pamphlet manifest to a delivery gig, when should the allocated SKU quantities be reserved or deducted from available inventory? → A: Validate against current stock at pamphlet creation, and deduct inventory only when the gig is dispatched or orders are confirmed (Option B).
- Q: When a supplier onboards a new vehicle/driver or merchant/shop partner, how should the partner account be created or linked? → A: Create-or-link with Support approval gating: suppliers can link existing partners or create new `vehicle`/`merchant` partners in `pending` status (blocked from protected actions and active dispatch until Support approves them) (Option B).
- Q: How should recurring dispatch schedules create delivery gigs? → A: Template-driven on-demand generation: suppliers save recurring schedule templates and trigger gig generation on demand to pre-stage upcoming gigs (Option B).
- Q: How should the gig's estimated total weight be calculated if a SKU in the pamphlet does not have an explicit weight in kilograms? → A: Make `Unit` a Support-controlled configuration dropdown (with standard unit weight) alongside `Category`, and capture handling attributes (`isPerishable`, `needsRefrigeration`, `isFragile`, `needsServedHot`) directly in the inventory addition form.
- Q: Can a supplier configure and save a gig with a route and pamphlet before assigning a driver, or must a driver be assigned at gig creation time? → A: Driver assignment is optional when configuring/saving a gig, and mandatory (along with all required pre-departure checks) when starting the gig (Option A).
- Q: Which pre-departure checks should be required before a supplier can start a gig? → A: Core checks always required (manifest checked, waybill signed), plus dynamic checks triggered by pamphlet SKU handling flags: temperature/hot-hold check if any item is perishable/needs refrigeration/needs to be served hot, and fragile handling check if any item is fragile (Option B).
- Q: What is the complete lifecycle of a delivery gig, including its statuses and how it updates as the vehicle reaches different locations? → A: A gig progresses through `draft` → `scheduled` → `running` (merges pre-start staffed and active transit) → `completed` (or `suspended` on exception), while tracking per-stop location progress across the route's ordered villages (`currentVillageIndex` and `currentVillageStatus`: `none` → `arriving` → `reached` → `left`), triggered by Supplier actions (configure, assign, start, suspend), Driver/Vehicle actions or geofence/location check-ins (acknowledge, arriving, reached, left, complete), and Support/system interventions.
- Q: Should the assigned driver be required to explicitly acknowledge the gig before the supplier can start it, or can the supplier start the gig as soon as an approved driver and pre-departure checks are complete? → A: Hard gate — the assigned driver must explicitly acknowledge the gig in their app (`driverAcknowledgedAt`) before the supplier can start departure (`running` with active stop tracking), ensuring driver accountability for delivery, cash collection, and in-app logging (Option A).
- Q: How should village stop location updates (`arriving`, `reached`, `left`) be triggered and who is authorized to perform them? → A: Automatic geofence only — location telemetry/geofencing around each village automatically transitions `arriving`, `reached`, and `left`; the driver cannot manually advance village stops and can only raise an issue/problem (e.g., vehicle breakdown), which notifies both the supplier and Support.
- Q: What information and reconciliations must be completed before a running gig can transition to `completed`? → A: Reconciliation gate — final village stop reached/left plus all gig orders resolved to a terminal outcome (delivered or failed/returned, with failure/return reason optional) and collected cash plus unsold pamphlet stock reconciled (Option B, reason optional).
- Q: How should the gig status represent the stages between `scheduled` and `completed`? → A: Update (2026-12-18): Merge `created` and `started` into a single `running` status so the primary gig lifecycle is `draft` → `scheduled` → `running` → `completed` (plus `suspended` on exception), with `driverAcknowledgedAt` and `currentVillageStatus` distinguishing pre-departure vs active transit.
- Q: When a gig is `suspended` mid-route (e.g., due to a truck breakdown or Support hold), who can resume it and what is required if a replacement vehicle/driver is assigned? → A: Supplier or Support can resume operational holds while Support-initiated holds require Support to lift, resuming at the saved `currentVillageIndex`. Vehicles are not permanently linked to drivers: Supplier, Support, or the current Driver may reassign the gig's driver (requiring the new driver to acknowledge via `driverAcknowledgedAt`), or the gig can resume with just a vehicle number update while keeping the same driver account (Option B, extended).
- Update (2026-12-18): Suppliers (and Support on their behalf) MUST schedule a gig at least 24 hours in advance; scheduled gigs MUST be visible to the assigned driver (if assigned), merchants, and buyers in the route, and notifications MUST be sent to buyers and merchants in the route's list of villages.
- Update (2026-12-18): Supplier Inventory, Pamphlets, and Gigs workspaces MUST each provide search and filter controls (by text query plus domain filters such as category/stock/handling flags for inventory, allocation/handling flags for pamphlets, and status/route for gigs).
- Update (2026-12-18): Merge `created` and `started` gig statuses into `running` (`draft` → `scheduled` → `running` → `completed`, plus `suspended` for holds).
- Update (2026-12-23): **Only `scheduled` and `running` Gigs** are visible to **Buyers** and **Merchants** (`draft`, `completed`, and `suspended` Gigs are hidden from Buyer/Merchant browsing). **Merchants** can place new wholesale orders on **`scheduled` Gigs only**, while **Buyers** can place retail orders on **both `scheduled` and `running` Gigs** (until the Gig reaches the Buyer's village).
- Q: If a `running` Gig is `suspended` mid-route, should Buyers and Merchants with existing orders still see its status? → A: Option B — Hide `suspended` Gigs from browsing/new orders, while showing a **"Paused / Delayed"** status on existing order tracking for affected Buyers and Merchants.
- Update (2026-12-23 — Direct Inventory Wholesale Orders): **Merchants** can place wholesale orders **directly against Supplier Inventory** (not limited to items already on a Gig's Pamphlet). If a **`scheduled` Gig** already exists for the Merchant's **Route**/village, the wholesale order MUST be **automatically added to that Gig's Pamphlet** (updating load weight/value and manifest). If no `scheduled` Gig exists yet for that Route, the order enters `pending_dispatch` status (reserving inventory) and appears in the Supplier's **Pending Wholesale Demand** queue grouped by Route/village so the Supplier can create a `scheduled` Gig from real demand (auto-populating its Pamphlet with the pending orders plus optional extra stock for Buyers).
- Q: When multiple `scheduled` Gigs exist for a Route (before cutoff), which Gig's Pamphlet receives a direct-inventory wholesale order? → A: Option A — Auto-attach to the earliest upcoming `scheduled` Gig on that Route whose `wholesaleOrderCutoffAt` has not passed.
- Q: How long should an un-dispatched `pending_dispatch` wholesale order reserve Supplier Inventory if no Gig is scheduled? → A: Option B — Hold for 7 days (sending a reminder to the Supplier), then auto-cancel, release reserved Inventory, and refund if prepaid.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Supplier Dashboard & Active Subscription Overview (Priority: P1)

An approved supplier signs into the Supplier Portal (on the Web App PWA or a native mobile client) and lands on their organization-scoped dashboard. The dashboard presents a live operational summary—active delivery gigs, pending orders and deliveries, low-stock SKUs, pending merchant credit requests, and current payout balances—alongside their **active subscription plan only** (showing current limits and status) and an **Upgrade** button to browse other available subscription plans and rates.

**Why this priority**: The dashboard is the supplier's daily command center for spotting operational bottlenecks, stock shortages, and subscription capacity at a glance before taking action.

**Independent Test**: Can be fully tested by signing in as an approved supplier, verifying that all summary metrics reflect only that supplier's organization, confirming only the active subscription plan is displayed on the dashboard, and clicking the Upgrade button to browse alternative plans and rates.

**Acceptance Scenarios**:

1. **Given** an authenticated, approved supplier, **When** they open the Supplier Dashboard, **Then** they see live counts and summaries for active gigs, pending orders/deliveries, low-stock SKUs, pending merchant credit requests, and payout balances scoped exclusively to their supplier organization.
2. **Given** a supplier viewing the subscription section on the dashboard, **When** the page loads, **Then** only their currently active subscription plan (with its limits and status) is displayed alongside an Upgrade button, without cluttering the dashboard with inactive plan cards.
3. **Given** a supplier clicking the Upgrade button, **When** the plan browser opens and they select a plan to upgrade to, **Then** all other eligible supplier subscription plans and their rates/limits are displayed for comparison and they can submit a tracked upgrade request for Support/billing activation.

---

### User Story 2 - Inventory & Catalog Management (Single & Bulk) (Priority: P1)

A supplier searches, creates, edits, and archives SKUs in their warehouse inventory (using the "Add SKU to Warehouse Inventory" form with SKU Name, Category selected from Support-controlled product categories, Unit selected from Support-controlled units, Retail (₹), Wholesale (₹), Qty, and handling flags—perishable/needs refrigeration, fragile, needs to be served hot—plus optional SKU code, HSN code, and product image) and bulk-uploads inventory catalogs via CSV or JSON with row-level validation, upsert-by-SKU, partial commit for valid rows, and a downloadable row-level error report for any failed rows.

**Why this priority**: Accurate SKU pricing and stock levels are prerequisites for pamphlet allocation, merchant ordering, and gig fulfillment.

**Independent Test**: Can be fully tested by creating and editing a single SKU, archiving a discontinued SKU, and uploading a mixed valid/invalid bulk inventory file to verify valid rows upsert by SKU while failed rows are returned in a downloadable error report.

**Acceptance Scenarios**:

1. **Given** an approved supplier in the Warehouse Inventory workspace, **When** they create or edit a SKU with mandatory attributes (SKU Name, Category selected from active Support-configured categories, Unit selected from active Support-configured units, Retail price, Wholesale price, Qty, and handling flags: perishable/needs refrigeration, fragile, needs to be served hot) and optional attributes (SKU code, HSN code, image), **Then** the SKU is saved to their organization's catalog and immediately available for pamphlet allocation.
2. **Given** a supplier uploading a bulk inventory CSV or JSON file containing both valid and invalid rows, **When** validation completes, **Then** valid rows are committed (upserting existing items by SKU code without duplicates), invalid rows are isolated, and a downloadable row-level error report is generated.
3. **Given** a supplier attempting to archive an active SKU, **When** they confirm the action, **Then** the SKU is marked archived and excluded from new pamphlet allocations while preserving historical order references.

---

### User Story 3 - Delivery Routes & Recurring Dispatch Schedules (Priority: P1)

A supplier creates, edits, and activates or deactivates delivery routes ordered by platform-configured villages, along with estimated duration and distance, and configures recurring dispatch schedules (days/times, default route, default vehicle/driver) to pre-stage or generate delivery gigs.

**Why this priority**: Routes and recurring schedules standardize rural last-mile coverage and eliminate repetitive manual gig setup for daily/weekly dispatches.

**Independent Test**: Can be fully tested by creating a multi-village route from platform-configured villages, toggling its active status, and saving a recurring dispatch schedule linked to that route and an approved driver/vehicle.

**Acceptance Scenarios**:

1. **Given** an approved supplier creating a delivery route, **When** they select an ordered sequence of platform-configured villages and enter route name, estimated duration, and distance, **Then** the route is saved and can be activated or deactivated for gig dispatch.
2. **Given** a supplier configuring a recurring dispatch schedule, **When** they specify dispatch days/times, a default active route, and a default vehicle/driver, **Then** the schedule template is persisted and the supplier can trigger on-demand generation to pre-stage upcoming gigs.

---

### User Story 4 - Delivery Gigs, Pamphlet Manifests & Pre-Departure Gate (Priority: P1)

A supplier configures a delivery gig with an active **route** and a **pamphlet** manifest (with allocated SKU quantities and seal code, preventing over-allocation beyond available inventory), which automatically **estimates the total weight and total value** of the gig. The supplier can then **start the gig** by assigning an approved **driver/vehicle** and completing all **required pre-departure checks** (manifest check, temperature/quality check, and signed waybill), while monitoring real-time gig custody and delivery progress.

**Why this priority**: Gigs, pamphlet manifests, load estimates, and pre-departure checks represent the core physical dispatch and inventory custody workflow connecting supplier stock to drivers, merchants, and buyers.

**Independent Test**: Can be fully tested by configuring a gig with a route and pamphlet, verifying the estimated total weight and value update from the pamphlet's SKUs, confirming start is blocked when a driver or any required check is missing, and starting the gig once driver and checks are complete.

**Acceptance Scenarios**:

1. **Given** an approved supplier configuring a delivery gig, **When** they select an active route, attach a pamphlet manifest, and specify start date/time without a driver assigned yet, **Then** the gig is saved in `draft` status and displays its estimated total weight and total value calculated from the pamphlet's allocated SKUs and configured unit weights; **When** an approved driver/vehicle is assigned (without 24h+ `scheduled` publishing), the gig transitions to `running` (awaiting driver acknowledgment and pre-departure checks).
2. **Given** a supplier creating or updating a pamphlet manifest for a gig, **When** they allocate SKU quantities and enter a seal code, **Then** the system validates that allocated quantities do not exceed current available SKU stock (blocking over-allocation) and deducts inventory when the gig is started/dispatched or orders are confirmed.
3. **Given** a configured gig ready for dispatch, **When** the supplier attempts to start the gig without an assigned approved driver/vehicle, without explicit driver acknowledgment (`driverAcknowledgedAt`), or without completing all required pre-departure checks (manifest checked and waybill signed always required, plus temperature/hot-hold check if any pamphlet item is perishable/needs refrigeration/needs to be served hot, and fragile handling check if any item is fragile), **Then** the system blocks starting the gig and highlights the missing requirements.
4. **Given** a gig with an assigned approved driver/vehicle, explicit driver acknowledgment (`driverAcknowledgedAt`), and all required pre-departure checks completed, **When** the supplier clears pre-departure and starts the gig, **Then** the gig is in `running` status (active transit), inventory is deducted, `currentVillageIndex` initializes at the first stop (`0`) with `currentVillageStatus` set to `arriving` (or `none` prior to departure), and the supplier sees real-time custody state, linked orders, merchant orders, and handover progress.
5. **Given** a `running` gig en route along its ordered village stops, **When** the vehicle's GPS/location telemetry enters or exits the geofence for the current village stop, **Then** `currentVillageStatus` transitions automatically and monotonically (`arriving` → `reached` → `left`), `arrivingTimes` records the timestamp for that village, `reached` notifies village merchants/buyers (`gig_arrival`) and unlocks order/custody handovers at that stop, and `left` advances `currentVillageIndex` to the next village (setting `currentVillageStatus` to `arriving`).
6. **Given** a `running` gig that completes its final village stop (`currentVillageIndex` at the last village with `currentVillageStatus` = `left`) or encounters a mid-route exception (such as a vehicle breakdown reported by the driver or a Support/Supplier hold), **When** final reconciliation is confirmed, **Then** the gig transitions to `completed`; **When** the driver raises a problem/breakdown alert or Support/Supplier places a hold, **Then** both the supplier and Support are notified immediately and the gig transitions to `suspended` with a mandatory `suspensionReason`, freezing stop progression until resolved.

---

### User Story 5 - Partner Network Management (Vehicles & Merchants) (Priority: P2)

A supplier searches, onboards/links, and edits operational partners scoped to their own organization—specifically vehicles/drivers (with vehicle registration number and assigned route or village) and merchants/shops (with assigned village, shop details, and tax/GSTIN metadata)—and views each partner's approval/suspension status without being able to elevate roles or modify Support or other suppliers' accounts.

**Why this priority**: Suppliers depend on a verified network of local drivers and village merchants to execute deliveries and fulfill rural demand.

**Independent Test**: Can be fully tested by onboarding a new vehicle/driver and a merchant/shop under the supplier's organization, editing their operational metadata, and verifying that cross-supplier or role-escalation edits are rejected.

**Acceptance Scenarios**:

1. **Given** an approved supplier in the Partners workspace, **When** they search or filter their linked vehicles/drivers and merchants/shops, **Then** matching partner records with their current status (pending, approved, suspended) are displayed.
2. **Given** a supplier onboarding or editing a partner within their organization, **When** they link an existing partner or create a new `vehicle` or `merchant` partner with valid required details, **Then** the partner is linked to the supplier's organization (`pending` status for newly created accounts, blocked from protected actions and active dispatch until Support approves them).
3. **Given** a supplier attempting to modify a partner belonging to another supplier, change a user's system role, or access Support accounts, **When** the action is submitted, **Then** the system rejects the request and records an audit event.

---

### User Story 6 - Supplier Finance: Merchant Credit, Payouts & Ledger (Priority: P2)

A supplier reviews and manages merchant credit limits and credit requests within supplier-scoped credit rules, manages their own beneficiary payment methods (bank accounts or UPI VPAs) subject to verification status and cooling-period rules, submits payout requests without self-approving payouts or overwriting settled transactions, and views/exports read-only settled payments, payout history, and financial ledger entries with gateway and UTR references.

**Why this priority**: Financial visibility, controlled merchant credit, and compliant payout requests ensure suppliers are paid accurately while upholding segregation of duties and ledger immutability.

**Independent Test**: Can be fully tested by reviewing a merchant credit request, adding a beneficiary payment method (verifying cooling-period/verification status enforcement), submitting a payout request (verifying self-approval is blocked), and exporting a read-only ledger statement.

**Acceptance Scenarios**:

1. **Given** a supplier reviewing pending merchant credit requests, **When** they approve or adjust a merchant's credit limit within allowed bounds, **Then** the updated limit takes effect and is recorded in the audit trail.
2. **Given** a supplier managing beneficiary payment methods and payouts, **When** they add a payment method, **Then** it enters verification/cooling-period checks before payouts can be disbursed to it, and **When** they submit a payout request, **Then** they cannot approve their own payout.
3. **Given** a supplier viewing settled payments, payout history, or financial ledger entries, **When** they inspect or export statements, **Then** all settled amounts, timestamps, and gateway/UTR references are strictly read-only and cannot be modified.

---

### Edge Cases

- **Cross-Supplier Isolation**: Any attempt by a supplier to read, update, or delete inventory, routes, gigs, pamphlets, partners, credit records, or payouts belonging to another `supplierId` MUST be rejected.
- **Unapproved or Suspended Supplier Access**: Users whose `role` is not `supplier` or whose `status` is not `approved` MUST be blocked from all Supplier Portal mutations and restricted views.
- **Pamphlet Over-Allocation & Concurrent Edits**: Allocating more units of a SKU across pamphlets than available stock MUST be prevented; duplicate submissions using the same idempotency key MUST NOT double-allocate stock or duplicate records.
- **Bulk Inventory Partial Failure & Re-Upload**: Re-uploading the same bulk inventory file MUST upsert by SKU code without creating duplicate SKUs, commit valid rows, and provide a downloadable row-level error report for invalid rows.
- **Financial Segregation & Cooling Periods**: A supplier MUST NOT be able to approve their own payout request, disburse to an unverified or cooling-period-locked beneficiary account, or alter settled ledger/payment records.
- **Multi-Client Parity**: Actions initiated from either the Web App PWA or native mobile clients MUST enforce identical validation, authorization, idempotency, and audit rules against the shared backend contract.
- **Out-of-Order or Duplicate Location Updates**: Transitioning a village stop out of sequence (e.g., `left` before `reached`, or advancing `currentVillageIndex` past an unvisited stop without an explicit skip/exception) MUST be rejected; duplicate or offline-replayed stop updates from mobile clients MUST be deduplicated via idempotency keys and monotonic timestamps.
- **Suspended Gig Mid-Route**: When a gig is `suspended`, further village stop transitions and new order/cash handovers MUST be blocked while preserving existing custody records and `currentVillageIndex`. Operational holds may be resumed by the Supplier or Support, whereas Support-initiated holds MUST only be lifted by Support. Because vehicles are not linked to drivers, the Supplier, Support, or current Driver may reassign the driver (clearing `driverAcknowledgedAt` so the new driver must acknowledge before resuming), or the gig may resume with just a `vehicleNumber` update while keeping the same driver account.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST restrict Supplier Portal access to authenticated users holding an approved `supplier` role and scope all queries and mutations strictly to the caller's own `supplierId`.
- **FR-002**: System MUST provide a Supplier Dashboard displaying live organization-scoped operational summaries (active gigs, pending orders/deliveries, low-stock SKUs, pending merchant credit requests, payout balances) and ONLY the supplier's currently active subscription plan alongside an Upgrade button to browse other available plans and rates and submit a tracked plan upgrade request for Support/billing activation.
- **FR-003**: Suppliers MUST be able to search and filter warehouse inventory SKUs (by text query on name/SKU code/HSN/unit, category, stock level, and handling flags), and create, edit, and archive warehouse inventory SKUs (SKU Name, Category selected from active Support-configured product categories, Unit selected from active Support-configured units, Retail price, Wholesale price, Qty, handling flags: `isPerishable`, `needsRefrigeration`, `isFragile`, `needsServedHot`, and optional SKU code, HSN code, image) and bulk-upload inventory via CSV/JSON with row-level validation, upsert-by-SKU, partial commit of valid rows, and a downloadable row-level error report for failed rows.
- **FR-004**: Suppliers MUST be able to create, edit, and activate/deactivate delivery routes composed of ordered platform-configured villages (with estimated duration and distance) and configure recurring dispatch schedule templates (days/times, default route, default vehicle/driver) with on-demand gig generation to pre-stage upcoming gigs.
- **FR-005**: Suppliers MUST be able to search and filter delivery gigs (by Gig ID, title, vehicle, driver, status, and route) and pamphlets (by title, description, allocated SKU, and handling/allocation filters), configure and save delivery gigs with an active route and a pamphlet manifest (with driver assignment optional at creation time, estimating the gig's total weight and total value from allocated SKU quantities, Support-configured unit weights, and prices, while blocking over-allocation beyond available inventory), and start departure only after assigning an approved driver/vehicle, receiving explicit driver acknowledgment (`driverAcknowledgedAt`), and completing all required pre-departure checks (manifest checked and waybill signed always required, plus dynamic temperature/hot-hold check when any pamphlet item is perishable/needs refrigeration/needs to be served hot and fragile handling check when any item is fragile)—deducting inventory on start/dispatch or order confirmation and surfacing live custody/delivery status.
- **FR-006**: Suppliers MUST be able to search, onboard/link (linking existing users or creating new `vehicle` drivers and `merchant` shops in `pending` status until Support approves them), and edit operational partners scoped to their own organization and view partner status, while being blocked from modifying other suppliers' partners, elevating user roles, or accessing Support accounts.
- **FR-007**: Suppliers MUST be able to review and manage merchant credit limits/requests within supplier-scoped credit rules.
- **FR-008**: Suppliers MUST be able to manage beneficiary payment methods (subject to verification and cooling-period rules) and submit payout requests without being able to self-approve payouts or modify settled financial records.
- **FR-009**: Suppliers MUST be able to view and export read-only settled payments, payout history, and financial ledger entries including gateway and UTR references.
- **FR-010**: Every mutating Supplier Portal operation MUST require a unique idempotency key, re-verify caller authorization on the server, and record an immutable audit entry with actor identity, target record, before/after state, and timestamp.
- **FR-011**: All Supplier Portal capabilities MUST be backed by a single shared platform contract usable consistently by both the Web App PWA and future native mobile clients; this release delivers the Web App PWA UI and the shared backend contract.
- **FR-012**: Every user story (`US1`–`US6`), API contract, authorization boundary (`supplierId` isolation, `pending` partner gating, financial segregation), and UI workflow MUST have automated test coverage (unit/integration tests, API contract tests, and end-to-end UI tests).
- **FR-013 (Gig Lifecycle & Status State Machine)**: System MUST enforce a deterministic delivery gig status lifecycle (`draft` → `scheduled` → `running` → `completed`, plus `suspended` on hold/exception):
  - `draft`: Initial configured state when a gig is created from an active route and pamphlet without a driver/vehicle assigned (no inventory deducted).
  - `scheduled`: Published advance-schedule state (at least 24 hours before scheduled departure) with a wholesale order cutoff time strictly before the scheduled start time; visible to the assigned driver (if assigned), merchants, and buyers in the route, and notifies buyers and merchants in the route's villages so merchants can place wholesale orders before the cutoff.
  - `running`: Active operational state (merging the former `created` and `started` states) entered when an approved driver/vehicle is assigned or when pre-departure is cleared after `driverAcknowledgedAt` and all required pre-departure checks pass (clearing pre-departure triggers inventory deduction and initializes stop tracking at `currentVillageIndex = 0`).
  - `completed`: Terminal state entered after the final village stop is completed/left, all gig orders are resolved to a terminal outcome (delivered or failed/returned, with failure/return reason optional), and collected cash plus unsold pamphlet stock custody are reconciled.
  - `suspended`: Exception/hold state entered by the supplier, assigned driver, or Support with a mandatory `suspensionReason`, pausing stop progression and notifying affected stakeholders until resumed or closed. Operational holds can be resumed by the supplier or Support (Support-initiated holds require Support to lift), continuing from the saved `currentVillageIndex`; if the driver is changed, the new driver must acknowledge (`driverAcknowledgedAt`), whereas updating only `vehicleNumber` with the same driver resumes without re-acknowledgment.
  Invalid backward or terminal-state transitions (e.g., `completed` → `running`, or `draft` → `completed`) MUST be rejected.
- **FR-014 (Location-Based Stop Progression)**: While a gig is `running`, the system MUST track location progress across the route's ordered `villages` array using `currentVillageIndex` (0-based stop index), `currentVillageStatus` (`none` → `arriving` → `reached` → `left`), and `arrivingTimes` (per-village timestamp map). Moving to `left` at stop $i$ MUST advance `currentVillageIndex` to $i + 1$ with `currentVillageStatus` reset to `arriving` (or `none`) until the final stop is `left`.
- **FR-015 (Actors & Update Triggers for Gig & Location Transitions)**:
  - **Supplier**: Creates/edits `draft` gigs, assigns/reassigns approved drivers and `vehicleNumber` (vehicles are not linked to driver accounts), completes pre-departure checks, triggers departure in `running`, and can `suspend` or resume operational holds within their `supplierId`.
  - **Assigned Driver / Vehicle (Mobile App)**: Acknowledges gig assignment (`driverAcknowledgedAt`), handles physical delivery and cash collection/logging at `reached` stops, may reassign the gig to another approved driver (requiring the new driver to acknowledge), and can raise a problem/exception alert (e.g., truck breakdown), which notifies both the supplier and Support. The driver does NOT manually advance village stop statuses (`arriving`, `reached`, `left`).
  - **Automatic Geofence / Location Telemetry**: Automatically triggers `arriving`, `reached`, and `left` transitions based on the vehicle's GPS proximity to each village's configured coordinates/geofence radius.
  - **Support / System**: May `suspend` a gig on SLA breach or operational dispute (Support-initiated holds require Support to lift), may reassign the gig's driver or `vehicleNumber`, automatically emits stakeholder notifications (`gig_assignment`, `gig_arrival`, `gig_suspension`, and driver problem alerts), and updates merchant/buyer ETA and handover eligibility when a village transitions to `arriving` or `reached`.
- **FR-016 (Downstream Side-Effects on Location Updates)**: Transitioning a village stop to `reached` MUST enable order delivery confirmation and cash/goods custody handover for merchants and buyers in that village; transitioning to `left` MUST close pending arrival alerts for that village and update the active target village for downstream ETA tracking.
- **FR-017 (24-Hour Advance Gig Scheduling, Visibility & Route Notifications)**: Suppliers MUST schedule delivery gigs at least 24 hours in advance of the scheduled departure time (the system MUST reject gigs scheduled with less than 24 hours' lead time) and set a wholesale order cutoff time strictly before the scheduled start time during gig creation/edit, transitioning the gig to `scheduled`. Once `scheduled`, the gig MUST be visible to the assigned driver (if assigned), merchants, and buyers in the gig's route, and the system MUST notify all buyers and merchants in the route's list of villages.
- **FR-018 (Direct-Inventory Wholesale Orders & Auto-Attachment to Scheduled Gig Pamphlets)**: Suppliers MUST see all **Merchant** wholesale orders placed directly against their warehouse **Inventory**:
  - When a `scheduled` **Gig** already exists serving the **Merchant**'s **Route**/village (and `now <= wholesaleOrderCutoffAt`), the system MUST automatically attach the wholesale order to that **Gig**'s **Pamphlet**, updating estimated total weight/value and manifest stock reservations.
  - When no `scheduled` **Gig** exists yet for that **Route**/village (or cutoff has passed for the next run), the wholesale order MUST be stored in `pending_dispatch` status (reserving **Inventory** quantity so it cannot be double-allocated) and surfaced in the **Supplier**'s **Pending Wholesale Demand** queue grouped by **Route**/village with total weight, value, and order count.
  - **Suppliers** MUST be able to create a new **Gig** directly from selected `pending_dispatch` wholesale orders, pre-populating the **Gig**'s **Pamphlet** with those orders (plus optional additional SKUs/quantities for **Buyer** retail orders).

### Key Entities

- **SupplierOrganization**: Approved supplier entity identified by `supplierId`, holding active subscription plan state, operational boundaries, and financial balances.
- **SubscriptionPlan**: Platform-defined tier with rate, billing cycle, and operational limits; only the active plan is shown on the dashboard, with other plans browsable via the Upgrade flow.
- **InventoryItem**: Supplier-scoped SKU record with SKU code, name, unit, base price, stock quantity, optional category/HSN/image, and archive status.
- **BulkImportBatch**: Supplier-scoped bulk inventory upload tracking total/valid/failed row counts, upsert status, and downloadable row-level error diagnostics.
- **DeliveryRoute & DispatchSchedule**: Ordered sequence of platform-configured villages with duration/distance metadata, and recurring schedule rules linking days/times to a default route and vehicle/driver.
- **DeliveryGig & Pamphlet**: Scheduled dispatch unit linking a route, pamphlet manifest (with estimated total weight and total value), optional-at-draft/mandatory-at-start approved driver and independent `vehicleNumber` (vehicles are not linked to drivers), required pre-departure checks (core: manifest, waybill; dynamic: temperature/hot-hold and fragile checks from SKU handling flags), and start time, paired with allocated SKU quantities and seal codes. Tracks full lifecycle `status` (`draft`, `scheduled`, `running`, `completed`, `suspended`), `driverAcknowledgedAt`, `suspensionReason`, per-stop location progress (`currentVillageIndex`, `currentVillageStatus`: `none` | `arriving` | `reached` | `left`), `arrivingTimes`, and live custody state.
- **SupplierPartner**: Operational `vehicle` (driver) or `merchant` (shop) account linked to a `supplierId`, carrying role-specific metadata (vehicle registration, village, shop details, GSTIN) and approval status.
- **SupplierFinancialRecord**: Merchant credit limit/request, beneficiary payment method (with verification and cooling-period status), payout request, and read-only settled payment/ledger entry.
- **AuditLogEntry**: Append-only audit record capturing every supplier mutation with actor, organization scope, before/after values, and timestamp.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Approved suppliers can view their live operational dashboard (including active subscription status and Upgrade plan browser) within 3 seconds of opening the portal.
- **SC-002**: Suppliers can bulk-upload a catalog of 100+ SKUs with 100% row-level validation accuracy, zero duplicate SKUs on re-upload, and a downloadable error report for any rejected rows.
- **SC-003**: 100% of pamphlet manifest allocations exceeding available SKU stock are blocked before submission.
- **SC-004**: 0% of cross-supplier data reads/mutations, role-escalation attempts, self-approved payouts, or edits to settled financial records succeed.
- **SC-005**: 100% of supplier mutations generate an immutable audit entry and behave identically across Web App PWA and native mobile clients using the shared platform contract.
- **SC-006**: 100% of Supplier Portal user stories (`US1`–`US6`) and security/financial guardrails pass automated unit, API contract, and end-to-end tests without skipped assertions.
- **SC-007**: 100% of gig status transitions (`draft` → `scheduled` → `running` → `completed`/`suspended`) and village stop progressions (`none` → `arriving` → `reached` → `left`) enforce valid state-machine ordering, reject out-of-order or unauthorized updates, and surface updated stop status and arrival notifications in real time.

## Assumptions

- Supplier accounts (`role: "supplier"`, `status: "approved"`) are provisioned via existing backend identity or Support onboarding workflows; public self-registration as a supplier is outside this feature's scope.
- Geographic master data (villages), warehouse inventory product categories and units (with standard unit weights), and available subscription plan definitions/rates are managed by platform administration/Support and consumed as read-only reference data by suppliers (with plan upgrades initiated via the Upgrade flow).
- Client scope for this release delivers the **Web App PWA** UI (desktop-first console, responsive on smaller viewports) backed by a shared platform contract designed for native mobile clients; native Android UI screens are deferred to a separate feature.
- Financial rules (beneficiary verification, cooling periods, payout approval segregation of duties, and immutable settled ledgers) follow the platform's existing financial control policies.
