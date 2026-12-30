# API Contract: Public Website & Marketing Shell (`016-public-site`)

`016-public-site` consumes read-only public gateway endpoints (`GET` only) and Support-gated health actions.

| Method | Path | Auth | Caching / Key Rules |
| :--- | :--- | :--- | :--- |
| `GET` | `/v1/public/stats` | Public (no PII) | `Cache-Control: public, max-age=60`. Returns `{ suppliersCount, districtsServedCount, merchantsCount, ordersServedCount, updatedAt }`. Target: internal OIDC + `x-user-uid` + handle array response from `orders-service`. |
| `GET` | `/v1/config/plans?targetRole=supplier` | Public (`GET` only) | Owned by `014-subscriptions-billing`. Sorted ascending client-side; `null` price renders `"Custom"`. |
| `GET` | `/health/services` | Public | Live probe across 12 backend services + Sync Contract v2 badges. |
| `POST` | `/health/services/:id/sync` | `support` + `approved` | Triggers manual outbox CDC flush (server-guarded). |
| `POST` | `/health/services/:id/reconcile` | `support` + `approved` | Triggers manual reconcile (server-guarded). |

## Client Route Map
- `/` (Home), `/suppliers`, `/merchants`, `/drivers`, `/status`, `/microservices`, `/download`, `/roadmap`, `/legal/:doc`, `/grievance`, `/contact`
- Redirects: `/how-it-works → /#how-it-works`, `/riders → /drivers`, `/signup → /suppliers`, `/help → /contact`, `* → /`
