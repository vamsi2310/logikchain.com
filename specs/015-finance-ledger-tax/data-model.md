# Data Model: Double-Entry Ledger, Reconciliation & Tax (`015-finance-ledger-tax`)

## `JournalEntries/{entryId}` *(currently SQLite `journal_entries`; outbox target)*
- `id: string` *(PK)*, `supplierId?: string` *(**Target**: required for tenant scoping)*
- `account: string`, `debit: number`, `credit: number` *(target: `debitPaise`/`creditPaise` + `currency: "INR"`)*
- `referenceId: string`, `description: string`, `periodId?: string`
- `createdAt: Timestamp` *(append-only; corrections via reversing entries)*

## `TaxProfiles/{profileId}` *(sole owner per `002-platform-config` Q2)*
- `profileId`, `name`, `hsnPrefix`, `cgstRate`, `sgstRate`, `igstRate`, `effectiveFrom`, `active`, `updatedAt`.

## Declared Target Compliance Collections
- **`TdsConfigurations` / `TdsDeductions` / `TdsChallans` / `TdsCertificates`**: `194C`/`194O` rates, thresholds, BSR/challan deposit records, and certificates.
- **`ReconciliationRuns` / `ReconciliationExceptions`**: 3-way bank/gateway/ledger reconciliation results and unresolved exception tickets.
- **`AccountingPeriods`**: `periodId`, `status: "open" | "closed"`, `closedBy?`, `closedAt?`, `reopenReason?`.

## Security Rules Target (`firestore.rules`)
- `JournalEntries`, `TaxProfiles`, `Tds*`, `Reconciliation*`, `AccountingPeriods`: `allow write: if false;` (backend-only via `/v1`); read restricted to `support` (and owning `supplierId` for supplier ledger/TDS).
