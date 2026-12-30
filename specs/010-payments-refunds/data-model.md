# Data Model: Payments, Escrow & Refunds (`010-payments-refunds`)

## Currently Implemented (`payments-service` SQLite → `Payments`)
- `id: string` *(PK)*, `orderId: string`, `amount: number`, `status: "escrow_locked" | "settled"`, `method: "upi"`, `escrowStatus: "locked" | "released"`, `createdAt: Timestamp`, `updatedAt: Timestamp`.

## Target Canonical Firestore Collections (matching `firestore.rules`)
- **`PaymentIntents/{intentId}`**: `intentId`, `orderId`, `buyerId`, `supplierId`, `amountPaise`, `currency: "INR"`, `method: "upi"`, `status: "created" | "authorized" | "captured" | "failed" | "cancelled"`, `escrowStatus: "locked" | "released"`, `idempotencyKey`, `providerIntentId?`, `createdAt`, `updatedAt`.
- **`PaymentTransactions/{txId}`**: `txId`, `intentId`, `orderId`, `providerTransactionId` *(UNIQUE)*, `amountPaise`, `currency: "INR"`, `status`, `rrn?`, `createdAt`.
- **`PaymentStatusEvents/{eventId}`**: Append-only transition history (`eventId`, `intentId`, `fromStatus`, `toStatus`, `source: "api" | "webhook"`, `correlationId`, `occurredAt`).
- **`RefundTransactions/{refundId}`**: `refundId`, `orderId`, `paymentTxId`, `amountPaise`, `cgstPaise`, `sgstPaise`, `currency: "INR"`, `reason`, `status: "pending" | "processed" | "failed"`, `idempotencyKey`, `initiatedBy`, `createdAt`.
- **`CreditNotes/{creditNoteId}`**: `creditNoteNumber` *(`CN-XXXXXXXX`)*, `orderId`, `refundId?`, `subtotalPaise`, `cgstPaise`, `sgstPaise`, `totalPaise`, `currency: "INR"`, `issuedAt`.

## Security Rules Target (`firestore.rules`)
- All 5 collections: `allow write: if false;` (backend-only via `/v1`); read restricted to `support` and owning `buyerId`/`supplierId`.
