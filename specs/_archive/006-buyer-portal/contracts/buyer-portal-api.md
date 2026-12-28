# API Contract: Buyer Portal (`006-buyer-portal`)

All client requests route through the API Gateway (`/v1/**`) with Firebase Auth Bearer token + Web App Check. Mutating endpoints re-verify caller `role`/`status` server-side and reject cross-buyer access (`403`/`404`).

## Endpoints

| Method | Path | Purpose | Key Rules |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/config/hierarchy` | List configured villages | Public/authenticated read |
| `GET` | `/v1/config/serviceability?villageId={id}` | List approved **Merchant** pickup shops & shop calendar status for village | Returns array of merchants (supports multiple per village) |
| `GET` | `/v1/gigs?villageId={id}&status=scheduled,loading,running` | List upcoming, loading & active **Gigs** serving village | Exposes `gigId`, `pamphletId`, `routeName`, `status`, `departureAt`, `villageEta`, `villageStatus` (`none`/`arriving`/`reached`/`left`) |
| `GET` | `/v1/pamphlets/feed?villageId={id}&gigId={gid}` | List available **Pamphlet** SKUs for a **Gig** | Includes `availableQty`, `priceInr`, `mrpInr`, `gstRate`, `hsnCode`, `unit` |
| `POST` | `/v1/orders` | Create retail **BuyerOrder** | Requires `idempotencyKey`. Rejects if >1 `pamphletId`, `fulfillmentMode !== "merchant_pickup"`, `villageStatus` in `{reached, left}`, or insufficient stock. Server calculates totals/GST and generates 6-digit `handoverOtp`. |
| `GET` | `/v1/orders` | List authenticated **Buyer**'s orders | Strictly scoped to `buyerId == caller.uid` |
| `GET` | `/v1/orders/{orderId}` | Get order detail, GST invoice, credit note & **Pickup OTP** | Owner-only; returns `returnEligibleUntil`, `pickupExpiryAt`, and `gigStatus` (`"scheduled" \| "loading" \| "running" \| "suspended" \| "completed"`, rendering **"Paused / Delayed"** if `"suspended"`) |
| `POST` | `/v1/orders/{orderId}/pay-online` | Convert `unpaid` / `cash_on_pickup` order to online UPI payment | Requires `idempotencyKey`; blocked if order is `completed` or `cancelled` |
| `POST` | `/v1/orders/{orderId}/cancel` | Cancel or decline order prior to **Pickup OTP** completion | Allowed for `placed`, `in_transit`, `ready_for_pickup`. Pre-dispatch (`scheduled`/`loading`) restores **Pamphlet** stock (and alerts **Driver**/**Supplier** if `loading`); `running`/`ready_for_pickup` sets `reconciliationRequired = true`. Refunds + credit note if `paid`. |
| `POST` | `/v1/orders/{orderId}/returns` | Submit return/dispute request | Owner-only; enforces `now <= pickedUpAt + 24h` (`409 RETURN_WINDOW_EXPIRED` after 24h) |
| `POST` | `/v1/payments/intents/{intentId}/capture` | Confirm UPI escrow payment capture | Idempotent; transitions order to `paid` |

## Cross-Spec Events Emitted (consumed by `008-notifications`)
- `order.placed`, `order.cancelled` (buyer decline or 48h expiry), `order.payment_updated`, `order.return_submitted` → notifies **Supplier** and **Merchant** (and **Driver** when **Gig** is `loading` or `running`).
- `gig.scheduled` (24h+ advance or immediate if `<24h`), `gig.village_arrived` → notifies subscribed **Buyers** on the **Route**.
- `order.ready_for_pickup`, `order.completed`, `order.pickup_otp_resent`, `order.pickup_expiring_soon` (**3 reminders at 24h, 12h, and 6h before 48h expiry**, unclaimed `ready_for_pickup` orders only — never sent once completed or cancelled) → notifies **Buyer**.
