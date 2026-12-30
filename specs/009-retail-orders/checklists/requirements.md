# Specification Quality Checklist: Retail Orders, Pickup OTP & Returns

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-12-30
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details in functional requirements or success criteria (languages, frameworks, APIs)
- [x] Focused on user value and business needs
- [x] Written for non-technical stakeholders
- [x] All mandatory sections completed

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain
- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [x] Success criteria are technology-agnostic (no implementation details)
- [x] All acceptance scenarios are defined
- [x] Edge cases are identified
- [x] Scope is clearly bounded
- [x] Dependencies and assumptions identified

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria
- [x] User scenarios cover primary flows
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into normative requirements (upstream code alignment notes isolated in Assumptions)

## Notes

- Reverse-engineered baseline from `orders-service`, `cash-service`, `BuyerPages.tsx`, `MerchantPages.tsx`, `MerchantDeliveries.tsx`, `MerchantRetailOrders.tsx`, and `DriverVillageOrders.tsx`.
- Critical defects tracked in `plan.md`: plaintext `handoverOtp` in parent `Orders/{id}`, broken `collect-cash` → `complete-pickup` flow, bypassed 24h return window, missing outbox updates, and 48h vs 72h expiry mismatch.
