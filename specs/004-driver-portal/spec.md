# Feature Specification: Driver Portal

**Feature Branch**: `004-driver-portal`

**Created**: 2026-12-16

**Status**: Draft

**Input**: User description: "driver portal, where driver can receive app notifications when a gig is assigned, driver can acknowledge, open gig, start journey, can view the orders, navigation to different villages, dinamic UI for next villages with google maps integration in app."

## Clarifications

### Session 2026-12-16

- Q: Which client platform should this Driver Portal specification target? → A: Web PWA portal only (Android mobile app is out of scope for now).
- Q: What level of navigation should the in-app Google Maps integration provide during an active journey? → A: Embedded interactive map (live position, village pins, route polyline, ETA) with an optional "Open in Google Maps" button for turn-by-turn voice directions.
- Q: How should the dynamic UI advance from the current village to the next village during an active journey? → A: Hybrid: GPS proximity detects arrival and prompts/highlights completion, auto-advancing when all village orders are delivered or when the driver taps "Next Village".
- Q: Can drivers select and navigate to an upcoming village out of the assigned route order, or must stops follow the strict assigned sequence? → A: Flexible override: Dynamic UI follows the assigned sequence by default, but driver can tap any pending village to set it as the active navigation target.
- Q: What confirmation is required when a driver marks an order as delivered in the portal? → A: Driver delivers orders at each merchant, selects the delivered orders per merchant, and submits; the submission is shown to the merchant for optional acknowledgement, and if disputed by the merchant, Support and Supplier are notified (superseded on driver visibility in Session 2026-12-21).
- Q: How should village geofences be defined when Support configures or bulk-loads villages in `002` (and used by drivers in `004`)? → A: Custom polygon boundary coordinates (GeoJSON / vertex list) per village.

### Session 2026-12-21

- Q: When a driver cannot deliver one or more orders at a merchant or village stop, how should the portal record those undelivered orders? → A: Allow marking undelivered orders as Failed/Undelivered with a reason selected via clickable buttons or a dropdown, including an "Other" option to enter a custom reason manually, so the stop can be completed.
- Q: When a driver submits delivered orders for a merchant, should the portal require recording any cash-on-delivery (COD) or payment amount collected at that stop? → A: Show collection amount due per merchant and require a quick confirmation of collected amount (or mark Deferred / Partial with a note) on submission.
- Q: Can a driver mark a gig as Completed if some orders are still pending or a merchant dispute is open? → A: All orders must be delivered or marked Failed/Undelivered (with a reason) before completing the gig; open merchant disputes do not block completion.
- Q: After a merchant disputes a Merchant Delivery Submission, what actions should the driver be able to take on that disputed submission? → A: Drivers do not see merchant disputes or dispute alerts; Support and the Supplier are notified, and the Supplier handles resolution (coordinating offline with the driver and merchant if needed).
- Q: When an active gig is in transit, when should the Driver Portal capture and send the driver's live GPS location updates? → A: Continuous periodic tracking throughout the entire In Transit gig, including best-effort background updates where the browser permits, stopping automatically when the gig is Completed or Suspended.
- Update (2026-12-23): When a **Merchant** reduces/cancels an existing wholesale order (`005`) or a **Buyer** cancels/declines a retail order (`006`) while the **Gig** is `running`, the **Driver Portal** MUST immediately update that stop's order list and collection amount due and send the **Driver** an in-app/push alert showing what changed.
- Update (2026-12-26): Canonical **Gig** lifecycle includes `loading` after `scheduled` and before `running` (`scheduled` → `loading` → `running` → `completed`, with `suspended` possible mid-route). Assigned `scheduled` **Gigs** are shown to the **Driver**, who can update the **Gig** status after `scheduled` (including `loading`, `running`, and `completed` once orders are dispositioned) as well as updating order statuses at each stop.

### Session 2026-12-26

- Q: Can a **Driver** also set an assigned **Gig**'s status to `suspended` (for example, on a vehicle breakdown), or can **Drivers** only move a **Gig** forward through `scheduled` → `loading` → `running` → `completed`? (004 FR-003) → A: Option B — **Drivers** can also mark a **Gig** `suspended` with a required reason, immediately notifying **Supplier** and **Support**, stopping GPS tracking, and halting live navigation (triggering **"Paused / Delayed"** on existing **Buyer** order tracking per `006`).
- Q: When a **Buyer** cancels a retail order while the **Gig** is in `loading` status, what should happen? (006 FR-009, 004) → A: Option B — Restore **Pamphlet** stock immediately AND immediately update the **Driver**'s load/order list with an instant alert to **Driver** and **Supplier** to pull the cancelled items off the load.
- Q: After a **Gig** is marked `suspended` (for example, a vehicle breakdown), who should be allowed to resume it back to `running` (or `loading`)? (004 FR-003, 006) → A: Option B — A **Driver** can resume a `suspended` **Gig** **only if the Driver suspended it**; **Supplier**/**Support**-initiated suspensions can only be resumed by **Supplier** or **Support**.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Receive, Acknowledge & Open Assigned Gig (Priority: P1)

As a driver, when a supplier assigns a new delivery gig to me, I want to receive an app notification, acknowledge the assignment, and open the gig so I can review the assigned route, scheduled villages, and delivery workload before departing.

**Why this priority**: Receiving, acknowledging, and opening an assigned gig is the entry point for all driver operations. Without this flow, a driver cannot know they have work or access any route or order information.

**Independent Test**: Can be fully tested by assigning a gig to an authenticated driver account, verifying that an assignment notification arrives, tapping/acknowledging the assignment, and opening the gig detail screen to see the route summary, village list, and total order count.

**Acceptance Scenarios**:

1. **Given** an authenticated driver with notifications enabled, **When** a gig is assigned to the driver, **Then** the driver receives an app notification (push notification when backgrounded/closed and in-app alert/badge when active) identifying the gig, route name, and scheduled departure.
2. **Given** a newly assigned gig awaiting driver confirmation, **When** the driver opens the notification or views the assigned gigs list and taps **Acknowledge**, **Then** the gig records the driver's acknowledgment timestamp, updates the gig acknowledgment state, and unlocks the option to start the journey.
3. **Given** an assigned or acknowledged gig, **When** the driver opens the gig, **Then** the driver sees the gig overview including status, origin hub, ordered list of destination villages, total orders to deliver, and current progress.
4. **Given** a gig assignment is modified or reassigned to another driver before journey start, **When** the update occurs, **Then** the driver receives a notification of the change and the gig is updated or removed from their active assignments accordingly.

---

### User Story 2 - Start Journey & Dynamic Next-Village Navigation with In-App Google Maps (Priority: P1)

As a driver, I want to start my journey on an acknowledged gig and use a dynamic UI with in-app Google Maps integration that guides me village-by-village so I always know my current destination, route path, and upcoming stops without switching apps.

**Why this priority**: Starting the journey and navigating dynamically from village to village with an embedded map is the core real-time experience requested for the driver portal during active transit.

**Independent Test**: Can be fully tested by opening an acknowledged gig, tapping **Start Journey**, verifying the gig transitions to active transit, confirming the in-app Google Maps view displays the driver's location and route to the first village, and verifying that completing/advancing a village dynamically updates the UI and map destination to the next village.

**Acceptance Scenarios**:

1. **Given** an acknowledged gig that has not started yet, **When** the driver taps **Start Journey**, **Then** the gig transitions to an active in-transit state, records the journey start time, and opens the active navigation view.
2. **Given** an active gig in transit, **When** the driver views the active navigation screen, **Then** the dynamic UI prominently highlights the **Next Village** (name, stop number out of total stops, estimated distance/travel time, and pending order count at that stop) alongside an embedded Google Maps view showing the route from the driver's current position to that village.
3. **Given** the driver is navigating toward the current target village, **When** GPS proximity detects arrival at the village, **Then** the dynamic UI highlights arrival and prompts completion, and **When** all orders for that village are delivered or the driver taps **Next Village**, **Then** the dynamic UI transitions to the subsequent village in the route sequence, updates the stop progress indicator, and recalculates the in-app Google Maps route to the new target village.
4. **Given** the driver is on the final village of the gig, **When** all orders across the gig are dispositioned (delivered or marked **Failed/Undelivered** with a reason), **Then** the dynamic UI indicates that all route stops are complete and allows the driver to complete the gig and proceed to settlement even if a merchant dispute remains open.

---

### User Story 3 - View Orders per Village & Track Delivery Progress (Priority: P2)

As a driver, I want to view all orders associated with my gig—organized by village—so I can verify items, recipient details, and collection amounts at each stop and track what has been delivered.

**Why this priority**: Viewing and fulfilling orders at each village is the operational purpose of the trip, building directly on opening the gig and navigating to each village stop.

**Independent Test**: Can be fully tested by opening an assigned or active gig, selecting any village stop, viewing the list of orders for that village (buyer orders and merchant orders), inspecting an order's line items and payment/collection status, and confirming delivery status updates.

**Acceptance Scenarios**:

1. **Given** an open or active gig, **When** the driver views the orders section or taps the current village's order summary card, **Then** the driver sees all orders assigned to that village, clearly displaying order identifier, recipient/shop name, item count, delivery status, and any cash-on-delivery or collection amount due.
2. **Given** a list of orders for a village, **When** the driver selects an individual order, **Then** the driver can view full order details including item breakdown, quantities, delivery address/landmark, and contact option.
3. **Given** the driver has arrived at a village and delivered orders at a merchant location, **When** the driver selects the delivered orders for that merchant, confirms the collection amount due (or marks **Deferred / Partial** with a note), and submits the delivery, **Then** the selected orders and collection confirmation are recorded, the remaining pending order count for that village decrements in the dynamic UI, and the submission is made visible to the merchant for optional acknowledgement.
4. **Given** one or more orders at a merchant or village stop cannot be delivered, **When** the driver marks those orders as **Failed/Undelivered** and selects a reason using quick clickable buttons or a dropdown (or chooses **Other** to type a custom reason), **Then** the orders are recorded as undelivered with that reason, the remaining pending order count decrements, and the stop can be completed cleanly.
5. **Given** a merchant disputes a driver's delivery submission, **When** the dispute is raised, **Then** the system notifies Support and the Supplier and flags the disputed submission on the backend record, while keeping the dispute hidden from the Driver Portal (the Supplier handles resolution offline with the driver and merchant if needed).
6. **Given** a gig spans multiple villages, **When** the driver switches the filter or inspects an upcoming/completed village, **Then** the driver can view orders for that specific village and optionally set any pending village as the active navigation target without losing track of remaining stops.

---

### User Story 4 - Multi-Village Route Overview, Stop Sequencing & Offline Continuity (Priority: P3)

As a driver traveling through rural areas with variable network coverage, I want to see the full multi-village route timeline, preview upcoming stops, and continue viewing my route and recording progress even if connectivity drops temporarily.

**Why this priority**: Rural delivery routes frequently experience intermittent connectivity; preserving route visibility and progress capture ensures drivers are not blocked mid-journey.

**Independent Test**: Can be fully tested by opening an active gig, inspecting the full village timeline, disconnecting network connectivity, verifying cached route stops and village orders remain viewable with an offline indicator, verifying that attempting a delivery/status update offline clearly informs the driver an active connection is required, and verifying updates can be retried once connectivity is restored.

**Acceptance Scenarios**:

1. **Given** an active gig, **When** the driver opens the route overview drawer or timeline, **Then** the driver sees all villages in sequence with clear visual status indicators (Completed, Current/Next, Upcoming, or Skipped) and per-village order counts.
2. **Given** the driver loses internet connectivity during an active journey, **When** the driver views the active gig, village list, or village orders, **Then** previously loaded gig, village coordinates, and order details remain accessible with a clear offline status indicator.
3. **Given** the driver attempts to record a delivery or status update while offline, **When** connectivity is unavailable, **Then** the portal clearly informs the driver that an active connection is required to submit updates and allows retrying once connectivity is restored.

---

### Edge Cases

- **Location Permission Denied or GPS Disabled**: If the driver denies location permission or disables GPS, the portal displays a clear prompt explaining why location is needed for in-app navigation and automatic village arrival, while still allowing manual village selection and order viewing.
- **Unacknowledged Gig Start Attempt**: A driver cannot start a journey on a gig that has not been acknowledged, or on a gig that has been suspended or reassigned.
- **Concurrent Active Gigs**: If a driver has multiple gigs assigned for the same day, the portal clearly separates the currently active in-transit gig from queued/acknowledged gigs and prevents starting two journeys simultaneously unless explicitly permitted.
- **Gig Suspended Mid-Journey**: If a supplier or administrator suspends an active gig while the driver is in transit, the driver receives an immediate notification, active navigation halts with the suspension reason displayed, and further delivery mutations on that gig are blocked.
- **Zero Orders at a Route Village**: If a scheduled village in the route has zero active orders (e.g., due to cancellations before arrival), the dynamic UI indicates 0 pending orders for that stop and allows the driver to skip or pass through cleanly to the next village with pending orders.
- **Map Tile / Routing Unavailable Offline**: When offline, the in-app Google Maps view gracefully degrades (displaying cached map area/pins or straight-line distance to next village coordinates) without crashing or blocking access to order lists.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST authenticate drivers within the Web PWA portal and restrict access exclusively to users with an approved driver/vehicle role, displaying only gigs assigned to that driver.
- **FR-002**: System MUST deliver real-time app notifications (both push notifications when the app is backgrounded/closed and in-app notifications when active) whenever a gig is assigned, updated, suspended, or reassigned.
- **FR-003**: Drivers MUST be able to view all assigned gigs—including `scheduled` gigs assigned to them—with their current lifecycle state (`scheduled`, `loading`, `running`, `completed`, `suspended` — also reflected as Assigned, Acknowledged, Loading, In Transit, Completed, Suspended in UI), acknowledge a newly assigned gig, update the gig status after `scheduled` (e.g., transitioning `scheduled` → `loading` → `running` → `completed`), suspend an active gig with a required reason (immediately notifying **Supplier** and **Support**, halting live navigation, and stopping GPS updates), and resume a `suspended` gig **only if the Driver initiated that suspension** (Supplier/Support-initiated suspensions may only be resumed by Supplier or Support), as well as updating order statuses at each stop. Marking a gig **Completed** MUST require all orders on the gig to be dispositioned (delivered or marked **Failed/Undelivered** with a reason), while open merchant disputes MUST NOT block gig completion.
- **FR-004**: Drivers MUST be able to open any assigned gig to view its route summary, origin hub, ordered sequence of villages, and aggregated order counts.
- **FR-005**: Drivers MUST be able to trigger **Start Journey** on an acknowledged gig, transitioning the gig to an active transit state and recording the start timestamp.
- **FR-006**: System MUST provide a dynamic, state-driven UI during an active journey that follows the assigned village sequence by default, highlights the current/next target village (stop sequence, village name, distance/ETA, and pending order count), detects arrival via GPS proximity to prompt completion, advances automatically when all village orders are dispositioned (delivered or marked failed/undelivered with a reason) or when the driver taps **Next Village**, and allows the driver to manually select any pending village as the active navigation target if needed.
- **FR-007**: System MUST integrate an embedded interactive Google Maps view directly inside the app displaying the driver's live location, village stop markers, route polyline, and ETA/distance to the active next village (updating dynamically as the target village changes), and MUST provide an optional action to launch external Google Maps for turn-by-turn voice directions.
- **FR-008**: Drivers MUST be able to view all orders associated with an open or active gig, grouped and filterable by village and merchant, including order items, quantities, recipient/merchant details, delivery status, and collection/payment amounts.
- **FR-009**: Drivers MUST be able to select delivered orders per merchant at a village stop and submit the delivery batch while displaying the collection amount due and requiring a quick confirmation of the collected amount (or marking **Deferred / Partial** with a note), and MUST be able to mark any undelivered orders as **Failed/Undelivered** by picking a reason via clickable buttons or a dropdown (with an **Other** option for entering a custom reason manually), immediately updating pending vs. delivered/undelivered counts in the dynamic UI.
- **FR-010**: System MUST surface the driver's submitted deliveries to the corresponding merchant for optional acknowledgement, and MUST allow the merchant to dispute a submission—automatically notifying Support and the Supplier when a dispute is raised. Drivers MUST NOT be shown merchant disputes or dispute notifications in the Driver Portal; the Supplier handles dispute resolution (coordinating offline with the driver and merchant if needed).
- **FR-011**: System MUST capture and send continuous periodic GPS location updates throughout the entire **In Transit** gig (including best-effort background updates where the browser permits) while connected, stopping automatically when the gig is **Completed** or **Suspended**, and MUST clearly inform the driver if an update cannot be submitted while offline.
- **FR-012**: System MUST clearly display an offline indicator when network connectivity is unavailable and allow drivers to continue viewing previously loaded gig details, village stops, and order lists without data loss.

### Key Entities

- **Gig**: A scheduled delivery trip assigned to a specific driver/vehicle, containing an ordered list of village stops, lifecycle status (Assigned, Acknowledged, In Transit, Completed, Suspended), timestamps (assigned, acknowledged, started, completed), and associated orders.
- **Village Stop**: A geographic stop within a gig's route, defined by sequence index, village name, center coordinates, custom polygon geofence boundary coordinates (GeoJSON / vertex list) for arrival detection, stop status (Pending, Current/Next, Arrived, Completed, Skipped), and associated order count.
- **Order**: A customer or merchant purchase assigned to a gig and linked to a specific village stop and merchant drop-off point, containing recipient/merchant details, line items, quantities, monetary/collection status, delivery/dispute status, and (when marked **Failed/Undelivered**) a reason code or custom **Other** reason text.
- **Merchant Delivery Submission**: A driver-submitted batch of delivered orders for a specific merchant at a village stop, capturing the confirmed collected amount (or **Deferred / Partial** status with note) against the server-calculated amount due, and supporting optional merchant acknowledgement and merchant-initiated dispute escalation.
- **Driver Notification**: An alert targeted to a specific driver regarding gig assignment, route updates, or suspension, tracking delivery and read/acknowledged state (merchant delivery disputes are excluded from driver notifications).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Drivers receive gig assignment notifications within 10 seconds of assignment under normal network conditions.
- **SC-002**: Drivers can acknowledge a newly assigned gig, open it, and start the journey in 3 or fewer taps from the notification or home dashboard.
- **SC-003**: When advancing from one village to the next, the dynamic UI and in-app Google Maps destination update within 2 seconds without requiring a manual page reload.
- **SC-004**: 95% of drivers can locate a specific village's orders and identify the next destination village on their first attempt without external navigation apps.
- **SC-005**: Previously loaded gig details and village order lists remain 100% readable during temporary network dropouts, with clear offline status feedback when actions require connectivity.

## Assumptions

- **Platform Scope**: This specification targets the **Web PWA** driver portal only; a native Android mobile application is out of scope for this release.
- **Authentication & Role Assignment**: Drivers are pre-registered and approved in the system by an authorized supplier/administrator; driver onboarding and account approval flows are outside the scope of this portal specification.
- **In-App Google Maps Scope**: The in-app Google Maps integration provides embedded route visualization, live driver marker, village stop pins, and dynamic route polyline/ETA to the next village; drivers may optionally open external turn-by-turn voice navigation if desired, but the primary route & village-switching experience lives inside the app.
- **Single Active Journey**: A driver operates one active in-transit gig at a time, though multiple upcoming gigs may be queued in their assigned list.
- **Post-Gig Financial Settlement**: End-of-gig cash settlement and driver payout workflows are triggered after route completion and are governed by existing financial control workflows.
- **Connectivity**: Drivers use mobile devices with GPS capability and intermittent-to-stable cellular data; push notifications rely on standard mobile OS notification permissions being granted.
