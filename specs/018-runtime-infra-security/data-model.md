# Data Model: Runtime Infrastructure, Gateway, Persistence & Security (`018-runtime-infra-security`)

Defines platform-level transport, configuration, and security rule inventories.

## Environment Matrix (`app/src/config/env.ts` & `.firebaserc`)
- `development` → `dev` (`https://logikchain-dev.web.app`, `.firebaserc` alias `dev` → `logikchain-com`)
- `test` → `test` (`https://test.logikchain.com`, `.firebaserc` alias pending)
- `production` → `prod` (`https://logikchain.com`, `.firebaserc` alias pending, `useLocalFunctions = false`)
- `emulator` → `emulator` (`http://127.0.0.1:5000`, ports: `auth:9099`, `firestore:8080`, `storage:9199`, `pubsub:8085`, `hosting:5000`, `ui:4000`)

## `BridgeOutboxEnvelope` (`POST /v1/bridge/outbox`, `10 MB` cap)
- `collection: string`, `docId: string`, `operation: "INSERT" | "UPDATE" | "UPSERT" | "DELETE"`
- `data: object`, `_sourceService: string` *(prevents inbound echo)*, `correlationId?: string`, `occurredAt: string`

## Composite Index Inventory (`firestore.indexes.json` — 12 Indexes)
- `Orders` (3), `MerchantOrders` (1), `Gigs` (2), `CashLedgerEntries` (2), `CreditIncreaseRequests` (1), `PaymentIntents` (1), `PayoutTransactions` (1), `VillageRequests` (1).
- *(Target addition: composite index for `bridge.ts` 3-field `UserProfiles` query `status + role + villageId`.)*

## Shared Role Enum Alignment
- Canonical machine roles across all runtimes: `"buyer" | "merchant" | "vehicle" | "supplier" | "support"` (fix `@logikchain/common/src/types.ts` removing `'driver'`/`'admin'`).
