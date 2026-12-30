# Research: Retail Orders, Pickup OTP & Returns (`009-retail-orders`)

## Decision 1: Store `handoverOtp` Strictly in `Orders/{id}/private/` Subcollection
- **Decision**: Stop writing `handoverOtp` onto parent `Orders/{id}`. Persist OTP exclusively in `Orders/{id}/private/otp` (readable only by `support` or owning `buyerId`), alongside `get_order` masking. Add attempt counter and resend rate limit.
- **Rationale**: Eliminates the critical bypass where `firestore.rules` exposes parent `Orders/{id}` (and therefore the Buyer's plaintext Pickup OTP) to Merchants, Suppliers, and Drivers.
- **Alternatives considered**: Encrypting OTP inside parent doc (rejected — subcollection isolation already exists in `firestore.rules`).

## Decision 2: Fix `collect-cash` → `complete-pickup` & Populate 24h Return Window
- **Decision**: Have `cash-service` validate order ownership/amount and update `orders-service` synchronously (or via shared cloud state once SQLite is retired); update `complete_retail_order_pickup` to accept `payment_status == "paid"` and populate both `picked_up_at` and `return_eligible_until = now + 24h`.
- **Rationale**: Currently cash-collected orders fail handover (`409 PAYMENT_UNPAID`) and the 24-hour return window never activates.
- **Alternatives considered**: Relying on async Firestore outbox echo (rejected — race condition at the shop counter).

## Decision 3: Standardize on 48-Hour Unclaimed Pickup Expiry
- **Decision**: Standardize strictly on **48 hours** (`24h / 12h / 6h` reminders + `system_expiry` auto-cancel) and remove obsolete **72h RTO** copy and unimplemented `:deliver` / `/rto/trigger` UI buttons in `MerchantPickupsPage`. Wire an authenticated Cloud Scheduler job to `/internal/sweep-unclaimed-pickups`.
- **Rationale**: Matches `BuyerOrderDetailPage`, `004-notifications`, and `sweep_unclaimed_pickups`.
- **Alternatives considered**: Keeping both 48h and 72h (rejected — contradictory user promises).

## Decision 4: Consolidate Cart & Fix Outbox/Disposition Drift
- **Decision**: Retire unused `app/src/state/cart.tsx` (`lc.cart.<uid>`) in favor of one multi-pamphlet cart store; emit `Orders` outbox events on every SQLite state mutation (and rename `deliveryStatus` → `status` on `submit_order_disposition`); treat outbox enqueue failures as fatal.
- **Rationale**: Prevents silent data loss on reconcile and removes duplicate client state.
