# Research: Buyer Portal (`006-buyer-portal`)

## Decision 1: Shop-Pickup Only Alignment
- **Decision**: Remove the `merchant_home_delivery` toggle from `BuyerCartPage` and reject non-`merchant_pickup` fulfillment modes server-side for new orders.
- **Rationale**: `005-merchant-portal` and `006-buyer-portal` explicitly scope this release to **Merchant** shop pickup with mandatory **Pickup OTP** verification.
- **Alternatives considered**: Keeping a disabled toggle (rejected — clutters mobile checkout and contradicts canonical scope).

## Decision 2: Per-Pamphlet Saved Carts Rule
- **Decision**: Persist separate client draft carts keyed by `pamphletId` (`lc_buyer_carts_by_pamphlet`: `{ gigId, pamphletId, merchantId, villageId, items }`). Browsing or adding items from a second **Pamphlet** never clears the first cart. Each **Pamphlet** cart checks out independently with one selected **Merchant** pickup shop, and `orders-service` enforces that all order `items` belong to a single `pamphletId`/`gigId`.
- **Rationale**: Guarantees 1 order = 1 **Gig** = 1 **Pamphlet** = 1 **Merchant** shop = 1 **Pickup OTP** while letting rural **Buyers** compare/prepare orders across multiple upcoming **Gigs** without losing selections.
- **Alternatives considered**: Single active cart with a replace/clear modal (superseded by 2026-12-23 Gigs-First update) and auto-splitting multi-pamphlet carts at checkout (rejected in clarification Q2).

## Decision 3: Retail Ordering Window vs Merchant Cutoff
- **Decision**: Server allows retail order placement while the **Gig** status is `scheduled` or `running` **until** the **Gig**'s stop record for the **Buyer**'s `villageId` transitions to `reached` (or `left`).
- **Rationale**: Captures last-minute village demand using unsold truck stock without allowing orders after the vehicle arrives at the shop.
- **Alternatives considered**: Locking at the pre-departure wholesale cutoff (rejected by user in clarification Q3).

## Decision 4: Cancel / Decline Anytime Before Pickup OTP
- **Decision**: Allow **Buyer** cancellation/decline for any order not yet in `completed` (OTP-verified) status. Pre-dispatch (`draft`/`scheduled`) cancels release reserved **Pamphlet** stock directly; post-arrival (`ready_for_pickup`) or in-transit (`running`) cancels set `reconciliationRequired: true` for **Merchant**/**Supplier** return reconciliation and initiate refund + credit note if `paid`.
- **Rationale**: Explicitly required by user in clarification Q1.
- **Alternatives considered**: Blocking cancellation after departure (rejected by user in clarification Q1).

## Decision 5: 24-Hour Return Window & 48-Hour Unclaimed Expiry
- **Decision**: Server checks `now <= pickedUpAt + 24h` before accepting self-service return/dispute submissions. A scheduled backend task/sweep checks `ready_for_pickup` orders older than `48h` since `arrivedAtShopAt`, sends a reminder before expiry (via `008-notifications`), and auto-cancels with `reconciliationRequired: true` and prepaid refund + credit note.
- **Rationale**: Matches user answers in clarifications Q4 and Q5 and bounds **Merchant** shelf congestion and SLA queues.
- **Alternatives considered**: Indefinite holds or 7-day return windows (rejected by user).
