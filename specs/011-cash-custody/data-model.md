# Data Model: Cash Custody, Handovers & Discrepancies (`011-cash-custody`)

## Currently Implemented
- **`CashEntries/{id}`** *(SQLite `cash_entries`; outbox currently missing on `collect`)*: `id`, `orderId`, `amount`, `collectedBy`, `status: "collected" | "settled"`, `otpHash?` *(unused)*, `createdAt`, `updatedAt`.
- **`MerchantSettlementLedger/{id}`** *(emitted on retail cash collect)*: `id`, `merchantId`, `orderId`, `entryType: "retail_cash_collected"`, `amount`, `recordedBy`, `createdAt`.

## Target Canonical Firestore Collections (matching `firestore.rules`)
- **`CashLedgerEntries/{entryId}`**: Append-only CoD collection/turn-in entry (`amountPaise`, `currency: "INR"`, `collectedBy`, `custodyAccountId`, `status`, `idempotencyKey`, `createdAt`).
- **`CustodyTransfers/{transferId}`**: Handover transfer declaration between field roles (`fromUid`, `toUid`, `amountPaise`, `status: "declared" | "confirmed" | "disputed"`).
- **`CashSettlements/{settlementId}`** *(+ `/private` for OTP hash)*: OTP-verified depot settlement (`settledBy`, `settledAt`).
- **`CashDiscrepancies/{discrepancyId}`**: Shortfall record (`expectedPaise`, `receivedPaise`, `shortfallPaise`, `status: "open" | "resolved"`, `locksCustody: boolean`, `resolvedBy?`, `resolutionNote?`).
- **`VerificationCodeBatches` / `VerificationFallbackAuthorizations`**: Offline fallback code batches (target).

## Security Rules Target (`firestore.rules`)
- All cash/settlement/discrepancy collections: `allow write: if false;` (backend-only via `/v1`); read restricted to `support` and involved `driver`/`merchant`/`supplier`.
