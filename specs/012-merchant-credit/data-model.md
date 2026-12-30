# Data Model: Merchant Trade Credit (`012-merchant-credit`)

## `CreditLines/{id}` *(currently SQLite `credit_lines`; target align to `CreditProfiles`)*
- `id: string` *(PK)*
- `userId: string` *(Merchant UID)*
- `supplierId?: string` *(**Target**: required for multi-supplier isolation)*
- `score: number` *(prototype fixed default `780`)*
- `creditLimit: number` *(prototype initial default `50000.0`; target `creditLimitPaise` + `currency: "INR"`)*
- `availableBalance: number`
- `status: "active" | "locked" | "suspended"` *(currently hardcoded `"active"`)*
- `createdAt: Timestamp`, `updatedAt: Timestamp`

## `CreditIncreaseRequests/{id}` *(currently SQLite `credit_increase_requests`)*
- `id: string` *(PK)*
- `merchantUid: string`, `supplierId: string`
- `requestedLimitInr: number`, `approvedLimitInr?: number`
- `status: "pending" | "approved" | "rejected"`
- `reason?: string` *(mandatory on review)*
- `createdAt: Timestamp`, `reviewedAt?: Timestamp`, `reviewedBy?: string`

## `CreditTransactions/{txId}` *(declared in rules/UI, pending backend)*
- 2-phase holds (`hold | capture | release`), repayments, adjustments, and relief plan records linked to `orderId` (`008`).

## Security Rules Target (`firestore.rules`)
- `CreditProfiles` / `CreditLines`, `CreditTransactions`, `CreditIncreaseRequests`: `allow write: if false;` (backend-only via `/v1`); read restricted to `support`, owning `merchantUid`, and owning `supplierId`.
