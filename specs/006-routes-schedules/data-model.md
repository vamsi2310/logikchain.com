# Data Model: Routes, Dispatch Schedules & Shop Calendars (`006-routes-schedules`)

## `Routes/{routeId}` (`gigs-service` → Firestore)
- `routeId: string` *(PK)*
- `supplierId: string`
- `name: string`, `hubName?: string`, `origin?: string`, `destination?: string`
- `villageIds: string[]` *(ordered, unique)*
- `stops: Array<{ villageId: string; name: string; lat?: number; lng?: number }>` *(target unified shape)*
- `lengthKm?: number`, `distanceKm?: number`, `estimatedDurationMin?: number`
- `status: "active" | "inactive"` *(default `"active"`)*, `isActive: boolean`, `deactivatedReason?: string`
- `createdAt: Timestamp`, `updatedAt: Timestamp`

## `DispatchSchedules/{scheduleId}` (`gigs-service` → Firestore)
- `scheduleId: string` *(PK)*
- `supplierId: string`, `name: string`, `routeId: string`
- `defaultVehicleId?: string`
- `daysOfWeek: string[]` *(e.g. `["MON", "WED", "FRI"]`)*
- `departureTime: string` *(`HH:mm`, default `"06:30"`)*
- `isActive: boolean` *(default `true`)*
- `createdAt: Timestamp`, `updatedAt?: Timestamp`

## `ShopCalendars/{merchantId}` (`identity-service` → Firestore)
- `merchantId: string` *(PK)*
- `weekdayHours: Record<"mon"|"tue"|"wed"|"thu"|"fri"|"sat"|"sun", { isOpen: boolean; openTime: string; closeTime: string }>` *(defaults: Mon–Sat `08:00–20:00`, Sun closed)*
- `dateOverrides: Record<"YYYY-MM-DD", { isOpen: boolean; openTime?: string; closeTime?: string; reason?: string }>`
- `updatedAt: Timestamp`

## `shiftSchedule` & `workingDays` *(currently nested on `UserProfiles/{uid}`)*
- **Driver `shiftSchedule`**: `{ shiftStatus: "on_shift"|"break"|"off_shift", shiftWindow: "morning"|"afternoon"|"full_day"|"custom", startTime, endTime, activeDays[], notes?, updatedAt }`.
- **Supplier `workingDays`**: `{ operatingDays[], openTime, closeTime, dispatchCutoffTime?, temporarilyClosed, holidayNote?, updatedAt }`.

## `Shops/{shopId}` *(currently hosted in `identity-service`; co-referenced with `001-identity-access`)*
- `shopId: string` *(PK)*, `ownerUid: string`, `supplierId?: string`, `villageId: string`
- `shopName: string`, `address?: string`, `landmark?: string`, `pincode?: string`, `gstin?: string`, `openingHours?: string`
- `isPrimary: boolean` *(at most one primary per `ownerUid`)*, `isActive: boolean`, `status?: "active" | "inactive"`
- `deactivatedReason?: string`, `deactivatedAt?: Timestamp`, `createdAt: Timestamp`, `updatedAt: Timestamp`

## Security Rules Target (`firestore.rules`)
- `Routes`, `DispatchSchedules`, `ShopCalendars`, `Shops`: `allow read: if signedIn(); allow write: if false;` (backend-only via `/v1`).
