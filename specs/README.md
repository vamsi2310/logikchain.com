# Logikchain Specifications (Domain-Capability Taxonomy)

Specs are segregated by **data ownership and state machine**, not by user role. Each numbered folder owns a single set of entities/collections, one `/v1` contract slice, and the UI updates across all affected roles.

## Active Spec Map

### Layer 1 — Foundation
| Spec | Domain | Service | Legacy Baseline |
| :--- | :--- | :--- | :--- |
| [001-identity-access](./001-identity-access/spec.md) | Identity, Auth, Roles, Proxy Context | `identity-service` | `_archive/007`, `001`, `002`, `EPIC-01` |
| [002-platform-config](./002-platform-config/spec.md) | Geo-Hierarchy, Categories, Units, Tax Profiles | `config-service` | `_archive/002`, `EPIC-10` |
| [003-audit-governance](./003-audit-governance/spec.md) | Append-Only Audit Log, AML, Consent, Dispute SLA | `governance-service` | `_archive/002`, `EPIC-11` |
| [004-notifications](./004-notifications/spec.md) | Multi-Channel Notifications & Campaigns *(active — renamed from `008-notifications`)* | `social-connect-service` | `EPIC-13` |

### Layer 2 — Supply, Logistics & Commerce
| Spec | Domain | Service | Legacy Baseline |
| :--- | :--- | :--- | :--- |
| [005-catalog-pamphlets](./005-catalog-pamphlets/spec.md) | Products, Pamphlets, Discounts, Bulk Inventory | `pamphlet-service` | `_archive/002`, `003`, `EPIC-04` |
| [006-routes-schedules](./006-routes-schedules/spec.md) | Routes, Dispatch Schedules, Shop Calendars | `gigs-service`, `identity-service` | `_archive/003`, `005`, `EPIC-03` |
| [007-gig-lifecycle](./007-gig-lifecycle/spec.md) | Canonical Gig Lifecycle, Assignment, Geofence | `gigs-service` | `_archive/004`, `002`, `003`, `005`, `006` |
| [008-wholesale-orders](./008-wholesale-orders/spec.md) | Wholesale `MerchantOrders`, `pending_dispatch`, Disputes | `orders-service` | `_archive/003`, `004`, `005`, `EPIC-02` |
| [009-retail-orders](./009-retail-orders/spec.md) | Retail `Orders`, Pickup OTP, Returns | `orders-service` | `_archive/006`, `004`, `005`, `EPIC-02` |

### Layer 3 — Money & Commercial
| Spec | Domain | Service | Legacy Baseline |
| :--- | :--- | :--- | :--- |
| [010-payments-refunds](./010-payments-refunds/spec.md) | Payment Intents, Refunds, Credit Notes, HMAC Webhooks | `payments-service` | `_archive/002`, `006`, `EPIC-05` |
| [011-cash-custody](./011-cash-custody/spec.md) | CoD Cash Ledger, Transfers, Settlements, Discrepancies | `cash-service` | `_archive/003`, `004`, `005`, `EPIC-07` |
| [012-merchant-credit](./012-merchant-credit/spec.md) | Merchant Trade Credit, 2-Phase Holds, Repayments | `credit-service` | `_archive/002`, `003`, `005`, `EPIC-08` |
| [013-payouts-beneficiaries](./013-payouts-beneficiaries/spec.md) | Beneficiaries, Payouts, Dual-Approval SoD, Webhooks | `payouts-service` | `_archive/002`, `003`, `004`, `EPIC-06` |
| [014-subscriptions-billing](./014-subscriptions-billing/spec.md) | Plans, Tariffs, Offers, Subscriptions, Invoices | `config-service` | `_archive/001`, `002`, `003`, `EPIC-10` |
| [015-finance-ledger-tax](./015-finance-ledger-tax/spec.md) | Double-Entry Ledger, Reconciliation, TDS | `finance-service` | `_archive/002`, `003`, `EPIC-09` |

### Layer 4 — Experience & Platform
| Spec | Domain | Service / Surface | Legacy Baseline |
| :--- | :--- | :--- | :--- |
| [016-public-site](./016-public-site/spec.md) | Public Landing Page, Stats, Pricing UI, SEO | `app/src/pages/public/` | `_archive/001` |
| [017-app-shell-mobile-i18n](./017-app-shell-mobile-i18n/spec.md) | Role Shell, Mobile-First Primitives, 6-Language i18n | `app/src/ui/`, `i18n/`, `state/` | Constitution Principle VII |
| [018-runtime-infra-security](./018-runtime-infra-security/spec.md) | Gateway, `firebase-bridge`, Persistence, App Check, CI/CD | `gateway`, `firebase-bridge`, rules | `EPIC-12`, `SYNC-STANDARD.md` |

## Archived Portal Baselines (`specs/_archive/`)

The previous role/portal-sliced specs (`001-website-home-page` through `007-shared-authentication`) are frozen in [`specs/_archive/`](./_archive/) for reference while migrating domain specs. Do not add new `Update (...)` patches to archived specs.

## Dependency Direction

```text
Layer 1 (001–004)
   └─▶ Layer 2 (005–009)
          └─▶ Layer 3 (010–015)
Layer 4 (016–018) wraps the above without redefining owned entities.
```