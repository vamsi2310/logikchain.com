use crate::db::DbPool;
use chrono::Utc;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::json;

pub const SYNC_CONTRACT_VERSION: &str = "v2";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InboundSyncPayload {
    pub id: String,
    pub collection: String,
    #[serde(rename = "type")]
    pub change_type: String,
    #[serde(default)]
    pub data: serde_json::Value,
    #[serde(rename = "dispatchedAt", default)]
    pub dispatched_at: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncCapabilities {
    pub inbound_upsert: bool,
    pub inbound_delete: bool,
    pub startup_hydration: bool,
    pub reconcile_endpoint: bool,
}

impl SyncCapabilities {
    pub const FULL_V2: Self = Self {
        inbound_upsert: true,
        inbound_delete: true,
        startup_hydration: true,
        reconcile_endpoint: true,
    };

    pub const LEGACY_V1: Self = Self {
        inbound_upsert: false,
        inbound_delete: false,
        startup_hydration: false,
        reconcile_endpoint: false,
    };
}

pub fn is_delete_change(change_type: &str) -> bool {
    matches!(
        change_type.trim().to_ascii_lowercase().as_str(),
        "removed" | "delete" | "deleted"
    )
}

pub fn ensure_sync_meta_schema(conn: &Connection) -> anyhow::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS sync_state (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            inbound_upserts INTEGER NOT NULL DEFAULT 0,
            inbound_deletes INTEGER NOT NULL DEFAULT 0,
            reconcile_runs INTEGER NOT NULL DEFAULT 0,
            errors_count INTEGER NOT NULL DEFAULT 0,
            last_inbound_at TEXT,
            last_reconcile_at TEXT,
            last_sync_at TEXT
        );
        INSERT OR IGNORE INTO sync_state (id) VALUES (1);",
    )?;
    Ok(())
}

pub fn record_inbound_upsert(conn: &Connection) {
    let now = Utc::now().to_rfc3339();
    let _ = conn.execute(
        "UPDATE sync_state
         SET inbound_upserts = inbound_upserts + 1,
             last_inbound_at = ?1,
             last_sync_at = ?1
         WHERE id = 1",
        rusqlite::params![now],
    );
}

pub fn record_inbound_delete(conn: &Connection) {
    let now = Utc::now().to_rfc3339();
    let _ = conn.execute(
        "UPDATE sync_state
         SET inbound_deletes = inbound_deletes + 1,
             last_inbound_at = ?1,
             last_sync_at = ?1
         WHERE id = 1",
        rusqlite::params![now],
    );
}

pub fn record_reconcile_run(conn: &Connection) {
    let now = Utc::now().to_rfc3339();
    let _ = conn.execute(
        "UPDATE sync_state
         SET reconcile_runs = reconcile_runs + 1,
             last_reconcile_at = ?1,
             last_sync_at = ?1
         WHERE id = 1",
        rusqlite::params![now],
    );
}

pub fn record_sync_error(conn: &Connection) {
    let _ = conn.execute(
        "UPDATE sync_state SET errors_count = errors_count + 1 WHERE id = 1",
        [],
    );
}

pub fn build_sync_status_json(pool: &DbPool, caps: SyncCapabilities, is_listening: bool) -> serde_json::Value {
    let mut pending_outbox: i64 = 0;
    let mut outbox_synced: i64 = 0;
    let mut inbound_upserts: i64 = 0;
    let mut inbound_deletes: i64 = 0;
    let mut reconcile_runs: i64 = 0;
    let mut errors_count: i64 = 0;
    let mut last_inbound_at: Option<String> = None;
    let mut last_reconcile_at: Option<String> = None;
    let mut last_sync_at: Option<String> = None;

    if let Ok(conn) = pool.get() {
        pending_outbox = conn
            .query_row("SELECT COUNT(*) FROM outbox_events WHERE synced_at IS NULL", [], |r| r.get(0))
            .unwrap_or(0);
        outbox_synced = conn
            .query_row("SELECT COUNT(*) FROM outbox_events WHERE synced_at IS NOT NULL", [], |r| r.get(0))
            .unwrap_or(0);
        if let Ok(row) = conn.query_row(
            "SELECT inbound_upserts, inbound_deletes, reconcile_runs, errors_count, last_inbound_at, last_reconcile_at, last_sync_at
             FROM sync_state WHERE id = 1",
            [],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, Option<String>>(5)?,
                    r.get::<_, Option<String>>(6)?,
                ))
            },
        ) {
            inbound_upserts = row.0;
            inbound_deletes = row.1;
            reconcile_runs = row.2;
            errors_count = row.3;
            last_inbound_at = row.4;
            last_reconcile_at = row.5;
            last_sync_at = row.6;
        }
    }

    json!({
        "contractVersion": SYNC_CONTRACT_VERSION,
        "isListening": is_listening,
        "capabilities": caps,
        "pendingOutbox": pending_outbox,
        "totalOutboxSynced": outbox_synced,
        "totalInboundSynced": inbound_upserts + inbound_deletes,
        "totalInboundUpserts": inbound_upserts,
        "totalInboundDeletes": inbound_deletes,
        "reconcileRuns": reconcile_runs,
        "errorsCount": errors_count,
        "lastInboundAt": last_inbound_at,
        "lastReconcileAt": last_reconcile_at,
        "lastSyncAt": last_sync_at,
    })
}

pub fn trigger_response_json(synced_count: usize) -> serde_json::Value {
    json!({
        "triggered": true,
        "syncedCount": synced_count,
        "syncedOutbox": synced_count,
    })
}

pub fn firestore_direct_sync_status_json() -> serde_json::Value {
    json!({
        "contractVersion": SYNC_CONTRACT_VERSION,
        "isListening": true,
        "capabilities": SyncCapabilities::FULL_V2,
        "pendingOutbox": 0,
        "totalOutboxSynced": 0,
        "totalInboundSynced": 0,
        "totalInboundUpserts": 0,
        "totalInboundDeletes": 0,
        "reconcileRuns": 0,
        "errorsCount": 0,
        "lastInboundAt": null,
        "lastReconcileAt": null,
        "lastSyncAt": null,
    })
}
