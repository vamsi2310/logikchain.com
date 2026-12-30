# Research: Cash Custody, Handovers & Discrepancies (`011-cash-custody`)

## Decision 1: Unify Handover Route Family
- **Decision**: Standardize on `/v1/cash-settlements/:id:declare`, `/v1/cash-settlements/:id:confirm`, and `/v1/cash-discrepancies` (matching `firestore.rules` and `ops.ts`), deprecating duplicate `/v1/cash/handover/*` wrappers in `microservices.ts`.
- **Rationale**: Eliminates two conflicting client route conventions for the same handover lifecycle.
- **Alternatives considered**: Keeping both route trees (rejected — violates Principle I).

## Decision 2: Verify Retail Cash Collection Against `orders-service`
- **Decision**: On `POST /v1/merchant/retail-orders/:order_id/collect-cash`, verify caller is the owning approved `merchant`, verify `collectedAmount` matches order total, and synchronously update `orders-service` `payment_status = "paid"` before returning `200`.
- **Rationale**: Closes both the fraud risk (arbitrary client amounts with zero role check) and the counter handover bug in `009-retail-orders`.
- **Alternatives considered**: Async Firestore outbox echo only (rejected — causes race conditions at pickup counter).

## Decision 3: Server-Side ₹50,000 Limit, Hashed OTP Handover & Discrepancy Lock
- **Decision**: Enforce the `₹50,000` un-settled custody cap (`DAILY_CUSTODY_LIMIT_EXCEEDED`), store handover OTPs strictly as salted hashes (`otp_hash`), lock further collections while an unresolved `CashDiscrepancy` exists, and unlock solely via audited Support resolution.
- **Rationale**: Implements the financial controls already promised in Driver, Merchant, Supplier, and Support UIs.
- **Alternatives considered**: Client-side warning banner only (rejected — violates Principle II/IV).
