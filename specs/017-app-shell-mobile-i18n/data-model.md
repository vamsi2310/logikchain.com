# Data Model: App Shell, Mobile-First Primitives & 6-Language i18n (`017-app-shell-mobile-i18n`)

`017-app-shell-mobile-i18n` owns **zero** Firestore collections; it manages client-side configuration contracts and local browser preferences.

## `LocaleCode` & Dictionary Schema (`app/src/i18n/strings.ts`)
- Supported codes: `"en" | "te" | "hi" | "kn" | "ta" | "mr"` (`html lang`: `en-IN`, `te-IN`, `hi-IN`, `kn-IN`, `ta-IN`, `mr-IN`).
- Current core dictionary coverage: **84/84 keys** per locale (with `{ ...en, ...locale }` fallback).

## `RoleTheme` (`app/src/ui/roleTheme.ts`)
- `buyer`: Blue `#007CB8` — `Buyer Mode` (`/images/roles/buyer.svg`)
- `merchant`: Teal `#0A7B71` / `#0C9488` — `Shopkeeper Mode` (`/images/roles/merchant.svg`)
- `vehicle`: Orange `#D85604` / `#FC700C` (active mobile tab `#C85000`) — `Driver Mode` (`/images/roles/driver.svg`)
- `supplier`: Navy `#10182C` — `Supplier Mode` (`/images/roles/supplier.svg`)
- `support`: Slate `#334155` — `Support Ops` (`/images/roles/helper.svg`)

## `VOLATILE` Cache Registry (`app/src/data/collections.ts`)
- `VOLATILE_TTL_MS = 600_000` (10 min): `Gigs`, `Orders`, `MerchantOrders`, `Notifications`, `CashLedgerEntries`, `CustodyTransfers`, `CashSettlements`, `CashDiscrepancies`, `CreditProfiles`, `CreditTransactions`, `DriverEarnings`, `PaymentIntents`, `PaymentTransactions`, `PayoutTransactions`, `RefundTransactions`.
- All other collections: `STATIC_TTL_MS = Infinity`.

## Browser Storage Keys
- `lc.locale`, `lc.profile.<uid>`, `lc.lastRole`, `lc_support_supplier_context`, `lc_gateway_url` *(target: dev/emulator only)*.
