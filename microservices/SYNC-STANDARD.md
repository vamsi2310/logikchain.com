# Microservice Sync Standard (Sync Contract v2)

All Rust/SQLite microservices behind `firebase-bridge` follow a single bidirectional sync contract using shared primitives in `logikchain_common::sync`.

## Required Endpoints

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `GET` | `/health` | Returns DB status plus standard `sync` block (`contractVersion`, `capabilities`, counters). |
| `GET` | `/sync/status` | Returns full `build_sync_status_json(...)` metrics from SQLite `outbox_events` and `sync_state`. |
| `POST` | `/sync/trigger` | Flushes pending local outbox events to `firebase-bridge` (`POST /v1/bridge/outbox`). |
| `POST` | `/internal/sync-inbound` | Applies Firestore `added` / `modified` (UPSERT) and `removed` / `DELETE` (DELETE) events pushed by `firebase-bridge`. |
| `POST` | `/internal/reconcile` | Full Firestore → SQLite snapshot reconcile: upserts all remote docs and prunes local rows missing remotely **unless** they have an unsynced row in `outbox_events`. |

## Startup Hydration
Services implementing `startup_hydration: true` run their reconcile function asynchronously on boot so container restarts or volume resets recover state from Firestore without blocking `/health`.

## Echo Prevention & Delete Propagation
- `firebase-bridge` **always** forwards `change.type === 'removed'` to `/internal/sync-inbound` (bypasses `onMutateFilter`).
- For `added` / `modified`, listeners filter out self-originated echoes (`data._sourceService !== '<service-name>'`).

## Persistent Telemetry (`sync_state` table)
Every service calls `ensure_sync_meta_schema(&conn)` on startup and records events via:
- `record_inbound_upsert(&conn)`
- `record_inbound_delete(&conn)`
- `record_reconcile_run(&conn)`
- `record_sync_error(&conn)`

## Single-Instance Constraint
Local SQLite files are **not** shared across parallel replicas. Keep SQLite-backed services pinned to `1` instance (`max-instances=1`). For multi-instance horizontal scaling, migrate transactional tables to a shared database (e.g., PostgreSQL) or Firestore transactions.

## `/status` Reporting
The API Gateway probes `/health` on every service and surfaces `syncContractVersion`, `capabilities` (`inboundUpsert`, `inboundDelete`, `startupHydration`, `reconcileEndpoint`), `pendingOutbox`, `outboxSynced`, `inboundSynced`, `inboundDeletes`, and `reconcileRuns` on `/status`.
