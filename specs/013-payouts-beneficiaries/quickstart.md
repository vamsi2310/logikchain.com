# Quickstart Validation: Beneficiaries, Payouts & Dual-Approval SoD (`013-payouts-beneficiaries`)

## Prerequisites
- `app/` dev server, `api-gateway`, `payouts-service` (`:4006`), `firebase-bridge` (`:4050`), one approved Supplier, and **two** distinct approved Support accounts (Support A and Support B).

## Validation Scenarios
1. **Beneficiary Cooling & Support Verify**: Register a `BANK` beneficiary as Supplier → confirm `PENDING`, `coolingUntil = +24h`, and `ADD_BENEFICIARY` audit. Attempt payout → confirm `403 BENEFICIARY_NOT_VERIFIED`. Verify via Support A (`BENEFICIARY_VERIFY` + reason) → attempt payout inside 24h → confirm `403 COOLING_PERIOD_ACTIVE`.
2. **SoD & Dual-Approval Ceiling (`> ₹50,000`)**: Submit payout `₹60,000` (after cooling). Attempt self-approval as requester → `403 SEGREGATION_OF_DUTIES`. Approve as Support A → confirm `FIRST_APPROVED`. Re-approve as Support A → `403 SEGREGATION_OF_DUTIES`. Approve as Support B → confirm `APPROVED`.
3. **Gateway Support Financial Proxy Guardrail**: As Support with `X-Supplier-Context`, send `POST /v1/payouts/batch` or `POST /v1/beneficiaries` → confirm `403 FINANCIAL_MUTATION_PROXY_BLOCKED`.
4. **Support Financial Queue**: Call `GET /v1/support/financial-queue` as Support → confirm `PENDING` beneficiaries, `PENDING_APPROVAL` requests, and `READ_FINANCIAL_QUEUE` audit entry.
5. **Automated Checks**: `npm --prefix app run build`, `cargo check && cargo test` in `payouts-service`.
