# Operational & Compliance Documentation

This directory holds **human-facing operational, compliance, and runbook docs**—not product requirements, API contracts, or data schemas.

> For requirements, entity definitions, status enums, and `/v1` API contracts, see [`specs/README.md`](../specs/README.md).
> For non-negotiable engineering principles, see [`.specify/memory/constitution.md`](../.specify/memory/constitution.md).

## Contents

### Operations (`docs/operations/`)
| Document | Intended Audience | Purpose | Owning Spec |
| :--- | :--- | :--- | :--- |
| [master_corridor_sop.md](./operations/master_corridor_sop.md) | Support, Supplier | Master route corridor design and deletion policy SOP | `006-routes-schedules` |
| [pincode_hierarchy_integration_guide.md](./operations/pincode_hierarchy_integration_guide.md) | Chief Engineer | India pincode hierarchy & boundary integration guide | `002-platform-config` |
| [supplier_bulk_ingestion_guide.md](./operations/supplier_bulk_ingestion_guide.md) | Support, Supplier | Supplier bulk ingestion data dictionary & operator handbook | `005-catalog-pamphlets`, `001-identity-access` |

### Runbooks (`docs/runbooks/`)
| Document | Intended Audience | Purpose | Owning Spec |
| :--- | :--- | :--- | :--- |
| [create_support_user_runbook.md](./runbooks/create_support_user_runbook.md) | Chief Engineer | Provisioning a Support user account out-of-band | `001-identity-access` |

### Compliance (`docs/compliance/`)
| Document | Intended Audience | Purpose | Owning Spec |
| :--- | :--- | :--- | :--- |
| [merchant_pudo_partner_agreement.md](./compliance/merchant_pudo_partner_agreement.md) | Merchant, Supplier, Support | Village PUDO hub partner agreement & commission governance policy | `009-retail-orders`, `011-cash-custody` |

## Maintenance Rules

1. **Declare `**Intended Audience**` at the top of every doc** using only the canonical roles: `Buyer`, `Supplier`, `Merchant`, `Driver`, `Support`, or `Chief Engineer`.
2. **No duplicated schemas or endpoints** — link to the owning `specs/0XX-*/` folder instead.
3. **Update via spec tasks** — when a feature spec changes operational steps, include a task in that spec's `tasks.md` to update the corresponding runbook or SOP.
4. **Stale docs** (PostgreSQL-era use cases, mockups, and old deploy guides) are frozen in [`_archive/docs/`](../_archive/docs/).