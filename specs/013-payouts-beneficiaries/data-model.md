# Data Model: Beneficiaries, Payouts & Dual-Approval SoD (`013-payouts-beneficiaries`)

## `BeneficiaryAccounts/{beneficiaryId}` *(currently SQLite only; outbox target)*
- `beneficiaryId: string` *(PK)*, `supplierId: string` *(target: add `ownerUid` for Driver self-service)*
- `type: "BANK" | "UPI"`, `accountHolderName: string`
- `maskedLabel?: string`, `kmsCipherRef?: string` *(**Target**: KMS-encrypted bank/IFSC/VPA; never plaintext)*
- `verificationStatus: "PENDING" | "VERIFIED" | "BLOCKED"`
- `coolingUntil: Timestamp` *(creation + 24 hours)*
- `createdAt: Timestamp`, `verifiedAt?: Timestamp`, `verifiedBy?: string`

## `PayoutRequests/{payoutId}` *(currently SQLite only; outbox target)*
- `payoutId: string` *(PK)*, `supplierId: string`, `requesterUid: string`, `beneficiaryId: string`
- `amountInr: number` *(target: `amountPaise` + `currency: "INR"`)*
- `status: "PENDING_APPROVAL" | "FIRST_APPROVED" | "APPROVED" | "REJECTED" | "SETTLED"`
- `firstApproverUid?: string`, `secondApproverUid?: string`, `utr?: string`
- `createdAt: Timestamp`, `settledAt?: Timestamp`

## `Payouts/{id}` *(batch payouts)*
- `id: string` *(PK)*, `beneficiaryId: string`, `amount: number`, `status: "processed" | "settled"`, `batchId?: string`, `createdAt: Timestamp`, `updatedAt: Timestamp`

## Declared Target Collections
- **`PayoutTransactions`**, **`PayoutStatusEvents`**, **`DriverEarnings`**.

## Security Rules Target (`firestore.rules`)
- `BeneficiaryAccounts`: `allow read, write: if false;` (strictly backend-only).
- `PayoutTransactions` / `PayoutRequests` / `DriverEarnings`: `allow write: if false;`; read restricted to `support` and owning `supplier`/`vehicle`.
