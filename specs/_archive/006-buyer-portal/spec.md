# Feature Specification: Buyer Portal

**Feature Branch**: `006-buyer-portal`

**Created**: 2026-12-23

**Status**: Draft

**Input**: User description: "proceed invoking specify and specify for 006 (Buyer Portal — closing the end-to-end loop across Website Home Page 001, Driver Portal 004, and Merchant Portal 005)"

## Clarifications

### Session 2026-12-23

- Q: Until when should a Buyer be allowed to cancel a retail order? (FR-009) → A: Anytime before Pickup OTP handover completion — including while the Gig is in transit or after the order has reached the Merchant shop (decline/cancel at any point prior to verified pickup), notifying the Supplier and Merchant and reconciling stock (returned to Pamphlet stock if pre-dispatch, or flagged for Merchant/Supplier return reconciliation if already delivered to the shop).
- Q: If a village has more than one approved Merchant shop or more than one upcoming Gig, how should the Buyer shop and check out? (FR-003, FR-004) → A: Option B — Buyers can browse all upcoming/active Gigs and choose their preferred Merchant pickup shop, and each cart/order MUST come from a single Pamphlet (single Gig) and single Merchant shop (never mixing items from multiple Pamphlets in one order).
- Q: Can a Buyer keep placing retail orders from a Gig's Pamphlet while the Gig is in transit, or does ordering close at the Gig's order cutoff time? (FR-004, FR-006) → A: Option B — Allow Buyer retail ordering while the Gig is in transit until the Gig reaches the Buyer's village, as long as Pamphlet stock remains.
- Q: How long after pickup completion should a Buyer be able to submit a return or dispute request? (FR-010) → A: Option B — Within 24 hours after verified Pickup OTP handover.
- Q: What should happen if a Buyer does not pick up a ready-for-pickup order from the Merchant shop? (FR-007, Edge Cases) → A: Option B — Hold for 48 hours after arrival at the shop (sending a reminder), then auto-cancel, flag stock for Merchant/Supplier return reconciliation, and refund prepaid orders.
- Update (2026-12-23): **Only `scheduled` and `running` Gigs** serving the **Buyer**'s village are visible to **Buyers** (and **Merchants**); `draft`, `completed`, and `suspended` Gigs MUST NOT appear in Buyer browsing. **Buyers can place retail orders on both `scheduled` and `running` Gigs** (up until the `running` Gig reaches the Buyer's village, while Pamphlet stock remains), whereas **Merchants** can place new wholesale orders on `scheduled` Gigs only.
- Q: If a `running` Gig is `suspended` mid-route, should Buyers with existing orders still see its status? → A: Option B — Hide `suspended` Gigs from browsing/new orders, while showing a **"Paused / Delayed"** status on existing order tracking for affected Buyers.
- Note (2026-12-23): Per `003`/`005`, **Merchants** now place wholesale orders directly against **Supplier Inventory** (auto-attached to a `scheduled` **Gig**'s **Pamphlet** if one exists for the Route). **Buyers** remain strictly scoped to browsing and ordering from **`scheduled` and `running` Gigs' Pamphlets only** (never raw Supplier Inventory).
- Q: When a Buyer cancels/declines a retail order while the Gig is `running`, what should the Driver see? → A: Option A — Immediately update the Driver's stop order list and collection amount due, and send an in-app/push alert showing what changed (aligned with `004`).
- Update (2026-12-23 — Gigs-First Popup Flow): On the **Buyer** home screen, **Buyers** see **`scheduled` and `running` Gigs** serving their village (cards showing route, status, departure/ETA, and item count). Clicking a **Gig** opens the shared **Pamphlet popup** (same view shown to **Supplier**, **Merchant**, and **Driver** with dynamic stock/value based on orders) where the **Buyer** adds items to a **Pamphlet-specific cart**. At checkout, the **Buyer** selects which approved **Merchant** shop on that **Gig**'s route/village will receive the order for pickup, and places the order.
- Q: Should a Buyer have one active cart at a time or separate saved carts per Pamphlet? (FR-004) → A: Option B — Maintain **separate saved carts per Pamphlet**; each Gig/Pamphlet remembers its own cart independently and checks out separately (never mixing items across Pamphlets in one order).

### Session 2026-12-26

- Q: Should **Buyers** be allowed to see and place retail orders on a **Gig** while its status is `loading` (after `scheduled` and before `running`)? (006 FR-004, FR-006) → A: Option A — Allow **Buyers** to browse and place retail orders during **`scheduled`, `loading`, and `running`** (until the **Gig** reaches the **Buyer**'s village, while **Pamphlet** stock remains).
- Q: When a **Buyer** cancels a retail order while the **Gig** is in `loading` status, should the reserved stock be returned to the **Pamphlet** immediately or flagged for return reconciliation? (006 FR-009, 004) → A: Option B — Restore **Pamphlet** stock immediately AND send an instant alert to the **Driver** and **Supplier** to pull the cancelled items off the load (updating the **Driver**'s order list immediately).
- Q: How long before the 48-hour unclaimed pickup expiry should the system send the reminder notification to the **Buyer**? (006 FR-011, Edge Cases) → A: Send **3 periodic reminders** at **24 hours, 12 hours, and 6 hours before pickup closure** (i.e., at 24h, 36h, and 42h after arrival at the **Merchant** shop), **strictly for unclaimed `ready_for_pickup` orders only** (stop immediately once picked up/completed or cancelled).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Select Village, Browse Upcoming Gigs & Pamphlet Items (Priority: P1)

As a **Buyer**, I want to select my village, see whether my village has an active **Merchant** pickup shop and upcoming scheduled **Gigs**, and browse the **Pamphlet** items available on those **Gigs** (filtering by category or searching by product name), so I can order everyday essentials and agri-inputs directly from regional **Suppliers** for pickup at my local shop.

**Why this priority**: Discovering serviceable village **Gigs** and browsing **Pamphlet** products is the primary entry point for **Buyers** on the platform and drives all downstream retail orders.

**Independent Test**: Can be fully tested by opening the Buyer Portal on a mobile viewport (`360–430 px`), selecting a village, confirming the assigned local **Merchant** shop and upcoming/active **Gig** summary appear, filtering/searching **Pamphlet** items, and verifying items show clear unit pricing, savings, and available quantity.

**Acceptance Scenarios**:

1. **Given** an authenticated **Buyer** opening the Buyer Portal, **When** the home screen renders, **Then** they see their selected village, the assigned local **Merchant** shop name for pickup, the current or next scheduled **Gig** status (including scheduled departure and expected arrival window), and the list of available **Pamphlet** items.
2. **Given** a **Buyer** selecting a village with no active **Merchant** pickup shop or no scheduled **Gig**, **When** the availability check completes, **Then** the screen displays a clear plain-language notice explaining that service is not yet available for that village and disables adding items to the cart.
3. **Given** a **Buyer** browsing available **Pamphlet** items, **When** they filter by category or enter a search query, **Then** matching products update immediately showing item name, unit, selling price, MRP/savings, GST summary, and remaining available quantity.
4. **Given** a **Buyer** tapping **Add** on an available item, **When** they adjust the quantity using the stepper controls, **Then** the cart count updates immediately and prevents adding more than the item's available **Pamphlet** quantity with a clear inline message.

---

### User Story 2 - Mobile Cart & Shop-Pickup Checkout (Priority: P1)

As a **Buyer**, I want to review my cart, confirm pickup at my local **Merchant** shop, choose between **Pay Online** (UPI) or **Cash on Pickup**, and place my retail order safely without duplicate charges, so I can reserve items before the **Gig** arrives.

**Why this priority**: Converting cart selections into confirmed retail orders with server-calculated totals and clear payment status (`paid` or `unpaid`) is essential to the platform's core commerce loop.

**Independent Test**: Can be fully tested by adding items to the cart, opening the Cart/Checkout screen, verifying line-item subtotals, GST breakdown, and **Merchant** shop pickup location, selecting either **Cash on Pickup** or **Pay Online**, placing the order, and confirming redirection to the order detail screen with a visible **Pickup OTP**.

**Acceptance Scenarios**:

1. **Given** a **Buyer** with one or more items in their cart, **When** they open the Cart screen, **Then** they see every selected item, quantity stepper/remove controls, server-aligned subtotal, GST breakdown, total payable amount, and the assigned **Merchant** shop pickup location (with no unsupported doorstep home-delivery toggle).
2. **Given** a **Buyer** completing checkout with **Cash on Pickup**, **When** they confirm the order, **Then** the order is created in `unpaid` payment status, the **Supplier** and **Merchant** are notified, the cart clears, and the **Buyer** is taken to the order detail screen showing their unique 6-digit **Pickup OTP**.
3. **Given** a **Buyer** completing checkout with **Pay Online**, **When** they confirm the order, **Then** an online UPI payment flow is initiated for the exact server-calculated total; once payment is confirmed, the order is marked `paid` and escrow-protected until verified shop pickup.
4. **Given** a **Buyer** with poor connectivity tapping **Confirm Order** twice, **When** the request is retried, **Then** the platform treats it as a single order and never creates duplicate orders or double charges.
5. **Given** an item in the cart sells out or drops below the requested quantity before checkout completes, **When** the **Buyer** submits the order, **Then** checkout is blocked with a clear message identifying the affected item so the **Buyer** can adjust their cart.

---

### User Story 3 - Track Orders, View Pickup OTP & Tax Invoice (Priority: P1)

As a **Buyer**, I want to view all my orders, track their progress from placement through **Gig** transit and arrival at my **Merchant** shop, show my per-order **Pickup OTP** at the counter, and access my GST tax invoice (and credit note if refunded), so my shop pickup is fast, verified, and transparent.

**Why this priority**: Displaying the per-order **Pickup OTP** and accurate order status closes the handover contract required by the **Merchant Portal** (`005-merchant-portal`) and ensures every buyer can verify what they paid for.

**Independent Test**: Can be fully tested by opening **My Orders**, selecting an active order, confirming live status, **Merchant** shop name, payment status (`paid` / `unpaid`), itemized GST tax invoice, and prominent 6-digit **Pickup OTP** are clearly displayed on a `360–430 px` mobile screen.

**Acceptance Scenarios**:

1. **Given** an authenticated **Buyer** opening **My Orders**, **When** orders load, **Then** they see each order card with order ID, **Merchant** shop name, item summary, total amount, payment status (`paid` or `unpaid`), and fulfillment status (e.g., placed, in transit, ready for pickup, completed, cancelled).
2. **Given** a **Buyer** opening an order detail screen, **When** the order is awaiting pickup at the **Merchant** shop, **Then** the 6-digit **Pickup OTP** is prominently displayed in large, high-contrast digits for easy reading at the shop counter alongside the **Merchant** shop's name, village, and current open/closed status.
3. **Given** a **Buyer** viewing any order detail screen, **When** they inspect the invoice section, **Then** they see the itemized breakdown (quantities, unit prices, HSN codes, GST rates, taxable value, CGST/SGST totals, and invoice number), plus any issued credit note if cancelled or refunded.
4. **Given** a **Buyer** with no orders yet, **When** they open **My Orders**, **Then** a helpful empty state guides them back to browse available **Pamphlet** items.

---

### User Story 4 - Post-Order Actions: Pay Online Later, Cancel Order & Raise Return/Dispute (Priority: P2)

As a **Buyer**, I want to switch an eligible **Cash on Pickup** order to **Pay Online** before handover, cancel an eligible order before it is picked up, or report a damaged/missing item to request a return or dispute after pickup, so I have full control and protection if my plans or order quality change.

**Why this priority**: Flexible payment switching, self-service cancellation, and structured issue reporting reduce support calls and build rural buyer trust.

**Independent Test**: Can be fully tested by opening an unpaid active order and switching to **Pay Online**, opening an eligible pre-pickup order and cancelling it (verifying status updates and stock restoration), and submitting a return/dispute with reason and refund amount on a delivered/ready order.

**Acceptance Scenarios**:

1. **Given** a **Buyer** viewing a non-terminal order with `unpaid` / **Cash on Pickup** status, **When** they select **Pay Online Now** and complete UPI payment, **Then** the order updates to `paid`, no cash is due at the **Merchant** shop counter, and the **Merchant** sees the updated `paid` status.
2. **Given** a **Buyer** viewing any non-completed order (whether `placed`, in transit, or already `ready for pickup` at the **Merchant** shop), **When** they confirm **Cancel / Decline Order** with an optional reason, **Then** the order transitions to `cancelled`, stock is restored to the **Pamphlet** if pre-dispatch (or flagged for **Merchant**/**Supplier** return reconciliation if already delivered to the shop), any prepaid amount initiates a refund with a credit note reference, and the **Supplier** and **Merchant** are notified.
3. **Given** a **Buyer** receiving damaged, wrong, or short items, **When** they submit a return or dispute request with a clear reason and requested refund amount, **Then** the request is recorded, displayed in the order's issue status section, and routed to Support for review within the platform SLA.

---

### User Story 5 - Buyer Notifications & Mobile-First Accessibility (Priority: P2)

As a **Buyer** using a phone on variable rural networks, I want timely notifications about **Gigs** scheduled for my village, **Gig** arrival, when my order is ready for pickup at the **Merchant** shop, and OTP resends, inside a fast, mobile-centric interface using consistent plain-language labels and my preferred language.

**Why this priority**: Proactive notifications tell **Buyers** exactly when to walk to the local shop, while mobile-first simplicity ensures rural shoppers can complete tasks confidently on small phones outdoors.

**Independent Test**: Can be fully tested on a `360–430 px` viewport by verifying minimum `44×44 px` touch targets, bottom navigation (`Shop`, `Cart`, `My Orders`), zero horizontal overflow, clean English/Telugu localization with no raw keys, and receipt of order/gig notifications.

**Acceptance Scenarios**:

1. **Given** a **Buyer** whose selected village belongs to a **Route** on a **Gig** scheduled at least 24 hours in advance, **When** the **Gig** is published or arrives at the village, **Then** the **Buyer** receives an in-app/push notification with the **Gig** timing and link to browse the **Pamphlet**.
2. **Given** a **Buyer** with a retail order assigned to a **Merchant** shop, **When** the order arrives at the shop (`ready for pickup`), is completed after OTP verification, or the **Merchant** triggers a **Pickup OTP** resend, **Then** the **Buyer** receives the corresponding alert (including the OTP via SMS/WhatsApp on resend).
3. **Given** a **Buyer** using the Buyer Portal on a `360–430 px` mobile screen, **When** they navigate across **Shop**, **Cart**, **My Orders**, and **Order Detail**, **Then** all primary actions are reachable via thumb-friendly targets (`>= 44×44 px`), cards stack cleanly without horizontal scrolling, and terms match the platform glossary (**Supplier**, **Merchant**, **Driver**, **Buyer**, **Pamphlet**, **Route**, **Gig**).

---

### Edge Cases

- **Unclaimed Pickup Expiry (48 Hours)**: Orders remaining in `ready for pickup` status for **48 hours** after arrival at the **Merchant** shop MUST send **3 periodic pickup reminders** at **24h, 12h, and 6h before expiry** (strictly for unclaimed `ready_for_pickup` orders; never sent once picked up/completed or cancelled), then auto-cancel, flagging the items for **Merchant**/**Supplier** return reconciliation and initiating a refund with a credit note reference for any prepaid order.
- **Gig Reaches Village Before Checkout**: If the **Gig** transitions to `reached` (or `left`) at the **Buyer**'s village before the **Buyer** completes checkout, block new retail order placement for that **Gig** and direct the **Buyer** to the next upcoming **Gig** for their village.
- **Multiple Pamphlets / Shops**: **Buyers** maintain separate saved carts per **Pamphlet** (each bound to one **Gig**/**Pamphlet**); adding items from a second **Pamphlet** saves them independently without wiping the first cart, and each **Pamphlet** cart checks out as its own order with a single selected **Merchant** pickup shop (never mixing items across **Pamphlets** in one order).
- **Unserviceable Village**: If a selected village has no approved **Merchant** shop or no upcoming **Gig**, display a clear empty/unserviceable message and disable cart additions without showing error codes.
- **Price or Stock Change Between Cart & Checkout**: Server always recalculates final line totals and checks stock atomically at order placement; if stock is insufficient, reject cleanly and highlight the affected item.
- **Multiple Tabs / Duplicate Taps on Checkout**: Retrying checkout with the same idempotency key returns the existing order instead of creating a duplicate order or payment.
- **Cancelled or Closed Merchant Shop Day**: If the assigned **Merchant** shop is marked closed on a specific date in its shop calendar (`005-merchant-portal`), clearly show the next open day/timings on the order detail screen so the **Buyer** does not make a wasted trip.
- **Cross-Buyer Privacy**: A **Buyer** can view, cancel, pay, or raise disputes **only** on their own orders; direct navigation to another **Buyer**'s order ID MUST be denied with a clear not-found/access message.
- **Offline / Slow Network**: Previously viewed order lists, order details, and the **Pickup OTP** remain readable from local read cache with a clear offline indicator, while order placement, payment, cancellation, and dispute submissions require an active connection and display a clear retry prompt if offline.
- **Localization Fallback**: When switching language (`en`, `te`, and other configured locales), any untranslated label falls back cleanly to English without displaying raw key names.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 (Authentication & Buyer Scoping)**: System MUST restrict **Buyer** ordering, order history, payment switching, cancellation, and dispute actions to authenticated **Buyers** and scope all data strictly to the signed-in **Buyer**'s own account.
- **FR-002 (Canonical Terminology & Mobile-Centric UI)**: All screens in the Buyer Portal MUST use the canonical platform terminology (**Supplier**, **Merchant**, **Driver**, **Buyer**, **Pamphlet**, **Route**, **Gig**) rather than legacy jargon (e.g., avoid "PUDO" or "Truck Feed" as primary labels), and MUST be designed mobile-first (`360–430 px` baseline, `>= 44×44 px` touch targets, stacked cards, bottom navigation, zero unintended horizontal overflow, high-contrast legibility) for the Web PWA only (native Android and iOS apps are out of scope).
- **FR-003 (Village Selection & Serviceability Check)**: **Buyers** MUST be able to select their village and immediately see whether an approved **Merchant** pickup shop serves that village, the shop's name and current operating schedule, and the status/ETA of upcoming or active **Gigs** on that village's **Route**.
- **FR-004 (Gigs-First Browsing, Shared Pamphlet Popup & Per-Pamphlet Carts)**: The Buyer home screen MUST list **only `scheduled`, `loading`, and `running` Gigs** serving the selected village (`draft`, `completed`, and `suspended` Gigs MUST be hidden from browsing). Clicking a **Gig** MUST open the **shared Pamphlet popup view** (identical layout to **Supplier** Preview, **Merchant** `Gigs`, and **Driver**, displaying live dynamic remaining stock and stock value based on orders) where the **Buyer** can search/filter items and add/adjust quantities capped at remaining **Pamphlet** stock. Carts MUST be **strictly Pamphlet-specific and stored separately per Pamphlet**—each **Gig**/**Pamphlet** keeps its own independent cart so browsing a second **Pamphlet** never wipes the first, and each **Pamphlet** cart checks out independently as its own order.
- **FR-005 (Merchant Shop Selection & Shop-Pickup Checkout Only)**: At checkout (inside the **Pamphlet**-specific cart), the **Buyer** MUST select an approved **Merchant** pickup shop serving their village/route to receive the order for pickup (doorstep home delivery by the **Merchant** is out of scope for this release, aligning with `005-merchant-portal`).
- **FR-006 (Payment Choice, Ordering Window & Server-Authoritative Totals)**: **Buyers** MUST be able to place retail orders on **`scheduled`, `loading`, and `running` Gigs** up until the **Gig** reaches the **Buyer**'s village (as long as **Pamphlet** stock remains; **Merchants** are restricted to placing new wholesale orders on `scheduled` Gigs only per `005`). Checkout MUST let **Buyers** choose **Pay Online** (UPI) or **Cash on Pickup**, calculate all monetary totals, GST breakdowns, and savings server-side, enforce an idempotency key on order placement and payment actions to prevent duplicates, and notify both the **Supplier** and **Merchant** when an order is created.
- **FR-007 (Order List, Live Tracking & Pickup OTP)**: **Buyers** MUST be able to view all their orders in **My Orders** and open any order detail to see live fulfillment status, **Merchant** shop location and open/closed schedule, payment status (`paid` / `unpaid`), itemized GST tax invoice (and credit note if refunded), and the prominent 6-digit **Pickup OTP** required by the **Merchant** for shop handover.
- **FR-008 (Pay Online Later)**: For any non-terminal order currently in `unpaid` / **Cash on Pickup** status, **Buyers** MUST be able to complete online UPI payment from the order detail screen, switching payment status to `paid` and updating the **Merchant**'s view so no cash is collected at pickup.
- **FR-009 (Order Cancellation / Decline Anytime Before Pickup)**: **Buyers** MUST be able to cancel or decline any non-completed order at any point prior to **Pickup OTP** verification—including while the **Gig** is `loading`, `running` (in transit), or after the order has reached the **Merchant** shop. Pre-dispatch cancellations (`scheduled` or `loading`) MUST restore reserved **Pamphlet** stock immediately (and when `loading`, immediately alert the **Driver** and **Supplier** to remove the items from the load and update the **Driver**'s list); in-transit (`running`) and post-arrival (`ready for pickup`) cancellations/declines MUST flag the items for **Merchant**/**Supplier** return reconciliation (`reconciliationRequired = true`). Any prepaid order MUST initiate a refund with a credit note reference, and **Supplier**, **Merchant**, and (when `loading`/`running`) **Driver** MUST be notified.
- **FR-010 (Return & Dispute Submission)**: **Buyers** MUST be able to submit a return or dispute request within **24 hours** after verified **Pickup OTP** handover (capturing reason and requested refund amount), view recorded return/dispute status on the order detail screen, and route the request for **Support** review with an immutable audit record. Once the 24-hour window expires, self-service return/dispute submission MUST be disabled with a note to contact **Support** if needed.
- **FR-011 (Notifications & OTP Resend Support)**: **Buyers** MUST receive in-app/push notifications for **Gig** scheduling (24h+ advance), **Gig** arrival at their village, retail order arrival at the **Merchant** shop (`ready for pickup`), order completion/cancellation, and **Merchant**-triggered **Pickup OTP** resend via SMS/WhatsApp.
- **FR-012 (Offline Read Cache & Localization)**: The Buyer Portal MUST keep previously loaded order details and **Pickup OTP** readable offline with a clear offline banner, require live connectivity for mutating actions (checkout, payment, cancel, dispute) with no background mutation outbox, and support English and Telugu localization cleanly with English fallback.

### Key Entities

- **BuyerOrder**: A retail order placed by a **Buyer** from a **Gig**'s **Pamphlet** for pickup at a specific **Merchant** shop; holds order ID, line items (SKU, name, qty, unit price, HSN, GST rate), server-calculated subtotal/CGST/SGST/total, payment mode (`online` / `cash_on_pickup`), payment status (`paid` / `unpaid`), fulfillment status, 6-digit **Pickup OTP**, invoice number, and optional credit note reference.
- **VillageServiceability**: Mapping of a village to its approved **Merchant** pickup shop(s), operating schedule/closures, and upcoming or active **Gigs** serving that village.
- **BuyerCart**: Local client selection of **Pamphlet** SKU quantities bound to the selected village prior to server-validated checkout.
- **OrderReturnRequest / Dispute**: Post-order issue record linked to a **BuyerOrder** capturing reason, requested refund amount, affected line items, status, and Support resolution SLA metadata.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: First-time **Buyers** can select their village, add at least 2 **Pamphlet** items, and complete shop-pickup checkout in under 2 minutes on a `360–430 px` mobile screen.
- **SC-002**: 100% of orders placed through the Buyer Portal display a readable 6-digit **Pickup OTP** matching the verification code validated by the **Merchant Portal** (`005-merchant-portal`).
- **SC-003**: 0 duplicate orders or double charges occur when a **Buyer** taps **Confirm Order** repeatedly or retries after a temporary network timeout.
- **SC-004**: 100% of Buyer Portal screens render with zero unintended horizontal overflow and all interactive controls meet the `44×44 px` minimum touch target on `360–430 px` viewports.
- **SC-005**: 100% of cross-buyer order access attempts are rejected without exposing another **Buyer**'s order details, **Pickup OTP**, or invoice.
- **SC-006**: **Buyers** receive **Gig** scheduled, **Gig** arrival, and order ready-for-pickup notifications without needing to refresh the app manually.

## Assumptions

- **Buyer Account Activation**: Self-registered **Buyers** authenticating via phone OTP (linked from `001-website-home-page`) start with `approved` access to browse and place retail orders immediately, while Support retains the ability to suspend accounts if needed (`002-support-agent-portal`).
- **Shop Pickup Scope Alignment**: Aligning with `005-merchant-portal`, this release supports **Merchant** shop pickup only; doorstep home delivery by the **Merchant** is deferred to a future specification.
- **Single Client Platform**: This feature targets the **Web PWA** (`app/`) exclusively; native Android and iOS apps are out of scope per `.specify/memory/constitution.md`.
- **Canonical Terminology Alignment**: Existing UI strings such as "Truck Feed" and "PUDO Pickup" in `app/src/pages/buyer/BuyerPages.tsx` will be aligned to plain-language canonical terms (**Shop** / **Pamphlet**, **Merchant Shop Pickup**) during implementation to match `001-website-home-page`.
- **Existing Dependencies**: Relies on `002-support-agent-portal` (village/shop master config), `003-supplier-portal` (scheduled **Gigs** and **Pamphlet** stock), `004-driver-portal` (in-transit delivery to **Merchant** shop), and `005-merchant-portal` (shop calendar, cash collection, **Pickup OTP** verification, and OTP resend).
