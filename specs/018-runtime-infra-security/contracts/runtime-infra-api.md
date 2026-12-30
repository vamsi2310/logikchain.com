# Platform & Gateway Contract: Runtime Infrastructure, Gateway, Persistence & Security (`018-runtime-infra-security`)

## API Gateway Route Security Tiers (`microservices/services/gateway`, `:8080`)

| Tier | Middleware Stack | Mounted Paths |
| :--- | :--- | :--- |
| Public (Read / Health) | CORS + Helmet + Rate Limit (`300/min/IP`) *(strip `X-User-*`)* | `GET /v1/public/stats`, `GET /v1/config/{catalog,categories,units,plans,hierarchy}` *(target: `GET`-only)*, `GET /health`, `GET /health/services` |
| Public Webhooks | Raw body + service-level **HMAC-SHA256** | `/v1/webhooks/gateway`, `/api/v1/payments/webhook`, `/v1/webhooks/payout-settlement`, `/api/v1/social/webhook` |
| Pre-Login OTP | `appCheckMiddleware` | `POST /v1/auth/otp/{check,attempt}` (+ `/api/v1/...`) |
| Protected Domain | `appCheckMiddleware` + `authMiddleware()` + `supplierProxyMiddleware` | All domain `/v1/**` routes, `GET /v1/support/entities/:type`, `POST /health/services/:id/{sync,reconcile}` (`support` + `approved`) |

### Support Financial Proxy Guardrail
- Blocks `role == "support"` mutating requests containing `/payouts`, `/payout-requests`, `/beneficiaries`, or `/banking` (`403 FINANCIAL_MUTATION_PROXY_BLOCKED`).
- Explicit allowlist: `POST` to `:verify-manual`, `/v1/beneficiaries/:id/verify`, `/v1/payouts/:id/review`.
- Mutating `/v1/gigs` requests by Support require `X-Supplier-Context`.

### Forwarded Headers
- `x-client-platform`, `x-correlation-id`, `idempotency-key`, `x-idempotency-key`, `x-firebase-appcheck`, `x-user-uid`, `x-user-role`, `x-user-status` *(target: live profile re-read, block non-`approved`)*, `x-supplier-id`, `x-supplier-context`, `x-serverless-authorization: Bearer <OIDC>`.

## Firebase Bridge Endpoints (`microservices/services/firebase-bridge`, `:4050`, `--ingress=internal --no-allow-unauthenticated`)

| Method | Path | Purpose / Limits |
| :--- | :--- | :--- |
| `GET` | `/health`, `/sync/status` | Service & inbound listener health |
| `POST` | `/v1/bridge/outbox` | Batch outbox write (`10 MB` limit) + post-commit push & schedule fan-out |
| `POST` | `/v1/bridge/reconcile` | Reconcile read from Firestore |
| `POST` | `/v1/bridge/storage/{sign-upload,sign-download}` | Signed URLs (`15m` upload / `60m` download) |
| `POST` / `GET` / `PATCH` | `/v1/bridge/identity/{bootstrap,users,users/:uid}` | Privileged identity operations |
| `GET` / `POST` / `PUT` / `PATCH` / `DELETE` | `/v1/bridge/firestore/:collection[/:docId]` | Direct Firestore CRUD (limit default `100`, max `500`) |
