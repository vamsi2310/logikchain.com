# Feature Specification: Merchant Portal

**Feature Branch**: `005-merchant-portal`

**Created**: 2026-12-18

**Status**: Draft

**Input**: User description: "merchant portal, where merchant sees scheduled gigs, with details on when the gig is scheduled, when it will reach me, and before when I need to place order. merchant can see upcoming gigs, can open the pamphlet of the gig, and place wholesale order. merchant can see retail orders that are placed from to pickup at my shop. merchant can manage calender when the shop is open and closed along with timings. merchant can open and edit wholesale order before the order is delivered. merchant receives the notifiation when his order is delivered. merchant can track the gig. merchant can view retail orders, merchant can open order and view items in the order. merchant receives notification when retail orders are delivered. Merchant can open a retail order and drop it to customer/buyer. Merchant sees the retail order payment status(paid/unpaid), and collects cash for unpaid orders. merchant verified order OTP from buyer, before able to mark the order completed pickup. Each retail order and wholesale order is notified to supplier."

## Clarifications

### Session 2026-12-18

- Q: When a merchant edits an existing wholesale order, should edits be allowed only before the gig's order cutoff/departure, or any time before delivery even while the gig is in transit? → A: Editable any time before delivery (including while in transit), with supplier notification and stock reconciliation on return (Option B).
- Q: What does "open a retail order and drop it to customer/buyer" mean for retail order fulfillment and OTP verification at the merchant's shop? → A: Shop pickup only (doorstep drop-off by merchant is not in scope); buyer OTP verification is mandatory for every handover (buyer views OTP in their app per order, and merchant can trigger an SMS/WhatsApp OTP resend if needed).
- Q: How is the wholesale order placement deadline ("order before" time) determined for a gig scheduled at least 24 hours in advance? → A: Set per gig during gig creation/edit (must be strictly before the gig's scheduled start time), introducing a `scheduled` gig state.
- Update (2026-12-23): **Only `scheduled` and `running` Gigs** serving the **Merchant**'s village are visible to **Merchants** (and **Buyers**); `draft`, `completed`, and `suspended` Gigs are NOT shown in upcoming/active browsing lists. **Merchants can place new wholesale orders on `scheduled` Gigs only** (blocked once a Gig transitions to `running`, while **Buyers** may place retail orders on both `scheduled` and `running` Gigs until the Gig reaches their village).
- Q: If a `running` Gig is `suspended` mid-route, should Merchants with existing orders still see its status? → A: Option B — Hide `suspended` Gigs from browsing/new orders, while showing a **"Paused / Delayed"** status on existing order tracking for affected Merchants.
- Q: Once a Gig moves from `scheduled` to `running`, can a Merchant still edit an existing wholesale order? → A: Option C — New wholesale orders are strictly `scheduled`-only; while `running` (before delivery), edits to existing wholesale orders may ONLY reduce or cancel quantities (no additions or new items).
- Update (2026-12-23 — Direct Inventory Wholesale Orders): **Merchants** can place wholesale orders **directly against Supplier Inventory** (not limited to items already on an existing Gig's Pamphlet). If a **`scheduled` Gig** already exists for that **Route**/village (before its `wholesaleOrderCutoffAt`), the order is **automatically added to that Gig's Pamphlet** and linked to that Gig. If no `scheduled` Gig exists yet for that Route, the order is saved as `pending_dispatch` (reserving Supplier inventory and clearly displaying **"Awaiting Gig Dispatch"**) and automatically attached once the Supplier schedules a Gig for that Route. Once a Gig becomes `running`, existing attached wholesale orders may **only reduce or cancel quantities (no additions or new items)**.
- Q: When multiple `scheduled` Gigs exist for a Route (before cutoff), which Gig's Pamphlet receives a direct-inventory wholesale order? → A: Option A — Auto-attach to the earliest upcoming `scheduled` Gig on that Route whose `wholesaleOrderCutoffAt` has not passed.
- Q: How long should an un-dispatched `pending_dispatch` wholesale order reserve Supplier Inventory if no Gig is scheduled? → A: Option B — Hold for 7 days (sending a reminder to the Supplier), then auto-cancel, release reserved Inventory, and refund if prepaid.
- Q: When a Merchant reduces/cancels an existing wholesale order while the Gig is `running`, what should the Driver see? → A: Option A — Immediately update the Driver's stop order list and collection amount due, and send an in-app/push alert showing what changed (aligned with `004`).
- Update (2026-12-23 — Gigs Page UX): Rename the Merchant page from **Incoming Gigs** / **Upcoming Gigs** to **`Gigs`**. Merchants MUST be able to open and view the **Pamphlet** on **both `scheduled` and active (`running`) Gigs**, see the **orders** linked to each Gig (wholesale and shop-pickup retail orders), **remove all credit and cash summary info** from the `Gigs` page, and provide **search and filters** on the `Gigs` page (status: `scheduled` / `running`, search by Gig/Route/Supplier, orders linked, date).
- Q: What actions should appear inside a Gig's Pamphlet on the `Gigs` page? (FR-002, FR-003) → A: Option B — Allow placing wholesale orders inside a **`scheduled` Gig's Pamphlet** (in addition to direct **Supplier Inventory**), and keep **`running` Gig Pamphlets view-only**.
- Q: How are merchant wholesale orders paid for or settled when placed from a gig pamphlet? → A: Merchant credit limit (supplier-approved) or cash on delivery to the driver, with optional upfront online payment available at checkout.
- Q: When a merchant collects cash from a buyer for an `unpaid` retail order at shop pickup, how is that cash settled with the supplier? → A: Recorded on the merchant's supplier settlement ledger (settled periodically or via driver collection without blocking pickup) (Option A).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - View Upcoming Gigs, Open Pamphlet & Place/Edit Wholesale Orders (Priority: P1)

As an approved merchant, I want to see upcoming scheduled delivery gigs serving my village—including when the gig is scheduled to depart, when it is expected to reach my shop, and the order placement deadline—so I can open the gig's pamphlet, place a wholesale order before the cutoff, and edit my wholesale order if needed before delivery.

**Why this priority**: Discovering upcoming supply gigs and placing wholesale orders from gig pamphlets is the core commercial entry point for merchants on the platform.

**Independent Test**: Can be fully tested by signing in as an approved merchant, viewing the list of upcoming gigs for the merchant's village with schedule/ETA/cutoff details, opening a gig pamphlet, placing a wholesale order, verifying the supplier is notified, and editing the wholesale order before it is delivered.

**Acceptance Scenarios**:

1. **Given** an authenticated, approved merchant whose shop is in a village on a scheduled gig's route, **When** the merchant opens the Upcoming Gigs view, **Then** the merchant sees all relevant upcoming gigs (scheduled at least 24 hours in advance) displaying the gig identifier/route, scheduled departure date and time, estimated arrival time at the merchant's village/shop, and the exact deadline ("order before") by which wholesale orders must be placed.
2. **Given** an upcoming gig in the list, **When** the merchant selects the gig and opens its pamphlet, **Then** the merchant sees the pamphlet's available products, units, wholesale prices, and available quantities.
3. **Given** an open gig pamphlet before the order cutoff deadline, **When** the merchant selects items and quantities and submits a wholesale order, **Then** the wholesale order is created, linked to the gig and merchant's shop, and a notification is immediately sent to the supplier.
4. **Given** an existing wholesale order that has not yet been delivered, **When** the merchant opens the order and edits item quantities or items and saves, **Then** the updated wholesale order is persisted and the supplier is notified of the updated order.
5. **Given** a gig whose order placement deadline has passed, **When** the merchant views the gig pamphlet, **Then** new wholesale order placement is blocked with a clear message indicating the cutoff time has passed.

---

### User Story 2 - Track Active Gigs & Receive Delivery Notifications (Priority: P1)

As a merchant, I want to track the live progress of delivery gigs carrying my wholesale orders or shop-pickup retail orders, and receive notifications when my wholesale orders or retail orders are delivered to my shop, so I can prepare for unloading and customer pickups.

**Why this priority**: Real-time visibility into incoming deliveries and immediate delivery notifications ensure merchants can receive stock accurately and know when retail orders are ready for buyer pickup.

**Independent Test**: Can be fully tested by tracking an active gig en route to the merchant's village, observing stop progress/ETA updates, and verifying that when a wholesale order or retail order is delivered at the shop, the merchant receives a notification and sees the updated delivered status.

**Acceptance Scenarios**:

1. **Given** a scheduled or active gig serving the merchant's village, **When** the merchant opens the gig tracking view, **Then** the merchant sees the gig's current status, current village stop / route progression, and updated estimated time of arrival at the merchant's village.
2. **Given** a merchant's wholesale order on a gig, **When** the order is delivered to the merchant's shop, **Then** the merchant receives an in-app and push notification confirming delivery and the order status updates to delivered.
3. **Given** buyer retail orders assigned to the merchant's shop for pickup, **When** those retail orders are delivered to the merchant's shop by the gig, **Then** the merchant receives an in-app and push notification confirming that the retail orders have arrived at the shop and are ready for customer pickup/handover.

---

### User Story 3 - Manage Shop Pickup Retail Orders, Cash Collection & Buyer OTP Verification (Priority: P1)

As a merchant, I want to view all retail orders placed by buyers for pickup at my shop, inspect their line items and payment status (`paid` or `unpaid`), collect cash for unpaid orders, and verify the buyer's order OTP (triggering an SMS/WhatsApp OTP resend if needed) before handing over the order and marking the pickup completed, so that every retail handover at the shop is accurate and financially reconciled.

**Why this priority**: Fulfilling buyer retail orders at the shop—including cash collection and OTP-verified handover—directly closes the last-mile consumer loop and protects financial integrity.

**Independent Test**: Can be fully tested by viewing retail orders assigned to the merchant's shop, opening an order to inspect items and `paid`/`unpaid` status, collecting cash for an `unpaid` order, entering/verifying the buyer's OTP, and completing pickup or dropping the order to the buyer.

**Acceptance Scenarios**:

1. **Given** an authenticated merchant, **When** the merchant opens the Retail Orders view, **Then** the merchant sees all retail orders placed for pickup at their shop, clearly showing order identifier, buyer details, delivery-to-shop status, fulfillment status, and payment status (`paid` or `unpaid`).
2. **Given** a retail order in the list, **When** the merchant opens the order, **Then** the merchant sees the full list of items, quantities, prices, total amount due, and payment status (`paid` vs `unpaid`).
3. **Given** a retail order with payment status `unpaid`, **When** the buyer arrives at the shop for pickup, **Then** the portal prompts the merchant to record cash collection for the unpaid amount before or as part of completing handover, updating the payment status to `paid`.
4. **Given** a retail order ready for shop pickup, **When** the merchant attempts to mark the order as completed pickup without verifying the buyer's order OTP, **Then** the system blocks completion and requires a valid OTP from the buyer (with an option for the merchant to trigger an SMS/WhatsApp OTP resend to the buyer if needed).
5. **Given** a valid buyer order OTP entered by the merchant (and cash collected if `unpaid`), **When** the merchant confirms handover/pickup completion at the shop, **Then** the order transitions to completed, the handover is recorded, and the supplier is notified of the retail order status update.
6. **Given** a retail order placed by a buyer for pickup at the merchant's shop, **When** the order is created, **Then** the supplier is also notified of the retail order.

---

### User Story 4 - Manage Shop Open/Closed Calendar & Operating Timings (Priority: P2)

As a merchant, I want to manage a calendar of when my shop is open and closed along with daily operating timings, so that buyers, suppliers, and drivers know when my shop is available to receive gig deliveries and fulfill customer pickups.

**Why this priority**: Accurate shop availability prevents failed deliveries to closed shops and sets clear pickup expectations for buyers.

**Independent Test**: Can be fully tested by opening the Shop Calendar in the Merchant Portal, setting regular opening/closing hours, marking specific dates as closed (e.g., holidays), saving changes, and verifying the updated schedule persists.

**Acceptance Scenarios**:

1. **Given** an authenticated merchant, **When** the merchant opens the Shop Calendar & Timings screen, **Then** the merchant sees the shop's current weekly open/closed schedule, daily opening and closing times, and any date-specific overrides or closures.
2. **Given** the Shop Calendar & Timings screen, **When** the merchant updates daily open/close timings or marks specific dates as closed or open with custom hours and saves, **Then** the updated calendar and timings are persisted and immediately reflected for buyers, suppliers, and drivers.
3. **Given** a merchant attempts to set an invalid timing range (such as closing time earlier than or equal to opening time on an open day), **When** the merchant tries to save, **Then** the system rejects the change with a clear validation message.

---

### Edge Cases

- **Wholesale Order Edit Before Delivery**: What happens when a merchant attempts to edit a wholesale order after the gig has already been delivered? The system MUST block edits on delivered orders. While an order is not yet delivered (including when the gig is in transit), edits are permitted (subject to available pamphlet/vehicle stock) and MUST notify the supplier and reconcile any unallocated or returned stock upon gig completion.
- **Invalid or Expired Buyer OTP**: What happens when a merchant enters an incorrect OTP for a retail order pickup? The system MUST reject completion, display an invalid OTP error, and prevent marking the order as completed pickup until a valid OTP is verified.
- **Unpaid Retail Order Handover Attempt**: What happens when a merchant tries to complete pickup or drop-off for an `unpaid` retail order without confirming cash collection? The system MUST block completion until cash collection is explicitly recorded.
- **Shop Closed During Scheduled Gig Arrival**: What happens when a merchant marks a date as closed that conflicts with an already-scheduled gig? The system MUST warn the merchant about the upcoming scheduled gig arrival on that date.
- **Cross-Merchant Isolation**: What happens when a merchant attempts to view or modify another merchant's wholesale orders, retail orders, or shop calendar? The system MUST deny access.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST restrict Merchant Portal access exclusively to authenticated users holding an approved `merchant` role, scoped strictly to the merchant's own shop and assigned village.
- **FR-002**: The Merchant **`Gigs`** page (renamed from *Incoming Gigs* / *Upcoming Gigs*) MUST display **only `scheduled` and active (`running`) Gigs** serving the merchant's village/route (`draft`, `completed`, and `suspended` Gigs MUST NOT be shown in browsing lists). For each gig, it MUST display departure time, estimated arrival at the merchant's village/shop, wholesale order cutoff time (where applicable), the **orders** linked to that gig (own wholesale orders and shop-pickup retail orders for the merchant's shop), and access to open the gig's **Pamphlet** on **both `scheduled` and `running` Gigs** (wholesale ordering enabled inside **`scheduled` Gig Pamphlets** only; **`running` Gig Pamphlets** are **view-only**). The **`Gigs`** page MUST **exclude credit and cash balance/summary information** and MUST provide **search and filters** (status: `scheduled` / `running`, text query, has orders, date).
- **FR-003**: Merchants MUST be able to browse **Supplier Inventory** directly (as well as any visible **Pamphlet**) to place a **wholesale order** using supplier-approved merchant credit, cash on delivery (settled with the driver upon delivery), or optional upfront online payment:
  - If a **`scheduled` Gig** already exists for the **Merchant**'s **Route**/village (and `now <= wholesaleOrderCutoffAt`), the system MUST **automatically attach the wholesale order to that Gig's Pamphlet** (updating manifest, load weight, and value).
  - If no `scheduled` **Gig** exists yet for that **Route**/village (or the next run's cutoff has passed), the order MUST be created in **`pending_dispatch`** status (reserving **Supplier Inventory**, displaying **"Awaiting Gig Dispatch"**) and automatically surfaced in the **Supplier**'s **Pending Wholesale Demand** queue (`003` `FR-018`) to be bundled into a future `scheduled` **Gig**.
  - Wholesale orders MUST NOT be newly attached to `running` **Gigs** (**Buyers** remain able to place retail orders on both `scheduled` and `running` **Gigs** per `006`).
- **FR-004**: Merchants MUST be able to open and edit their existing wholesale orders before the order is delivered—full edits (add/update/remove) are allowed while the **Gig** is `scheduled` (before cutoff/departure), whereas once the **Gig** is `running` (in transit, before delivery), edits MUST **only reduce or cancel quantities (no additions or new items)**; edits are blocked once delivered. Every wholesale order creation and edit MUST trigger a notification to the supplier and update stock reconciliation on gig return.
- **FR-005**: Merchants MUST be able to track scheduled and active gigs serving their village, viewing live gig status, route stop progression, and updated arrival estimates.
- **FR-006**: Merchants MUST receive timely in-app and push notifications when their wholesale orders are delivered and when buyer retail orders assigned to their shop are delivered to the shop.
- **FR-007**: Merchants MUST be able to view all retail orders placed for pickup at their shop, open any retail order to inspect its items, quantities, pricing, and payment status (`paid` or `unpaid`).
- **FR-008**: Merchants MUST be able to collect and record cash payment for `unpaid` retail orders, updating the order's payment status to `paid` and recording the collected amount on the merchant's supplier settlement ledger (for periodic settlement or driver collection without blocking buyer pickup).
- **FR-009**: Merchants MUST verify the buyer's order OTP before the system allows marking a retail order pickup as completed at the shop (supporting both the buyer's in-app per-order OTP and an on-demand merchant-triggered SMS/WhatsApp OTP resend to the buyer), and MUST enforce cash collection for `unpaid` orders prior to handover completion; doorstep delivery by the merchant is out of scope for this release.
- **FR-010**: System MUST notify the supplier for each retail order and each wholesale order placed or updated.
- **FR-011**: Merchants MUST be able to manage a shop availability calendar specifying open/closed days, regular daily opening and closing timings, and date-specific closures or custom hours, with validation preventing invalid time ranges.

### Key Entities

- **MerchantShop**: Approved merchant's retail shop record linked to a village and supplier network, holding operating calendar, daily open/close timings, and date-specific closure overrides.
- **ScheduledGig & Pamphlet**: Upcoming (`scheduled`) or active delivery gig serving a route of villages (scheduled at least 24 hours in advance), exposing departure schedule, village arrival ETA, wholesale order cutoff timestamp (set during gig creation/edit strictly before start time), live stop progression, and an associated product pamphlet.
- **WholesaleOrder**: Order placed by a merchant directly against **Supplier Inventory** (or from a gig's pamphlet) for delivery to the merchant's shop; holds line items, total value, payment/settlement method (`credit`, `cod`, or optional upfront `online`), dispatch linkage (`gigId`/`pamphletId` when auto-attached to a `scheduled` **Gig**, or `pending_dispatch` awaiting a **Gig**), editable state prior to delivery (reduce/cancel only while `running`), and delivery notification status.
- **RetailOrder**: Buyer-placed order designated for pickup at a specific merchant's shop, tracking line items, payment status (`paid` / `unpaid`), cash collection record, buyer verification OTP (visible in buyer's app and resendable via SMS/WhatsApp), and pickup fulfillment state.
- **ShopCalendarEntry**: Operating schedule entry defining open/closed status and opening/closing times for recurring weekdays or specific calendar dates.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Approved merchants can view upcoming gigs (with scheduled departure, shop arrival ETA, and order-before deadline), open a pamphlet, and place a wholesale order in under 2 minutes.
- **SC-002**: 100% of wholesale order placements, wholesale order edits, and retail order events trigger a supplier notification, and 100% of shop deliveries (wholesale and retail) trigger a merchant notification.
- **SC-003**: 100% of retail order pickup completions enforce buyer OTP verification and cash collection confirmation for `unpaid` orders, with zero unverified or unpaid-uncollected completions permitted.
- **SC-004**: Merchants can update their shop open/closed calendar and daily timings in under 1 minute, with changes immediately reflected across downstream visibility.

## Assumptions

- The Merchant Portal is delivered on the Logikchain Web PWA (`app/`) using the shared backend `/v1` contract and Firebase Auth (`merchant` role, `approved` status), consistent with the project constitution.
- Gigs visible to merchants are scheduled by suppliers or support at least 24 hours in advance and include the merchant's village in their route.
- Buyer retail orders for shop pickup are created by buyers in the Buyer Portal/flow and assigned to the merchant's shop; doorstep drop-off by merchants is out of scope for this release, and the Merchant Portal handles receiving orders at the shop, notifying/viewing them, collecting cash if unpaid, verifying the buyer's OTP (with optional SMS/WhatsApp resend), and completing shop pickup.
- Offline read caching is supported for viewing previously loaded gigs and orders, while order placement, editing, cash collection, OTP verification, and calendar updates require connectivity to ensure server-authoritative state and immediate supplier/buyer notifications.
