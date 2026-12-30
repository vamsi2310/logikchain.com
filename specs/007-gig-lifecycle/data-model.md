# Data Model: Gig Lifecycle, Assignment & Geofence Tracking (`007-gig-lifecycle`)

## `Gigs/{gigId}` (`gigs-service` → Firestore)
- `gigId: string` *(PK; aliased `id`)*
- `title: string`, `pickupLocation?: string`, `dropoffLocation?: string`
- `supplierId: string`, `routeId: string`, `pamphletId: string`
- `driverId?: string` *(aliased `vehicleId`)*, `vehicleNumber?: string`
- `status: "draft" | "scheduled" | "loading" | "running" | "completed" | "suspended" | "cancelled"`
- `startDatetime?: Timestamp` *(aliased `scheduledStartAt`)*, `wholesaleOrderCutoffAt?: Timestamp`, `scheduledAt?: Timestamp`, `startedAt?: Timestamp`, `completedAt?: Timestamp`
- `estimatedWeightKg?: number`, `estimatedValueInr?: number`, `price?: number`
- `checks: { manifestChecked?: boolean; waybillSigned?: boolean; temperatureCheck?: boolean; fragileCheck?: boolean }`
- `driverAcknowledgedAt?: Timestamp` *(cleared on Driver reassignment)*
- `currentVillageIndex: number` *(default `0`)*, `currentVillageStatus: "none" | "in_transit" | "arriving" | "reached" | "left"`
- `arrivingTimes: Record<string, string>`
- `suspensionReason?: string`, `suspendedBy?: string`, `suspendedByRole?: string`, `supportHoldLocked: boolean`
- `reconciliation?: { cashReconciled: boolean; stockReconciled: boolean; finalStopCompleted?: boolean; reconciledAt?: Timestamp }`
- `createdAt: Timestamp`, `updatedAt: Timestamp`

## `DriverLocationPings/{pingId}` (`gigs-service` → Firestore)
- `id: string` *(`loc_<uuid>`)*, `gigId: string`, `driverUid: string`
- `lat: number` *(`-90..=90`)*, `lng: number` *(`-180..=180`)*, `accuracyMeters?: number`, `heading?: number`
- `recordedAt: Timestamp`

## `GigScheduleEvents/{eventId}` *(outbox fan-out for `004-notifications`)*
- `gigId`, `routeId`, `vehicleId`, `villageIds[]`, `scheduledStartAt`, `wholesaleOrderCutoffAt`, `scheduledAt`, `notifyRoles: ["buyer", "merchant"]`

## `GigStopProgress/{progressId}` *(manual stop override/skip log)*
- `gigId`, `action`, `villageId`, `activeVillageIndex`, `stopStatus`, `updatedAt`

## Security Rules Target (`firestore.rules`)
- `Gigs`, `DriverLocationPings`, `GigScheduleEvents`, `GigStopProgress`: `allow write: if false;` (backend-only via `/v1`). Check `exists(profilePath())` before reading `callerProfile().villageId` on `Gigs` read rule.
