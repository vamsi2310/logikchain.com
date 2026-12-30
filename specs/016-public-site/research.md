# Research: Public Website & Marketing Shell (`016-public-site`)

## Decision 1: Keep Public Routes Eagerly Loaded with Graceful Fallbacks
- **Decision**: Retain eager bundling for public/auth routes (lazy-splitting role workspaces) and render graceful fallbacks (`"Growing"`, `"Launching soon"`, `"Flexible Supplier Plans"`, static 12-service catalog) when backend probes fail.
- **Rationale**: Fastest first paint on rural 3G/4G connections and zero blank/error states during cold starts.
- **Alternatives considered**: Blocking render until stats/plans resolve (rejected — hurts conversion).

## Decision 2: Repair Gateway `/v1/public/stats` Internal Service-to-Service Auth
- **Decision**: Authenticate gateway's internal stats fan-out with `getCloudRunIdToken()`, a dedicated system identity header (`x-user-uid: "system_public_stats"`, `x-user-role: "support"`, `x-user-status: "approved"`), and handle the `orders-service` array shape cleanly. Keep the 60-second in-memory cache (`Cache-Control: public, max-age=60`).
- **Rationale**: Eliminates silent `0` counters while ensuring zero PII leaves the gateway.
- **Alternatives considered**: Exposing unauthenticated list endpoints on internal services (rejected — violates Principle III).

## Decision 3: Visually Gate `/status` Operational Actions to Support
- **Decision**: Continue displaying public service health badges on `/status` and `/microservices`, while showing **Flush Outbox CDC** and **Reconcile** action buttons only when signed in as `support` (matching server-side enforcement).
- **Rationale**: Eliminates confusing error messages when unauthenticated visitors click operator buttons.
- **Alternatives considered**: Removing the buttons entirely (rejected — useful for Support operations).
