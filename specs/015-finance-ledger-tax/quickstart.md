# Quickstart Validation: Double-Entry Ledger, Reconciliation & Tax (`015-finance-ledger-tax`)

## Prerequisites
- `app/` dev server, `api-gateway`, `finance-service` (`:4009`), `firebase-bridge` (`:4050`), two distinct approved Supplier accounts (A and B), and a Support account.

## Validation Scenarios
1. **Balanced Journal & Zero-Sum**: Post matching debit and credit entries sharing a `referenceId` → query `/v1/finance/journal-entries` → confirm `zeroSumBalanced: true`. Once hardened, confirm unbalanced single-leg writes are rejected.
2. **Tenant Isolation *(Target)***: Query `/v1/finance/ledger` and `/v1/finance/journal-entries` as Supplier A → confirm zero Supplier B entries appear.
3. **Supplier Dashboard & Report**: Open `/dashboard` as Supplier and verify KPI tiles render cleanly without fabricated fallback figures (once cleaned). Call `GET /v1/reports/financial` as Support → confirm aggregate totals return.
4. **TDS, 3-Way Recon & Period Close *(Target)***: Run reconciliation on `/cash`, close a period, attempt posting a journal entry into the closed period (rejected), reopen with reason + audit.
5. **Automated Checks**: `npm --prefix app run build`, `cargo check && cargo test` in `finance-service`.
