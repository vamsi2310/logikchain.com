# Feature Specification: Support Agent Portal

**Feature Branch**: `002-support-agent-portal`
**Created**: 2026-12-15
**Status**: Draft
**Input**: User description: "we are building a portal for support agent in a logistics platform. The support agent account is created from backend, this already exists in code. The support agent can create any type of user(supplier, driver, merchant, buyer) The support user can search any type of user, including other support agents. The support user can open any user account, or edit any user profile. Suspend is in the edit menu. Support user also search logistics entities, like Inventory, gigs, pamphlets, routes, villages, shops, orders, payments, etc. Support user can create any of these entities, each one has it's own form and required mandatory and optional fields. Support user can search any configuration, like location information(country, state, district, village, longitude, latitude, subscription plans) Support user can edit configuration, add information. Support user can load bulk inventory, and other configurations for the suppliers. Support user can perform financial actions like payment menthod verification, payment approval,)"

## Clarifications

### Session 2026-12-15

- Q: Should a Support agent be allowed to edit or suspend another Support agent's account, or only view other Support agents? → A: View-only for other Support agents; edit and suspend restricted to `supplier`, `driver`, `merchant`, and `buyer` accounts (Option B).
- Q: When a Support agent creates an Order or Payment in the portal, should those records be created on behalf of a customer/merchant or should Orders and Payments be view/search-only while creation applies to logistics master entities? → A: Support can create logistics/master entities (inventory, gigs, pamphlets, routes, villages, shops), while Orders and Payments are search/view and financial-review only (Option B).
- Q: When loading bulk inventory or supplier configurations, how should the system handle rows that match an existing item or contain validation errors? → A: For bulk inventory, partial commit (import valid rows, output a downloadable error report for failed rows, and upsert existing records by SKU/key); bulk configurations remain all-or-nothing (Option B for bulk inventory).
- Q: Which financial actions should be in scope for Support agents in this portal release? → A: Core approval suite only: beneficiary payment method verification/blocking and payout/payment approvals within maker-checker and ceiling rules; manual UTR, refunds, and post-due credit relief are out of scope for this release (Option B).
- Scope Constraint (2026-12-15): This feature is scoped strictly to the **Web App PWA**; native Android and iOS applications are out of scope at this stage.

### Session 2026-12-16

- Q: Should Support agents be able to edit or deactivate existing logistics entities (such as updating inventory stock, cancelling a gig, or deactivating a route/shop), or only search, view, and create them? → A: Search, view, create, edit, and deactivate/cancel non-settled logistics entities (inventory, gigs, pamphlets, routes, villages, shops) with a mandatory audit reason (Option B).
- Q: When a Support agent creates a new operational user account (`supplier`, `driver`, `merchant`, or `buyer`), what initial approval status should the account receive and how should first sign-in credentials be handled? → A: Account starts as `approved` (with optional `pending` toggle) and user signs in via Firebase phone OTP or a generated password-reset/invite link with no raw password set in the UI (Option A).
- Q: Do Support portal actions support offline mode or require an interim local database copy? → A: No; all Support portal actions are strictly online-only and MUST read and write directly to Firebase (Cloud Firestore) with no interim local database tables.
- Q: When a payout or payment exceeds the single-approval ceiling, how should the second-checker approval be completed? → A: Two-step dual-approval in the portal: first Support agent records first-checker approval (`first_approved`), and a second distinct Support agent completes final approval (`approved`), blocking self-approval (Option A).
- Q: When a Support agent removes or disables a platform configuration item (`ProductCategory`, `ProductUnit`, `GeoHierarchy` village, or `SubscriptionPlan`) that is already referenced by existing SKUs, routes, or suppliers, how should the system handle it? → A: Block deactivation (`409`) whenever any active SKU, route, or supplier currently references that configuration record (Option B).
- Q: When a Support agent manages a Delivery Gig in the Support Portal, what lifecycle interventions should be supported? → A: Full audited lifecycle intervention — create/edit pre-departure (`draft`/`scheduled`/`running`) gigs, reassign driver or independent `vehicleNumber` (requiring new driver acknowledgment when the driver changes), place Support-locked `suspended` holds (only Support can lift), and resume or cancel non-settled gigs with a mandatory audit reason (Option A).
- Q: When a Support agent creates or edits supplier-scoped entities (inventory, routes, pamphlets, gigs), must Support target an approved `supplierId` and follow the same domain validation rules (stock availability, driver approval, pre-departure gates)? → A: Strict parity with target `supplierId` — Support must select an approved `supplierId` (recorded in the audit log as `onBehalfOf`) and all mutations enforce identical stock, driver approval, and pre-departure validation rules as the Supplier Portal (Option A).
- Q: If a Support agent suspends a `driver` or `supplier` account while that user has active or staffed (`running`) delivery gigs, what should happen to those gigs? → A: Account-only block — suspending a `driver` or `supplier` blocks future assignments and new gig starts, while allowing already-departed `running` gigs to finish delivery/reconciliation unless Support explicitly suspends them separately (Option C).
- Q: When a Support agent edits a platform configuration record (`GeoHierarchy` coordinates, `ProductUnit` standard weight, or `SubscriptionPlan` limits), how should the change apply to already-`running` gigs and existing supplier subscriptions? → A: Immediate live propagation — configuration edits immediately apply to active gigs (including live geofence coordinates) and active supplier subscription limits (Option B).
- Q: Which datasets and file formats should be supported for bulk configuration loading in User Story 4? → A: CSV and JSON for both supplier-scoped configurations (delivery routes and recurring dispatch schedules for a selected `supplierId`) and platform-wide master configurations (`GeoHierarchy`, `ProductCategories`, `ProductUnits`), all validated all-or-nothing (Option A).
- Update (2026-12-16): Support agents MUST also be able to configure and bulk-load village **geofence** settings in `GeoHierarchy` village configuration, with immediate live propagation to active gigs.
- Q: How should village geofences be defined when Support configures or bulk-loads villages in `002` (and used by drivers in `004`)? → A: Custom polygon boundary coordinates (GeoJSON / vertex list) drawn or uploaded per village.

- Update (2026-12-18): When Support schedules a gig on behalf of a supplier, the scheduled departure MUST be at least 24 hours in advance; the scheduled gig MUST be visible to the assigned driver (if assigned), merchants, and buyers in the route, and notifications MUST be sent to buyers and merchants in the route's list of villages.

- Update (2026-12-21): `supplier` account profiles created via `/signup/supplier` or managed in the Support Portal include `companyName` (mandatory), `phone` (mandatory, OTP-verified on self-signup), and optional fields `gstNumber`, `email`, `vehicleCount`, `regionServed`, `productCategories[]`, and `selectedPlanId`.
- Q: When a self-signed-up Supplier is in `pending` status, should the Support Portal include a dedicated approval/rejection workflow? (FR-003) → A: Add a **Pending** filter/queue in the User Directory with explicit **Approve** and **Reject** actions (mandatory reason on reject, audited, and notifies the Supplier) (Option A).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - User Directory, Account Creation, Editing & Suspension (Priority: P1)

An authenticated Support agent (whose own account is provisioned from the backend) searches across all platform users—including suppliers, drivers, merchants, buyers, and other Support agents—opens any user account to view its details, creates new user accounts for operational roles (`supplier`, `driver`, `merchant`, `buyer`), edits operational user profile fields, and suspends or restores those operational accounts from the edit menu (other Support accounts are view-only).

**Why this priority**: Managing users, onboarding suppliers/drivers/merchants, and suspending compromised or non-compliant accounts are the most frequent daily Support operations and gate all other platform workflows.

**Independent Test**: Can be fully tested by signing in as a backend-provisioned Support agent, searching for users across roles, creating a new supplier or driver account, editing profile details, and toggling account suspension from the edit menu while verifying audit logging.

**Acceptance Scenarios**:

1. **Given** an authenticated Support agent, **When** they search by name, phone number, identifier, or role, **Then** matching accounts across suppliers, drivers, merchants, buyers, and Support agents are returned with role and approval status.
2. **Given** a Support agent on the user creation screen, **When** they select a role (`supplier`, `driver`, `merchant`, or `buyer`) and submit valid required fields, **Then** the user account is created with `approved` status by default (or `pending` if selected), provisioned for Firebase phone OTP or password-reset/invite sign-in (never raw password entry in the UI), and appears in directory search results.
3. **Given** a Support agent viewing a user account, **When** they open the edit menu and update profile fields or trigger Suspend/Restore with a reason, **Then** the profile changes take effect immediately, suspended users are blocked from protected actions, and an immutable audit entry is recorded.

---

### User Story 2 - Logistics Entity Search, Creation & Operational Editing (Priority: P1)

A Support agent searches across operational logistics entities—inventory items, gigs, pamphlets, routes, villages, shops, orders, and payments—inspects entity details, creates new logistics and master entities (inventory, gigs, pamphlets, routes, villages, shops) using entity-specific forms that enforce mandatory fields while supporting optional attributes, and edits or deactivates/cancels non-settled logistics entities with a mandatory audit reason (orders and payments remain search/view and financial-review only).

**Why this priority**: Support agents regularly intervene to unblock field operations by looking up live orders, gigs, pamphlets, and shops or creating missing operational records on behalf of regional teams.

**Independent Test**: Can be fully tested by searching each logistics entity type, opening an entity detail view, and creating at least one entity (such as a gig, village, or shop) via its dedicated form with mandatory field validation.

**Acceptance Scenarios**:

1. **Given** an authenticated Support agent, **When** they select an entity category (inventory, gigs, pamphlets, routes, villages, shops, orders, payments) and enter search criteria, **Then** matching records are displayed with key status and ownership metadata.
2. **Given** a Support agent creating a logistics entity, **When** they open the creation form for that entity type and omit a mandatory field, **Then** the form prevents submission and highlights the missing required fields.
3. **Given** a Support agent submitting a valid entity creation form with all mandatory fields and any optional fields, **Then** the entity is created, linked to its parent organization or geography, and becomes searchable immediately.

---

### User Story 3 - Platform Configuration Search & Management (Priority: P2)

A Support agent searches platform configuration records—including geographic hierarchy data (country, state, district, village, latitude, longitude, and custom polygon geofence boundary coordinates), product categories and units for warehouse inventory, and subscription plans—and adds new configuration entries or edits existing values.

**Why this priority**: Accurate geographic coordinates and subscription plan definitions are foundational master data required before routes, gigs, and supplier billing can operate accurately.

**Independent Test**: Can be fully tested by searching for a village or subscription plan, editing its attributes (such as coordinates or plan limits), and adding a new location or plan entry.

**Acceptance Scenarios**:

1. **Given** an authenticated Support agent, **When** they search configuration records by location hierarchy (country, state, district, village) or subscription plan name, **Then** matching configuration entries and their current parameters are displayed.
2. **Given** a Support agent editing a location or subscription plan, **When** they update fields such as latitude, longitude, village polygon geofence boundary, or plan parameters and save with a reason, **Then** the updated configuration is persisted, propagated immediately to active gigs, and recorded in the audit trail.
3. **Given** a Support agent adding a new configuration record, **When** they provide valid mandatory hierarchy or plan fields, **Then** the new configuration becomes available for selection in downstream workflows.

---

### User Story 4 - Bulk Inventory & Supplier Configuration Loading (Priority: P2)

A Support agent uploads or submits bulk inventory catalogs and bulk configuration datasets for a selected supplier organization, validates the batch for errors before committing, and applies the approved records to that supplier's account.

**Why this priority**: Onboarding regional suppliers with hundreds of SKUs or multi-village configurations manually one-by-one is error-prone and slow; bulk ingestion accelerates supplier activation.

**Independent Test**: Can be fully tested by selecting a supplier, uploading a bulk inventory or configuration dataset containing both valid and invalid rows, reviewing validation feedback, and committing valid rows to the supplier.

**Acceptance Scenarios**:

1. **Given** a Support agent targeting a specific supplier organization, **When** they submit a bulk inventory or configuration file, **Then** the system validates all rows against required schema and business rules before applying changes.
2. **Given** a bulk inventory upload containing some malformed or missing mandatory fields, **When** validation completes, **Then** the system imports valid rows (upserting by SKU/key), isolates failed rows, and provides a downloadable row-level error report without corrupting valid supplier inventory.
3. **Given** a validated bulk batch (or valid inventory subset), **When** the Support agent confirms ingestion, **Then** valid items are created or updated under the target supplier with an audit record attributing the action to the Support agent on behalf of the supplier.

---

### User Story 5 - Financial Actions: Payment Method Verification & Approval (Priority: P3)

A Support agent reviews pending financial actions—such as verifying beneficiary payment methods (bank accounts or UPI VPAs) and approving eligible payout or payment workflows—while adhering to segregation-of-duties, dual-approval ceilings, and immutable audit rules.

**Why this priority**: Financial verification and approvals unblock driver and supplier disbursements, but must operate under strict compliance controls to prevent fraud or unauthorized money movement.

**Independent Test**: Can be fully tested by opening a pending beneficiary verification or payout approval item as a Support agent, completing verification or approval (and verifying dual-approval/self-approval blocks), and confirming the immutable audit trail.

**Acceptance Scenarios**:

1. **Given** a pending beneficiary payment method awaiting review, **When** a Support agent inspects the verification details (including account-holder name match) and approves or blocks the destination with a reason, **Then** the destination status updates and notifies the owner.
2. **Given** an eligible payout or payment approval item, **When** a Support agent attempts to approve a record they created or exceeds the single-approval ceiling without a second checker, **Then** the system blocks self-approval and enforces two-step dual-approval (`pending` -> `first_approved` by first checker -> `approved` by a second distinct Support agent).
3. **Given** a completed or settled financial transaction, **When** a Support agent views it in the portal, **Then** settled amounts and gateway references are read-only and cannot be overwritten.

---

### Edge Cases

- **Support Account Creation & Edit Boundary**: Support agent accounts themselves cannot be created through public self-registration or the Support portal UI; they are provisioned strictly via authorized backend operations. Support agents can search and inspect other Support accounts in the directory, but editing and suspension are restricted to `supplier`, `driver`, `merchant`, and `buyer` accounts.
- **Self-Suspension & Self-Approval Prevention**: A Support agent MUST NOT be able to suspend their own active session or approve financial/payout records they initiated.
- **Bulk Import Partial Failure & Idempotency**: Re-submitting the same bulk inventory batch MUST upsert by SKU/key without creating duplicate SKUs. For bulk inventory, valid rows commit while failed rows are isolated into a downloadable error report; bulk configuration batches MUST fail atomically on validation errors.
- **Geographic Coordinate & Geofence Bounds**: Editing or bulk-loading village or route location data MUST validate that latitude, longitude, and custom polygon geofence boundaries (valid closed ring with at least 3 distinct vertices within geographic bounds) are valid before saving.
- **Referenced Configuration Guard**: Deactivating a `ProductCategory`, `ProductUnit`, `GeoHierarchy` village, or `SubscriptionPlan` MUST return `409` if any active SKU, route, or supplier currently references it.
- **Read-Only Financial History**: Settled payments, reconciled ledger entries, and audit logs MUST remain read-only in the Support portal; every Support read of another participant's sensitive financial data and every Support mutation MUST be audited.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Portal MUST restrict access exclusively to authenticated users holding an approved `support` role provisioned via the backend.
- **FR-002**: Support agents MUST be able to search across all user accounts (`supplier`, `driver`, `merchant`, `buyer`, and `support`) by name, phone number, user ID, role filter, or approval status (including a dedicated **Pending** filter/queue with explicit **Approve** and **Reject** actions requiring a mandatory reason on reject, recording an immutable audit entry, and notifying the Supplier).
- **FR-003**: Support agents MUST be able to create new `supplier`, `driver`, `merchant`, and `buyer` accounts via role-specific forms (defaulting to `approved` status with an optional `pending` toggle, using Firebase phone OTP or password-reset/invite provisioning without setting raw passwords in the UI), view any user account (including other `support` accounts in read-only mode), and edit or suspend/restore `supplier`, `driver`, `merchant`, and `buyer` accounts from the edit menu with a mandatory reason; suspending an account blocks future assignments and new gig starts while allowing already-departed `running` gigs to finish reconciliation unless explicitly suspended separately.
- **FR-004**: Support agents MUST be able to search logistics entities across inventory, gigs, pamphlets, routes, villages, shops, orders, and payments.
- **FR-005**: Support agents MUST be able to create, edit, and deactivate/cancel non-settled logistics and master entities (inventory, gigs, pamphlets, routes, villages, shops) using dedicated forms per entity type that validate mandatory fields, accept optional fields, and require an audit reason for edits/deactivations; for supplier-scoped entities (inventory, routes, pamphlets, gigs), Support MUST target an approved `supplierId` (`onBehalfOf`) and enforce identical stock, driver approval, and pre-departure validation rules as the Supplier Portal; for delivery gigs, Support MUST also be able to reassign drivers or independent `vehicleNumber` (clearing `driverAcknowledgedAt` when the driver changes), place Support-locked `suspended` holds (only Support can lift), and resume operational/Support holds; orders and payments MUST remain search/view and financial-review only.
- **FR-006**: Support agents MUST be able to search platform configurations—including geographic hierarchy records (country, state, district, village, latitude, longitude, and custom polygon geofence boundary coordinates drawn or uploaded per village), warehouse inventory product categories and units (with measurement type and conversion factor), and subscription plans—and add new entries or edit existing configuration values (with edits propagating immediately to active gigs—including live geofence coordinates and polygon boundaries—and active supplier subscriptions); deactivation MUST be blocked (`409`) whenever any active SKU, route, or supplier references the configuration record.
- **FR-007**: Support agents MUST be able to upload and validate CSV and JSON bulk inventory (supporting partial commit with upsert-by-SKU/key and a downloadable error report for failed rows scoped to a selected `supplierId`) and CSV and JSON bulk configuration datasets (all-or-nothing validation for both supplier-scoped routes/dispatch schedules and platform-wide `GeoHierarchy`—including village coordinates and polygon geofence boundaries—`ProductCategories`, and `ProductUnits`).
- **FR-008**: Support agents MUST be able to perform core financial actions—beneficiary payment method verification/blocking and payout or payment approvals—within maker-checker and ceiling rules (supporting two-step dual-approval `pending` -> `first_approved` -> `approved` by a second distinct Support agent above the single-approval ceiling); manual UTR entry, refunds, and post-due credit relief are out of scope for this release.
- **FR-009**: Portal MUST enforce segregation of duties and financial immutability: Support agents MUST NOT overwrite settled transactions, alter gateway references, or bypass dual-approval requirements.
- **FR-010**: Every Support mutation (user creation/edit/suspension, entity creation, config edit, bulk load, financial action) and every read of another user's sensitive financial data MUST record an immutable audit entry with actor identity, target/on-behalf-of identity, before/after values, reason, and timestamp.
- **FR-011**: All Support portal actions are strictly **online-only** and MUST read and persist all operational, configuration (`ProductCategories`, `ProductUnits`, `GeoHierarchy`, `SubscriptionPlans`), user, and audit records directly in Firebase (Cloud Firestore) without any interim local database tables.
- **FR-012 (24-Hour Advance Gig Scheduling, Visibility & Route Notifications)**: When Support schedules a delivery gig, the scheduled departure time MUST be at least 24 hours in advance (rejecting gigs scheduled with less than 24 hours' lead time) and MUST include a wholesale order cutoff time strictly before the scheduled start time set during gig creation/edit, transitioning the gig to `scheduled`. Once `scheduled`, the gig MUST be visible to the assigned driver (if assigned) as well as to merchants and buyers in the gig's route, and the system MUST notify all buyers and merchants in the route's list of villages.

### Key Entities

- **SupportAgentSession**: Authenticated Support operator context with backend-provisioned `support` role and active approval status.
- **ManagedUserAccount**: Any platform user (`supplier`, `driver`, `merchant`, `buyer`, `support`) searchable and viewable from the Support directory; operational roles (`supplier`, `driver`, `merchant`, `buyer`) are editable and suspendable, while `support` accounts are view-only.
- **LogisticsEntity**: Operational domain records—Inventory, Gig, Pamphlet, Route, Village, Shop (searchable, creatable, editable, and deactivatable/cancellable when non-settled via dedicated forms), and Order and Payment (searchable, viewable, and subject to financial review only).
- **PlatformConfiguration**: Master reference data including Geographic Hierarchy (country, state, district, village, latitude, longitude, polygon geofence boundary), Product Categories and Units (controlled by Support for warehouse inventory), and Subscription Plans.
- **BulkImportBatch**: Supplier-scoped batch payload for bulk inventory or configuration loading, tracking validation results, row errors, and commit status.
- **FinancialReviewAction**: Beneficiary verification or payment/payout approval task subject to maker-checker separation, approval ceilings, and read-only settled history.
- **AuditLogEntry**: Append-only audit record capturing every Support mutation and sensitive financial data access.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Support agents can locate any user account or logistics entity via search in under 3 seconds.
- **SC-002**: 100% of entity creation forms prevent submission when mandatory fields are missing and display clear field-level validation feedback.
- **SC-003**: Support agents can bulk-load a supplier inventory or configuration batch of 100+ items with 100% row-level validation accuracy, zero duplicate SKUs on upsert, and a downloadable error report for any rejected inventory rows.
- **SC-004**: 100% of Support mutations (user edits, suspensions, entity creations, config changes, bulk loads, financial approvals) generate an immutable audit entry with actor and reason metadata.
- **SC-005**: 0% of financial actions in the Support portal can bypass segregation-of-duties checks, dual-approval ceilings, or settled-transaction immutability.

## Assumptions

- Support agent accounts are already provisioned via existing backend identity mechanisms; creating new `support` accounts from within the Support portal UI is out of scope unless explicitly added later.
- Client runtime scope is strictly the **Web App PWA** (desktop-first web console, usable on smaller viewports) within the existing single-kernel web application; native Android and iOS applications are explicitly out of scope at this stage.
- Financial actions performed by Support (payment method verification and payment/payout approvals) follow the platform's existing segregation-of-duties, cooling-period, and dual-approval ceiling rules defined in `constitution/Logikchain_Financial_Controls.md` and `.specify/memory/constitution.md`.
- Existing backend microservices (`identity-service`, `orders-service`, `gigs-service`, `pamphlet-service`, `payments-service`, `payouts-service`, `config-service`, `finance-service`) provide or will expose the underlying `/v1` operations required by these portal workflows.
