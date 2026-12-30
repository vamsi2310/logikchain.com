# Quickstart Validation: Runtime Infrastructure, Gateway, Persistence & Security (`018-runtime-infra-security`)

## Prerequisites
- Firebase CLI emulators, Node.js `>=22`, Rust workspace, and `tsc`.

## Validation Scenarios
1. **Storage Rules Cross-User Protection**: In emulator rules tests, attempt to overwrite `/products/{supplierA}/img.png` as `buyer` or `supplierB` → confirm denied (after fix). Verify `supplierA` and `support` succeed with valid image MIME `<= 10 MB`.
2. **Firestore Rules Hardening**: Verify client writes to `AuditLogEntries`, `Orders`, `MerchantOrders`, `BeneficiaryAccounts`, and reads/writes to `UserPii` are denied.
3. **Gateway Security Matrix**:
   - Protected route without App Check/Auth → `401`/`403`.
   - `support` proxy mutation on `/v1/payouts` or `/v1/beneficiaries` → `403 FINANCIAL_MUTATION_PROXY_BLOCKED`.
   - `POST /v1/config/hierarchy` → rejected once restricted to `GET`.
   - `NODE_ENV=prod` CORS check with `Origin: http://localhost:5173` → rejected (after fix).
4. **Bridge IAM & Outbox Limits**: Confirm `firebase-bridge` requires IAM auth, caps queries at `500` docs, and skips self-echo on inbound listeners (`_sourceService`).
5. **Automated Checks**: `npm --prefix microservices/services/gateway run build`, `npm --prefix microservices/services/firebase-bridge run build`, `cargo test` in `logikchain-common`, and Firebase emulator security rules tests.
