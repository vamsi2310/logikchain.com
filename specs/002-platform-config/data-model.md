# Data Model: Platform Configuration & Geo-Hierarchy (`002-platform-config`)

All collections live directly in **Cloud Firestore** (sole system of record — zero SQLite tables in `config-service`).

## Normalized Geographic Hierarchy
- **`Countries/{countryId}`**: `countryId`, `name`, `isoCode` (e.g. `"IN"`), `active: boolean`, `createdAt`, `updatedAt`.
- **`States/{stateId}`**: `stateId`, `countryId`, `name`, `code?`, `active: boolean`, `createdAt`, `updatedAt`.
- **`Districts/{districtId}`**: `districtId`, `stateId`, `countryId`, `name`, `active: boolean`, `createdAt`, `updatedAt`.
- **`Hubs/{hubId}`**: `hubId`, `districtId`, `stateId`, `name`, `pincode`, `latitude`, `longitude`, `active: boolean`, `createdAt`, `updatedAt`.
- **`Villages/{villageId}`**:
  - `villageId: string`, `districtId: string`, `stateId: string`, `countryId: string`, `hubId?: string`
  - `name: string`, `pincode: string` *(6 digits `^\d{6}$` for India)*
  - `latitude: number` *(`-90..=90`)*, `longitude: number` *(`-180..=180`)*
  - `geofencePolygon?: GeoJsonPolygon` *(closed ring `type: "Polygon"`, `>= 4` coords, `>= 3` distinct vertices, `[lng, lat]` bounds)*
  - `isServiceable: boolean`, `active: boolean`, `deactivatedReason?: string`
  - `createdAt: Timestamp`, `updatedAt: Timestamp`

## `VillageRequests/{requestId}`
- `requestId: string`, `requestedBy: string` *(Auth UID)*
- `villageName: string`, `pincode: string`, `districtName: string`, `stateName: string`
- `landmark?: string`, `latitude?: number`, `longitude?: number`
- `status: "pending_support_review" | "approved" | "rejected"`
- `createdVillageId?: string`, `reviewedBy?: string`, `reviewedAt?: Timestamp`, `rejectionReason?: string`
- `createdAt: Timestamp`, `updatedAt: Timestamp`

## `ProductCategories/{categoryId}`
- `categoryId: string`, `name: string`, `defaultGstRate: number` *(`0.0..=28.0`)*, `active: boolean`, `deactivatedReason?: string`, `createdAt: Timestamp`, `updatedAt: Timestamp`

## `ProductUnits/{unitId}`
- `unitId: string`, `label: string`, `symbol: string`, `unitType: "weight" | "volume" | "length"`, `conversionToBase: number` *(positive finite)*, `weightKg?: number` *(set when `unitType == "weight"`)*, `active: boolean`, `deactivatedReason?: string`, `createdAt: Timestamp`, `updatedAt: Timestamp`

## Removed / Relocated Collections
- **`GeoHierarchy`**: Retired after one-time migration into normalized collections above.
- **`TaxProfiles`**: Moved to `015-finance-ledger-tax` (`finance-service`).
- **`SubscriptionPlans` / `PlanTariffs` / `SubscriptionOffers` / `PlatformSubscriptions` / `SubscriptionUpgradeRequests`**: Owned by `014-subscriptions-billing`.

## Firestore Rules Target
- `Countries`, `States`, `Districts`, `Hubs`, `Villages`, `ProductCategories`, `ProductUnits`: `allow read: if signedIn(); allow write: if false;` (backend-only via `/v1`).
- `VillageRequests`: owner create (`status == "pending_support_review"`) and owner/Support read; `allow update, delete: if false;` (approvals/rejections via `/v1`).
